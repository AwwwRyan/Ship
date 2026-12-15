# Ship

Ship deploys a static website for 24 hours. Paste a public GitHub repo URL,
pick a repo after connecting GitHub, or upload a zip. Ship builds it inside a
locked-down Docker container, serves it at its own HTTPS subdomain, and
deletes it a day later.

**Live:** https://ship.aryansrivastava.dev

![The landing page: the "Load it. Ship it. Gone by tomorrow." headline, the repo form pre-filled with the demo repo, and an example shipping manifest](docs/screenshots/m9/landing-1280.png)

![The build view mid-build: the live build log on the left, the shipping manifest with its stamp on the right](docs/screenshots/m9/building-1280.png)

```
https://<project>-<id>.ship.aryansrivastava.dev
```

It is a portfolio project. It runs on one 1 GB server next to my portfolio
site, so most of the work went into making sure strangers' code can't hurt
either of them.

## What it does

- **Three sources:** a public repo URL (the demo repo is pre-filled), a repo
  from your GitHub account, or a zip up to 10 MB.
- **Detects the project:** plain HTML, Vite (any framework) or Create React
  App. Next.js and anything else are refused before a build starts, with a
  message saying why.
- **Shows the build live:** every log line streams to the browser over
  server-sent events while the build runs.
- **Gives the site a day:** a live countdown, a small badge on the site, an
  early delete ("scuttle") for whoever shipped it, and a "Departed" page on
  the subdomain afterwards.
- **Keeps it fair:** 3 live sites and 10 builds a day per person, 40 live
  sites in total, one build at a time with 5 waiting. The demo repo gets 10
  extra slots and skips the queue limit, so it still works when Ship is busy.

## How it works

```mermaid
flowchart TB
  B[Browser] -->|ship.aryansrivastava.dev| C[Caddy]
  B -->|label-id.ship.aryansrivastava.dev| C
  C -->|/api/*| A[Fastify API, port 3001]
  C -->|everything else| W[Built React app, static files]
  C -->|site subdomains| S[(sites/label/, static files)]
  A --- D[(SQLite)]
  A -->|docker CLI, argument arrays| X[Throwaway build containers]
  X -->|build output| A
  A -->|validate, add badge, publish atomically| S
```

1. The API checks the limits, validates the source and the name,
   and queues the job, all in one SQLite transaction so two quick clicks
   can't both slip past a limit.
2. A repo arrives as a tarball from GitHub, a zip from
   the upload. Both are streamed and checked entry by entry: no paths
   outside the folder, no symlinks, no `node_modules`, at most 500 files and
   50 MB.
3. `package.json` and the lockfile are read as data, never
   executed. Every dependency must come from the public npm registry.
4. Install and build run in two containers: `npm ci --ignore-scripts`
   with network, then `npm run build` with none. One 5-minute deadline
   covers both.
5. Output is walked file by file (200 files,
   20 MB, an extension allowlist, no symlinks), the badge script is added
   to each HTML page, and the folder is renamed into place in one step.
6. Caddy serves the files straight from disk. A live site costs
   disk, not memory, and Node never handles a request for one.
7. A job in the API departs sites after 24 hours and cleans up
   anything a crash left behind.

**Stack:** TypeScript and Node 24 throughout. Fastify 5, better-sqlite3,
yauzl and node-tar on the API. Vite and React with plain CSS on the front
end. Docker driven through its CLI. Vitest and Playwright for tests.

## Security model

Ship runs code written by people it doesn't know, so everything they send is
treated as hostile.

- **Their code only runs in the sandbox.** `npm install`, the build and
  any script in the project run only inside the build container. The host
  never executes, imports or `require`s anything from an upload.
- **The sandbox is small and short-lived.** 512 MB of memory, 1 CPU, 256
  processes, every Linux capability dropped, a read-only filesystem apart
  from the project folder and a small `/tmp`, a non-root user, and no
  network during the build. Install scripts are off. The Docker socket and
  secrets are never mounted. Containers are removed when the step ends or
  the deadline hits.
- **Uploads can't escape their folder.** Every path from a zip or tarball
  is resolved and checked to stay inside its target. Links, devices and
  oversized archives are refused while streaming, before they're on disk
  in full.
- **No shell.** Every process starts as a program plus an argument array.
  No command string is ever built from user input.
- **Sites can't touch the app.** Every site is served with
  `Content-Security-Policy: sandbox allow-scripts allow-popups`. The page
  runs with an opaque origin, so its scripts can't read or set cookies,
  use storage or submit forms.
