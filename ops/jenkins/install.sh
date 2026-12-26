#!/usr/bin/env bash
# Clean, isolated Jenkins for Ubuntu 22.04 or 24.04. Run as root; safe to run again. Holds no secret.
#
#   ./install.sh                         installs, without any GitHub access
#   ./install.sh --github-key FILE.pem   adds the GitHub App key, deletes FILE.pem and creates the jobs
#   ./install.sh --orbis-token           asks for the read-only token on vitruvyan/orbis that Mercator's builds need
#
# Settings are kept in /etc/vitruvyan-ci.env after the first run and can be given as variables:
#   CI_REPOS       repositories to build           (default: terraveler)
#   CI_EXECUTORS   builds at the same time          (default: 2)
#   CI_RESERVED    more builds at the same time, never of Mercator: its runs last over two hours (default: 1)
#   CI_BUILD_CPUS  CPUs for all builds together     (default: all but one; half where another Docker runs)
#   CI_BUILD_MEM   memory for all builds, in GB     (default: three quarters; one third where another Docker runs)
#   CI_PORT        local port of Jenkins            (default: 8080)
# CI_FORCE=1, never saved, installs even while builds are running and interrupts them.
#
# Two locked accounts, each with its own rootless Docker and nothing in common with a Docker the machine already has:
#   ci-controller  runs Jenkins, which only schedules; it can read the GitHub App key
#   ci-build       runs the builds; assume that a bad build owns this account
# Root therefore never writes inside the home of either account. See README.md for what this does and does not protect.
set -euo pipefail
umask 022

die() { echo "STOP: $*" >&2; exit 1; }
say() { echo "== $*"; }

[ "$(id -u)" = 0 ] || die "run as root"
. /etc/os-release
case "$ID:$VERSION_ID" in ubuntu:22.04|ubuntu:24.04) ;; *) die "Ubuntu 22.04 or 24.04 expected, found $PRETTY_NAME" ;; esac
[ "$(stat -fc %T /sys/fs/cgroup)" = cgroup2fs ] || die "cgroup v2 is needed for the CPU and memory limits"

KEY_FILE='' ORBIS_TOKEN=''
if [ "${1:-}" = --github-key ]; then
    [ -s "${2:-}" ] || die "key file not found: ${2:-none given}"
    KEY_FILE=$(realpath "$2")
    openssl rsa -in "$KEY_FILE" -check -noout >/dev/null 2>&1 || die "$KEY_FILE is not an RSA private key"
elif [ "${1:-}" = --orbis-token ]; then
    IFS= read -rsp "Token (it is not shown): " ORBIS_TOKEN; echo
    [[ $ORBIS_TOKEN =~ ^github_pat_[A-Za-z0-9_]+$ ]] || die "not a fine-grained GitHub token: nothing changed"
    printf 'header = "Authorization: Bearer %s"\n' "$ORBIS_TOKEN" | curl -fsS -K - https://api.github.com/repos/vitruvyan/orbis/commits/main >/dev/null \
        || die "this token cannot read vitruvyan/orbis: nothing changed"
