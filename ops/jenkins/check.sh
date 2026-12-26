#!/usr/bin/env bash
# Read-only check of the installation. Prints no secret, so the output can be shared. Exit code 0 only if all is well.
set -u
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" /etc/vitruvyan-ci.env; }
CI_REPOS=$(setting CI_REPOS); CI_PORT=$(setting CI_PORT); CI_BUILD_CPUS=$(setting CI_BUILD_CPUS); CI_BUILD_MEM=$(setting CI_BUILD_MEM)
ROOT=/opt/vitruvyan-ci; SECRETS=$ROOT/controller/secrets; bad=0
ok() { if [ "$1" = 0 ]; then echo "ok   $2"; else echo "FAIL $2"; bad=1; fi; }
as() { local u=$1 id; id=$(id -u "$1"); shift
    (cd / && setsid --wait runuser -u "$u" -- env -i HOME="/home/$u" PATH=/usr/sbin:/usr/bin:/sbin:/bin XDG_RUNTIME_DIR="/run/user/$id" DOCKER_HOST="unix:///run/user/$id/docker.sock" "$@"); }
TMP=$(mktemp -d); LISTENER=; trap 'if [ -n "$LISTENER" ]; then kill $LISTENER 2>/dev/null; fi; rm -rf "$TMP"' EXIT
printf 'user = "admin:%s"\n' "$(cat $SECRETS/admin-password)" > "$TMP/auth"
get() { curl -gfsS --noproxy '*' -K "$TMP/auth" "http://127.0.0.1:$CI_PORT/$1" 2>/dev/null; }

