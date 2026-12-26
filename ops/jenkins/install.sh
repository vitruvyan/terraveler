#!/usr/bin/env bash
# Clean, isolated Jenkins for Ubuntu 22.04 or 24.04. Run as root; safe to run again. Holds no secret.
#
#   ./install.sh                         installs, without any GitHub access
#   ./install.sh --github-key FILE.pem   adds the GitHub App key, deletes FILE.pem and creates the jobs
#
# Settings are kept in /etc/vitruvyan-ci.env after the first run and can be given as variables:
#   CI_REPOS       repositories to build           (default: terraveler)
#   CI_EXECUTORS   builds at the same time          (default: 2)
#   CI_BUILD_CPUS  CPUs for all builds together     (default: all but one)
#   CI_BUILD_MEM   memory for all builds, in GB     (default: three quarters)
#
# Two locked accounts, each with its own rootless Docker and nothing in common with a Docker the machine already has:
#   ci-controller  runs Jenkins, which only schedules; it holds the GitHub App key
#   ci-build       runs the builds; its key ring is empty
# See README.md for what this does and does not protect.
set -euo pipefail
cd "$(dirname "$0")"

die() { echo "STOP: $*" >&2; exit 1; }
say() { echo "== $*"; }

[ "$(id -u)" = 0 ] || die "run as root"
. /etc/os-release
case "$ID:$VERSION_ID" in ubuntu:22.04|ubuntu:24.04) ;; *) die "Ubuntu 22.04 or 24.04 expected, found $PRETTY_NAME" ;; esac
[ "$(stat -fc %T /sys/fs/cgroup)" = cgroup2fs ] || die "cgroup v2 is needed for the CPU and memory limits"

KEY_FILE=
if [ "${1:-}" = --github-key ]; then
    KEY_FILE=${2:-}
    [ -s "$KEY_FILE" ] || die "key file not found: $KEY_FILE"
    openssl rsa -in "$KEY_FILE" -check -noout >/dev/null 2>&1 || die "$KEY_FILE is not an RSA private key"