elif [ $# -gt 0 ]; then die "unknown option: $1"; fi
cd "$(dirname "$(realpath "$0")")"

ROOT=/opt/vitruvyan-ci
OUR_DOCKER=$ROOT/docker-installed-here
install -d -m 0755 $ROOT
if command -v cloud-init >/dev/null; then cloud-init status --wait >/dev/null 2>&1 || true; fi
if [ ! -e $OUR_DOCKER ] && ! command -v docker >/dev/null && ! command -v dockerd >/dev/null && [ ! -e /var/run/docker.sock ] \
    && [ ! -e /snap/docker ] && ! systemctl cat containerd.service >/dev/null 2>&1; then touch $OUR_DOCKER; fi

SETTINGS=/etc/vitruvyan-ci.env
setting() { # NAME DEFAULT: the variable given now, else the saved one, else the default
    local saved=
    if [ -f $SETTINGS ]; then saved=$(sed -n "s/^$1=//p" $SETTINGS); fi
    printf -v "$1" %s "${!1:-${saved:-$2}}"
}
CPUS=$(nproc); MEM_GB=$(( $(awk '/^MemTotal/{print $2}' /proc/meminfo) / 1048576 ))
if [ -e $OUR_DOCKER ]; then CPUS=$((CPUS - 1)); MEM_GB=$((MEM_GB * 3 / 4)); else CPUS=$((CPUS / 2)); MEM_GB=$((MEM_GB / 3)); fi
setting CI_REPOS terraveler
setting CI_EXECUTORS 2
setting CI_RESERVED 1
setting CI_BUILD_CPUS $((CPUS > 0 ? CPUS : 1))
setting CI_BUILD_MEM "$MEM_GB"
setting CI_PORT 8080
[[ $CI_REPOS =~ ^[a-z0-9._-]+(\ [a-z0-9._-]+)*$ ]] || die "CI_REPOS: names separated by one space"
for n in "$CI_EXECUTORS" "$CI_RESERVED" "$CI_BUILD_CPUS" "$CI_BUILD_MEM" "$CI_PORT"; do [[ $n =~ ^[1-9][0-9]*$ ]] || die "not a positive number: $n"; done
# A Jenkins left by an earlier run, finished or not, may hold the port: it belongs to ci-controller and is replaced below.
port_is_free_or_ours() {
    local pids; ss -Htln "sport = :$CI_PORT" | grep -q . || return 0
    pids=$(ss -Htlnp "sport = :$CI_PORT" | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u | paste -sd,) || return 1
    [ "$(ps -o uid= -p "$pids" | tr -d ' ' | sort -u)" = "$(id -u ci-controller 2>/dev/null)" ]
}
port_is_free_or_ours || die "port $CI_PORT is in use: choose another one with CI_PORT"
as() { # USER COMMAND...: with the account's own service manager and Docker, and without root's terminal
    local u=$1 id; id=$(id -u "$1"); shift
    (cd / && setsid --wait runuser -u "$u" -- env -i HOME="/home/$u" PATH=/usr/sbin:/usr/bin:/sbin:/bin \
        XDG_RUNTIME_DIR="/run/user/$id" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$id/bus" DOCKER_HOST="unix:///run/user/$id/docker.sock" "$@")
}

# Replacing Jenkins kills running builds, and their pull requests stay without an answer. So the Jenkins that is here now,
# whatever its port, first stops starting builds; if the install ends before the replacement, it goes back to work.
ask_jenkins() { # quiet | resume
    as ci-controller docker exec -i jenkins sh -s "$1" <<'S'
set -eu
J=$(mktemp); trap 'rm -f "$J"' EXIT
api() { printf 'user = "admin:%s"\n' "$(cat /run/secrets/admin-password)" | curl -gfsS --noproxy '*' -m 20 -b "$J" -c "$J" -K - "$@"; }
U=http://127.0.0.1:8080
CRUMB=$(api "$U/crumbIssuer/api/json" | sed 's/.*"crumb":"\([^"]*\)".*/\1/')
if [ "$1" = resume ]; then api -o /dev/null -X POST -H "Jenkins-Crumb: $CRUMB" "$U/cancelQuietDown"; exit; fi
api -o /dev/null -X POST -H "Jenkins-Crumb: $CRUMB" "$U/quietDown"
STATE=$(api "$U/computer/api/json?tree=busyExecutors"; api "$U/queue/api/json?tree=items[id]")
case $STATE in *'"busyExecutors":0'*'"items":[]'*) echo idle ;; *) echo busy ;; esac
S
}
AUTH='' QUIET=''
cleanup() { rm -f "$AUTH"; if [ -n "$QUIET" ]; then ask_jenkins resume 2>/dev/null || echo "Jenkins may still be refusing new builds: restart it" >&2; fi; }
trap cleanup EXIT
if id ci-controller >/dev/null 2>&1 && [ -n "$(as ci-controller docker ps -q --filter name='^jenkins$' 2>/dev/null)" ]; then
    QUIET=1
    STATE=$(ask_jenkins quiet 2>/dev/null) || STATE=unknown
    if [ "$STATE" != idle ] && [ "${CI_FORCE:-}" != 1 ]; then
        if [ "$STATE" = busy ]; then die "builds are running or waiting: nothing changed. Try later, or set CI_FORCE=1 to interrupt them"; fi
        die "Jenkins does not say whether builds are running: nothing changed. If it is broken, set CI_FORCE=1 to replace it"
    fi
