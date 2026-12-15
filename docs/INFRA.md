# Ship: production infrastructure

**Do this last (Milestone 10).** Aryan runs every command; Claude prepares
and checks them. Nothing here may change the portfolio's service or its
Caddy blocks. The exact order, expected output, portfolio checks and
rollbacks are in `docs/M10-RUNBOOK.md`; this file says what is set up and
why.

## 1. What already exists (as of 2026-12-08)

| Item | State |
|---|---|
| Server | AWS Lightsail `portfolio`, Sydney, Ubuntu 24.04, US$7 plan: 1 GB RAM, 2 vCPU, 40 GB SSD |
| Static IP | 3.25.24.180 (attached) |
| Firewall | Lightsail + ufw: 22, 80, 443 |
| Swap | 2 GB `/swapfile` |
| Portfolio | Next.js, systemd `portfolio`, port 3000, user `aryan`, code in `/home/aryan/portfolio` |
| Caddy | from apt; `/etc/caddy/Caddyfile` has `aryansrivastava.dev` (→ :3000) and `www` (redirect) |
| DNS (Cloudflare) | `ship` A 3.25.24.180 and `*.ship` A 3.25.24.180, both **DNS only (grey cloud)**. Done. Keep them grey. |
| Not installed | Docker, the Caddy Cloudflare DNS plugin, anything Ship |
| Billing | AWS free plan credit ends **2027-06-06**: upgrade the plan before then or the server stops |

SSH: `ssh aryan@3.25.24.180` (key-only). Browser fallback: Lightsail
"Connect using SSH" as `ubuntu`.

## 2. Before starting

1. Lightsail → instance `portfolio` → Snapshots → create `pre-ship-<date>`.
   Wait until it's available.
2. Check the current state matches section 1:
   ```bash
   node -v; docker -v 2>&1; caddy version; caddy list-modules | grep -i dns; free -h; df -h /; sudo ufw status; cat /etc/caddy/Caddyfile; systemctl is-active portfolio caddy; sudo ss -tlnp | grep -E ':80|:443|:3000|:3001'
   ```
   Anything different: stop and update this doc first.
   `caddy version` must be **2.10 or later**: the upload limit in section 7
   uses `request_body`, which older versions reject. If it is older,
   upgrade Caddy (and re-check the portfolio) before going further.
3. Create a Cloudflare API token: My Profile → API Tokens → Create Token →
   "Edit zone DNS" template → Zone: `aryansrivastava.dev` only. Keep it in a
   password manager.
4. Google Search Console: confirm `aryansrivastava.dev` is verified as a
   **Domain** property (DNS TXT record, so it covers every subdomain) and
   that email alerts for security issues are on. Ship's sites share the
   domain with the portfolio; this is how a Safe Browsing flag would be
   noticed early (design doc R1).
5. Create the fine-grained `GITHUB_TOKEN` (public repositories, read-only).
   `GITHUB_TOKEN expires: no expiry; revoke and replace if it leaks.`
   "Public repositories" only is a security control, not a preference: the
   tarball download sends this token, so a token that can read private repos
   could fetch a repo that turned private after Ship's lookup. Never use a
   classic token or one from `gh auth token`.
   A revoked token makes the API retry without one (60 GitHub requests an
   hour, DECISIONS M6) until the new one is in `/srv/ship/api/.env`.

## 3. Protect the portfolio and Caddy from the OOM killer

```bash
for p in $(cat /sys/fs/cgroup/system.slice/portfolio.service/cgroup.procs); do sudo choom -p "$p" -n -500; done
sudo mkdir -p /etc/systemd/system/portfolio.service.d
sudo tee /etc/systemd/system/portfolio.service.d/oom.conf > /dev/null <<'EOF'
[Service]
OOMScoreAdjust=-500
EOF
sudo systemctl daemon-reload
systemctl show portfolio -p OOMScoreAdjust
```
(This only adds a priority setting; it doesn't change how the portfolio runs.
`choom` sets it on the running processes and the drop-in keeps it for the
next start, so the portfolio is never restarted.)