- **Ownership without accounts.** Creating a deployment returns a random
  manage token, kept in that browser. Only its hash is stored, and it's
  needed to scuttle or redeploy. People are counted by an HMAC of their IP
  address (the raw IP is never stored) or by their GitHub account if they
  connect one.
- **Abuse limits.** Per-person and global caps, a request rate limit, caps
  on open log streams, and an admin pause switch.

## The shared-domain trade-off

Sites live under `ship.aryansrivastava.dev`, a subdomain of my own domain.
That's a deliberate shortcut with a known cost.

Browsers and reputation systems treat everything under one registrable
domain (`aryansrivastava.dev`) as a single site. If someone ships a
phishing page and Google Safe Browsing flags it, the flag can land on the
whole domain, portfolio included. The CSP sandbox above blocks cookie theft
and form submissions, but it can't stop a page from looking like a login
screen.

Real hosting platforms solve this in one of two ways:

- **A separate domain** just for user content: GitHub Pages serves from
  `github.io`, not `github.com`, and Vercel serves from `vercel.app`.
- **The Public Suffix List**, a list browsers ship with. Once `github.io`
  is on it, each `user.github.io` counts as its own site for cookies,
  storage and most reputation decisions, the way `co.uk` works.

Ship keeps one domain to stay cheap and simple. It reduces the risk instead
of removing it: a name blocklist, `noindex` on every site, a 24-hour
lifetime, tight limits, a visible badge, an admin delete, and Search Console
alerts on the domain. The config already keeps `SITES_DOMAIN` separate from
`BASE_DOMAIN`, so moving sites to their own domain is a DNS and config
change, not a rewrite.

## Running in production

Ship shares one AWS Lightsail instance (2 vCPU, 1 GB RAM, 2 GB swap) with my
portfolio, a Next.js site that must never go down. Caddy sits in front of
both and gets a wildcard certificate for `*.ship.aryansrivastava.dev`
through the Cloudflare DNS challenge.

What keeps the portfolio safe while strangers' builds run next to it:

- **A memory gate.** A build waits while the server's `MemAvailable` is under
  400 MB, for at most 3 minutes, then fails with a clear message instead of
  pushing the portfolio into swap.
- **OOM priorities.** The portfolio and Caddy are the last processes the
  kernel kills; the Ship API is among the first.
- **cgroup limits.** The API runs as its own user with a 200 MB memory
  limit. Releases of Ship are built with capped memory, CPU and IO.
- **Network walls for containers.** An iptables rule drops traffic to the
  cloud metadata endpoint (`169.254.169.254`), and the firewall stops
  containers reaching the host's services over the Docker bridge (the
  portfolio on 3000, the API on 3001).
- **Builds on their own volume.** Build folders live on a 4 GB loop-mounted
  image, so a runaway build fills that instead of the root disk.

Measured on the live server while a Create React App build ran (install of
1,286 packages, then a production build, 61 s in all):

| | Idle | During the build |
|---|---|---|
| Portfolio response time, p95 | 0.067 s | 0.086 s |
| Lowest `MemAvailable` | 484 MB | 240 MB |
| Ship API memory | 54 MB | 100 MB peak |

The rollout followed a written [runbook](docs/M10-RUNBOOK.md): every step
with its expected output, a rollback, and a check that the portfolio still
answered 200. It caught one real bug that tests on Windows never could: the
publish step reset a folder's permissions in a way that cleared its Linux
setgid bit, so Caddy couldn't read new sites. The fix and a Linux-only test
are in [DECISIONS](docs/DECISIONS.md).

## Running it locally

Node 24+, Docker Desktop. On Windows, keep `BUILDS_DIR` inside WSL2
([ARCHITECTURE 9](docs/ARCHITECTURE.md)); builds through an NTFS bind mount
are several times slower.

```
npm install
npm run dev          # app on http://localhost:5173, API on :3001
npm test             # unit and route tests
npm run test:e2e     # Playwright against the dev stack (needs Docker)
npm run test:sandbox # real Docker builds of every fixture, about 14 minutes
```

## Docs

- [SPEC](docs/SPEC.md): what Ship does, every limit and message
- [ARCHITECTURE](docs/ARCHITECTURE.md): stack, data model, build pipeline, API
- [DECISIONS](docs/DECISIONS.md): what was decided and why
- [DESIGN](docs/DESIGN.md): the visual identity
- [INFRA](docs/INFRA.md): the production server
- [M10 runbook](docs/M10-RUNBOOK.md): the step-by-step production rollout