fi
printf 'CI_REPOS=%s\nCI_EXECUTORS=%s\nCI_RESERVED=%s\nCI_BUILD_CPUS=%s\nCI_BUILD_MEM=%s\nCI_PORT=%s\n' \
    "$CI_REPOS" "$CI_EXECUTORS" "$CI_RESERVED" "$CI_BUILD_CPUS" "$CI_BUILD_MEM" "$CI_PORT" > $SETTINGS

say "packages"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
apt_get() { apt-get -qq -o DPkg::Lock::Timeout=600 "$@" >/tmp/vitruvyan-ci-apt.log 2>&1 || { tail -20 /tmp/vitruvyan-ci-apt.log; die "apt-get $1"; }; }
apt_get update
apt_get install -y ca-certificates curl
EXTRAS=docker-ce-rootless-extras
if [ -e $OUR_DOCKER ]; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
    # Security updates of Docker too: Ubuntu's automatic updates leave other repositories out.
    echo 'Unattended-Upgrade::Origins-Pattern:: "origin=Docker";' > /etc/apt/apt.conf.d/52vitruvyan-ci
    apt_get update
    apt_get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin
    # Nothing here needs a Docker that runs as root.
    systemctl disable --now docker.socket docker.service containerd.service >/dev/null 2>&1 || die "could not turn off the root Docker"
    rm -f /var/run/docker.sock
else
    # A Docker that was already here keeps its version and is not restarted.
    V=$(dpkg-query -W -f '${Version}' docker-ce 2>/dev/null) || die "a Docker is here but it is not the docker-ce package: I will not touch it"
    EXTRAS="$EXTRAS=$V"
fi
apt_get install -y --no-upgrade "$EXTRAS" docker-buildx-plugin
apt_get install -y uidmap slirp4netns iproute2 iptables dbus-user-session nftables git openssl python3 openjdk-21-jre-headless

say "accounts and limits"
for u in ci-controller ci-build; do
    id $u >/dev/null 2>&1 || useradd --create-home --shell /usr/sbin/nologin $u
    passwd -l $u >/dev/null
    chmod 0700 /home/$u
    grep -q "^$u:" /etc/subuid && grep -q "^$u:" /etc/subgid || die "$u has no subordinate ids"
    [ "$(id -nG $u)" = $u ] || die "$u is in more groups than its own"
done
UC=$(id -u ci-controller); UB=$(id -u ci-build)
for id in $UC $UB; do
    install -d /etc/systemd/system/user@$id.service.d /etc/systemd/system/user-$id.slice.d
    # No network rules, no CI: if they cannot be loaded, or are taken away, the account's services do not run.
    printf '[Unit]\nRequires=vitruvyan-ci-isolation.service\nAfter=vitruvyan-ci-isolation.service\n[Service]\nDelegate=cpu cpuset io memory pids\n' > /etc/systemd/system/user@$id.service.d/ci.conf
done
printf '[Slice]\nCPUQuota=200%%\nMemoryMax=3G\nMemorySwapMax=0\nTasksMax=4096\n' > /etc/systemd/system/user-$UC.slice.d/ci.conf
printf '[Slice]\nCPUQuota=%s%%\nCPUWeight=50\nMemoryMax=%sG\nMemorySwapMax=0\nTasksMax=16384\n' $((CI_BUILD_CPUS * 100)) "$CI_BUILD_MEM" > /etc/systemd/system/user-$UB.slice.d/ci.conf

say "network rules"
# Both accounts may only reach the public internet, for the web and DNS. They cannot reach this machine, its containers
# or a private network. The one exception is the agent, which talks to Jenkins.
ids() { awk -F: -v u="$1" -v own="$(id -u "$1")" 'BEGIN{printf "%s", own} $1==u{printf ", %d-%d", $2, $2+$3-1}' /etc/subuid; }
sed -e "s/@CTRL@/$(ids ci-controller)/g" -e "s/@BUILD@/$(ids ci-build)/g" -e "s/@PORT@/$CI_PORT/g" ci-isolation.nft.in > /etc/vitruvyan-ci.nft
nft -c -f /etc/vitruvyan-ci.nft || die "network rules refused, nothing started"
cat > /etc/systemd/system/vitruvyan-ci-isolation.service <<'U'
[Unit]
Description=Network rules of the CI accounts
DefaultDependencies=no
After=local-fs.target nftables.service
# nftables.service empties every table when it stops or reloads: load ours again after it.
PartOf=nftables.service
ReloadPropagatedFrom=nftables.service
Before=network-pre.target
Wants=network-pre.target
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/vitruvyan-ci.nft
ExecReload=/usr/sbin/nft -f /etc/vitruvyan-ci.nft
[Install]
WantedBy=multi-user.target
U
systemctl daemon-reload
systemctl enable vitruvyan-ci-isolation.service >/dev/null 2>&1
systemctl reload-or-restart vitruvyan-ci-isolation.service || die "network rules not loaded"