## 4. Docker

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io
sudo tee /etc/docker/daemon.json > /dev/null <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "2" }
}
EOF
sudo systemctl restart docker
sudo docker pull node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8   # must match the digest in apps/api (DECISIONS, M4)
```

Builds run with `--pull never`, so the image must be pulled here, and pulled
again whenever the digest in the code changes.

Docker bypasses ufw for **published** ports. Ship never publishes container
ports (`-p`), so this doesn't open anything.

Block build containers from the cloud metadata address (the main control is
Ship's lockfile check; this is a second layer). One rule only: wider
firewall changes on this shared box risk breaking networking for the
portfolio. Docker rebuilds its chains on restart, so a small unit re-adds
the rule after Docker starts:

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
# Check: this must print "blocked" (run it once before the rule too: it should be REACHABLE then)
sudo docker run --rm --pull never node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 \
  node -e "fetch('http://169.254.169.254/latest/meta-data/',{signal:AbortSignal.timeout(5000)}).then(()=>console.log('REACHABLE')).catch(()=>console.log('blocked'))"
```

## 5. The `ship` user and folders

```bash
sudo useradd --system --create-home --home-dir /srv/ship --shell /usr/sbin/nologin ship
sudo usermod -aG docker ship
sudo mkdir -p /srv/ship/app/web /srv/ship/app/departed /srv/ship/api/releases /srv/ship/data /srv/ship/builds /srv/ship/sites
sudo chown -R ship:ship /srv/ship
sudo chown ship:caddy /srv/ship/sites /srv/ship/app /srv/ship/app/web /srv/ship/app/departed
sudo chmod 711 /srv/ship
sudo chmod 750 /srv/ship/api /srv/ship/data /srv/ship/builds
sudo chmod 2750 /srv/ship/sites /srv/ship/app /srv/ship/app/web /srv/ship/app/departed

# Build containers run as uid/gid 10001: owns nothing on the host, not in the docker group
sudo groupadd --system --gid 10001 shipbuild
sudo useradd --system --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin shipbuild
id shipbuild   # expect uid=10001 gid=10001 (BUILD_UID / BUILD_GID)

# BUILDS_DIR on its own 4 GB filesystem, so a runaway build can't fill the root disk
sudo fallocate -l 4G /srv/ship/builds.img
sudo mkfs.ext4 -q /srv/ship/builds.img
sudo chmod 600 /srv/ship/builds.img   # the raw image holds build sources; root only
echo '/srv/ship/builds.img /srv/ship/builds ext4 loop,nodev,nosuid,nofail 0 2' | sudo tee -a /etc/fstab
sudo findmnt --verify   # a bad fstab line can stop the server booting; nofail means a failed mount never does
sudo mount /srv/ship/builds
sudo chown ship:ship /srv/ship/builds
sudo chmod 750 /srv/ship/builds
df -h /srv/ship/builds   # expect ~3.9G
```

Being in the `docker` group is effectively root. That's why the API runs as
its own user, never takes shell strings, and only ever passes the validated
deployment id into docker arguments.

## 6. Caddy: Cloudflare plugin and token

```bash
sudo caddy add-package github.com/caddy-dns/cloudflare
sudo apt-mark hold caddy
caddy list-modules | grep cloudflare     # expect dns.providers.cloudflare

sudo install -m 600 -o root -g root /dev/null /etc/caddy/cloudflare.env
sudo nano /etc/caddy/cloudflare.env      # one line: CF_API_TOKEN=<token>

sudo mkdir -p /etc/systemd/system/caddy.service.d
sudo tee /etc/systemd/system/caddy.service.d/override.conf > /dev/null <<'EOF'
[Service]
EnvironmentFile=/etc/caddy/cloudflare.env
OOMScoreAdjust=-500
EOF
sudo systemctl daemon-reload
sudo systemctl restart caddy
systemctl is-active caddy
```

From now on upgrade Caddy with `sudo caddy upgrade` (keeps the plugin), not
apt. Holding the package also stops automatic security updates for Caddy,
so it's part of the monthly maintenance (section 13).

## 7. Caddyfile: add Ship's blocks

Back up first, then **append** (the portfolio blocks stay exactly as they are):

```bash
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%F)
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
caddy adapt --config /etc/caddy/Caddyfile > /dev/null && echo "Caddyfile OK"
sudo systemctl reload caddy
```

- `request_body` on the upload route rejects a body over 11 MB with 413
  before it reaches the API (needs Caddy 2.10+; `caddy version`). The API
  still enforces the 10 MiB zip limit itself; 11 MB (decimal, 11,000,000
  bytes) leaves room for the multipart framing around a 10 MiB
  (10,485,760-byte) zip.
- `127.0.0.1`, not `localhost`: the API listens on 127.0.0.1 and trusts
  `X-Forwarded-For` only from there (`trustProxy`).
