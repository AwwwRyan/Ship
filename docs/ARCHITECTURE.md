# Ship: architecture

## 1. Shape

```
Browser
  │  https://ship.aryansrivastava.dev            (Ship app)
  │  https://<label>.ship.aryansrivastava.dev    (deployed sites)
  ▼
Caddy (already on the server; TLS, routing)
  ├─ ship.aryansrivastava.dev
  │    ├─ /api/*  → reverse_proxy localhost:3001   (Fastify API, SSE)
  │    └─ /*      → static files of apps/web build  (no Node server)
  └─ *.ship.aryansrivastava.dev
       └─ static files from /srv/ship/sites/<label>/ (no Node involved)

Fastify API (systemd service "ship-api", user "ship")
  ├─ SQLite (better-sqlite3), one file
  ├─ in-process build queue (1 running, 5 waiting)
  └─ spawns Docker CLI → throwaway build containers
```

Serving deployed sites never touches Node: Caddy reads files from disk. That
is why live sites cost disk, not memory.

## 2. Stack

| Part | Choice |
|---|---|
| Language | TypeScript everywhere, Node 24 |
| Monorepo | npm workspaces (no turbo/nx) |
| Frontend | Vite + React. Plain CSS with custom properties (tokens from DESIGN.md). No UI kit. Fonts self-hosted via @fontsource. |
| Routing (web) | Minimal: `/` and `/d/:id` (and `/mine`). A tiny router is fine; ask before adding one. |
| API | Fastify 5, @fastify/multipart (zip upload), @fastify/rate-limit, @fastify/cookie |
| DB | better-sqlite3, WAL mode, plain SQL migrations in `apps/api/migrations/` |
| Zip | yauzl (streaming, so limits can be enforced while reading) |
| Tarball | tar (node-tar), streaming, with filters |
| Docker | the `docker` CLI through `child_process.spawn` with argument arrays (not dockerode, not shell strings) |
| Tests | Vitest (unit + integration), Playwright (UI) |

Ask Aryan before adding anything not listed here.

## 3. Folders

```
ship/
├─ CLAUDE.md
├─ docs/                    (handover docs, design references)
├─ apps/
│  ├─ web/                  Vite + React app (landing, build view, /d/:id)
│  │  └─ public/badge.js    the badge injected into deployed sites (served by Ship)
│  ├─ departed/             static "Departed" page (plain HTML/CSS)
│  └─ api/
│     ├─ src/
│     │  ├─ server.ts       Fastify setup
│     │  ├─ routes/         deployments, events (SSE), auth, admin, stats
│     │  ├─ pipeline/       fetch, extract, detect, sandbox, publish, expire
│     │  ├─ limits.ts
│     │  ├─ names.ts        subdomain label rules
│     │  └─ db.ts
│     └─ migrations/
├─ packages/
│  └─ shared/               types, status enum, limit constants, error codes
└─ fixtures/                tiny test projects: static, vite-react, cra, nextjs,
                            infinite-loop, fork-bomb, huge-output, ship-demo
                            (zip-slip, symlink, node_modules and size-limit
                            zips are generated inside the tests)
```

## 4. Configuration (env vars)