elif [ $# -gt 0 ]; then die "unknown option: $1"; fi

SETTINGS=/etc/vitruvyan-ci.env
setting() { # NAME DEFAULT: the variable given now, else the saved one, else the default
    local saved=; [ -f $SETTINGS ] && saved=$(sed -n "s/^$1=//p" $SETTINGS)
    local value=${!1:-${saved:-$2}}; printf -v "$1" %s "$value"
}
MEM_GB=$(( $(awk '/^MemTotal/{print $2}' /proc/meminfo) / 1048576 ))
setting CI_REPOS terraveler
setting CI_EXECUTORS 2
setting CI_BUILD_CPUS $(( $(nproc) > 1 ? $(nproc) - 1 : 1 ))
setting CI_BUILD_MEM $(( MEM_GB * 3 / 4 ))
[[ $CI_REPOS =~ ^[a-z0-9._-]+(\ [a-z0-9._-]+)*$ ]] || die "CI_REPOS: names separated by one space"
for n in "$CI_EXECUTORS" "$CI_BUILD_CPUS" "$CI_BUILD_MEM"; do [[ $n =~ ^[1-9][0-9]*$ ]] || die "not a positive number: $n"; done
printf 'CI_REPOS=%s\nCI_EXECUTORS=%s\nCI_BUILD_CPUS=%s\nCI_BUILD_MEM=%s\n' "$CI_REPOS" "$CI_EXECUTORS" "$CI_BUILD_CPUS" "$CI_BUILD_MEM" > $SETTINGS

say "packages"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
FRESH_DOCKER=
if ! command -v dockerd >/dev/null; then
    FRESH_DOCKER=1
    apt-get update -qq; apt-get install -y -qq ca-certificates curl >/dev/null
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
fi
apt-get update -qq
if [ -n "$FRESH_DOCKER" ]; then
    apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin >/dev/null
    # Nothing here needs a Docker that runs as root.
    systemctl disable --now docker.service docker.socket containerd.service >/dev/null 2>&1
    rm -f /var/run/docker.sock
fi
# A Docker that was already here keeps its version and is not restarted.
EXTRAS=docker-ce-rootless-extras
if ! command -v dockerd-rootless-setuptool.sh >/dev/null; then
    V=$(dpkg-query -W -f '${Version}' docker-ce 2>/dev/null) || die "Docker is here but is not the docker-ce package: I will not replace it"
    EXTRAS="$EXTRAS=$V"
fi
# buildx is in a package of its own, which may be missing where Docker was already installed.
apt-get install -y -qq --no-upgrade "$EXTRAS" docker-buildx-plugin uidmap slirp4netns iproute2 iptables dbus-user-session nftables git openssl python3 openjdk-21-jre-headless >/dev/null

say "accounts and limits"
for u in ci-controller ci-build; do
    id $u >/dev/null 2>&1 || useradd --create-home --shell /usr/sbin/nologin $u
    passwd -l $u >/dev/null
    chmod 0700 /home/$u
    grep -q "^$u:" /etc/subuid && grep -q "^$u:" /etc/subgid || die "$u has no subordinate ids"
    [ "$(id -nG $u)" = $u ] || die "$u is in more groups than its own"
done
UC=$(id -u ci-controller); UB=$(id -u ci-build)
install -d /etc/systemd/system/user@.service.d /etc/systemd/system/user-$UC.slice.d /etc/systemd/system/user-$UB.slice.d
printf '[Service]\nDelegate=cpu cpuset io memory pids\n' > /etc/systemd/system/user@.service.d/delegate.conf
printf '[Slice]\nCPUQuota=200%%\nMemoryMax=3G\nMemorySwapMax=0\nTasksMax=4096\n' > /etc/systemd/system/user-$UC.slice.d/ci.conf
printf '[Slice]\nCPUQuota=%s%%\nCPUWeight=50\nMemoryMax=%sG\nMemorySwapMax=0\nTasksMax=16384\n' $((CI_BUILD_CPUS * 100)) "$CI_BUILD_MEM" > /etc/systemd/system/user-$UB.slice.d/ci.conf

say "network rules"
# Both accounts may only reach the public internet, for the web and DNS. They cannot reach this machine, its containers
# or a private network. The one exception is the agent, which talks to Jenkins.
sed -e "s/@UC@/$UC/g" -e "s/@UB@/$UB/g" ci-isolation.nft.in > /etc/vitruvyan-ci.nft
nft -c -f /etc/vitruvyan-ci.nft || die "network rules refused, nothing started"
cat > /etc/systemd/system/vitruvyan-ci-isolation.service <<'U'
[Unit]
Description=Network rules of the CI accounts
DefaultDependencies=no
Before=network-pre.target systemd-user-sessions.service
Wants=network-pre.target
After=local-fs.target
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/vitruvyan-ci.nft
[Install]
WantedBy=multi-user.target
U
systemctl daemon-reload
systemctl enable vitruvyan-ci-isolation.service >/dev/null 2>&1
systemctl restart vitruvyan-ci-isolation.service

as() { # USER COMMAND...: with the account's own service manager and Docker
    local u=$1 id; id=$(id -u "$1"); shift
    (cd / && runuser -u "$u" -- env HOME="/home/$u" PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
        XDG_RUNTIME_DIR="/run/user/$id" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$id/bus" DOCKER_HOST="unix:///run/user/$id/docker.sock" "$@")
}

say "one rootless Docker for each account"
for u in ci-controller ci-build; do
    loginctl enable-linger $u
    for _ in $(seq 30); do [ -S /run/user/$(id -u $u)/bus ] && break; sleep 1; done
    if [ ! -f /home/$u/.config/systemd/user/docker.service ]; then as $u env -u DOCKER_HOST dockerd-rootless-setuptool.sh install >/tmp/$u-docker.log 2>&1 || { cat /tmp/$u-docker.log; die "rootless Docker for $u"; }; fi
    as $u systemctl --user enable --now docker.service >/dev/null 2>&1
    for _ in $(seq 30); do as $u docker info >/dev/null 2>&1 && break; sleep 1; done
    as $u docker info --format '{{.SecurityOptions}}' | grep -q rootless || die "the Docker of $u is not rootless"
done

say "Jenkins"
SECRETS=/home/ci-controller/ci/secrets
# The files are readable by the container's own user; the closed home folder keeps everyone else out.
install -d -o ci-controller -g ci-controller -m 0755 /home/ci-controller/ci $SECRETS
[ -s $SECRETS/admin-password ] || (umask 077; openssl rand -hex 24 | tr -d '\n' > $SECRETS/admin-password)
if [ -n "$KEY_FILE" ]; then
    (umask 077; openssl pkcs8 -topk8 -nocrypt -in "$KEY_FILE" -out $SECRETS/github-app-key.new)
    mv $SECRETS/github-app-key.new $SECRETS/github-app-key
    shred -u "$KEY_FILE"
fi
chown ci-controller:ci-controller $SECRETS/*; chmod 0444 $SECRETS/*
CASC=/usr/share/jenkins/casc/jenkins.yaml
[ -s $SECRETS/github-app-key ] && CASC=$CASC,/usr/share/jenkins/casc/jobs.yaml

rm -rf /home/ci-controller/ci/image; cp -r image /home/ci-controller/ci/image; chown -R ci-controller:ci-controller /home/ci-controller/ci/image
as ci-controller docker build --pull -q -t vitruvyan-ci-controller /home/ci-controller/ci/image >/dev/null
as ci-controller docker rm -f jenkins >/dev/null 2>&1 || true
as ci-controller docker run -d --name jenkins --restart unless-stopped --cap-drop ALL --security-opt no-new-privileges \
    -p 127.0.0.1:8080:8080 -v jenkins_home:/var/jenkins_home -v $SECRETS:/run/secrets:ro \
    -e CASC_JENKINS_CONFIG=$CASC -e CI_REPOS="$CI_REPOS" -e CI_EXECUTORS="$CI_EXECUTORS" \
    -e JAVA_OPTS="-Djenkins.install.runSetupWizard=false -Xmx2g" vitruvyan-ci-controller >/dev/null

# The password goes through a file, never on a command line that other accounts could list.
AUTH=$(mktemp); trap 'rm -f "$AUTH"' EXIT
printf 'user = "admin:%s"\n' "$(cat $SECRETS/admin-password)" > "$AUTH"
jenkins() { curl -gfsS --noproxy '*' -K "$AUTH" "http://127.0.0.1:8080/$1"; }
for _ in $(seq 90); do jenkins api/json >/dev/null 2>&1 && break; sleep 2; done
jenkins api/json >/dev/null || { as ci-controller docker logs --tail 40 jenkins; die "Jenkins did not start"; }

say "build agent"
A=/home/ci-build/agent
install -d -o ci-build -g ci-build -m 0700 $A /home/ci-build/.config/systemd/user
curl -gfsS --noproxy '*' http://127.0.0.1:8080/jnlpJars/agent.jar -o $A/agent.jar
(umask 077; jenkins computer/build/jenkins-agent.jnlp | python3 -c 'import re,sys; print(re.search(r"<argument>([0-9a-f]{64})</argument>", sys.stdin.read()).group(1), end="")' > $A/secret)
chown -R ci-build:ci-build /home/ci-build/.config; chown ci-build:ci-build $A/agent.jar $A/secret
# rootlesskit makes the agent root inside the account's own user namespace and nowhere else: build containers then run as
# their own root, as the Jenkinsfiles expect, and the agent can delete the files they leave behind.
cat > /home/ci-build/.config/systemd/user/jenkins-agent.service <<U
[Unit]
Description=Jenkins build agent
Requires=docker.service
After=docker.service
[Service]
Environment=DOCKER_HOST=unix:///run/user/$UB/docker.sock
WorkingDirectory=$A
ExecStart=/usr/bin/rootlesskit --net=host /usr/bin/java -Xmx512m -jar $A/agent.jar -url http://127.0.0.1:8080/ -name build -secret @$A/secret -webSocket -workDir $A
Restart=always
RestartSec=10
[Install]
WantedBy=default.target
U
printf '[Unit]\nDescription=Remove unused build images\n[Service]\nType=oneshot\nEnvironment=DOCKER_HOST=unix:///run/user/%s/docker.sock\nExecStart=/usr/bin/docker system prune -af --filter until=72h\n' $UB > /home/ci-build/.config/systemd/user/docker-prune.service
printf '[Unit]\nDescription=Remove unused build images daily\n[Timer]\nOnCalendar=*-*-* 04:20\n[Install]\nWantedBy=timers.target\n' > /home/ci-build/.config/systemd/user/docker-prune.timer
chown -R ci-build:ci-build /home/ci-build/.config
as ci-build systemctl --user daemon-reload
as ci-build systemctl --user enable docker-prune.timer jenkins-agent.service >/dev/null 2>&1
as ci-build systemctl --user restart docker-prune.timer jenkins-agent.service

for _ in $(seq 30); do jenkins 'computer/build/api/json?tree=offline' 2>/dev/null | grep -q '"offline":false' && break; sleep 2; done
exec ./check.sh
