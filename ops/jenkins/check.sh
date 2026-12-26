#!/usr/bin/env bash
# Read-only check of the installation. Prints no secret, so the output can be shared. Exit code 0 only if all is well.
set -u
bad=0
ok() { if [ "$1" = 0 ]; then echo "ok   $2"; else echo "FAIL $2"; bad=1; fi; }
UB=$(id -u ci-build); UC=$(id -u ci-controller); SECRETS=/home/ci-controller/ci/secrets
as() { local u=$1; shift; (cd / && runuser -u "$u" -- env HOME=/home/$u XDG_RUNTIME_DIR=/run/user/$(id -u "$u") DOCKER_HOST=unix:///run/user/$(id -u "$u")/docker.sock "$@"); }
AUTH=$(mktemp); trap 'rm -f "$AUTH"' EXIT
printf 'user = "admin:%s"\n' "$(cat $SECRETS/admin-password)" > "$AUTH"
get() { curl -gfsS --noproxy '*' -K "$AUTH" "http://127.0.0.1:8080/$1" 2>/dev/null; }

echo "== CI CHECK: $(hostname), $(date -u +%FT%TZ)"
get api/json >/dev/null; ok $? "Jenkins answers"
[ "$(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/api/json)" = 403 ]; ok $? "Jenkins refuses visitors without a password"
get 'computer/build/api/json?tree=offline' | grep -q '"offline":false'; ok $? "the build agent is connected"
! ss -Htln | awk '{print $4}' | grep -E ':8080$' | grep -qv '^127\.0\.0\.1:'; ok $? "Jenkins is not reachable from outside"
for u in ci-controller ci-build; do as $u docker info --format '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless; ok $? "Docker of $u is rootless"; done
IMG=node:22-bookworm-slim
as ci-build docker run --rm --cpus 1 --memory 256m $IMG sh -c '[ "$(cat /sys/fs/cgroup/memory.max)" = 268435456 ]' >/dev/null 2>&1; ok $? "memory limits work in a build container"
as ci-build docker run --rm $IMG sh -c '! ls /var/run/docker.sock /run/docker.sock' >/dev/null 2>&1; ok $? "a build container has no Docker socket"
# From a build container: the internet answers, this machine and private networks do not.
probe() { as ci-build docker run --rm $IMG node -e 'const s=require("net").connect({host:process.argv[1],port:+process.argv[2],timeout:4000},()=>process.exit(0));s.on("error",()=>process.exit(1));s.on("timeout",()=>process.exit(1))' "$1" "$2" >/dev/null 2>&1; }
probe github.com 443; ok $? "a build container reaches GitHub"
for ip in $(hostname -I); do case $ip in *:*) continue ;; esac; ! probe "$ip" 22; ok $? "a build container cannot reach this machine at ${ip%.*}.x"; done
! as ci-build cat $SECRETS/admin-password >/dev/null 2>&1; ok $? "the build account cannot read the secrets"
echo "limits: builds $(systemctl show user-$UB.slice -p CPUQuotaPerSecUSec --value) cpu, $(systemctl show user-$UB.slice -p MemoryMax --value) bytes"

if [ -s $SECRETS/github-app-key ]; then
    get 'credentials/store/system/domain/_/api/json?tree=credentials[id]' | grep -q github-vitruvyan-jenkins-app; ok $? "Jenkins holds the App key"
    b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
    NOW=$(date +%s)
    BODY=$(printf '{"alg":"RS256","typ":"JWT"}' | b64).$(printf '{"iat":%s,"exp":%s,"iss":"5000070"}' $((NOW - 60)) $((NOW + 300)) | b64)
    SIG=$(printf %s "$BODY" | openssl dgst -sha256 -sign $SECRETS/github-app-key | b64)
    HDR=$(mktemp); printf 'header = "Authorization: Bearer %s.%s"\n' "$BODY" "$SIG" > "$HDR"
    curl -fsS -K "$HDR" https://api.github.com/app >/dev/null 2>&1; ok $? "GitHub accepts the App key"
    curl -fsS -K "$HDR" https://api.github.com/app/installations 2>/dev/null | python3 -c 'import json,sys
for i in json.load(sys.stdin): print("     installation on", i["account"]["login"]+":", "SUSPENDED" if i.get("suspended_at") else "active")'
    rm -f "$HDR"
    echo "jobs: $(get 'api/json?tree=jobs[name]' | python3 -c 'import json,sys; print(", ".join(j["name"] for j in json.load(sys.stdin)["jobs"]) or "none")')"
else echo "note GitHub App key not installed yet, so there are no jobs"; fi
echo "== END ($([ $bad = 0 ] && echo 'all good' || echo 'PROBLEMS'))"
exit $bad