say "one rootless Docker for each account"
modprobe nf_tables 2>/dev/null || true
for u in ci-controller ci-build; do
    loginctl enable-linger $u
    for _ in $(seq 30); do if [ -S "/run/user/$(id -u $u)/bus" ]; then break; fi; sleep 1; done
    if ! as $u docker info >/dev/null 2>&1; then
        as $u env -u DOCKER_HOST dockerd-rootless-setuptool.sh install >/tmp/$u-docker.log 2>&1 || { tail -30 /tmp/$u-docker.log; die "rootless Docker for $u"; }
    fi
    as $u systemctl --user enable --now docker.service >/dev/null 2>&1 || die "the Docker of $u does not start"
    for _ in $(seq 30); do if as $u docker info >/dev/null 2>&1; then break; fi; sleep 1; done
    as $u docker info --format '{{.SecurityOptions}}' | grep -q rootless || die "the Docker of $u is not rootless"
done

say "Jenkins"
SECRETS=$ROOT/controller/secrets
# Only root and ci-controller can enter controller/. Inside it the files are readable, for the container's own user.
install -d -g ci-controller -m 0750 $ROOT/controller
install -d -m 0755 $SECRETS
if [ ! -s $SECRETS/admin-password ]; then openssl rand -hex 24 | tr -d '\n' > $SECRETS/admin-password; fi
if [ -n "$KEY_FILE" ]; then
    openssl pkcs8 -topk8 -nocrypt -in "$KEY_FILE" -out $SECRETS/github-app-key.new
    mv $SECRETS/github-app-key.new $SECRETS/github-app-key
    shred -u "$KEY_FILE"
