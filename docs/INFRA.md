# Ship: production infrastructure

**Do this last (Milestone 10).** Aryan runs every command; Claude prepares
and checks them. Nothing here may change the portfolio's service or its
Caddy blocks.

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
3. Create a Cloudflare API token: My Profile → API Tokens → Create Token →
   "Edit zone DNS" template → Zone: `aryansrivastava.dev` only. Keep it in a
   password manager.

## 3. Protect the portfolio and Caddy from the OOM killer

```bash
sudo mkdir -p /etc/systemd/system/portfolio.service.d
sudo tee /etc/systemd/system/portfolio.service.d/oom.conf > /dev/null <<'EOF'
[Service]
OOMScoreAdjust=-500
EOF
sudo systemctl daemon-reload
sudo systemctl restart portfolio
systemctl is-active portfolio
```
(This only adds a priority setting; it doesn't change how the portfolio runs.
Expect a few seconds of downtime during the restart.)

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
sudo docker pull node:24-alpine
```

Docker bypasses ufw for **published** ports. Ship never publishes container
ports (`-p`), so this doesn't open anything.

## 5. The `ship` user and folders

```bash
sudo useradd --system --create-home --home-dir /srv/ship --shell /usr/sbin/nologin ship
sudo usermod -aG docker ship
sudo mkdir -p /srv/ship/app/web /srv/ship/app/departed /srv/ship/api /srv/ship/data /srv/ship/builds /srv/ship/sites
sudo chown -R ship:ship /srv/ship
sudo chown ship:caddy /srv/ship/sites /srv/ship/app /srv/ship/app/web /srv/ship/app/departed
sudo chmod 711 /srv/ship
sudo chmod 750 /srv/ship/api /srv/ship/data /srv/ship/builds
sudo chmod 2750 /srv/ship/sites /srv/ship/app /srv/ship/app/web /srv/ship/app/departed
id ship   # note uid and gid for BUILD_UID / BUILD_GID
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
apt. Holding the package also stops automatic security updates for Caddy:
check for releases now and then.

## 7. Caddyfile: add Ship's blocks

Back up first, then **append** (the portfolio blocks stay exactly as they are):

```bash
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%F)
sudo tee -a /etc/caddy/Caddyfile > /dev/null <<'EOF'

ship.aryansrivastava.dev {
    encode zstd gzip
    handle /api/* {
        reverse_proxy localhost:3001 {
            flush_interval -1
        }
    }
    handle {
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
    root * /srv/ship/sites/{http.request.host.labels.3}
    try_files {path} {path}/ /index.html
    file_server
    handle_errors 404 {
        root * /srv/ship/app/departed
        rewrite * /index.html
        file_server
    }
}
EOF
caddy adapt --config /etc/caddy/Caddyfile > /dev/null && echo "Caddyfile OK"
sudo systemctl reload caddy
```

- `flush_interval -1` keeps the build log (SSE) streaming instead of buffered.
- `labels.3` is the `<label>` part of `<label>.ship.aryansrivastava.dev`.
- A missing site folder → 404 → the departed page.
- If the reload fails, Caddy keeps the old config running. Restore with the
  backup file.
- Check the wildcard certificate: `sudo journalctl -u caddy -f` and wait for
  the `*.ship.aryansrivastava.dev` certificate (DNS challenge: 1–2 min).

## 8. The Ship API service

Secrets: `/srv/ship/api/.env` (owner `ship`, mode 600) with every var from
ARCHITECTURE section 4 (production values; `DEV_SERVE_SITES` unset).

`/etc/systemd/system/ship-api.service`:
```ini
[Unit]
Description=Ship API
After=network.target docker.service
Requires=docker.service

[Service]
User=ship
Group=ship
WorkingDirectory=/srv/ship/api
EnvironmentFile=/srv/ship/api/.env
ExecStart=/usr/bin/node dist/server.js
Restart=always
UMask=0027
MemoryMax=200M
OOMScoreAdjust=200
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```
`OOMScoreAdjust=200` means that under memory pressure the kernel kills the
Ship API before the portfolio or Caddy.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ship-api
systemctl status ship-api
```

## 9. Deploying a new version of Ship

Build on the server is fine but must not overlap a user build. Pause the
queue first:

```bash
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://ship.aryansrivastava.dev/api/admin/pause
# pull + build (exact commands filled in at M10), copy:
#   apps/web/dist        → /srv/ship/app/web
#   apps/departed        → /srv/ship/app/departed
#   apps/api build       → /srv/ship/api
sudo systemctl restart ship-api
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://ship.aryansrivastava.dev/api/admin/resume
```

**Deploying the portfolio:** pause Ship's queue first too. `next build` and a
container build at the same time won't fit in 1 GB.

## 10. Housekeeping

Nightly Docker cleanup (keeps the node image):
```bash
echo '17 3 * * * root /usr/bin/docker system prune -f > /dev/null 2>&1' | sudo tee /etc/cron.d/docker-prune > /dev/null
sudo chmod 644 /etc/cron.d/docker-prune
```

## 11. Final checks

```bash
free -h; df -h /; systemctl is-active portfolio caddy docker ship-api
curl -sI https://aryansrivastava.dev | head -1          # HTTP/2 200
curl -s https://ship.aryansrivastava.dev/api/status
```
Then deploy the demo repo from the browser and open the site.

## 12. Admin API (curl)

```bash
H="Authorization: Bearer $ADMIN_TOKEN"
curl -X POST -H "$H" https://ship.aryansrivastava.dev/api/admin/pause
curl -X POST -H "$H" https://ship.aryansrivastava.dev/api/admin/resume
curl -H "$H" https://ship.aryansrivastava.dev/api/admin/deployments
curl -X DELETE -H "$H" https://ship.aryansrivastava.dev/api/admin/deployments/<id>
```