| Var | Example | Purpose |
|---|---|---|
| `PORT` | 3001 | API port (localhost only in prod) |
| `HOST` | 127.0.0.1 | Bind address |
| `DATA_DIR` | /srv/ship/data | SQLite file lives here |
| `SITES_DIR` | /srv/ship/sites | Published sites |
| `BUILDS_DIR` | /srv/ship/builds | Temporary work folders |
| `BASE_DOMAIN` | ship.aryansrivastava.dev | Used to build site URLs |
| `APP_ORIGIN` | https://ship.aryansrivastava.dev | CORS, cookies, links |
| `IP_HASH_SECRET` | random 32 bytes | HMAC for IP hashes |
| `SESSION_SECRET` | random 32 bytes | Signed session cookie |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | | OAuth for Connect GitHub |
| `GITHUB_TOKEN` | fine-grained, public read only | Server-side GitHub API calls (5,000 req/h instead of 60) |
| `ADMIN_TOKEN` | random 32 bytes | Admin API |
| `SITES_DOMAIN` | ship.aryansrivastava.dev | Domain sites are served under; defaults to `BASE_DOMAIN` (kept so a separate domain stays possible) |
| `BUILD_UID` / `BUILD_GID` | 10001 | Container user: owns nothing on the host, not in the `docker` group. Windows dev: `1000`, the WSL user that owns `BUILDS_DIR` (section 9) |
| `BUILD_MIN_AVAILABLE_MB` | `400` (M4), confirmed in M10 | A build waits while `MemAvailable` is below this (Linux only), at most 3 minutes, then fails with LOW_MEMORY |
| `NODE_ENV` | production | Production mode: `trustProxy`, `__Host-` cookie, required vars |
| `DEV_SERVE_SITES` | true in dev only | API serves sites by Host header locally |

Dev defaults and which variables are required: `docs/design-doc.md`
section 13.

All limits from SPEC.md live as constants in `packages/shared` (one place to
change them).

## 5. Data model (SQLite)

```sql
CREATE TABLE deployments (
  id               TEXT PRIMARY KEY,        -- 4-char id, unique
  label            TEXT NOT NULL UNIQUE,    -- <project>-<id>
  source_type      TEXT NOT NULL,           -- repo | github | zip
  source_ref       TEXT NOT NULL,           -- owner/repo@branch:/root or zip name
  framework        TEXT,                    -- static | vite | cra
  status           TEXT NOT NULL,           -- see SPEC 7
  error_code       TEXT,
  error_message    TEXT,
  owner_ip_hash    TEXT NOT NULL,
  owner_github_id  TEXT,
  manage_token_hash TEXT NOT NULL,
  output_bytes     INTEGER,
  file_count       INTEGER,
  created_at       INTEGER NOT NULL,        -- unix ms
  live_at          INTEGER,
  expires_at       INTEGER,                 -- set when first live, never extended
  ended_at         INTEGER                  -- departed / scuttled / failed
);

CREATE TABLE build_attempts (
  id               INTEGER PRIMARY KEY,
  deployment_id    TEXT NOT NULL,
  owner_ip_hash    TEXT NOT NULL,
  owner_github_id  TEXT,
  started_at       INTEGER NOT NULL,
  finished_at      INTEGER,
  outcome          TEXT                     -- live | failed | timeout | cancelled
);

CREATE TABLE build_logs (
  deployment_id    TEXT NOT NULL,
  seq              INTEGER NOT NULL,
  at               INTEGER NOT NULL,
  step             TEXT NOT NULL,
  line             TEXT NOT NULL,           -- ANSI stripped, max 500 chars
  PRIMARY KEY (deployment_id, seq)
);                                          -- max 2,000 lines per deployment

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- paused, total_shipped
```

Records of departed, scuttled and failed deployments (and their logs) are
purged 7 days after `ended_at`.

A deployment is **live** (counts against limits, is served) when `live_at`
is set and `ended_at` is null, not when `status = 'live'`: during a
redeploy `status` shows build steps while the old site is still served.
Queued or building first deploys also hold a slot. `build_attempts` rows
are purged after 24 hours. `settings` is seeded with `paused=0` and
`total_shipped=0`. Lifecycle details: `docs/design-doc.md`.

## 6. API

All JSON. Errors: `{ "error": { "code": "QUEUE_FULL", "message": "…",
"details": { … } } }` using the exact messages in SPEC.md section 12;
`details` only where SPEC asks for data (live-limit sites, next expiry,
attempt reset time). The full code / HTTP status table and response shapes
are in `docs/design-doc.md` section 8.

