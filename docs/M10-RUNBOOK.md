# M10 runbook: Ship goes to production

Aryan runs every command over SSH and pastes the output back; Claude checks
it before the next step. `docs/INFRA.md` explains why things are set up the
way they are. This file is the order to do them in, with the exact commands.

**Ground rules**

- Steps run in order. Don't start a step until the one before it is checked.
- Each step ends with **Paste back**. Never paste a secret. No command here
  prints one: secret checks print the variable's name and its length only. If
  something does print a token anyway, leave that line out of what you paste.
- **Portfolio check.** `pcheck` (step 0) must print `HTTP 200` after every
  step marked **risky**. If it doesn't, run that step's rollback first and
  ask questions after.
- Two steps restart Caddy (step 9) or touch Docker's firewall (steps 3–4).
  For those, keep a second SSH window open running the **watch loop** from
  step 0, so a dip shows up second by second.
- Nothing here changes `portfolio.service`, the portfolio's code, its Node, or
  its Caddy blocks. Nothing restarts the portfolio.
- Already done, not repeated here: Lightsail snapshot `pre-ship-2026-12-13`,
  Cloudflare token `caddy-ship-wildcard`, the GitHub fine-grained token, the
  production OAuth app "Ship", and the Search Console Domain property.

**Where each secret goes** (all from the password manager, typed on the
server with `nano`, never pasted into chat):

| Secret | File | Variable | Owner, mode | Step |
|---|---|---|---|---|
| Cloudflare token `caddy-ship-wildcard` | `/etc/caddy/cloudflare.env` | `CF_API_TOKEN` | `root:root`, `600` | 9 |
| GitHub fine-grained token | `/srv/ship/api/.env` | `GITHUB_TOKEN` | `ship:ship`, `600` | 11 |
| OAuth app "Ship" client ID | `/srv/ship/api/.env` | `GITHUB_CLIENT_ID` | `ship:ship`, `600` | 11 |
| OAuth app "Ship" client secret | `/srv/ship/api/.env` | `GITHUB_CLIENT_SECRET` | `ship:ship`, `600` | 11 |
| `IP_HASH_SECRET`, `SESSION_SECRET`, `ADMIN_TOKEN` | `/srv/ship/api/.env` | same names | `ship:ship`, `600` | 11 (generated on the server, never typed or shown) |

**Last resort for anything:** Lightsail → `portfolio` → Snapshots →
`pre-ship-2026-12-13` → Create new instance, then move static IP
3.25.24.180 to it. That's a new instance with a few minutes of downtime. Use
it only if a step's own rollback fails.

---

## 0. Session setup (every new SSH session)

```bash
ssh aryan@3.25.24.180
cd /tmp    # /home/aryan is 750; commands run as `ship` must not start there

pcheck() { curl -sS -o /dev/null -I -w 'HTTP %{http_code} in %{time_total}s\n' https://aryansrivastava.dev; }
lat() { for i in $(seq "$1"); do curl -o /dev/null -s -w '%{time_total}\n' https://aryansrivastava.dev; sleep 1; done | sort -n | awk '{a[NR]=$1} END{p=int(NR*0.95+0.999); printf "n=%d median=%ss p95=%ss max=%ss\n", NR, a[int((NR+1)/2)], a[p], a[NR]}'; }
memavail() { awk '/MemAvailable/{printf "MemAvailable %d MB\n", $2/1024}' /proc/meminfo; }
IMG=node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
probe() { sudo docker run --rm --pull never "$IMG" node -e "fetch(process.argv[1],{signal:AbortSignal.timeout(5000)}).then(r=>console.log('REACHABLE',r.status)).catch(e=>console.log('blocked',e.cause?.code??e.name))" "$1"; }

pcheck
```

Expect `HTTP 200 in 0.0…s`.

**Watch loop** (second SSH window, for the risky steps; Ctrl-C to stop):

```bash
pcheck() { curl -sS -o /dev/null -I -m 5 -w 'HTTP %{http_code} in %{time_total}s\n' https://aryansrivastava.dev; }
while :; do printf '%s ' "$(date +%T)"; pcheck; sleep 1; done
```

Optional, from your Windows machine, to check from outside AWS:
`curl.exe -sI https://aryansrivastava.dev` → `HTTP/1.1 200 OK` or `HTTP/2 200`.

---

## 1. Pre-flight (read-only)

Nothing changes in this step.

```bash
lsb_release -ds; uname -m; nproc
node -v; command -v node; git --version; command -v choom
systemctl cat portfolio | grep -E '^(ExecStart|User|WorkingDirectory|Environment|OOMScoreAdjust)'
ls /etc/systemd/system/portfolio.service.d /etc/systemd/system/caddy.service.d 2>&1
systemctl is-active portfolio caddy
caddy version; command -v caddy; apt-mark showhold
caddy list-modules | grep -i -E 'dns|cloudflare' || echo "no dns modules"
cat /etc/caddy/Caddyfile
free -m; swapon --show; memavail
df -h /; df -i / | tail -1
sudo ufw status verbose
sudo ss -tlnp | grep -E ':(80|443|3000|3001)\b'
ip -6 addr show scope global | grep inet6 || echo "no global IPv6"
docker -v 2>&1; id ship 2>&1; getent group 10001 || echo "gid 10001 free"; getent passwd 10001 || echo "uid 10001 free"
ls -la /srv
sudo grep -v '^#' /etc/fstab
lat 60
```

Expect:

| Check | Pass |
|---|---|
| OS, arch | Ubuntu 24.04, `x86_64`, 2 CPUs |
| `node -v` | anything (that's the portfolio's Node; Ship brings its own in step 7) |
| portfolio unit | `User=aryan`, runs from `/home/aryan/portfolio` |
| drop-in folders | "No such file or directory" for both (if one exists, paste its files; steps 2 and 9 add files there) |
| `systemctl is-active` | `active` twice |
| `caddy version` | `v2.x.y …`. Any version: step 9 replaces the binary with the latest (2.11.9 today) anyway, after checking the current Caddyfile on it. It must be ≥ 2.10 by the end, for `request_body` |
| DNS modules | none |
| Caddyfile | only the `aryansrivastava.dev` and `www` blocks (paste it; redact anything that looks like a password or token) |
| memory | `Swap` 2 GB on `/swapfile`; note `MemAvailable` |
| disk | at least 10 GB free on `/` (Docker, Ship's Node, a release and the 4 GB build image need about 7 GB) |
| ufw | `Status: active`, `Default: deny (incoming)`, allow 22, 80, 443 only |
| ports | Caddy on 80 and 443, portfolio on 3000, **nothing on 3001** |
| IPv6 | the `2406:da1c:…:782c` address, or none (both fine; the Cloudflare token allows it) |
| Docker, `ship`, 10001 | not installed, no such user, uid and gid 10001 free |
| `/srv` | empty or missing |
| fstab | root and swap lines only |
| `lat 60` | baseline: note p95 (should be well under 1 s) |

**Paste back:** the whole output.
**Stop if:** anything differs from section 1 of INFRA.md, something listens
on 3001, uid/gid 10001 is taken, or there's under 10 GB free.
**Rollback:** none (read-only).

---

## 2. Protect the portfolio from the OOM killer, without restarting it

INFRA 3 changed: instead of restarting the portfolio, the score is set on
its running processes now, and a drop-in makes it stick for its next start.
No downtime.

```bash
cat /sys/fs/cgroup/system.slice/portfolio.service/cgroup.procs
for p in $(cat /sys/fs/cgroup/system.slice/portfolio.service/cgroup.procs); do sudo choom -p "$p" -n -500; done

sudo mkdir -p /etc/systemd/system/portfolio.service.d
sudo tee /etc/systemd/system/portfolio.service.d/oom.conf > /dev/null <<'EOF'
[Service]
OOMScoreAdjust=-500
EOF
sudo systemctl daemon-reload

for p in $(cat /sys/fs/cgroup/system.slice/portfolio.service/cgroup.procs); do echo "$p $(cat /proc/$p/oom_score_adj)"; done
systemctl show portfolio -p OOMScoreAdjust
systemctl is-active portfolio; pcheck
```

Expect: one `…OOM score adjust value changed from 0 to -500` line per PID;
every PID then shows `-500`; `OOMScoreAdjust=-500`; `active`; `HTTP 200`.
`daemon-reload` only re-reads unit files; it doesn't restart anything.

**Paste back:** the output.
**Rollback:**
```bash
sudo rm /etc/systemd/system/portfolio.service.d/oom.conf
sudo rmdir /etc/systemd/system/portfolio.service.d 2>/dev/null
sudo systemctl daemon-reload
for p in $(cat /sys/fs/cgroup/system.slice/portfolio.service/cgroup.procs); do sudo choom -p "$p" -n 0; done
```

---

## 3. Install Docker (risky: changes iptables)

Run the watch loop in the second window.

```bash
memavail
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io
pcheck

sudo tee /etc/docker/daemon.json > /dev/null <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "2" }
}
EOF
sudo systemctl restart docker
systemctl is-active docker
sudo docker pull "$IMG"
sudo docker images --digests | grep 115c0283
sudo ufw status verbose | head -5
memavail; df -h / | tail -1
pcheck
```

Expect: install finishes without errors (if apt waits on a lock, that's
unattended-upgrades; let it finish); `active`; the pull ends with
`Status: Downloaded newer image for node@sha256:115c0283…`; one image line
with that digest and tag `<none>`; ufw unchanged; `MemAvailable` about
60–100 MB lower than before (dockerd + containerd); `HTTP 200` both times and
no non-200 line in the watch loop.

**Paste back:** the last 15 lines of the install, then everything from
`pcheck` on.
**Rollback:**
```bash
sudo systemctl disable --now docker.socket docker containerd
sudo apt-get purge -y docker-ce docker-ce-cli containerd.io
sudo rm -rf /var/lib/docker /var/lib/containerd /etc/docker /etc/apt/sources.list.d/docker.list /etc/apt/keyrings/docker.asc
sudo reboot   # clears Docker's iptables chains; the portfolio and Caddy come back on boot. Only if pcheck fails after the purge
```

---

## 4. Block containers from the metadata address, and check the bridge (risky)

First a **positive control**: without the rule, a container should reach
the metadata address. Otherwise the test after the rule proves nothing.

```bash
probe http://169.254.169.254/latest/meta-data/
```

Expect `REACHABLE 200` or `REACHABLE 401`. (If it already says `blocked`,
note it and carry on: the rule still goes in.)

```bash
sudo tee /etc/systemd/system/docker-block-metadata.service > /dev/null <<'EOF'
[Unit]
Description=Block containers from the cloud metadata address
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/iptables -I DOCKER-USER -d 169.254.169.254 -j DROP
ExecStop=/usr/sbin/iptables -D DOCKER-USER -d 169.254.169.254 -j DROP

[Install]
WantedBy=docker.service
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now docker-block-metadata
sudo iptables -L DOCKER-USER -n | grep 169.254.169.254

probe http://169.254.169.254/latest/meta-data/
probe http://172.17.0.1:3000

# The rule must come back after Docker restarts
sudo systemctl restart docker
sudo iptables -L DOCKER-USER -n | grep -c 169.254.169.254
probe http://169.254.169.254/latest/meta-data/
pcheck
```

Expect:
- `DROP  all  --  0.0.0.0/0  169.254.169.254`
- metadata → `blocked TimeoutError`
- `172.17.0.1:3000` → `blocked TimeoutError` (ufw drops the bridge's traffic
  to the portfolio). **`REACHABLE` here means stop:** a build could call the
  portfolio. Don't go further until it's fixed.
- after the Docker restart: `1` (exactly one rule, not two), metadata still
  `blocked`
- `HTTP 200`

**Paste back:** the output.
**Rollback:**
```bash
sudo systemctl disable --now docker-block-metadata
sudo rm /etc/systemd/system/docker-block-metadata.service
sudo systemctl daemon-reload
```

---

## 5. The `ship` user, folders and the build filesystem

INFRA 5, with two changes: a `releases` folder for the API's code (step 8),
and `nofail` on the loop mount, so a failed mount can never stop the server
booting.

```bash
sudo useradd --system --create-home --home-dir /srv/ship --shell /usr/sbin/nologin ship
sudo usermod -aG docker ship
sudo mkdir -p /srv/ship/app/web /srv/ship/app/departed /srv/ship/api/releases /srv/ship/data /srv/ship/builds /srv/ship/sites
sudo chown -R ship:ship /srv/ship
sudo chown ship:caddy /srv/ship/sites /srv/ship/app /srv/ship/app/web /srv/ship/app/departed
sudo chmod 711 /srv/ship
sudo chmod 750 /srv/ship/api /srv/ship/data /srv/ship/builds
sudo chmod 2750 /srv/ship/sites /srv/ship/app /srv/ship/app/web /srv/ship/app/departed

sudo groupadd --system --gid 10001 shipbuild
sudo useradd --system --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin shipbuild
id ship; id shipbuild

sudo fallocate -l 4G /srv/ship/builds.img
sudo mkfs.ext4 -q /srv/ship/builds.img
sudo chmod 600 /srv/ship/builds.img   # the raw image holds build sources; root only
sudo cp /etc/fstab /etc/fstab.bak-ship
echo '/srv/ship/builds.img /srv/ship/builds ext4 loop,nodev,nosuid,nofail 0 2' | sudo tee -a /etc/fstab
sudo findmnt --verify
sudo mount /srv/ship/builds
sudo chown ship:ship /srv/ship/builds
sudo chmod 750 /srv/ship/builds
df -h /srv/ship/builds
sudo ls -la /srv/ship /srv/ship/app
pcheck
```

Expect: `id ship` shows `groups=…(ship),…(docker)`; `uid=10001(shipbuild)
gid=10001(shipbuild)`; `findmnt --verify` ends `0 parse errors, 0 errors`
(warnings about the loop file are fine); `df` shows about `3.9G`; `app`,
`sites` and their subfolders are group `caddy` with `drwxr-s---`; `HTTP 200`.

**Paste back:** the output.
**Stop if:** `findmnt --verify` reports an error. Restore the fstab backup
before anything else.
**Rollback:**
```bash
sudo umount /srv/ship/builds
sudo cp /etc/fstab.bak-ship /etc/fstab
sudo userdel shipbuild; sudo groupdel shipbuild 2>/dev/null
sudo userdel ship
sudo rm -rf /srv/ship
```

---

## 6. Free memory and disk, mid-way

```bash
free -m; memavail; df -h / | tail -1
```

**Paste back:** the output. (Docker idle is now in the numbers; step 14
compares against this.)

---

## 7. Ship's own Node 24

The API needs Node 24 (`engines`, `import.meta.main`). It gets its own copy
in `/opt/ship-node`, so the portfolio's `node` is never touched, whatever
version it is. Pinned version and checksum from nodejs.org (2026-12-13):

```bash
cd /tmp
curl -fsSLO https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz
curl -fsSLO https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
grep ' node-v24.24.0-linux-x64.tar.xz$' SHASUMS256.txt
grep ' node-v24.24.0-linux-x64.tar.xz$' SHASUMS256.txt | sha256sum -c
echo "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17  node-v24.24.0-linux-x64.tar.xz" | sha256sum -c
sudo mkdir -p /opt/ship-node
sudo tar -xJf node-v24.24.0-linux-x64.tar.xz -C /opt/ship-node --strip-components=1 --no-same-owner
rm node-v24.24.0-linux-x64.tar.xz SHASUMS256.txt
/opt/ship-node/bin/node -v
PATH=/opt/ship-node/bin:$PATH npm -v
node -v; command -v node
```

Expect: the line from nodejs.org's `SHASUMS256.txt` starting
`e18f625c…dde17` (the pinned value), then `node-v24.24.0-linux-x64.tar.xz:
OK` twice (against nodejs.org's list, then against the pinned value);
`v24.24.0`; an npm version
(11.x); then the **same** `node -v` and path as in step 1 (the portfolio's
Node, unchanged).

**Paste back:** the output.
**Stop if:** either check doesn't say `OK`, or the `SHASUMS256.txt` line
holds a different hash from the pinned one.
**Rollback:** `sudo rm -rf /opt/ship-node`

---

## 8. Build Ship from a clean checkout

Builds run as `ship`, inside a throwaway systemd unit capped at 450 MB of
RAM (more spills to swap), 1.5 CPUs and low IO priority, so the portfolio
keeps its share. Each release is a fresh clone in
`/srv/ship/api/releases/<commit>`; `current` points at the live one.

```bash
SHA=$(git ls-remote https://github.com/AwwwRyan/Ship.git refs/heads/main | cut -f1); echo "$SHA"
REL=/srv/ship/api/releases/${SHA:0:12}
asship() { sudo systemd-run --quiet --wait --pipe --collect --unit=ship-release --uid=ship --gid=ship \
  -p WorkingDirectory="$REL" -p MemoryMax=450M -p MemorySwapMax=1G -p CPUQuota=150% -p Nice=10 -p IOWeight=10 \
  -E HOME=/srv/ship -E PATH=/opt/ship-node/bin:/usr/bin:/bin -E CI=1 "$@"; }

sudo -u ship git clone --quiet https://github.com/AwwwRyan/Ship.git "$REL"
sudo -u ship git -C "$REL" checkout --quiet --detach "$SHA"
sudo -u ship git -C "$REL" log -1 --oneline

memavail
asship /opt/ship-node/bin/npm ci --ignore-scripts --no-audit --no-fund
pcheck
asship /opt/ship-node/bin/npm run build
pcheck; memavail
```

Expect: the SHA is the commit you mean to deploy (paste it; I'll check it
against the repo); the log line matches; `npm ci` ends `added N packages in
…`; the build prints Vite's `✓ built in …` (the `tsc -b` part prints
nothing); `HTTP 200` both times. Expect a few minutes on this box.

`npm` is called by its full path because `systemd-run` looks the command up
on its own search path, not the `PATH` given with `-E` (on the first run it
found the system npm, which tried to compile `better-sqlite3`).
`--ignore-scripts`: no package in the lockfile needs an install script
(`better-sqlite3` 13 ships `prebuilds/linux-x64.node`; `fsevents` is macOS
only), so nothing is compiled and the server needs no build tools. The
`sqlite ok` check below confirms the prebuilt binary loads.

Check the output, then point `current` at it:

```bash
sudo -u ship ls -l "$REL/apps/api/dist/server.js" "$REL/apps/web/dist/index.html" "$REL/apps/web/dist/badge.js" "$REL/apps/departed/index.html"
sudo -u ship find "$REL/apps/api/dist" "$REL/packages/shared/dist" -name '*.test.*' -o -path '*/test/*' | wc -l
sudo -u ship env -C "$REL/apps/api" /opt/ship-node/bin/node -e "new (require('better-sqlite3'))(':memory:'); console.log('sqlite ok')"
sudo -u ship ln -sfn "releases/${SHA:0:12}" /srv/ship/api/current
sudo -u ship ls -l /srv/ship/api/current

sudo -u ship find /srv/ship/app/web /srv/ship/app/departed -mindepth 1 -delete
sudo -u ship cp -r "$REL/apps/web/dist/." /srv/ship/app/web/
sudo -u ship cp -r "$REL/apps/departed/." /srv/ship/app/departed/
sudo -u caddy test -r /srv/ship/app/web/index.html && sudo -u caddy test -r /srv/ship/app/departed/_departed/saira-stencil-one-latin-400-normal.woff2 && echo "caddy can read"
sudo du -sh "$REL"; df -h / | tail -1
```

Expect: four files listed; `0` test files; `sqlite ok`; `current ->
releases/<sha12>`; `caddy can read`; the release is a few hundred MB.

**Paste back:** the output (skip npm's per-package warnings if there are
many; keep the last lines and any `ERR!`).
**Rollback:** nothing is running yet.
`sudo systemctl stop ship-release` stops a build in progress;
`sudo rm -rf "$REL" /srv/ship/api/current` removes it.

---

## 9. Caddy: Cloudflare plugin, token, restart (risky: 1–3 s portfolio blip)

`caddy add-package` downloads a new binary with the plugin **and the latest
Caddy version** (an upgrade too). It only swaps the file on disk; the
running Caddy keeps serving until the restart at the end.

**9a. New binary, checked against today's Caddyfile before it runs:**

```bash
sudo cp -a "$(command -v caddy)" /usr/bin/caddy.pre-ship
sudo caddy add-package github.com/caddy-dns/cloudflare
caddy version
caddy list-modules | grep dns.providers.cloudflare
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo apt-mark hold caddy
pcheck
```

Expect: `v2.11.x` (2.10 or later); `dns.providers.cloudflare`; `Valid
configuration`; `caddy set on hold.`; `HTTP 200`.
**Stop if** validate fails. Rollback 9a below; the old Caddy never stopped.

**9b. The token** (from the password manager):

```bash
sudo install -m 600 -o root -g root /dev/null /etc/caddy/cloudflare.env
sudo nano /etc/caddy/cloudflare.env
```

Type one line, `CF_API_TOKEN=` followed by the `caddy-ship-wildcard` token,
no quotes, no spaces. Save (Ctrl-O, Enter, Ctrl-X). Then check it without
printing it, from this server's IPv4 and IPv6 (the token is IP-filtered to
both):