echo "== CI CHECK: $(hostname), $(date -u +%FT%TZ)"
get api/json >/dev/null; ok $? "Jenkins answers"
[ "$(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' "http://127.0.0.1:$CI_PORT/api/json")" = 403 ]; ok $? "Jenkins refuses visitors without a password"
for node in build reserved; do get "computer/$node/api/json?tree=offline" | grep -q '"offline":false'; ok $? "the agent \"$node\" is connected"; done
[ "$(ss -Htln "sport = :$CI_PORT" | awk '{print $4}')" = "127.0.0.1:$CI_PORT" ]; ok $? "Jenkins listens only on this machine"
for u in ci-controller ci-build; do as $u docker info --format '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless; ok $? "the Docker of $u is rootless"; done

# Limits: what the kernel enforces, compared with the settings.
S=/sys/fs/cgroup/user.slice/user-$(id -u ci-build).slice
[ "$(cat $S/memory.max 2>/dev/null)" = $((CI_BUILD_MEM * 1073741824)) ]; ok $? "builds together get at most $CI_BUILD_MEM GB of memory"
[ "$(cat $S/cpu.max 2>/dev/null)" = "$((CI_BUILD_CPUS * 100000)) 100000" ]; ok $? "builds together get at most $CI_BUILD_CPUS CPUs"
IMG=node:22-bookworm-slim
as ci-build docker pull -q $IMG >/dev/null 2>&1; ok $? "the build account can download images"
[ "$(as ci-build docker run --rm --memory 256m $IMG cat /sys/fs/cgroup/memory.max 2>/dev/null)" = 268435456 ]; ok $? "the limits of a single build container work"

# Network: a temporary listener on this machine, tried from every place a build can run code. "open" must appear for root
# and for GitHub, or the test itself is broken; "closed" must appear everywhere else.
python3 - "$TMP/port" <<'P' &
import socket, sys
s = socket.socket(); s.bind(("0.0.0.0", 0)); s.listen(50)
open(sys.argv[1], "w").write(str(s.getsockname()[1]))
while True: s.accept()[0].close()
P
LISTENER=$!
for _ in $(seq 20); do [ -s "$TMP/port" ] && break; sleep 0.2; done
PORT=$(cat "$TMP/port")
NODE='const s=require("net").connect({host:process.argv[1],port:+process.argv[2],timeout:4000},()=>{console.log("open");process.exit()});for(const e of ["error","timeout"])s.on(e,()=>{console.log("closed");process.exit()})'
PY='import socket,sys
try: socket.create_connection((sys.argv[1], int(sys.argv[2])), 4); print("open")
except OSError: print("closed")'
from_root() { python3 -I -c "$PY" "$1" "$2"; }
from_container() { as ci-build docker run --rm $IMG node -e "$NODE" "$1" "$2" 2>/dev/null; }
from_agent() { as ci-build rootlesskit --net=host python3 -I -c "$PY" "$1" "$2" 2>/dev/null; }
from_subid() { as ci-build rootlesskit --net=host setpriv --reuid 1 --regid 1 --clear-groups python3 -I -c "$PY" "$1" "$2" 2>/dev/null; }
IP=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
[ "$(from_root "$IP" "$PORT")" = open ]; ok $? "(the test listener works)"
[ "$(from_container github.com 443)" = open ]; ok $? "a build container reaches GitHub"
[ "$(from_agent github.com 443)" = open ]; ok $? "the agent reaches GitHub"
[ "$(from_container "$IP" "$PORT")" = closed ]; ok $? "a build container cannot reach this machine"
for ip in 127.0.0.1 "$IP"; do
    [ "$(from_agent "$ip" "$PORT")" = closed ]; ok $? "a build outside a container cannot reach this machine ($([ "$ip" = 127.0.0.1 ] && echo local || echo public) address)"
    [ "$(from_subid "$ip" "$PORT")" = closed ]; ok $? "nor can it by changing user ($([ "$ip" = 127.0.0.1 ] && echo local || echo public) address)"
done

[ "$(as ci-build sh -c 'test -r /opt/vitruvyan-ci/controller/secrets/admin-password && echo yes || echo no' 2>/dev/null)" = no ]; ok $? "the build account cannot read the secrets"
FREE=$(df --output=avail -BG /home/ci-build | tail -1 | tr -dc 0-9); [ "$FREE" -ge 20 ]; ok $? "free disk: $FREE GB"

if [ -s $SECRETS/github-app-key ]; then
    get 'credentials/store/system/domain/_/api/json?tree=credentials[id]' | grep -q github-vitruvyan-jenkins-app; ok $? "Jenkins holds the App key"
    b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
    NOW=$(date +%s)
    BODY=$(printf '{"alg":"RS256","typ":"JWT"}' | b64).$(printf '{"iat":%s,"exp":%s,"iss":"5000070"}' $((NOW - 60)) $((NOW + 300)) | b64)
    SIG=$(printf %s "$BODY" | openssl dgst -sha256 -sign $SECRETS/github-app-key | b64)
    printf 'header = "Authorization: Bearer %s.%s"\n' "$BODY" "$SIG" > "$TMP/jwt"
    curl -fsS -K "$TMP/jwt" https://api.github.com/app >/dev/null 2>&1; ok $? "GitHub accepts the App key"
    curl -fsS -K "$TMP/jwt" https://api.github.com/app/installations 2>/dev/null | python3 -I -c 'import json,sys
mine=[i for i in json.load(sys.stdin) if i["account"]["login"]=="vitruvyan"]
sys.exit(0 if mine and not mine[0].get("suspended_at") else 1)' 2>/dev/null; ok $? "the App is active on GitHub (not suspended)"
    JOBS=" $(get 'api/json?tree=jobs[name]' | python3 -I -c 'import json,sys; print(" ".join(j["name"] for j in json.load(sys.stdin)["jobs"]))' 2>/dev/null) "
    if [ -s $SECRETS/orbis-read-token ]; then
        printf 'header = "Authorization: Bearer %s"\n' "$(cat $SECRETS/orbis-read-token)" > "$TMP/orbis"
        curl -fsS -K "$TMP/orbis" https://api.github.com/repos/vitruvyan/orbis/commits/main >/dev/null 2>&1; ok $? "the Orbis token works"
        get 'job/mercator/credentials/store/folder/domain/_/api/json?tree=credentials[id]' | grep -q orbis-read-token; ok $? "Mercator's job holds the Orbis token"
    elif [[ " $CI_REPOS " = *" mercator "* ]]; then ok 1 "Mercator needs the Orbis token (install.sh --orbis-token)"; fi
    for r in $CI_REPOS; do case "$JOBS" in *" $r "*) ok 0 "job $r" ;; *) ok 1 "job $r" ;; esac; done
else echo "note the GitHub App key is not installed yet, so there are no jobs"; fi
echo "== END ($([ $bad = 0 ] && echo 'all good' || echo 'PROBLEMS'))"
exit $bad