Every non-GET request must carry `Origin: <APP_ORIGIN>`, except admin
calls with a valid bearer token.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/status` | paused flag, queue length, live count, cap, total shipped |
| GET | `/api/me` | identity (anonymous or GitHub login), live count, attempts left, reset time, the person's live and last-7-days deployments |
| POST | `/api/deployments` | body `{ source: { type: "repo", url, branch?, root? } }` or `{ type: "github", repo, branch?, root? }`. Returns `{ id, label, manageToken, status }` |
| POST | `/api/deployments/upload` | multipart: `name` first, then `file` (zip). Same response |
| POST | `/api/deployments/:id/redeploy` | Header `X-Manage-Token`, no body. Live repo/GitHub deployments only; zips get `REDEPLOY_ZIP` |
| GET | `/api/deployments/:id` | public view of one deployment (no hashes, no IPs) |
| GET | `/api/deployments/:id/events` | Server-Sent Events: backlog of log lines, then live lines, status changes, done |
| DELETE | `/api/deployments/:id` | Scuttle. Header `X-Manage-Token` |
| GET | `/api/auth/github/start` / `/callback` | OAuth (identity only) |
| POST | `/api/auth/logout` | |
| GET | `/api/github/repos` | the connected user's public repos |
| POST | `/api/admin/pause` / `/resume` | Bearer `ADMIN_TOKEN` |
| GET | `/api/admin/deployments` | |
| DELETE | `/api/admin/deployments/:id` | |

Plus `@fastify/rate-limit`: 60 requests/min per IP across the API, 10/min on
`POST /api/deployments*`. SSE: at most 20 open streams per IP and 100 in
total.

**Client IP:** in production Caddy sets `X-Forwarded-For`. Fastify uses
`trustProxy: '127.0.0.1'` so only Caddy's header is trusted. Store
`HMAC-SHA256(IP_HASH_SECRET, ip)`, never the raw IP.

## 7. The build pipeline

One deployment at a time, from the in-process queue. The whole run (steps
2–6) has a single **5-minute deadline**. On the deadline: `docker kill
ship-build-<id>`, status `failed`, code `TIMEOUT`.

**1. Admit** (inside the POST request, before queueing)
- Paused? Free disk under 2 GB? Global cap reached? Person's live or
  reserved sites ≥ 3 (unless redeploy)? Attempts in last 24 h ≥ 10? A build
  already in flight for this person? Queue ≥ 5 waiting? Refuse with the
  matching error.
- Validate the source (GitHub API lookups for repo, branch and size,
  cached 5 minutes; zip central directory only), make the label.
- In one synchronous transaction: run the limit checks again, insert the
  deployment `queued`, record a build attempt. Refusals use no attempt.
- Demo repo jobs go to the front of the queue.
- Before a job starts (Linux only), wait while `MemAvailable` is below
  `BUILD_MIN_AVAILABLE_MB`; the job stays `queued`.

**2. Fetch** into `BUILDS_DIR/<id>/src/`
- Repo: `GET https://api.github.com/repos/{owner}/{repo}/tarball/{ref}` with
  `GITHUB_TOKEN`, streamed through node-tar; at most 100 MB downloaded;
  only entries under the root folder are extracted.
- Zip: yauzl, streaming, from the uploaded file in `BUILDS_DIR/<id>/`.
- During extraction, for every entry: resolve its path and refuse anything
  outside the target (zip-slip), refuse symlinks and hard links, refuse any
  `node_modules/` path, count files (max 500) and bytes (max 50 MB
  uncompressed). Stop at the first breach.
- Apply the root folder; check it exists.

**3. Detect** (SPEC section 4). Reading package.json and package-lock.json
happens on the host as data only (`JSON.parse`), never `require`. The
lockfile source check (SPEC 4) runs here, before any container.

**4. Install** (Vite / CRA only), container 1, with network. Before it,
the API makes the extracted folders `0777` and files `0644` so uid 10001
can write:

```
docker run --rm --name ship-build-<id> --pull never
  --network bridge
  --memory 512m --memory-swap 1536m --cpus 1 --pids-limit 256
  --cap-drop ALL --security-opt no-new-privileges
  --read-only --tmpfs /tmp:rw,size=64m
  --user <BUILD_UID>:<BUILD_GID>
  -e HOME=/tmp -e npm_config_cache=/work/.npm-cache -e npm_config_update_notifier=false
  -e npm_config_registry=https://registry.npmjs.org/
  --mount type=bind,source=<BUILDS_DIR>/<id>/src,target=/work
  -w /work
  <build image>@sha256:<digest>
  npm ci --ignore-scripts --no-audit --no-fund
```
Always `npm ci`: a Vite or CRA project without `package-lock.json` (or
`npm-shrinkwrap.json`) is refused at detect (LOCKFILE_MISSING), because `npm
install` would fetch URL dependencies while resolving. Extraction never
writes `.npmrc`, `.yarnrc` or `.yarnrc.yml`. The build
image is `node:24-bookworm-slim`, pinned by digest (DECISIONS, M4: glibc,
because many real lockfiles carry only the `linux-x64-gnu` native bindings). `tmpfs` counts against the
container's memory, so the npm cache lives in `/work`.

**5. Build**, container 2, **no network**: same flags but `--network none`
and the command `npm run build`.

**5b. Release**, container 3, no network: `chmod -R a+rX /work/<dist|build>`,
so the API (user `ship`) can read output written by uid 10001.

Notes:
- `--ignore-scripts` blocks install scripts, which shuts the most common
  supply-chain attack path. Most Vite/React projects build fine without them;
  the few that don't fail with a normal build error.
- Never mount the Docker socket, any host folder other than this build's
  `src/`, or any env var with a secret into a container.
- Stream each container's stdout and stderr line by line into the log
  (strip ANSI, cap line length with a bounded buffer, cap line count, keep
  draining after the cap).
- On timeout: kill the docker CLI child, `docker rm -f ship-build-<id>`,
  and wait until the container is gone before cleanup or the next job.
- Non-zero exit → `failed` with code `BUILD_FAILED` and the step name.

**6. Validate output** (`dist/`, `build/` or the root for static sites)
- Exists and has `index.html`.
- Walked with `lstat`; only regular files and folders.
- Max 200 files, max 20 MB, extensions on the SPEC section 13 allowlist
  (static sites skip other files instead of failing), no symlinks.

**7. Inject badge** into every `.html` file: insert
`<script src="<APP_ORIGIN>/badge.js" data-ship="<id>" data-expires="<ms>" defer></script>`
right before the last `</body>` (or append it if there is no `</body>`).

**8. Publish atomically**
- Copy the output to `SITES_DIR/.incoming-<id>/`, then rename it to
  `SITES_DIR/<label>/`.
- Before the swap, re-read the row: if it was scuttled or has expired,
  discard the new build.
- Redeploy: rename the old folder to `.old-<id>-<ts>`, rename the new one
  into place, delete the old one. If anything fails, the old version stays
  and `status` returns to `live` with the error recorded.
- Files: `0640`, folders `0750`, group `caddy` (prod). The `sites/` folder
  has setgid so the group is inherited.
- Status `live`; set `live_at` and `expires_at = live_at + 24 h` (only if not
  already set: redeploys keep the original expiry). Increment
  `total_shipped` (not on redeploys).

**9. Clean up**, whatever the outcome (in a `finally`): if a container step
ran, a cleanup container (no network) runs `find /work -mindepth 1 -delete`
as uid 10001; then delete `BUILDS_DIR/<id>/`. The next job starts only
after this.

### On API restart
- Anything `queued`, `fetching`, `installing`, `building` or `publishing` is
  marked `failed` (code `INTERRUPTED`); a redeploy returns to `live`
  instead. Reconcile `SITES_DIR` with the database (restore a missing
  label folder from `.old-*`; delete folders with no live row). Remove any
  leftover `ship-build-*` containers. Empty `BUILDS_DIR`.

