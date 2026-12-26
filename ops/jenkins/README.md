# Vitruvyan CI: a clean, isolated Jenkins

Installs Jenkins on an Ubuntu 22.04 or 24.04 server, from scratch, with the same commands on every machine. Written after
the old build server was broken into in November 2026. Nothing from that server is reused.

```
./install.sh                          # everything except GitHub access
./install.sh --github-key FILE.pem    # adds the GitHub App key, deletes FILE.pem, creates the jobs
./install.sh --orbis-token            # asks for the read-only token that Mercator's builds need
./check.sh                            # read-only, prints no secret
```

Run it from a fixed commit of this repository, never from a branch name. Settings (`CI_REPOS`, `CI_EXECUTORS`, `CI_RESERVED`,
`CI_BUILD_CPUS`, `CI_BUILD_MEM`, `CI_PORT`) are described at the top of `install.sh` and saved in `/etc/vitruvyan-ci.env`.

## How it is built

| Account | Runs | Holds |
|---|---|---|
| `ci-controller` | Jenkins, which schedules builds and runs none | the GitHub App key, the Orbis token, the admin password |
| `ci-build` | the agent and every build | nothing worth stealing |

- Each account has its own **rootless Docker**. A Docker that the machine already has is not used, changed or restarted.
- **Build containers have no Docker socket.** On the old server they did, which made any build equal to root.
- **Network rules** (`ci-isolation.nft.in`) let both accounts reach only the public internet on ports 53, 80 and 443.
  They cannot reach the machine itself, the other containers on it or private networks.
- **CPU and memory limits** apply to all builds together. Where another Docker runs, builds get half of the CPUs and a third
  of the memory unless told otherwise.
- **The rules come first.** If the network rules cannot be loaded, neither Jenkins nor the builds start.
- **One place is kept free of Mercator** (`CI_RESERVED`): its runs last over two hours and would hold up everything else.
- **No public port.** Jenkins listens on 127.0.0.1 and asks GitHub for news every two minutes, so it needs no webhook and
  no domain name. Open it through SSH: `ssh -L 8080:127.0.0.1:8080 USER@SERVER`, then http://localhost:8080. The user is
  `admin`; the password is in `/opt/vitruvyan-ci/controller/secrets/admin-password`.
- **Pull requests from forks are never built.** Only `main` and pull requests opened from the repository itself are.

## Limits to know

- Whoever can push a branch can change its Jenkinsfile, and so run commands as `ci-build` outside a container. They reach
  the other builds and a one-hour, read-only token for that repository. They do not reach root or the App key.
  Assume that such a build then owns the `ci-build` account: `install.sh` never writes as root inside its home.
- `ci-build` can read what the machine leaves readable to everyone. Before installing next to another product, close its
  folders (`chmod o-rx`).
- Isolation is by account, not by machine: a flaw in the Linux kernel would cross it. Keep automatic updates on.
- Disk space is not limited. Leftovers are removed every night, but a bad build can fill the disk. Before installing next to
  another product, give `/home/ci-build` its own volume or a quota.
- Plugins are the current versions at the time of the install. Run `install.sh` again to update them, at least monthly.
  It first stops Jenkins from starting builds, and gives up if some are running or waiting, unless `CI_FORCE=1` is given.

## Repositories

- `terraveler`: works as it is.
- `mercator`: `CI_REPOS="terraveler mercator" ./install.sh --orbis-token`. The token is a fine-grained one, read-only on the
  contents of `vitruvyan/orbis` alone. Only Mercator's job can use it, and any branch of Mercator can read it.
- `orbis`: two stages start a container from inside a container, which needs the Docker socket. Its Jenkinsfile has to
  change before it can be built here. It also reads `vitruvyan/motus`, which the per-repository token does not allow.

## Removing it

`loginctl disable-linger` and `userdel -r` for the two accounts, then delete `/opt/vitruvyan-ci`, `/etc/vitruvyan-ci.*`,
`/etc/systemd/user/vitruvyan-ci-*`, `/etc/apt/apt.conf.d/52vitruvyan-ci` and, in `/etc/systemd/system`,
`vitruvyan-ci-isolation.service` and the two accounts' `user@UID.service.d` and `user-UID.slice.d` folders.