- `flush_interval -1` keeps the build log (SSE) streaming instead of buffered.
  `encode` sits only in the static `handle`, so it can't buffer the SSE
  stream. After the first deploy, confirm the log streams line by line.
- The app block's CSP stops any site from framing Ship (clickjacking
  Scuttle or Connect GitHub).
- The sites block's CSP sandbox runs every deployed page with a null
  origin: no cookies, storage or form submission. This is what stops a
  deployed site from setting cookies on `aryansrivastava.dev` or posting to
  Ship's API as the visitor. `Access-Control-Allow-Origin: *` lets those
  null-origin pages load their own module scripts and fonts.
- The departed page (`apps/departed/`, copied to `/srv/ship/app/departed`)
  answers every other path of a dead or unknown subdomain with status 404:
  inside `handle_errors`, `file_server` keeps the error's status. Its fonts
  live under `/_departed/` and go out with `status 200`, because browsers
  drop a font that comes back 404. The site headers are set again in the
  error route so the departed page surely carries them.
- Check: `curl -sI https://gone-zzzz.ship.aryansrivastava.dev | head -1`
  → 404, and the same host with
  `/_departed/saira-stencil-one-latin-400-normal.woff2` → 200.
- Check the headers on a deployed site:
  `curl -sI https://<label>.ship.aryansrivastava.dev | grep -i -E 'content-security|access-control|x-robots'`.
- `labels.3` is the `<label>` part of `<label>.ship.aryansrivastava.dev`.
- A missing site folder → 404 → the departed page.
- If the reload fails, Caddy keeps the old config running. Restore with the
  backup file.
- Check the wildcard certificate: `sudo journalctl -u caddy -f` and wait for
  the `*.ship.aryansrivastava.dev` certificate (DNS challenge: 1–2 min).

## 8. The Ship API service

Ship runs on its own Node, `/opt/ship-node` (Node 24 tarball from
nodejs.org, checked against its SHA-256), never the system `node`, which
belongs to the portfolio. Code: each release is a clean clone built in
`/srv/ship/api/releases/<commit>`; `/srv/ship/api/current` points at the
live one (runbook steps 7, 8 and 17).

Secrets: `/srv/ship/api/.env` (owner `ship`, mode 600) with every var from
ARCHITECTURE section 4 (production values; `NODE_ENV=production`;
`BUILD_UID=10001`, `BUILD_GID=10001`; `IP_HASH_SECRET`, `SESSION_SECRET` and
`ADMIN_TOKEN` each from `openssl rand -hex 32`, since the API refuses to start with
one under 32 characters; `BUILD_MIN_AVAILABLE_MB=400` (M4
starting value, confirmed in section 11); `DEV_SERVE_SITES` unset).

`/etc/systemd/system/ship-api.service`:
```ini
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
```
`LimitNOFILE=8192` leaves file descriptors for SQLite, docker and new
connections even with many slow clients open (the API also drops any request
whose body takes over 2 minutes).
`OOMScoreAdjust=200` means that under memory pressure the kernel kills the
Ship API before the portfolio or Caddy.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ship-api
systemctl status ship-api
```

## 9. Deploying a new version of Ship

Build on the server is fine but must not overlap a user build: pause the
queue, wait for a running build to end, build a fresh clone as `ship` inside
a `systemd-run` unit capped at 450 MB and 1.5 CPUs, point `current` at it,
replace `/srv/ship/app/web` and `/srv/ship/app/departed`, restart
`ship-api`, resume. Exact commands and rollback: runbook step 17.

**Deploying the portfolio:** pause Ship's queue first too. `next build` and a
container build at the same time won't fit in 1 GB.

## 10. Housekeeping

Nightly Docker cleanup. Only stopped containers are pruned: the build image
is pulled by digest and has no tag, and an image prune could treat it as
dangling and delete it, which would fail every build (`--pull never`).
```bash
echo '17 3 * * * root /usr/bin/docker container prune -f > /dev/null 2>&1' | sudo tee /etc/cron.d/docker-prune > /dev/null
sudo chmod 644 /etc/cron.d/docker-prune
```

## 11. Final checks

```bash
free -h; df -h /; systemctl is-active portfolio caddy docker ship-api
curl -sI https://aryansrivastava.dev | head -1          # HTTP/2 200
curl -s https://ship.aryansrivastava.dev/api/status
```
Then deploy the demo repo from the browser and open the site.

Measurements to record here (design doc M10):

- Portfolio p95 response time during a CRA build (pass: under 1 s). Run a
  CRA fixture build and, at the same time,
  `for i in $(seq 60); do curl -o /dev/null -s -w '%{time_total}\n' https://aryansrivastava.dev; sleep 1; done | sort -n | sed -n '57p'`.
  If it fails, set `--memory-swap 768m` in the code and measure again.