### Expiry job (every 5 minutes, in the API process)
- `live` with `expires_at < now` → delete `SITES_DIR/<label>/`, status
  `departed`, set `ended_at`.
- Delete leftover `.incoming-*` / `.old-*` folders older than 10 minutes,
  and `BUILDS_DIR` folders older than 10 minutes that no job owns.
- Purge records and logs 7 days after `ended_at`; build attempts after
  24 hours.

## 8. Memory budget (production, 1 GB server)

| Process | Budget |
|---|---|
| OS + Docker daemon | ~200 MB |
| Caddy | ~30 MB |
| Portfolio (Next.js) | ~150–250 MB, protected with `OOMScoreAdjust=-500` |
| **Ship API** | **≤ 120 MB**, enforced with systemd `MemoryMax=200M` |
| One build container | 512 MB + swap (2 GB swap file already exists) |

Rules that follow from this: one build at a time, never hold a whole zip or
tarball in memory (stream everything), keep the SSE fan-out simple.

## 9. Local development (Windows + Docker Desktop)

- `apps/web` on Vite's dev server (5173), proxying `/api` to the API on 3001.
- `DEV_SERVE_SITES=true`: the API also serves `SITES_DIR/<label>/` for
  requests whose Host is `<label>.ship.localhost:3001`. Chrome and Edge
  resolve `*.localhost` to 127.0.0.1 without any DNS setup. It sends the
  same site headers as production (`X-Robots-Tag`, the CSP sandbox,
  `Access-Control-Allow-Origin: *`, `nosniff`). Never enabled in production; Caddy
  does this there.
- `BUILDS_DIR` lives in the WSL2 filesystem, not on NTFS. Through an NTFS
  bind mount the CRA fixture's `npm ci` took 380–431 s (over the 5-minute
  deadline on its own); from WSL2 it takes about 60 s. Setup, once:
  1. Docker Desktop → Settings → Resources → WSL integration → turn on
     `Ubuntu`. Without it `docker run` fails with
     `accessing specified distro mount service: stat
     /run/guest-services/distro-services/ubuntu.sock`.
  2. `wsl -d Ubuntu -- mkdir -p ~/ship-builds`
  3. In `.env` (gitignored; `<user>` is your WSL user, `id` shows the uid):
     ```text
     BUILDS_DIR=\\wsl.localhost\Ubuntu\home\<user>\ship-builds
     BUILD_UID=1000
     BUILD_GID=1000
     ```
- The build containers run with `--user` on every platform. Files the API
  writes through `\\wsl.localhost` belong to the WSL user (uid 1000), and
  the containers drop every capability, so root in the container can't
  write to them; uid 1000 can. Release and cleanup containers run in dev
  too. They're required: Node on Windows can't delete a `node_modules`
  tree through `\\wsl.localhost` (70 s, then `ENOTEMPTY`); the cleanup
  container empties it in about a second and the API removes the empty
  folder.
- `SITES_DIR` and `DATA_DIR` stay under `./.data/` on NTFS: publishing
  copies only the small built output across.
- Paths passed to `--mount` must be absolute. On Windows, pass the UNC path
  as is (Git Bash turns the leading `\\` into `\`; use PowerShell or Node).
- All data folders under `./.data/` in dev (gitignored).

## 10. Testing

- Unit: label rules, blocklist, path checks, limit counting, framework
  detection, badge injection.
- Extraction: every fixture under `fixtures/` (zip-slip, symlink,
  node_modules, too many files, too large) must be refused with the right
  error.
- Integration (needs Docker): static, vite-react and cra fixtures build and
  publish; nextjs is refused; a fixture with an infinite loop in its build
  hits the timeout; a fork-bomb fixture is stopped by the pids limit.
- UI: Playwright runs landing → deploy fixture → live, and checks
  screenshots at 1280, 390 and 360 px. It also checks that the vite-react and
  cra fixtures render, and the badge shows, under the CSP sandbox headers.