```bash
sudo stat -c '%U:%G %a' /etc/caddy/cloudflare.env
sudo awk -F= '{print $1, length($2), "chars"}' /etc/caddy/cloudflare.env
sudo bash -c 'set -a; . /etc/caddy/cloudflare.env; for f in -4 -6; do printf "%s " "$f"; curl -s "$f" -m 10 -H @<(printf "Authorization: Bearer %s\n" "$CF_API_TOKEN") https://api.cloudflare.com/client/v4/user/tokens/verify | grep -o "\"status\":\"[a-z]*\"" || echo "no answer"; done'
```

Expect: `root:root 600`; `CF_API_TOKEN 40 chars` (or more; exactly one
line); `-4 "status":"active"` and `-6 "status":"active"` (or `-6 no answer`
if step 1 showed no IPv6). A missing `active` on `-4` means a wrong token or
IP filter. Fix that in Cloudflare before the restart.

**9c. Environment and OOM priority, then the restart.** Watch loop running
in the second window.

```bash
sudo mkdir -p /etc/systemd/system/caddy.service.d
sudo tee /etc/systemd/system/caddy.service.d/override.conf > /dev/null <<'EOF'
[Service]
EnvironmentFile=/etc/caddy/cloudflare.env
OOMScoreAdjust=-500
EOF
sudo systemctl daemon-reload
sudo systemctl restart caddy
systemctl is-active caddy
pcheck
CPID=$(systemctl show -p MainPID --value caddy)
sudo cat /proc/$CPID/environ | tr '\0' '\n' | grep -c '^CF_API_TOKEN='
cat /proc/$CPID/oom_score_adj
sudo journalctl -u caddy --since "2 min ago" --no-pager | grep -i -E 'error|panic' || echo "no errors"
```