- `MemAvailable` while idle and during that build (`grep MemAvailable
  /proc/meminfo`), to confirm `BUILD_MIN_AVAILABLE_MB=400`. If the idle
  value is under 400, every build would wait and then fail with LOW_MEMORY:
  lower the threshold. Also confirm the 3-minute maximum memory wait
  (`BUILD_MEMORY_WAIT_MAX_MS`).
- `ship-api` cgroup peak memory:
  `cat /sys/fs/cgroup/system.slice/ship-api.service/memory.peak` (target
  under 200 MB with 40 MB to spare).
- Containers can't reach the host's services through the Docker bridge
  (the portfolio on 3000; ufw should already block this). From a throwaway
  container on the default bridge, the request must time out. This is the
  `curl -m 5 http://172.17.0.1:3000` check, run with the build image's Node
  so nothing new is pulled:
  ```bash
  sudo docker run --rm --pull never node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 \
    node -e "fetch('http://172.17.0.1:3000',{signal:AbortSignal.timeout(5000)}).then(()=>console.log('REACHABLE')).catch(()=>console.log('blocked'))"
  ```
  `REACHABLE` means a build can call the portfolio: stop and fix the
  firewall before going live.
- Then raise the global live-site cap to 40 if memory and disk allow
  (DECISIONS, Q8).

### Measured on 2026-12-15 (runbook step 14)

| Measurement | Value | Pass line |
|---|---|---|
| Idle `MemAvailable` (portfolio, Caddy, Docker, ship-api up) | 484–491 MB | at least 50 MB above the threshold |
| `BUILD_MIN_AVAILABLE_MB` | 400 (unchanged) | |
| Portfolio idle, 60 samples | median 0.042 s, p95 0.067 s | |
| Portfolio during a CRA build, 240 samples | median 0.044 s, p95 0.086 s, max 0.198 s | p95 under 1 s |
| Lowest `MemAvailable` during the CRA build | 240 MB | above about 100 MB |
| CRA build, fetch to live | 61 s (`npm ci` 37 s, build 18 s) | |
| `ship-api` memory idle / peak | 54 MB / 100 MB | peak under 160 MB |
| Memory wait (threshold forced to 100000) | failed LOW_MEMORY after 180 s | about 3 minutes |
| Container → `169.254.169.254` and `172.17.0.1:3000`/`3001` | blocked (timeout) | blocked |

The build container's own peak (`docker stats`) was not captured: the CRA
build finished before the reading.

## 12. Admin API (curl)

```bash
H="Authorization: Bearer $ADMIN_TOKEN"
curl -X POST -H "$H" https://ship.aryansrivastava.dev/api/admin/pause
curl -X POST -H "$H" https://ship.aryansrivastava.dev/api/admin/resume
curl -H "$H" https://ship.aryansrivastava.dev/api/admin/deployments
curl -X DELETE -H "$H" https://ship.aryansrivastava.dev/api/admin/deployments/<id>
```

## 13. Monthly maintenance

Exact commands: runbook step 19. Check the portfolio (`curl -sI
https://aryansrivastava.dev` → 200) after each part.

- **Caddy:** `sudo caddy upgrade` (keeps the Cloudflare plugin; the apt
  package is held), check the plugin and the Caddyfile, restart.
- **Docker:** pause Ship's queue and wait for any build to end (the upgrade
  restarts the daemon), then
  `sudo apt-get update && sudo apt-get install --only-upgrade docker-ce docker-ce-cli containerd.io`.
  Check the metadata rule came back, resume.
- **Build image:** only through a code change: a new pinned digest in the
  code, tested locally, pulled by digest and deployed (section 9). Never a
  hand `docker pull` of a newer tag.
- **Reboot** when the login banner says "System restart required": pause
  the queue and wait for any build to end, `sudo reboot`, then check that
  the five services are active, the builds loop mount is back (it has
  `nofail`, so a boot never waits for it), the portfolio and Caddy keep OOM
  -500, and the metadata rule is in place; resume.
- **Once:** delete the Lightsail snapshot `pre-ship-2026-12-13` after Ship
  has run cleanly for a week.