fi
if [ -n "$ORBIS_TOKEN" ]; then printf %s "$ORBIS_TOKEN" > $SECRETS/orbis-read-token; ORBIS_TOKEN=''; fi
chmod 0444 $SECRETS/*
CASC=/usr/share/jenkins/casc/jenkins.yaml
if [ -s $SECRETS/github-app-key ]; then CASC=$CASC,/usr/share/jenkins/casc/jobs.yaml; fi

rm -rf $ROOT/controller/image; cp -r image $ROOT/controller/image; chmod -R a+rX $ROOT/controller/image
# --no-cache: the plugin list has no versions, so a cached layer would keep old plugins for ever.
as ci-controller docker build --pull --no-cache -q -t vitruvyan-ci-controller $ROOT/controller/image >/dev/null || die "the Jenkins image was not built"
# A clean stop saves the queue: what was asked for during the install is built afterwards.
as ci-controller docker stop -t 60 jenkins >/dev/null 2>&1 || true
QUIET=''
as ci-controller docker rm -f jenkins >/dev/null 2>&1 || true
as ci-controller docker run -d --name jenkins --restart unless-stopped --cap-drop ALL --security-opt no-new-privileges \
    -p 127.0.0.1:"$CI_PORT":8080 -v jenkins_home:/var/jenkins_home -v $SECRETS:/run/secrets:ro \
    -e CASC_JENKINS_CONFIG=$CASC -e CI_REPOS="$CI_REPOS" -e CI_EXECUTORS="$CI_EXECUTORS" -e CI_RESERVED="$CI_RESERVED" -e CI_PORT="$CI_PORT" \
    -e JAVA_OPTS="-Djenkins.install.runSetupWizard=false -Xmx2g" vitruvyan-ci-controller >/dev/null || die "the Jenkins container did not start"
as ci-controller docker image prune -f >/dev/null 2>&1 || true

# The password goes through a file, never on a command line that other accounts could list.
AUTH=$(mktemp)
printf 'user = "admin:%s"\n' "$(cat $SECRETS/admin-password)" > "$AUTH"
jenkins() { curl -gfsS --noproxy '*' -K "$AUTH" "http://127.0.0.1:$CI_PORT/$1"; }
for _ in $(seq 90); do if jenkins api/json >/dev/null 2>&1; then break; fi; sleep 2; done
jenkins api/json >/dev/null || { # the cause is near the first SEVERE line; the end of the log only shows the shutdown
    as ci-controller docker logs jenkins 2>&1 | grep -vE '^[[:space:]]+at ' | grep -m 3 -A 4 SEVERE | cut -c1-300 || true
    die "Jenkins did not start"; }

say "build agents"
NODES="build reserved"
install -d -g ci-build -m 0750 $ROOT/agent
jenkins jnlpJars/agent.jar > $ROOT/agent/agent.jar
chmod 0644 $ROOT/agent/agent.jar
# rootlesskit makes the agent root inside the account's own user namespace and nowhere else: build containers then run as
# their own root, as the Jenkinsfiles expect, and the agent can delete the files they leave behind.
for node in $NODES; do
    (umask 027; jenkins "computer/$node/jenkins-agent.jnlp" | python3 -c 'import re,sys; print(re.search(r"<argument>([0-9a-f]{64})</argument>", sys.stdin.read()).group(1), end="")' > "$ROOT/agent/secret-$node")
    chgrp ci-build "$ROOT/agent/secret-$node"; chmod 0440 "$ROOT/agent/secret-$node"
    as ci-build mkdir -p -m 0700 "/home/ci-build/agent-$node"
    cat > "/etc/systemd/user/vitruvyan-ci-agent-$node.service" <<U
[Unit]
Description=Jenkins build agent ($node)
ConditionUser=ci-build
Wants=docker.service
After=docker.service
[Service]
Environment=DOCKER_HOST=unix:///run/user/$UB/docker.sock
ExecStart=/usr/bin/rootlesskit --net=host /usr/bin/java -Xmx512m -jar $ROOT/agent/agent.jar -url http://127.0.0.1:$CI_PORT/ -name $node -secret @$ROOT/agent/secret-$node -webSocket -workDir /home/ci-build/agent-$node
Restart=always
RestartSec=10
[Install]
WantedBy=default.target
U
done
# The single agent of the first version.
if [ -e /etc/systemd/user/vitruvyan-ci-agent.service ]; then
    as ci-build systemctl --user disable --now vitruvyan-ci-agent.service >/dev/null 2>&1 || true
    rm -f /etc/systemd/user/vitruvyan-ci-agent.service $ROOT/agent/secret
    as ci-build rootlesskit rm -rf /home/ci-build/agent || true
fi
cat > /etc/systemd/user/vitruvyan-ci-prune.service <<U
[Unit]
Description=Remove what old builds left in Docker
ConditionUser=ci-build
[Service]
Type=oneshot
Environment=DOCKER_HOST=unix:///run/user/$UB/docker.sock
ExecStart=/usr/bin/docker system prune -af --filter until=72h
ExecStart=/usr/bin/docker volume prune -af
U
cat > /etc/systemd/user/vitruvyan-ci-prune.timer <<'U'
[Unit]
Description=Clean the build Docker every day
ConditionUser=ci-build
[Timer]
OnCalendar=*-*-* 04:20
[Install]
WantedBy=timers.target
U
as ci-build systemctl --user daemon-reload || die "the services of ci-build cannot be loaded"
as ci-build systemctl --user enable vitruvyan-ci-prune.timer vitruvyan-ci-agent-build.service vitruvyan-ci-agent-reserved.service >/dev/null 2>&1 || die "the build agents cannot be enabled"
as ci-build systemctl --user restart vitruvyan-ci-prune.timer vitruvyan-ci-agent-build.service vitruvyan-ci-agent-reserved.service || die "the build agents do not start"

for node in $NODES; do
    for _ in $(seq 30); do if jenkins "computer/$node/api/json?tree=offline" 2>/dev/null | grep -q '"offline":false'; then break; fi; sleep 2; done
done
rm -f "$AUTH"
./check.sh