Expect: `active`; `HTTP 200`; `1`; `-500`; `no errors`. In the watch loop,
at most one or two seconds of failed or slow lines around the restart.

**Paste back:** the output of 9a, 9b and 9c, and the watch loop lines around
the restart.
**Rollback** (9c, then 9a):
```bash
sudo rm /etc/systemd/system/caddy.service.d/override.conf
sudo systemctl daemon-reload
sudo apt-mark unhold caddy
sudo cp -a /usr/bin/caddy.pre-ship "$(command -v caddy)"
sudo systemctl restart caddy; pcheck
```

---

## 10. Caddyfile: Ship's two blocks (risky)

Back up, append (the portfolio's blocks stay byte-for-byte), check, reload.
A reload that fails leaves the running config as it was. Same blocks as
INFRA 7, with `127.0.0.1:3001` instead of `localhost:3001`, since the API
trusts `X-Forwarded-For` only from `127.0.0.1`.

```bash
sudo cp -a /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-pre-ship
sudo tee -a /etc/caddy/Caddyfile > /dev/null <<'EOF'

ship.aryansrivastava.dev {
    header Content-Security-Policy "frame-ancestors 'none'"
    header X-Content-Type-Options nosniff
    @upload path /api/deployments/upload
    request_body @upload {
        max_size 11MB
    }
    handle /api/* {
        reverse_proxy 127.0.0.1:3001 {
            flush_interval -1
        }
    }
    handle {
        encode zstd gzip
        root * /srv/ship/app/web
        try_files {path} /index.html
        file_server
    }
}

*.ship.aryansrivastava.dev {
    tls {
        dns cloudflare {env.CF_API_TOKEN}
    }
    header X-Robots-Tag "noindex, nofollow"
    header Content-Security-Policy "sandbox allow-scripts allow-popups"
    header Access-Control-Allow-Origin "*"
    header X-Content-Type-Options nosniff
    root * /srv/ship/sites/{http.request.host.labels.3}
    try_files {path} {path}/ /index.html
    file_server
    handle_errors 404 {
        header X-Robots-Tag "noindex, nofollow"
        header Content-Security-Policy "sandbox allow-scripts allow-popups"
        header Access-Control-Allow-Origin "*"
        header X-Content-Type-Options nosniff
        root * /srv/ship/app/departed
        @asset path /_departed/*
        handle @asset {
            file_server {
                status 200
            }
        }
        handle {
            rewrite * /index.html
            file_server
        }
    }
}
EOF
sudo diff /etc/caddy/Caddyfile.bak-pre-ship /etc/caddy/Caddyfile | head -3
caddy adapt --config /etc/caddy/Caddyfile > /dev/null && echo "Caddyfile OK"
sudo systemctl reload caddy && echo "reloaded"
pcheck
```

Expect: the diff starts with `…a…` lines only (additions, no `<` lines);
`Caddyfile OK`; `reloaded`; `HTTP 200`.

Certificates (DNS challenge for the wildcard takes 1–2 minutes):

```bash
sleep 120
sudo journalctl -u caddy --since "5 min ago" --no-pager | grep -E 'certificate obtained successfully|could not get certificate|error' | cut -c1-300
curl -sI https://ship.aryansrivastava.dev | head -1
curl -sI https://gone-zzzz.ship.aryansrivastava.dev | head -1
curl -sI https://gone-zzzz.ship.aryansrivastava.dev/_departed/saira-stencil-one-latin-400-normal.woff2 | head -1
curl -sI https://gone-zzzz.ship.aryansrivastava.dev | grep -i -E 'content-security|access-control|x-robots|nosniff'
curl -s -o /dev/null -w '%{http_code}\n' https://ship.aryansrivastava.dev/api/status
pcheck
```

Expect: `certificate obtained successfully` for `ship.aryansrivastava.dev`
and for `*.ship.aryansrivastava.dev`; then `HTTP/2 200` (the app's
`index.html`), `HTTP/2 404` (departed page), `HTTP/2 200` (font), the four
site headers, `502` (the API isn't running yet: expected), `HTTP 200`.

**Paste back:** the output.
**Rollback:**
```bash
sudo cp -a /etc/caddy/Caddyfile.bak-pre-ship /etc/caddy/Caddyfile
sudo systemctl reload caddy; pcheck
```

---

## 11. The API: `.env`, unit, start

**11a. `.env`.** Plain values first, then three random secrets written
straight into the file (never shown), then three empty GitHub lines you fill
in with `nano`.

```bash
sudo install -m 600 -o ship -g ship /dev/null /srv/ship/api/.env
sudo tee -a /srv/ship/api/.env > /dev/null <<'EOF'
NODE_ENV=production
HOST=127.0.0.1
PORT=3001
DATA_DIR=/srv/ship/data
SITES_DIR=/srv/ship/sites
BUILDS_DIR=/srv/ship/builds
BASE_DOMAIN=ship.aryansrivastava.dev
APP_ORIGIN=https://ship.aryansrivastava.dev
BUILD_UID=10001
BUILD_GID=10001
BUILD_MIN_AVAILABLE_MB=400
EOF
for v in IP_HASH_SECRET SESSION_SECRET ADMIN_TOKEN; do printf '%s=%s\n' "$v" "$(openssl rand -hex 32)" | sudo tee -a /srv/ship/api/.env > /dev/null; done
printf '%s=\n' GITHUB_TOKEN GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET | sudo tee -a /srv/ship/api/.env > /dev/null
sudo nano /srv/ship/api/.env
```

In `nano`, go to the last three lines and type each value right after its
`=` (no quotes, no spaces), from the password manager:
`GITHUB_TOKEN` = the fine-grained token (public repos, read-only),
`GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` = OAuth app "Ship". Don't touch
the other lines. Save and exit. Then:

```bash
sudo stat -c '%U:%G %a' /srv/ship/api/.env
sudo awk -F= '{ if ($1 ~ /SECRET|TOKEN/) print $1, length($2), "chars"; else print $0 }' /srv/ship/api/.env
```

Expect `ship:ship 600`, then the 11 plain lines as written, `GITHUB_CLIENT_ID=`
with its value (not a secret), and:
`IP_HASH_SECRET 64 chars`, `SESSION_SECRET 64 chars`, `ADMIN_TOKEN 64
chars`, `GITHUB_TOKEN` about 93 chars (`github_pat_…`), `GITHUB_CLIENT_SECRET
40 chars`. No other lines, and no `DEV_SERVE_SITES` or `EXPIRY_INTERVAL_MS`.
`ADMIN_TOKEN` lives only in this file; step 13's `admin` helper reads it
from there.

**11b. The unit** (INFRA 8, with Ship's Node and the release path):

```bash
sudo tee /etc/systemd/system/ship-api.service > /dev/null <<'EOF'
[Unit]
Description=Ship API
After=network.target docker.service
Requires=docker.service

[Service]
User=ship
Group=ship
WorkingDirectory=/srv/ship/api/current/apps/api
EnvironmentFile=/srv/ship/api/.env
ExecStart=/opt/ship-node/bin/node dist/server.js
Restart=always
UMask=0027
MemoryMax=200M
OOMScoreAdjust=200
NoNewPrivileges=true
LimitNOFILE=8192

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now ship-api
sleep 5
systemctl is-active ship-api
sudo journalctl -u ship-api -n 20 --no-pager
curl -s http://127.0.0.1:3001/api/status; echo
curl -s https://ship.aryansrivastava.dev/api/status; echo
cat /proc/$(systemctl show -p MainPID --value ship-api)/oom_score_adj
sudo ss -tlnp | grep 3001
probe http://172.17.0.1:3001
pcheck
```

Expect: `active`; the journal shows the server listening on
`127.0.0.1:3001` and no stack trace (if it says `Missing required env
vars` or `Secrets need 32+ characters`, fix `.env` and
`sudo systemctl restart ship-api`); both status calls give
`{"paused":false,"queueLength":0,"liveCount":0,"liveCap":25,"totalShipped":0,"serverNow":…}`;
`200`; only `127.0.0.1:3001`; `blocked ECONNREFUSED` or `blocked
TimeoutError` (never `REACHABLE`); `HTTP 200`.

**11c. Memory threshold before the first build (D19).** Everything is
running now: portfolio, Caddy, Docker (idle) and `ship-api`. Take the
lowest of three readings, 20 s apart:

```bash
LOW=$(for i in 1 2 3; do awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo; [ "$i" -lt 3 ] && sleep 20; done | sort -n | head -1)
echo "lowest MemAvailable: $LOW MB"
if [ "$LOW" -lt 450 ]; then T=$(( (LOW - 50) / 50 * 50 )); echo "set threshold to $T"; else T=400; echo "keep 400"; fi
```

If it says **keep 400**, nothing to do. If it says **set threshold to
`T`**, apply it the same way as 14c:

```bash
sudo sed -i "s/^BUILD_MIN_AVAILABLE_MB=.*/BUILD_MIN_AVAILABLE_MB=$T/" /srv/ship/api/.env
sudo grep '^BUILD_MIN_AVAILABLE_MB=' /srv/ship/api/.env
sudo systemctl restart ship-api; sleep 5; systemctl is-active ship-api
pcheck
```

Expect `BUILD_MIN_AVAILABLE_MB=<T>`, `active`, `HTTP 200`. Stop and paste
back if `T` comes out under 250: the build container would mostly run
from swap. Step 14a measures this again and confirms the value.

**Paste back:** the output of 11a–11c (the journal lines carry no secrets
or IPs).
**Rollback:**
```bash
sudo systemctl disable --now ship-api
sudo rm /etc/systemd/system/ship-api.service
sudo systemctl daemon-reload
```

---

## 12. First deploy: the demo repo, end to end

In a browser (phone or laptop, not on the server):

1. Open https://ship.aryansrivastava.dev. The landing loads with the demo
   repo filled in.
2. Click **Ship it**. The URL becomes `/d/<id>`. The build log must stream
   **line by line** (this checks `flush_interval -1`), not arrive all at once
   at the end.
3. It ends **LIVE** in under 2 minutes. Open the site: the demo page shows,
   with the badge counting down.
4. Click **Connect GitHub**, approve, and come back as **@AwwwRyan** with
   your repos in the picker. Sign out.

Then on the server (put the label from the page in `L`):

```bash
L=<label>
curl -sI https://$L.ship.aryansrivastava.dev | grep -i -E '^HTTP|content-security|access-control|x-robots|nosniff'
sudo ls -l /srv/ship/sites/
sudo ls -A /srv/ship/builds
pcheck
```

Expect: `HTTP/2 200` and the four site headers; one folder named `$L`,
group `caddy`; only `lost+found` in builds (the build folder was cleaned);
`HTTP 200`.

**Paste back:** the deployment id and label, how long the build took, what
the log looked like while streaming, and the server output.
**If it fails:** paste the failing step's log lines from `/d/<id>` and
`sudo journalctl -u ship-api -n 50 --no-pager`. Nothing here can affect the
portfolio; a stuck build ends at the 5-minute deadline.

---

## 13. Admin helper

The admin calls read `ADMIN_TOKEN` from `.env` each time; it never sits in
your shell history or the process list.

```bash
admin() { local m=$1 p=$2; curl -sS -X "$m" -H @<(printf 'Authorization: Bearer %s\n' "$(sudo awk -F= '$1=="ADMIN_TOKEN"{print $2}' /srv/ship/api/.env)") "https://ship.aryansrivastava.dev/api/admin/$p"; echo; }
admin GET deployments | head -c 400
```

Expect a JSON array holding the demo deployment. (`admin POST pause`,
`admin POST resume`, `admin DELETE deployments/<id>` are the others.)

**Paste back:** the first line.

---

## 14. Measurements

**14a. Idle.** Ship API up, Docker idle, no build running:

```bash
for i in 1 2 3; do memavail; sleep 20; done
free -m
cat /sys/fs/cgroup/system.slice/ship-api.service/memory.current
lat 60
```

**14b. During a CRA build.** The CRA fixture is in Ship's own (public)
repo. Start both recorders, then deploy:

```bash
( while :; do awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo; sleep 1; done ) > /tmp/memavail-cra.log & MEMPID=$!
lat 240 > /tmp/lat-cra.txt & LATPID=$!
```

Right away, in the browser: Repo URL tab → `github.com/AwwwRyan/Ship` →
**More options** → Root folder `fixtures/cra`, branch empty → **Ship it**.
(The label comes out as `site-<id>`: `ship` is a reserved name.) While
it's in the install step, on the server:

```bash
sudo docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}'
```

When the page says LIVE (`wait` returns once the 4-minute sample is done):

```bash
wait $LATPID; kill $MEMPID
cat /tmp/lat-cra.txt
sort -n /tmp/memavail-cra.log | head -1 | sed 's/^/min MemAvailable during build: /;s/$/ MB/'
wc -l < /tmp/memavail-cra.log
cat /sys/fs/cgroup/system.slice/ship-api.service/memory.peak
pcheck
```

**14c. The memory wait (D19, 3-minute cap).** Make the threshold
impossible, start a build, watch it wait then fail, put it back:

```bash
sudo sed -i 's/^BUILD_MIN_AVAILABLE_MB=.*/BUILD_MIN_AVAILABLE_MB=100000/' /srv/ship/api/.env
sudo systemctl restart ship-api; sleep 5; systemctl is-active ship-api
```

Browser: deploy the demo repo again. The label should read **Waiting for
memory**, and after about 3 minutes the build fails with the LOW_MEMORY
message. Note the time it took. Then:

```bash
sudo sed -i 's/^BUILD_MIN_AVAILABLE_MB=.*/BUILD_MIN_AVAILABLE_MB=400/' /srv/ship/api/.env
sudo grep '^BUILD_MIN_AVAILABLE_MB=' /srv/ship/api/.env
sudo systemctl restart ship-api; sleep 5; systemctl is-active ship-api
pcheck
```

(Use the value from 11c in place of `400` if 11c changed it, or the value
we settle on below.)

**Paste back:** all output from 14a–14c and the CRA build's duration.

How we read it (I'll do the maths from what you paste):

| Measurement | Pass |
|---|---|
| Portfolio p95 during the CRA build (`lat 240`) | under 1 s. If not: `--memory-swap 768m` in the code, redeploy (step 17), measure again |
| Idle `MemAvailable` vs `BUILD_MIN_AVAILABLE_MB` (D19) | idle at least 50 MB above the threshold set in 11c, or every build waits and then fails LOW_MEMORY. If not: threshold = idle − 50, rounded down to a multiple of 50, and repeat 14b |
| Lowest `MemAvailable` during the build | above about 100 MB (the kernel and portfolio kept room; swap took the rest) |
| `ship-api` `memory.peak` | under 160 MB (200 MB limit, 40 MB to spare) |
| Memory wait | "Waiting for memory" shown, LOW_MEMORY after about 3 minutes |
| Build container (`docker stats`) | under its 512 MiB |

If anything changes (threshold, swap), I write it into INFRA 11 and
DECISIONS, and you apply it with `sed` as in 14c or a redeploy.

---

## 15. Forced expiry → departed page

Use the demo deployment from step 12 (`ID` = the 4-character id, `L` = its
label). This sets its expiry to now; the expiry job (every 5 minutes) then
departs it through the normal path.

```bash
ID=<id>; L=<label>
sudo -u ship env -C /srv/ship/api/current/apps/api /opt/ship-node/bin/node -e "const db=new (require('better-sqlite3'))('/srv/ship/data/ship.db'); console.log('rows changed:', db.prepare('UPDATE deployments SET expires_at=? WHERE id=? AND live_at IS NOT NULL AND ended_at IS NULL').run(Date.now(), process.argv[1]).changes)" "$ID"
```

Expect `rows changed: 1`. Wait up to 5 minutes, then:

```bash
curl -sI https://$L.ship.aryansrivastava.dev | head -1
curl -s https://$L.ship.aryansrivastava.dev | grep -o '<title>[^<]*'
sudo ls /srv/ship/sites/
pcheck
```

Expect `HTTP/2 404`, the departed page's title, no `$L` folder, `HTTP 200`.
In the browser, the site shows the departed page and `/d/<id>` shows
**DEPARTED** with its log.

**Paste back:** the output.

---

## 16. Housekeeping

```bash
echo '17 3 * * * root /usr/bin/docker container prune -f > /dev/null 2>&1' | sudo tee /etc/cron.d/docker-prune > /dev/null
sudo chmod 644 /etc/cron.d/docker-prune
cat /etc/cron.d/docker-prune
```

Only stopped containers are pruned, never images (INFRA 10).
**Rollback:** `sudo rm /etc/cron.d/docker-prune`

---

## 17. Deploying a new version of Ship (later, and for the step 14 fixes)

Pause, then wait until no build is running (the pause stops new jobs only):

```bash
cd /tmp
# step 0 helpers, plus `admin` from step 13
admin POST pause
curl -s https://ship.aryansrivastava.dev/api/status; echo
sudo docker ps --filter name=ship-build- --format '{{.Names}}'
```

Expect `{"paused":true` and no `ship-build-…` container (if there is one,
wait a minute and look again). Then build and switch:

```bash
SHA=$(git ls-remote https://github.com/AwwwRyan/Ship.git refs/heads/main | cut -f1); REL=/srv/ship/api/releases/${SHA:0:12}
# asship() from step 8, then:
sudo -u ship git clone --quiet https://github.com/AwwwRyan/Ship.git "$REL"
sudo -u ship git -C "$REL" checkout --quiet --detach "$SHA"
asship /opt/ship-node/bin/npm ci --ignore-scripts --no-audit --no-fund
asship /opt/ship-node/bin/npm run build
PREV=$(sudo readlink /srv/ship/api/current); echo "previous: $PREV"
sudo -u ship ln -sfn "releases/${SHA:0:12}" /srv/ship/api/current
sudo -u ship find /srv/ship/app/web /srv/ship/app/departed -mindepth 1 -delete
sudo -u ship cp -r "$REL/apps/web/dist/." /srv/ship/app/web/
sudo -u ship cp -r "$REL/apps/departed/." /srv/ship/app/departed/
sudo systemctl restart ship-api; sleep 5; systemctl is-active ship-api
curl -s https://ship.aryansrivastava.dev/api/status; echo
admin POST resume
pcheck
```

If the build image digest changed in the code, `sudo docker pull <new image>`
first. Keep the previous release for rollback; delete older ones with
`sudo rm -rf /srv/ship/api/releases/<old>`.

**Rollback:** `sudo -u ship ln -sfn "$PREV" /srv/ship/api/current`, copy
that release's `apps/web/dist` and `apps/departed` back the same way,
`sudo systemctl restart ship-api`.

**Deploying the portfolio:** `admin POST pause` first, `admin POST resume`
after. `next build` and a container build at the same time won't fit.

---

## 18. Final checks

```bash
free -m; memavail; df -h / | tail -1; df -h /srv/ship/builds | tail -1
systemctl is-active portfolio caddy docker docker-block-metadata ship-api
curl -sI https://aryansrivastava.dev | head -1
curl -s https://ship.aryansrivastava.dev/api/status; echo
sudo iptables -L DOCKER-USER -n | grep 169.254.169.254
```

Expect five `active`, `HTTP/2 200`, the status JSON, the DROP rule.

**Paste back:** the output. Then I:
- record the step 14 numbers in INFRA 11 and DECISIONS;
- raise the global cap to 40 if memory and disk allow (Q8), as a code change
  you deploy with step 17;
- tick M10 in BUILD-PLAN once the done-when holds: the demo deploys end to
  end (12), the portfolio answered 200 throughout, and a forced expiry shows
  the departed page (15).

---

## 19. Monthly maintenance

Once a month, in a session with the step 0 helpers and `admin` (step 13).
Run `pcheck` after each part; the rollbacks are the same as in steps 9 and
17.

**Caddy** (held in apt; `caddy upgrade` keeps the Cloudflare plugin). The
restart is a 1–3 s blip, so run the watch loop:

```bash
sudo cp -a "$(command -v caddy)" /usr/bin/caddy.prev
caddy version
sudo caddy upgrade
caddy version
caddy list-modules | grep dns.providers.cloudflare
caddy adapt --config /etc/caddy/Caddyfile > /dev/null && echo "Caddyfile OK"
sudo systemctl restart caddy; systemctl is-active caddy
pcheck
```

Expect a newer (or the same) version, `dns.providers.cloudflare`,
`Caddyfile OK`, `active`, `HTTP 200`. Anything else:
`sudo cp -a /usr/bin/caddy.prev "$(command -v caddy)"; sudo systemctl restart caddy; pcheck`.

**Docker.** Upgrading restarts the daemon, which kills a running build, so
pause and wait first (as in step 17):

```bash
admin POST pause
sudo docker ps --filter name=ship-build- --format '{{.Names}}'   # wait until empty
sudo apt-get update && sudo apt-get install --only-upgrade docker-ce docker-ce-cli containerd.io
systemctl is-active docker docker-block-metadata ship-api
sudo iptables -L DOCKER-USER -n | grep -c 169.254.169.254
probe http://169.254.169.254/latest/meta-data/
admin POST resume
pcheck
```

Expect three `active`, `1`, `blocked TimeoutError`, `{"paused":false}`,
`HTTP 200`.

**Build image.** Never `docker pull` a newer `node` image by hand. A new
image means a new digest in the code (`apps/api`, INFRA 4, DECISIONS),
made locally and tested, then pulled by its digest and deployed with step 17.

**Reboot** (when the login banner says "System restart required", usually
after a kernel update). The portfolio is down for about a minute, so pick a
quiet time:

```bash
admin POST pause
sudo docker ps --filter name=ship-build- --format '{{.Names}}'   # wait until empty
sudo reboot
```

Reconnect after about a minute, paste the step 0 helpers and `admin` again,
then:

```bash
systemctl is-active portfolio caddy docker docker-block-metadata ship-api
findmnt -n -o SOURCE,TARGET /srv/ship/builds
for p in $(pgrep -f next-server) $(pgrep -x caddy); do printf '%s ' "$(cat /proc/$p/oom_score_adj)"; done; echo
sudo iptables -L DOCKER-USER -n | grep -c 169.254.169.254
probe http://169.254.169.254/latest/meta-data/
admin POST resume
pcheck
```

Expect five `active`, a `/dev/loop…  /srv/ship/builds` line, `-500` for
every process, `1`, `blocked TimeoutError`, `{"paused":false}`, `HTTP 200`.
If something is wrong:

- A service isn't `active`:
  `sudo systemctl start <name>; sudo journalctl -u <name> -b --no-pager | tail -30`.
- No builds mount (`nofail` let the boot carry on without it):
  `sudo mount /srv/ship/builds`, then `sudo systemctl restart ship-api`.
- SSH doesn't come back after 5 minutes: Lightsail → `portfolio` → Connect
  (browser SSH), or Reboot from the console.

**Once, a week after go-live:** if Ship has run cleanly for that week,
delete the Lightsail snapshot `pre-ship-2026-12-13` (Lightsail →
`portfolio` → Snapshots).

---

## Removing Ship completely (only if it has to go)

In this order: step 11 rollback (API), step 10 rollback (Caddyfile), step 9
rollback (Caddy binary and token; then also
`sudo rm /etc/caddy/cloudflare.env`), step 16, step 4, step 5, step 7, step 3
rollbacks. Step 2 can stay: it only protects the portfolio. Revoke the
Cloudflare and GitHub tokens afterwards.
