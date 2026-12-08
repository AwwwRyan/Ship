# Ship v1: design doc

*   **Author:** Aryan Srivastava
*   **Approver:** Aryan Srivastava (Milestone 0 gate: no code before approval)
*   **Status:** Approved, 2026-12-08
*   **Date:** 2026-12-08
*   **Review record:** [egm-review/consolidated_review_report.md](egm-review/consolidated_review_report.md),
    [egm-review/intermediate_zoom_out_report.md](egm-review/intermediate_zoom_out_report.md)

--------------------------------------------------------------------------------

## Approval record

Aryan's answers to the [Open Questions](#open-questions). Where the body of
this doc still shows a recommendation that differs, **this section wins**.

| Q | Answer |
|---|---|
| Q1 | **(a)**, one domain. Mitigations: every response on `*.ship.aryansrivastava.dev` sends `Content-Security-Policy: sandbox allow-scripts allow-popups` (no `allow-same-origin`, no `allow-forms`), so site JS can't read or set cookies or submit forms; this closes R2 and R3. Because sandboxed pages have a null origin, the same block sends `Access-Control-Allow-Origin: *` so module scripts, fonts and fetches of the site's own files still load. `devSites.ts` sends both headers in dev. R1 is an accepted risk (section 11). `SITES_DOMAIN` stays in config, defaulting to `BASE_DOMAIN`. |
| Q2 | (c): blocked repo names fall back to `site` |
| Q3 | (b): static sites skip non-allowlisted files and dotfiles; the 500-file limit counts the root folder |
| Q4 | (b): `index.html` at root with any `package.json` is static |
| Q5 | (b), **repo sources only** in v1. Zip owners scuttle and ship again; `/redeploy` takes no upload |
| Q6 | (a) |
| Q7 | (b) |
| Q8 | (a) and (b) now; (c) cap raised to 40 after the M10 measurements |
| Q9 | (a) |
| Q10 | Decided by the M4 measurement |
| Q11 | Approved as written |
| Q12 | Approved, all changes |
| D19 | Added by Aryan: the memory wait before each build (section 3) |

Known effect of the Q1 sandbox: a site that touches `localStorage`,
`sessionStorage` or `document.cookie` gets a `SecurityError` thrown, not a
silent no-op, so an app that reads storage at startup fails to render.
SPEC 5 states the restriction. `allow-popups` popups inherit the sandbox.

--------------------------------------------------------------------------------

## Overview

Ship takes a public GitHub repo or a zip, builds it in a throwaway Docker
container, and serves the output as static files at
`<project>-<id>.ship.aryansrivastava.dev` for 24 hours. It runs on the same
1 GB server as Aryan's portfolio.

This doc says **how** each part of [SPEC.md](SPEC.md) and
[ARCHITECTURE.md](ARCHITECTURE.md) will be built, what those docs leave open
or contradict, and what could go wrong. It does not repeat the spec. The
order of authority is unchanged: SPEC for behaviour, DECISIONS for settled
choices, ARCHITECTURE for structure, DESIGN for visuals. Anything this doc
proposes that those files don't cover is listed in
[Open Questions](#open-questions) (needs Aryan) or
[Decisions to record](#decisions-to-record) (Claude's call unless Aryan
objects), and goes into the docs only after approval
([Doc updates on approval](#doc-updates-on-approval)).

### Glossary

| Term | Meaning |
|---|---|
| Deployment, shipment | One build-and-serve of one source. Has a 4-character **id**. |
| Label (subdomain) | `<project>-<id>`, the DNS label a site is served at. Called "subdomain label" in this doc. |
| Manifest label | The UI card showing one deployment: destination, origin, cargo, departs in, stamp, barcode. Called "manifest label" in this doc. |
| Stamp | The rotated status word on a manifest label (LIVE, FAILED…). |
| Ticket | A compact manifest label used in lists ("My deployments"). |
| Yard / console | The two visual surfaces in DESIGN 1: the yard is the light concrete landing and forms; the console is the dark build log area. |
| Hero / slim bar | The big landing headline block; after Ship it, it collapses into a one-line header ("slim bar"). |
| Departs / departed | Expiry. A departed site's files are deleted. |
| Scuttle | Early delete by the owner (manage token) or the admin. |
| Manage token | 32 random bytes returned once when a deployment is created; the browser keeps it; the API stores only its SHA-256. Proves ownership. |
| Person | The identity limits count against: an IP hash, or a GitHub account (section 2). |
| Demo repo | `github.com/AwwwRyan/ship-demo`, default branch, root `/` (exact match, section 2). |

### Reference frames

| Frame | File | Shows |
|---|---|---|
| A · Manifest | [design/01-landing.pdf](design/01-landing.pdf) | Landing page |
| D · Manifest × Console | [design/02-build-view.pdf](design/02-build-view.pdf) | Build view |
| E · Manifest × Console app | [design/03-deployments.pdf](design/03-deployments.pdf) | Deployment tickets and console layout |

### Milestones

From [BUILD-PLAN.md](BUILD-PLAN.md): **M0** this doc · **M1** scaffold ·
**M2** landing UI (static) · **M3** API core and plain static deploys ·
**M4** build sandbox · **M5** build view and deployment page · **M6** repo
URL source and demo repo · **M7** Connect GitHub · **M8** lifecycle (expiry,
redeploy, my deployments, admin) · **M9** hardening · **M10** production
server. Each has a "done when" check in BUILD-PLAN.

### Tools named in this doc

| Tool | What it does here | Pass means |
|---|---|---|
| EGM | Design doc process and the goldfish review (fresh-context reviewers) | Findings resolved or declined with a reason |
| Ponytail | Keeps logic and dependencies minimal | No unrequested abstraction or dependency |
| Impeccable | Layout, type, spacing and colour audit of a screen | No open issues from its audit |
| emil-design-eng | Motion and interaction review | Motion follows DESIGN 7 |
| Unslop | Final pass for generic "AI-looking" UI | No open issues |
| Playwright | Screenshots at 1280 and 390 px, end-to-end tests | Screens reviewed, tests green |
| context7 | Current library docs, checked before using an API | Checked, or noted as unchecked |
| security-guidance | Automatic security review of changes | Its findings block the milestone |

## The Problem

A recruiter who opens Aryan's resume link should be able to press one button,
watch a real sandboxed build stream line by line, and open the live site,
in under two minutes and without signing up. That has to keep working while
strangers upload untrusted code to the same server, and while the portfolio
on that server stays up.

Three pressures pull against each other:

1. **Untrusted input.** Ship runs strangers' `npm run build`. Every file
   from a repo or zip, and the build's output, is treated as hostile.
2. **A 1 GB box.** One 512 MB build container plus the portfolio
   (150–250 MB), Caddy (~30 MB), the OS and Docker (~200 MB) and the API
   (≤ 120 MB) adds up to more than 1 GB. Swap takes the rest, which slows
   whatever is swapped out.
3. **The recruiter's two minutes.** A full queue, a full global cap, a
   shared office IP at its limit, or a broken lockfile each make the demo
   fail.

## Goals

*   The demo repo goes from landing page to LIVE in under 2 minutes on the
    production server when no other build is running (SPEC 1).
*   Every limit in SPEC 5 is enforced and has a tested refusal with the exact
    SPEC 12 copy.
*   No user file is executed, `require`d or installed outside a build
    container; no process is started from a shell string.
*   The `ship-api` service's cgroup stays under 200 MB peak during a CRA
    build, and the Node process under 120 MB RSS (ARCHITECTURE 8).
*   Portfolio p95 response time during a CRA build stays under 1 s
    (measured in M10; see R4).
*   Every screen passes DESIGN.md, WCAG AA, keyboard use, and the 1280 /
    390 px screenshots.

## Non-Goals

*   Everything in SPEC 1 "Non-goals" and SPEC 15 (private repos, Next.js
    export, admin UI).
*   Builds surviving an API restart. Restart marks in-flight work
    `INTERRUPTED` (ARCHITECTURE 7).
*   A separate worker process, a job queue library, horizontal scale.
*   gVisor, Firecracker, rootless Docker or `userns-remap` in v1
    (Alternative F).

--------------------------------------------------------------------------------

## Critical User Journeys (CUJs)

### CUJ 1: Recruiter ships the demo repo

*   **Given**: a first-time visitor, not paused, under all limits; the repo
    field is pre-filled with the demo repo.
*   **When**: they press **Ship it**.
*   **Then**: the hero collapses (about 300 ms), the URL becomes `/d/<id>`,
    the manifest label shows QUEUED (only if a build is running) then
    LOADING; the log streams `fetch`, `detect`, `install`, `build`,
    `publish` lines; the stamp changes to LIVE with the short scale-and-settle
    animation from DESIGN 7; the countdown starts near 23:59:59; "Visit site"
    opens `ship-demo-<id>.ship.aryansrivastava.dev` with the badge.

### CUJ 2: Developer uploads a zip

*   **Given**: a 2 MB zip with one top-level folder holding a Vite project
    and `package-lock.json`.
*   **When**: they pick it on the Upload tab and press Ship it.
*   **Then**: the zip is checked before queueing (size, valid zip, file
    count, no `node_modules`, no links). A bad zip is refused at once with
    its SPEC 12 message and uses no build attempt. A good one builds as in
    CUJ 1.

### CUJ 3: Build fails

*   **Given**: a Vite project whose build throws.
*   **When**: the build container exits non-zero.
*   **Then**: the log keeps every line, the `build` step is marked, the
    manifest label is stamped FAILED with "The build failed at build. The log
    shows the last error." and **Try again**. For a repo source, Try again
    resubmits the same source as a new deployment. For a zip, it returns to
    the Upload tab with the name filled in (the zip was deleted and must be
    picked again). No live slot is used; one build attempt is.

### CUJ 4: A limit is hit

*   **Given**: a visitor with 3 live sites.
*   **When**: they press Ship it on a fourth project.
*   **Then**: no deployment is created; the form shows the SPEC 5 copy with
    links to their three `/d/<id>` pages. Every other refusal (attempts,
    global cap, queue, paused) has the same shape with its own copy.

### CUJ 5: A site departs

*   **Given**: a live site whose `expires_at` has passed.
*   **When**: the expiry job runs (every 5 minutes).
*   **Then**: the site folder is deleted, status becomes `departed`, the
    subdomain returns the Departed page with HTTP 404, and `/d/<id>` shows
    the DEPARTED stamp and the saved log for 7 more days.

### CUJ 6: Owner scuttles, or redeploys

*   **Given**: the browser that created the deployment (token in
    `localStorage`).
*   **When**: they press Scuttle and confirm, or press **Redeploy**.
*   **Then**: Scuttle deletes the files and frees the slot at once.
    Redeploy rebuilds the same source in place (section 4.1); the old
    version stays live until the new one is published, and the expiry does
    not move. A browser without the token sees neither button.

### CUJ 7: Aryan pauses Ship before a portfolio deploy

*   **Given**: one build running, two queued. A portfolio `next build` and
    a Ship build at the same time don't fit in 1 GB (INFRA 9).
*   **When**: `curl -X POST -H "Authorization: Bearer …" …/api/admin/pause`.
*   **Then**: the running build finishes, the queued ones stay queued, new
    submissions get the "paused" copy, and the landing shows the paused
    state. `resume` restarts the queue.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

The shape in ARCHITECTURE 1 stays: Caddy serves the web app and the sites
from disk; one Fastify process owns SQLite, the queue and the Docker calls.

```text
 Browser ──HTTPS──> Caddy ─┬─ ship.<domain>/api/*  ──> Fastify :3001 (127.0.0.1)
                           ├─ ship.<domain>/*      ──> /srv/ship/app/web    (files)
                           └─ <label>.<sites domain> ─> /srv/ship/sites/<label> (files)
                                                        missing → departed page, 404

 Fastify process
   onRequest hook: Origin check
   routes ──> admit() ──> transaction: re-check limits + insert row ──> queue.push(id)
   queue (1 running) ──> pipeline/run.ts:
        fetch ─> detect ─> install ─> build ─> validate ─> badge ─> publish ─> cleanup
          │                   │          │
          └─ each log line ─> logbus ──> SQLite build_logs ──> SSE subscribers
   every 5 min ──> expire.ts: depart, sweep temp folders, purge old rows
```

The step names above are the ones used everywhere: in `status`, in log
lines and in this doc. `fetch` includes extraction.

### Statuses and stamps

| `status` | Stamp | Set when |
|---|---|---|
| `queued` | QUEUED · #n | Admitted, waiting |
| `fetching`, `installing`, `building`, `publishing` | LOADING | That step starts. `detect`, `validate` and `badge` are short and run under `fetching` / `publishing` |
| `live` | LIVE, or FINAL HOUR under 1 h left | Publish succeeds; also restored after a failed redeploy |
| `failed` | FAILED | A first deploy fails, or a restart interrupts it |
| `departed` | DEPARTED | Expiry job deletes the site |
| `scuttled` | SCUTTLED | Owner or admin deletes it |

### Lifecycle fields (ARCHITECTURE 5 `deployments`)

| Field | Set | Meaning |
|---|---|---|
| `created_at` | at admission | |
| `live_at` | first successful publish; never cleared | the site folder has existed |
| `expires_at` | `live_at + 24 h`, once; redeploys don't change it | |
| `ended_at` | on `failed` (first deploy only), `departed`, `scuttled` | the deployment is over |
| `error_code`, `error_message` | on failure; also on a failed redeploy while `status` returns to `live` | |

**Live** (counts against limits, served by Caddy) means
`live_at IS NOT NULL AND ended_at IS NULL`. It does not read `status`,
because during a redeploy `status` shows build steps while the old site is
still served.

### 1. Admission

`POST /api/deployments` (JSON) and `POST /api/deployments/upload`
(multipart) run the same steps. Any refusal creates no row, deletes any
upload, and uses no build attempt.

1. **Origin** (global `onRequest` hook in `server.ts`, section 11).
2. **Rate limit**: `@fastify/rate-limit`, 60/min per IP on all routes,
   10/min on the two deployment POSTs and on `/redeploy`.
3. **Cheap limit checks** (synchronous SQLite reads): paused; free disk;
   global cap; person's live-or-reserved count; attempts in the last 24 h;
   person's in-flight build (only if Q8b is approved); queue length. Doing these first means a
   refused visitor never costs a GitHub call or an upload.
4. **Source validation**:
    *   Repo: parse the URL and branch (section 6). Then, unless it is the
        demo repo, `GET /repos/{owner}/{repo}` (404 or `private: true` →
        REPO_NOT_FOUND; `size` over 102,400 KB → REPO_TOO_LARGE) and, if a
        branch was given, `GET /repos/{o}/{r}/branches/{b}` (404 →
        BRANCH_NOT_FOUND). Results are cached in memory for 5 minutes
        (at most 500 entries), so repeated refusals don't drain the token.
    *   Zip: the id is generated first. The client sends the `name` field
        **before** the `file` part (the form does this; a request with
        `file` first is refused as ZIP_INVALID). The file streams to
        `BUILDS_DIR/<id>/upload.zip` with the multipart `fileSize` limit of
        10 MB; after the stream ends, `file.truncated` → ZIP_TOO_LARGE.
        Then yauzl reads the **central directory only**: valid zip; at most
        500 **file** entries (entries ending in `/` are folders and don't
        count); no `node_modules` path segment; no symlink entries
        (`(externalFileAttributes >>> 16) & 0o170000 === 0o120000`); total
        declared size ≤ 50 MB. Nothing is extracted yet.
5. **Name**: clean the project name, check reserved and brand lists
   (section 6; behaviour depends on Q2).
6. **Commit**, in one synchronous better-sqlite3 transaction with no
   `await` inside: run step 3 again (the GitHub call or upload may have
   taken seconds, and a parallel request may have been admitted), insert the
   deployment `queued`, insert a `build_attempts` row. Then create the
   manage token, push to the queue, and return
   `{ id, label, manageToken, status }`.

**Reserved slots.** A first deploy that is queued or building counts toward
the person's live limit and the global cap, as if it were already live.
Otherwise 24 live sites plus 6 admitted builds would end as 30 live sites.
Redeploys don't reserve a slot (they already hold one).

### 2. Identity, limits, demo

*   **Client IP**: in production, Fastify `trustProxy: '127.0.0.1'`, so
    `req.ip` comes from Caddy's `X-Forwarded-For`. IPv4-mapped IPv6
    (`::ffff:1.2.3.4`) becomes plain IPv4 first. Other IPv6 addresses are
    expanded and cut to their first four groups (the /64). Then
    `HMAC-SHA256(IP_HASH_SECRET, value)` as hex.
*   **GitHub identity**: from the signed session cookie (section 10).
*   **Person match** (same SQL predicate everywhere):
    `owner_ip_hash = :ip OR (:gh IS NOT NULL AND owner_github_id = :gh)`.
*   **Demo repo**: source type `repo` or `github`, owner and repo equal to
    `AwwwRyan` / `ship-demo` (case-insensitive), no branch given or the
    default branch, root `/`. A constant in `packages/shared`.
*   **Raw IPs never reach disk.** Fastify's request logger is configured to
    log method, URL, status and response time only. Otherwise journald
    would hold raw IPs, against DECISIONS.
*   **`project_key` is not used.** Redeploy is decided by the manage token
    (Q5), so the column is dropped from the schema
    ([Doc updates](#doc-updates-on-approval)).

### 3. Queue

An array of deployment ids in memory, plus a `running` id.

*   `push(id)` appends, except a demo-repo job, which goes after any other
    demo jobs but before every non-demo job. The demo's run time is known
    and short; this stops one slow untrusted build from holding a
    recruiter for 5 minutes.
*   `pump()` does nothing if paused or already running. Otherwise it
    shifts the first id, runs the pipeline, and calls `pump()` again once
    the run's cleanup has finished.
*   **Memory wait (D19)**: on Linux, before starting a job, `pump()` reads
    `MemAvailable` from `/proc/meminfo`. If it is below
    `BUILD_MIN_AVAILABLE_MB`, the job stays `queued`, a `status` event
    carries `waiting: "memory"` (the manifest label shows "Waiting for
    memory"), and `pump()` checks again every 5 s. Skipped on Windows. The
    threshold is picked in M4 and confirmed in M10.
*   Queue position (`QUEUED · #n`) is the index + 1, sent on the stream
    whenever the queue changes.
*   `paused` is stored in `settings` and mirrored in memory.
*   Scuttling a queued deployment removes it from the array.

### 4. The pipeline (`pipeline/run.ts`)

A single 5-minute `AbortController` starts when the job leaves the queue.
Every step takes its `signal`.

1. **fetch** → `BUILDS_DIR/<id>/src/` (status `fetching`)
    *   Repo: `GET https://api.github.com/repos/{o}/{r}/tarball/{ref}` with
        the token; `fetch()` follows the redirect to `codeload.github.com`
        and drops the `Authorization` header there because the origin
        changes. Abort if the redirect goes anywhere else. The web stream
        becomes a Node stream (`Readable.fromWeb`) and goes through a byte
        counter (abort past 100 MB compressed) into `tar.x` via
        `stream/promises.pipeline`. The `filter` callback sees each entry
        **before** `strip: 1` removes the `owner-repo-sha/` prefix, so it
        removes that prefix itself before applying the rules below and the
        root folder match. Entries outside the root folder are skipped, so
        the 500-file limit counts the root folder only (Q3). Link entries
        are refused by `entry.type` (`SymbolicLink`, `Link`); for tar the
        header `size` is the exact byte count, so summing it in `filter`
        enforces 50 MB. *(node-tar v7 option names are checked with
        context7 in M6.)*
    *   Zip: yauzl `open` on `upload.zip` (entry sizes are validated by
        default), extract entry by entry with the rules below, counting
        bytes actually written. If every entry shares one top-level folder,
        it is stripped (SPEC 3.3).
    *   **Entry rules** (`pipeline/extract.ts`), before any byte is
        written: normalize; refuse absolute paths and `..` segments;
        resolve against the target and check it stays inside
        (`paths.ts`); refuse links and anything that isn't a file or
        folder; refuse any `node_modules` segment; at most 500 files;
        at most 50 MB. The first breach aborts with its error code.
    *   Root folder must exist after extraction (ROOT_NOT_FOUND).
2. **detect** (`pipeline/detect.ts`): read `package.json` with
   `fs.readFile` + `JSON.parse` in try/catch (never `require`). Order (Q4):
   `next` → UNSUPPORTED_NEXT; `vite` → Vite; `react-scripts` → CRA;
   `index.html` at root → static; else UNSUPPORTED. For Vite and CRA:
    *   Lockfile: `package-lock.json` → `npm ci`; otherwise `npm install`
        plus a log line; `yarn.lock` / `pnpm-lock.yaml` add a warning line.
    *   **Lockfile sources** (read as data on the host): every `resolved`
        URL in `package-lock.json` must start with
        `https://registry.npmjs.org/`, and no dependency spec in
        `package.json` may be a git, file, link, URL or tarball spec.
        Otherwise LOCKFILE_SOURCE. This stops a lockfile from pointing
        npm at internal addresses or at large downloads (R6).
3. **install** (status `installing`): section 5.
4. **build** (status `building`): section 5.
5. **validate** the output folder (`dist/`, `build/` or the root; for built sites the release container runs first): walk
   with `lstat` (links are never followed). Only regular files and
   folders (a FIFO would hang a read). `index.html` present (NO_INDEX).
   ≤ 200 files, ≤ 20 MB. Extensions on the SPEC 13 allowlist: built output
   fails on anything else; static sites skip it with one log line (Q3).
6. **badge**: in each `.html` / `.htm` file, insert
   `<script src="<APP_ORIGIN>/badge.js" data-ship="<id>" data-expires="<ms>" defer></script>`
   before the **last** `</body>` (case-insensitive), or append it.
7. **publish** (status `publishing`, `pipeline/publish.ts`): copy files to
   `SITES_DIR/.incoming-<id>/`, setting modes explicitly (files `0640`,
   folders `0750`; the setgid `sites/` folder gives group `caddy`). For
   built sites, the **release** container (section 5) has already made the
   output readable, since a build can write `0600` files owned by uid 10001. Re-read the row: if it is
   now `scuttled`, or `expires_at < now`, discard the copy and stop. Then
   rename into `SITES_DIR/<label>/` (redeploy: section 4.1). Set `live`,
   `live_at` and `expires_at` if unset, and increment `total_shipped` on a
   first deploy only, all in one transaction.
8. **cleanup** (`finally`): if a container may still exist,
   `docker rm -f ship-build-<id>` and wait for it to finish; then, if a
   container step ran, run the cleanup container (section 5); then
   `rm -rf BUILDS_DIR/<id>/`; finish the
   `build_attempts` row; emit `done`. Only then does `pump()` start the
   next job, so two build containers never overlap.

**Timeout.** On abort, the step kills the spawned `docker` CLI child, then
`docker rm -f ship-build-<id>`, and waits for the container to be gone
before cleanup. A first deploy ends `failed` / TIMEOUT.

#### 4.1 Redeploy

`POST /api/deployments/:id/redeploy` with `X-Manage-Token`, no body. Repo
and GitHub sources only (Q5): the stored source is fetched again. A zip
deployment gets REDEPLOY_ZIP, and its owner scuttles and ships again. The
deployment must be live. It uses
a build attempt but no live slot, and admission's other checks apply.

*   **Start**: delete the deployment's `build_logs`, start `seq` at 1 again,
    and send `event: reset` on its SSE streams. SSE event ids are
    `<attemptId>-<seq>`, so a `Last-Event-ID` from an older run is ignored.
*   **Status**: goes through the build steps; `live_at`, `expires_at` and
    the served folder are untouched. The manifest label shows the step
    stamp plus "Current version stays live".
*   **Publish**: rename `SITES_DIR/<label>` to `.old-<id>-<ts>`, rename the
    new folder in, delete the old one. If the second rename fails, rename
    the old one back.
*   **Failure** (any step): `status` returns to `live`, `ended_at` stays
    null, `error_code` / `error_message` hold the failure, and the label
    shows LIVE with "Last redeploy failed at <step>". The old site keeps
    serving.
*   **Expiry or scuttle during a redeploy**: publish re-reads the row and
    discards the new build (step 7). That check alone prevents a departed
    site from coming back.

### 5. The sandbox (`pipeline/sandbox.ts`)

`dockerRunArgs(id, step, platform)` returns a `string[]`. The only value
from outside the code is the deployment id, checked against
`^[a-hjkmnp-z2-9]{4}$` (the SPEC 6 alphabet) before use.

| | install | build | release ✱ | cleanup ✱ |
|---|---|---|---|---|
| Network | `--network bridge` | `--network none` | `--network none` | `--network none` |
| Command | `npm ci --ignore-scripts --no-audit --no-fund` (or `npm install …`) | `npm run build` | `chmod -R a+rX /work/<dist or build>` | `find /work -mindepth 1 -delete` |
| Time | shares the 5-minute deadline | shares the deadline | shares the deadline | 60 s |

Release and cleanup are fixed argument arrays with no shell and no user
input; the output folder name comes from detection (`dist` or `build`).
They exist only because of the uid change (Q12); without it, neither runs.

Flags common to all three, as in ARCHITECTURE 7 except where Q12 proposes
a change (marked ✱):

```text
docker run --rm --name ship-build-<id> --pull never ✱
  --memory 512m --memory-swap 1536m --cpus 1 --pids-limit 256
  --cap-drop ALL --security-opt no-new-privileges
  --read-only --tmpfs /tmp:rw,size=64m ✱
  --user 10001:10001 ✱ (omitted on Windows dev)
  -e HOME=/tmp -e npm_config_cache=/work/.npm-cache ✱ -e npm_config_update_notifier=false
  --mount type=bind,source=<abs BUILDS_DIR/id/src>,target=/work ✱
  -w /work
  node:24-bookworm-slim@sha256:<digest> ✱
```

*   ✱ `--pull never` makes "a build never pulls" enforced, not assumed.
*   ✱ npm cache in `/work` instead of `/tmp`, and `/tmp` cut to 64 MB:
    `tmpfs` pages count against the container's 512 MB memory limit, so a
    cache there takes RAM from the build.
*   ✱ `--mount` instead of `-v`: named fields, no splitting on the
    Windows drive-letter colon, and an error if the source is missing.
*   ✱ uid 10001: a user that owns nothing on the host and is not in the
    `docker` group (ARCHITECTURE has the `ship` uid, which is root-
    equivalent through that group). Before the install step, the API makes
    the extracted folders `0777` and files `0644` so 10001 can write
    `node_modules` and the output. Files the container creates belong to
    10001: `ship` may not be able to read them (a build can write `0600`)
    and can't delete them. So the **release** container makes the output
    readable before validation, and the **cleanup** container deletes
    everything as 10001 before the API removes the folder.
*   ✱ image: Q10.

The process is started with `spawn('docker', args, { stdio: ['ignore',
'pipe', 'pipe'] })`. Output goes to `logbus` (section 7), which owns the
line rules. The exit code decides success: non-zero → BUILD_FAILED with the
step name.

On startup, `docker ps -aq --filter name=ship-build-` finds leftovers, which
are removed with `docker rm -f`.

### 6. Names (`names.ts`)

*   **Repo URL**: strip `https://`, `http://`, `www.`; host must be
    `github.com`; owner `^[A-Za-z0-9-]{1,39}$`; repo
    `^[A-Za-z0-9._-]{1,100}$` without a trailing `.git`; optional
    `/tree/<branch>` where everything after `tree/` is the branch. Anything
    else → BAD_REPO_URL.
*   **Branch** (URL or field): `^[A-Za-z0-9._/-]{1,255}$`, no `..`, no
    `//`, does not start with `/` or `-`, does not end with `/` or `.lock`.
    Each `/`-separated part is `encodeURIComponent`-ed when placed in a
    GitHub API path. Otherwise BRANCH_NOT_FOUND (same copy as a missing
    branch).
*   **Root folder**: `path.posix.normalize`, must not contain `..`.
*   **Project part**: SPEC 6 cleaning (lowercase, runs outside `[a-z0-9]`
    become `-`, trim, 40 chars, empty → `site`), then `<project>-<id>`, the
    regex and 63-char check. Unicode is removed by the cleaning, so
    look-alike letters can't reach a subdomain label.
*   **Blocklist**: checked on the label and on the label with `-` removed
    (catches `pay-pal`). Look-alike digits (`g00gle`) are not chased.
*   **Id**: 4 characters from the SPEC 6 alphabet with `crypto.randomInt`;
    retried on a `UNIQUE` conflict.

### 7. Logs and live updates

**logbus** (`logbus.ts`) owns every log rule, so they live in one place:

*   Container output is split into lines with a bounded buffer: past 500
    characters without a newline, the rest of that line is discarded until
    the next newline. A build that prints a gigabyte with no newline can't
    grow API memory.
*   ANSI codes are removed with Node's `util.stripVTControlCharacters`.
*   After 2,000 lines per run, one "log truncated" line is stored and
    sent; later output is read and thrown away (so the container never
    blocks on a full pipe) and is not sent to subscribers.
*   Each line is written to SQLite first, then sent to subscribers, so a
    reconnect never misses one.

**SSE** (`routes/events.ts`, `GET /api/deployments/:id/events`):

1. `reply.hijack()` (Fastify must not also send a reply), then
   `writeHead(200, { 'Content-Type': 'text/event-stream',
   'Cache-Control': 'no-cache' })`.
2. Stored lines are sent by iterating the query (better-sqlite3
   `.iterate()`), honouring `reply.raw.write` backpressure, from after the
   `Last-Event-ID` seq when it belongs to the current attempt.
3. A `status` event (fields in section 8), then live `line`, `status`,
   `reset` and `done` events from the bus. Unsubscribe on `close`.
4. A comment line every 25 s keeps proxies from closing the stream.

SSE stays under the normal rate limit (EventSource only reconnects after a
drop). Open streams are capped at 20 per IP and 100 in total; past that the
request gets 503 and the browser's EventSource retries.

### 8. API contract

Errors: `{ "error": { "code", "message", "details"? } }`, message from
`packages/shared/src/errors.ts`. New copy (marked **new**) is proposed in
Q11.

**Refused at admission (HTTP error, no deployment created):**

| Code | HTTP | Message | `details` |
|---|---|---|---|
| BAD_ORIGIN | 403 | "Ship only accepts this from its own page." **new** | |
| RATE_LIMITED | 429 | "Too many requests. Try again in a minute." **new** | |
| PAUSED | 503 | SPEC 12 | |
| GLOBAL_CAP | 503 | SPEC 5 | `nextExpiryAt` |
| QUEUE_FULL | 503 | SPEC 12; also used when free disk is low (Q11) | |
| LIVE_LIMIT | 429 | SPEC 5 | `deployments: [{ id, label }]` |
| ATTEMPT_LIMIT | 429 | SPEC 12 | `resetAt` |
| BUILD_IN_FLIGHT **(Q8b)** | 429 | "You already have a build running. Wait for it to finish." **new** | `id` |
| BAD_REPO_URL | 400 | SPEC 12 | |
| REPO_NOT_FOUND | 422 | SPEC 12 | |
| BRANCH_NOT_FOUND | 422 | SPEC 12 | |
| REPO_TOO_LARGE | 422 | "This repo is bigger than 100 MB. Ship is for small static sites." **new** | |
| NAME_NOT_ALLOWED | 422 | SPEC 6 | |
| ZIP_TOO_LARGE | 413 | SPEC 12 | |
| ZIP_INVALID | 422 | SPEC 12 ("That file isn't a zip Ship can open."); also links and unsafe paths in a zip | |
| TOO_MANY_FILES | 422 | SPEC 12 | |
| NODE_MODULES | 422 | SPEC 12 | |
| NOT_FOUND | 404 | "There's no shipment with that id." **new** | |
| FORBIDDEN | 403 | "That isn't your shipment to change." **new** (missing or wrong manage token) | |
| NOT_LIVE | 409 | "Only a live site can be redeployed." **new** | |
| REDEPLOY_ZIP | 409 | "Zip shipments can't be redeployed. Scuttle this one and ship the new zip." **new** (added after Q11; the UI hides Redeploy for zips, so only API callers see it) | |

**Failed during the pipeline (stored on the deployment, shown on the
manifest label):** ROOT_NOT_FOUND, TOO_MANY_FILES, NODE_MODULES (SPEC 12);
UNSAFE_ARCHIVE "This repo contains links or paths Ship doesn't accept."
**new**; UNSUPPORTED_NEXT, UNSUPPORTED (SPEC 4); LOCKFILE_SOURCE "The
lockfile points at packages outside the npm registry. Ship only installs
from npm." **new**; BUILD_FAILED, TIMEOUT, OUTPUT_TOO_LARGE,
OUTPUT_TOO_MANY, OUTPUT_DISALLOWED (SPEC 12); NO_INDEX "The build didn't
produce an index.html." **new**; INTERRUPTED "Ship restarted during this
build. Try again." **new**.

**Response shapes** (`packages/shared/src/api.ts`):

*   `PublicDeployment`: `id, label, url, sourceType, origin` (`owner/repo`
    or zip name), `branch, root, framework, status, step, queuePosition,
    error { code, message, step }, createdAt, liveAt, expiresAt, endedAt`.
    No hashes, no IPs, no GitHub id. "Last redeploy failed" is shown when
    `status` is `live` and `error` is set; it is not stored separately.
*   `StatusResponse`: `paused, queueLength, liveCount, liveCap,
    totalShipped, serverNow`.
*   `MeResponse`: `identity` (`{ type: "anonymous" }` or
    `{ type: "github", login }`), `liveCount, liveLimit, attemptsLeft,
    attemptsResetAt, deployments: PublicDeployment[]` (live, plus ended in
    the last 7 days; Q7), `serverNow`.
*   SSE: `line { seq, at, step, text }`, `status` (a `PublicDeployment`
    plus `serverNow`), `reset {}`, `done { status }`.

### 9. Expiry, restart and reconciliation (`pipeline/expire.ts`)

**Every 5 minutes, and once at boot:**

*   Live rows with `expires_at < now`: delete `SITES_DIR/<label>/`; set
    `departed`, `ended_at`. (A redeploy in progress finds the row expired
    at publish and discards its build.)
*   Delete `.incoming-*` and `.old-*` folders in `SITES_DIR` older than
    10 minutes. (After a crash, boot reconciliation runs first and restores
    any `.old-*` still needed.)
*   Delete folders in `BUILDS_DIR` older than 10 minutes that are not the
    running job and not a queued zip upload.
*   Delete deployments and their logs with `ended_at` older than 7 days,
    and `build_attempts` older than 24 hours.

**At boot, before listening:**

1. Rows in `queued`, `fetching`, `installing`, `building`, `publishing`:
   a first deploy becomes `failed` / INTERRUPTED with `ended_at`; a
   redeploy (has `live_at`) returns to `live` with INTERRUPTED as its
   last-redeploy error.
2. **Reconcile `SITES_DIR` with the database.** If a live row's label
   folder is missing but an `.old-<id>-*` exists, rename it back. Delete
   any label folder that has no live row. This covers a crash between the
   two renames, or between the rename and the database update.
3. Remove leftover `ship-build-*` containers; empty `BUILDS_DIR` (using a
   cleanup container per folder on Linux, since uid 10001 owns the files).
4. Run the expiry job once.

### 10. Auth (M7)

*   `GET /api/auth/github/start`: random `state` in a short-lived signed
    cookie; redirect to GitHub with no scopes.
*   `GET /api/auth/github/callback`: check `state`; exchange the code;
    `GET /user`; store `{ githubId, login }` in a signed cookie
    (`Secure; HttpOnly; SameSite=Lax; Path=/`) named `__Host-ship_session`
    in production. The `__Host-` prefix stops a deployed site from planting
    a cookie with the same name. In dev (plain HTTP) it is `ship_session`
    without `Secure`, since browsers refuse `__Host-` cookies without it.
    The GitHub access token is not kept.
*   `GET /api/github/repos` (in `routes/auth.ts`): uses the **server** token
    to call `GET /users/{login}/repos?type=owner&sort=pushed&per_page=100`,
    because the session keeps no user token (SPEC 3.2). Search filters
    that list in the browser.
*   `POST /api/auth/logout`: clears the cookie.
*   If `GITHUB_CLIENT_ID` is unset, these routes return 404 and the landing
    hides Connect GitHub.

### 11. Request security (`server.ts`)

*   **Origin rule** (`onRequest`, every method except GET and HEAD):
    a request with a valid admin bearer token is exempt; otherwise the
    `Origin` header must equal `APP_ORIGIN`, and a missing or different
    one gets BAD_ORIGIN. Browsers always send `Origin` on these requests.
    Why: deployed sites are same-site with the app while they share
    `aryansrivastava.dev`, so `SameSite=Lax` cookies don't stop a deployed
    site posting to the API with a visitor's session (R3). If Q1 moves
    sites to their own domain, this becomes a second layer.
*   **Admin**: `Authorization: Bearer <ADMIN_TOKEN>` compared with
    `crypto.timingSafeEqual` on SHA-256 digests. If `ADMIN_TOKEN` is unset,
    admin routes return 404.
*   **Manage token**: `X-Manage-Token`, SHA-256, `timingSafeEqual`.
*   **Framing**: the app's Caddy block sends
    `Content-Security-Policy: frame-ancestors 'none'` and
    `X-Content-Type-Options: nosniff`, so no site can frame Ship and trick
    a click on Scuttle or Connect GitHub (INFRA change).
*   **Badge**: a deterrent, not a control. A site's own script can remove
    it. R1 does not rely on it.
*   **Site sandbox (Q1)**: the sites Caddy block and `devSites.ts` send
    `Content-Security-Policy: sandbox allow-scripts allow-popups` and
    `Access-Control-Allow-Origin: *` on every response, alongside
    `X-Robots-Tag`. The page runs with an opaque origin: no cookie access,
    no storage, no form submission, and its requests to Ship's API arrive
    as cross-site with `Origin: null`, so the Origin rule refuses them
    and SameSite cookies aren't sent. The badge is a classic
    `<script src>` and still runs. M4/M5 verify with Playwright that the
    vite-react and cra fixtures render and the badge shows under these
    headers.

### 12. Web app

*   **Routing**: no router library. `router.ts` exports a `useRoute()` hook
    over `location.pathname`, `history.pushState` and `popstate`, for `/`,
    `/d/:id`, `/mine` and a not-found view.
*   **State**: React state and `fetch`; no state library.
    `useDeployment(id)` wraps `EventSource` and returns
    `{ deployment, lines, connected }`.
*   **Landing → build view**: after a successful POST, store the token,
    push `/d/<id>`, render the build view in the same tree. The transition
    is CSS transform and opacity (DESIGN 7); emil-design-eng sets the
    details in M5.
*   **Redeploy** lives only on the deployment page (`/d/<id>`), next to
    Scuttle. The landing form never asks; shipping again creates a new
    deployment or hits LIVE_LIMIT, which links to the existing sites.
*   **Components** (`.tsx` with a `.css` beside it): `Header`,
    `SourceTabs`, `RepoForm`, `MoreOptions` (a `<button aria-expanded>`
    disclosure with branch and root folder), `ZipForm`, `GitHubPicker`,
    `ManifestLabel`, `Stamp`, `Barcode`, `Countdown`, `BuildLog`, `Ticket`,
    `Notice` (limits, paused, errors), `ConfirmScuttle` (a native
    `<dialog>` with the SPEC 10 copy).
*   **Tokens**: `tokens.ts` wraps every `localStorage` call in try/catch; if
    storage fails, Scuttle and Redeploy are hidden (SPEC 10).
*   **Countdown**: uses `serverNow` from the last response to correct the
    browser clock.
*   **Fonts**: four `@fontsource` packages, listed weights only. Package
    names are checked with context7 in M2.
*   **Badge** (`apps/web/public/badge.js`): plain JS, no build step. Reads
    `data-expires` from its own `<script>` tag, renders a closed Shadow DOM
    pill, ticks every second, shows "departing" at zero, collapses to a dot
    on click. No network call.

### 13. Configuration

`config.ts` reads these at startup. `NODE_ENV=production` marks
production; anything else is dev. In production, a missing **required**
variable stops startup with its name.

| Variable | Production | Dev default |
|---|---|---|
| `NODE_ENV` | `production` | unset |
| `PORT` / `HOST` | 3001 / 127.0.0.1 | same |
| `DATA_DIR`, `SITES_DIR`, `BUILDS_DIR` | required | `./.data/data`, `./.data/sites`, `./.data/builds` (created if missing) |
| `BASE_DOMAIN` | required | `ship.localhost` |
| `SITES_DOMAIN` | defaults to `BASE_DOMAIN`; kept so a separate domain stays possible | `ship.localhost` |
| `BUILD_MIN_AVAILABLE_MB` | required; value from M4, confirmed in M10 | ignored on Windows |
| `APP_ORIGIN` | required | `http://localhost:5173` |
| `IP_HASH_SECRET`, `SESSION_SECRET` | required | fixed dev-only strings |
| `ADMIN_TOKEN` | required | unset (admin routes 404) |
| `GITHUB_TOKEN` | required | unset (unauthenticated, 60 req/h) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | optional | unset (Connect hidden) |
| `BUILD_UID`, `BUILD_GID` | 10001 | ignored on Windows |
| `DEV_SERVE_SITES` | must be unset | `true` |

Env vars load from `.env` through Node's `--env-file-if-exists` in dev; in
production, systemd's `EnvironmentFile` (INFRA 8).

If GitHub returns 401 for `GITHUB_TOKEN` (expired), the API logs it at
`error` level with "GITHUB_TOKEN rejected"; INFRA records the token's
expiry date so it is renewed before then.

### 14. Local dev on Windows

*   `npm run dev` runs `scripts/dev.mjs`. Windows can't spawn `npm` or
    `tsc` (`.cmd` shims) without a shell, so it spawns
    `process.execPath` (node) on the JavaScript entry points: first
    `typescript/bin/tsc -b` to completion (so `dist/` exists), then
    `tsc -b --watch`, `node --watch --env-file-if-exists=.env
    apps/api/dist/server.js`, and `vite/bin/vite.js` with `cwd: apps/web`.
    Ctrl-C stops all three.
*   Sites in dev: `http://<label>.ship.localhost:3001` (Chrome and Edge
    resolve `*.localhost`).
*   **Spike at the start of M4**: Docker Desktop bind mounts from NTFS are
    slow for `node_modules`, and npm's `.bin` symlinks can fail on them. If
    `npm ci` for the CRA fixture takes over 3 minutes locally, `BUILDS_DIR`
    moves into the WSL2 filesystem for dev. Production (Linux) is not
    affected.

--------------------------------------------------------------------------------

## Alternatives Considered

### A. A separate build worker process instead of an in-process queue

*   **Pros**: an API crash doesn't lose the running build; the worker could
    run as another user.
*   **Cons**: a second Node process (~50 MB) on a box whose budget has no
    room for it (ARCHITECTURE 8); both still need the docker group.
*   **Outcome**: Rejected by author. DECISIONS (Stack) chose in-process;
    restart recovery covers the crash case.

### B. WebSockets or polling instead of SSE

*   **Pros**: polling needs no streaming code; WebSockets are two-way.
*   **Cons**: polling once a second shows log lines up to a second late and
    sends 60 requests a minute per viewer, the whole rate limit; WebSockets
    need a plugin, and nothing flows from browser to server during a build.
*   **Outcome**: Rejected by author. `EventSource` is built into browsers,
    reconnects with `Last-Event-ID`, and passes through Caddy with
    `flush_interval -1`.

### C. `dockerode` instead of the docker CLI

*   **Pros**: typed API; no child processes in the API's cgroup.
*   **Cons**: a dependency that talks to the Docker socket directly; more
    surface to audit than one argument-array builder.
*   **Outcome**: Rejected by author, already decided in DECISIONS (Safety,
    "Docker via `spawn` with argument arrays").

### D. Node's built-in `node:sqlite` instead of `better-sqlite3`

*   **Pros**: no native addon to install on Windows or the server.
*   **Cons**: marked "release candidate" stability in Node 24 docs, not
    stable; DECISIONS (Stack) already chose better-sqlite3, which ships
    prebuilt binaries for Node 24 on Windows and Linux x64.
*   **Outcome**: Not proposed. On record for later.

### E. Prebuilt demo output

*   **Pros**: the demo would go live in seconds and never depend on npm.
*   **Cons**: the recruiter would not see a real build.
*   **Outcome**: Rejected by author, already decided in DECISIONS (Product,
    "Builds happen on Ship").

### F. Stronger sandbox: gVisor, `userns-remap`, rootless Docker

*   **Pros**: gVisor intercepts system calls, so a kernel bug is much harder
    to reach. `userns-remap` maps container root to an unprivileged host
    range. Rootless Docker removes the root-equivalent docker group.
*   **Cons**: gVisor adds a per-container sandbox process and is known to
    slow file-heavy work such as `npm ci`, on a 1-CPU, 512 MB budget
    already near the 5-minute limit; it also isn't available on Docker
    Desktop for dev, so dev and prod would differ. `userns-remap` shifts
    every bind-mount uid, which needs extra ownership handling for
    `BUILDS_DIR` and `SITES_DIR`. Rootless Docker changes the INFRA install
    and the cgroup setup that the memory limits rely on.
*   **Outcome**: Rejected by author for v1, unmeasured. The cheap part of
    the same idea is taken: uid 10001 outside the docker group (Q12).
    Measuring gVisor on the real server is in Future Improvements.

### G. A site-name field instead of a fallback name (Q2)

*   **Pros**: the developer picks a readable name.
*   **Cons**: a new field and refusal state on the recruiter's form, against
    PRODUCT ("developer features must not clutter the recruiter path") and
    SPEC 1's "no build settings".
*   **Outcome**: Not recommended; Q2 recommends the fallback instead.

--------------------------------------------------------------------------------

## Risks & Mitigations

Ordered by how badly they hurt the project's main requirement: the
portfolio stays up and the recruiter demo works. The R numbers are stable
labels used elsewhere in this doc, not ranks.

| # | Risk | Effect | Mitigation |
|---|---|---|---|
| R1 | A phishing page on a subdomain gets `aryansrivastava.dev` flagged by Safe Browsing | The portfolio shows a browser warning page | **Accepted risk** (Q1). Mitigations: blocklist, `noindex`, 24 h expiry, limits, badge, admin scuttle, Google Search Console alerts on `aryansrivastava.dev` (INFRA: confirm the domain is verified). The sandbox (section 11) also blocks credential forms |
| R2 | Deployed sites set cookies for `.aryansrivastava.dev`: cookie bombing (oversized cookies make every request to the portfolio fail with 400/431 for that visitor) or overwriting portfolio cookies | A visitor who opened a hostile site can't load the portfolio | Closed by the CSP sandbox (section 11): site JS can't set cookies, and Caddy never sends `Set-Cookie` for sites |
| R13 | The free AWS credit ends 2027-06-06 | Server stops, portfolio down | INFRA 1; Aryan's calendar |
| R14 | A build fills the disk (large installs, or a build script writing in a loop) | SQLite, journald and Caddy fail; portfolio affected | `BUILDS_DIR` on its own fixed-size filesystem (a 4 GB loop-mounted ext4 image, INFRA); admission refuses with QUEUE_FULL when free space on `SITES_DIR`'s disk is under 2 GB; lockfile source check (D15) |
| R4 | 512 MB container + portfolio + API + OS exceed 1 GB | Swapping slows the portfolio during builds | One build at a time; memory wait before each build (D19); OOM scores in INFRA. **Pass mark**: portfolio p95 under 1 s during a CRA build, measured in M10 with `curl` timing. If it fails, set `--memory-swap 768m` and re-measure |
| R15 | Global cap or queue filled by one abuser | Recruiter sees "full" or "busy" | Q8: demo jobs first in the queue; optional one in-flight build per person; cap options |
| R3 | A deployed site posts to the API with a visitor's cookies | Deployments created under the visitor's GitHub identity, or logout | Closed by the CSP sandbox (requests are cross-site with `Origin: null`); Origin rule and `__Host-` cookie remain as a second layer |
| R5 | A user's lockfile lacks the Linux native binary for Rollup/esbuild/Rolldown | Many Vite builds fail, possibly the demo | Q10: image chosen by the M4 measurement; demo lockfile made in the build image |
| R6 | During the networked install, npm fetches URLs from the lockfile: internal addresses (cloud metadata at `169.254.169.254`) or huge downloads that make the server an abuse source | Server-side request forgery; AWS abuse reports against the account | Lockfile source check before install (D15) is the main control. INFRA adds one `DOCKER-USER` rule dropping container traffic to `169.254.169.254`, tested at M10. Wider firewall rules are left out: a mistake in them on the shared box could break networking for the portfolio |
| R7 | `GITHUB_TOKEN` expires (fine-grained tokens last at most a year) or the quota drains | Every repo deploy fails | 5-minute lookup cache; demo repo skips lookups; error-level log on a 401; INFRA records the expiry date |
| R8 | The `docker` group is root-equivalent; an API bug becomes root | Full server compromise | No shell strings; one argument builder; only the checked id reaches docker; unit tests on the arguments; containers as uid 10001 |
| R9 | Caddy's `encode` buffers the SSE stream | Log arrives late or all at once | INFRA: move `encode zstd gzip` into the static `handle` only. Checked at M10 |
| R10 | Windows bind mounts slow or break npm in dev | M4 can't be checked locally | M4 spike; WSL2 `BUILDS_DIR` fallback |
| R11 | Redeploy races expiry or scuttle | A removed site comes back | Publish re-reads the row before the swap |
| R12 | Zip or tar headers lie about sizes | Disk fills | Zip: count written bytes, yauzl's size check; tar: header size is exact; 100 MB cap on the download |

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & privacy**: CLAUDE.md Hard rules, sections 1, 4, 5, 11 and
    risks R1–R3, R6, R8, R12. security-guidance findings block each
    milestone.
*   **Memory**: measured in M9 locally and in M10 on the server, by reading
    the `ship-api` cgroup's `memory.peak` during a CRA build (this includes
    the docker CLI children, which `process.memoryUsage()` misses). Target
    under 200 MB with at least 40 MB to spare. Nothing holds a whole
    upload, tarball or log in memory.
*   **Rollout**: M10, following INFRA with Aryan running each command.
    Rollback: stop `ship-api` and restore `/etc/caddy/Caddyfile` from the
    `.bak-<date>` copy made in INFRA 7, then reload Caddy. The portfolio
    blocks are never edited.

--------------------------------------------------------------------------------

## Open Questions

Each needs Aryan's answer before the milestone named. Every item has the
same shape: **Problem**, **Options**, **Recommendation**, **If unanswered**
(what Claude builds when it reaches that milestone without an answer).

**Q1. Separate domain for deployed sites. Decide before M3.**
*   **Problem**: sites under `aryansrivastava.dev` share the portfolio's
    registrable domain. That allows R1 (Safe Browsing flags the parent
    domain), R2 (cookie bombing against the portfolio, not fixable in
    code) and R3 (cross-site posts look same-site). Vercel and GitHub Pages
    serve user sites from separate domains for these reasons.
*   **Options**: (a) keep the decided layout and accept R1–R2; (b) buy a
    separate domain only for sites (about US$10 a year, its own Cloudflare
    zone, token and wildcard certificate; `SITES_DOMAIN` env var; the app
    stays at `ship.aryansrivastava.dev`).
*   **Recommendation**: (b). The code change is one env var; the INFRA
    change is a second DNS zone and Caddy block. Deciding before M3 means
    the badge, the departed page and dev are built for the final layout.
*   **If unanswered**: build with `SITES_DOMAIN` defaulting to
    `BASE_DOMAIN` (option a), so either works at M10.

**Q2. Repo names that hit the reserved or brand list. Before M3.**
*   **Problem**: the subdomain label comes from the repo name, and only the
    zip tab has a name field. `awwwryan.github.io` (becomes
    `awwwryan-github-io`), or repos named `docs`, `app` or `secure-notes`,
    would be refused with "Try another" and nothing to change. The reserved
    list can never collide with a real subdomain anyway, since every label
    ends in `-<id>`.
*   **Options**: (a) refuse as SPEC says; (b) add a site-name field
    (Alternative G); (c) for repo and GitHub sources, replace a blocked name
    with `site` and add one log line ("name not allowed, using site").
*   **Recommendation**: (c). No UI, still blocks `paypal-login`-style
    names. Zip uploads keep the name field and the refusal.
*   **If unanswered**: (a), exactly as SPEC 6.

**Q3. Plain static repos and file limits. Before M3.**
*   **Problem**: a static site is served from its root, and SPEC 13 fails
    the publish for any file outside the allowlist. Most repo roots have
    `README.md`, `LICENSE` (no extension), `.gitignore` or `.github/`, so
    most plain static repos would fail. Separately, SPEC 5's 500-file
    limit doesn't say whether it counts the whole repo or the chosen root
    folder.
*   **Options**: (a) as written; (b) for static sites, skip non-allowlisted
    files and every dotfile or dot-folder with one log line, and keep the
    strict rule for built output (`dist/`, `build/`); count the 500 files
    inside the root folder only.
*   **Recommendation**: (b). A build that emits `.php` or `.exe` is still
    refused; a README no longer is.
*   **If unanswered**: (a).

**Q4. `package.json` with no build tool. Before M4.**
*   **Problem**: SPEC 3.3 says a project without a build script is served
    as static; SPEC 4 refuses "other `package.json` with no supported
    tool". A repo with `index.html` plus a `package.json` for Prettier
    matches both.
*   **Options**: (a) refuse; (b) serve it as static when `index.html` is at
    the root.
*   **Recommendation**: (b), with the detection order in section 4 step 2.
*   **If unanswered**: (a).

**Q5. How a redeploy is triggered. Before M8.**
*   **Problem**: SPEC 5 says "same person + same source" is a redeploy,
    which suggests detecting it on a normal POST. ARCHITECTURE 6 has a
    separate `/redeploy` endpoint that needs the manage token. With
    detection by person, a second recruiter on the same office IP who
    ships the demo would replace a colleague's site, against DECISIONS
    "Two people deploying the same repo = two deployments".
*   **Options**: (a) detect on POST by person and source; (b) redeploy only
    through `/redeploy` with the manage token; a POST is always a new
    deployment.
*   **Recommendation**: (b), as section 4.1, with the Redeploy button only
    on `/d/<id>`. The SPEC 5 wording changes to "same browser (manage
    token) + same deployment". With (b), the `project_key` column is no
    longer used and is dropped. A smaller follow-up: zip redeploy needs a
    second upload path on `/redeploy`. Repo-only redeploy for v1 (zip
    owners scuttle and ship again) would remove it.
*   **If unanswered**: (b) for repo and zip sources, since ARCHITECTURE
    already has the endpoint.

**Q6. Build view layout. Before M5.**
*   **Problem**: SPEC 8.2 and DESIGN 7 say the hero collapses to a slim
    bar, log on the left, manifest label on the right. Frame D keeps the
    full hero on the left and puts the manifest label above the log on the
    right, with an orange header strip (DESIGN 6 says ink). Frame E puts
    tickets on top and the log below.
*   **Options**: (a) SPEC 8.2 layout with frame D's console styling;
    (b) frame D as drawn.
*   **Recommendation**: (a). Ink header strip on the manifest label, except
    an orange strip while the deployment is building, the way frame E marks
    the active ticket.
*   **If unanswered**: (a), because SPEC is the authority for screens.

**Q7. "My deployments" page. Before M8.**
*   **Problem**: frame E has a sidebar ("New deploy", "Build queue",
    "Limits") that SPEC doesn't describe, and no API endpoint lists a
    person's deployments.
*   **Options**: (a) frame E with its sidebar; (b) frame E's console look
    with the slim header, a "New shipment" link and a grid of tickets, no
    sidebar; `GET /api/me` returns `deployments`.
*   **Recommendation**: (b). Note that listing by person means people on
    one office IP see each other's tickets (labels and repo names, all
    public anyway); Scuttle still needs the token.
*   **If unanswered**: (b).

**Q8. Keeping the recruiter path open. Before M3.**
*   **Problem**: one person with a few IPs can keep the queue full or fill
    the 25-site cap for a day, and the recruiter then sees "busy" or
    "full".
*   **Options**: (a) demo jobs go first in the queue (built, section 3);
    (b) at most one queued-or-running build per person, refusing a second
    with BUILD_IN_FLIGHT until the first ends; (c) raise the global cap
    (DECISIONS chose 25 to "start conservative"; disk allows far more);
    (d) a separate small cap for demo deploys so they never hit "full".
*   **Recommendation**: (a) now (it changes no limit); (b) only if Aryan
    wants the extra guard, since (a) already covers the recruiter case and
    only 5 jobs can wait at once; (c) to 40 after the M10 memory and disk
    check. (d) adds a limit with its own copy for a case (c) mostly covers.
    Rows tagged (Q8b) are built only if (b) is approved.
*   **If unanswered**: (a) only.

**Q9. Shared office networks. Before M3.**
*   **Problem**: recruiters at one company share an IP, so they share 3
    live sites and 10 builds a day.
*   **Options**: (a) accept; (b) loosen limits for the demo repo.
*   **Recommendation**: (a). The LIVE_LIMIT refusal links to the existing
    sites, so the next recruiter still sees a working one. IPv6 is grouped
    by /64 (D9) so one person can't rotate addresses.
*   **If unanswered**: (a).

**Q10. Build image. Decided by measurement at the start of M4.**
*   **Problem**: `node:24-alpine` uses musl. Vite's bundler and esbuild ship
    native binaries as per-platform optional npm packages, and npm has an
    open issue (npm/cli#4828) where a lockfile made on one platform misses
    other platforms' optional packages. Builds then fail with "Cannot find
    module @rollup/rollup-linux-x64-musl". Whether the glibc image
    (`node:24-bookworm-slim`) fails less often is not yet measured.
*   **Options**: (a) `node:24-alpine`; (b) `node:24-bookworm-slim`.
*   **Recommendation**: build the vite-react and cra fixtures with lockfiles
    made on Windows and macOS in both images, and pick the one with fewer
    failures; Alpine on a tie (smaller). Pin by digest either way.
*   **If unanswered**: the measurement decides.

**Q11. New refusal copy. Before M3.**
*   **Problem**: this design adds refusals SPEC 12 doesn't have.
*   **Options**: approve or edit the copy marked **new** in section 8.
    Also: low free disk reuses QUEUE_FULL ("Ship is busy. Try again in a
    few minutes."), which is wrong if the disk stays full; it should be
    rare enough that its own copy isn't worth it.
*   **Recommendation**: approve as written.
*   **If unanswered**: use the copy as written, and list it for review at
    M9.

**Q12. Sandbox flag changes. Before M4.**
*   **Problem**: ARCHITECTURE 7 lists the exact flags; section 5 proposes
    changes (✱): `--pull never`, `--mount`, npm cache in `/work`, 64 MB
    `/tmp`, uid 10001 with a cleanup container, image per Q10.
*   **Options**: approve all, or name the ones to drop.
*   **Recommendation**: approve all. The uid change is the one that costs
    work: two extra short containers per build (release and cleanup, about
    a second each), folder permission changes before install, and a
    cleanup container per folder at boot. In return, a container escape no
    longer lands as a docker-group user.
*   **If unanswered**: build exactly ARCHITECTURE 7's flags.

--------------------------------------------------------------------------------

## Decisions to record

Claude's calls where the docs are silent and nothing settled changes. They
go into DECISIONS.md on approval.

| # | Decision | Why |
|---|---|---|
| D1 | Origin rule on every non-GET request; bearer admin calls exempt | Deployed sites are same-site with the app; curl sends no Origin |
| D2 | `__Host-ship_session` cookie in production | Stops cookie tossing from deployed sites |
| D3 | Refusals at admission use no build attempt | The attempt limit guards build CPU, which a refusal doesn't use |
| D4 | Repo, branch and size are checked with the GitHub API before queueing, cached 5 minutes; the demo repo skips the check | Distinct SPEC 12 errors right away; refusals can't drain the token |
| D5 | Live = `live_at` set and `ended_at` null; queued or building first deploys reserve a slot | Redeploys stay live while building; caps can't be overshot |
| D6 | Limit checks run again inside the insert transaction | Parallel requests can't both pass |
| D7 | Badge tag carries `data-expires`; no API call | No CORS, no load from site visitors |
| D8 | No router library | Three routes |
| D9 | IPv4-mapped addresses normalized; IPv6 grouped by /64 | Stops address rotation; stops all IPv4 hashing the same |
| D10 | Fastify logger never logs client IPs | DECISIONS: no raw IPs at rest, journald included |
| D11 | `tsc -b` builds `dist/` for dev and prod; no `tsx`, `dotenv` or `concurrently` | Production runs `dist/server.js` (INFRA 8) and dev should run the same; Node built-ins (`--watch`, `--env-file-if-exists`) replace `dotenv` and `concurrently` |
| D12 | Test zips come from a small zip writer in the tests (stored entries, `zlib.crc32`) | Tests don't shell out to `zip` or Python, and no `yazl` dependency |
| D13 | Demo jobs go to the front of the queue | One slow build can't hold the recruiter |
| D14 | SSE: 20 open streams per IP, 100 in total; normal rate limit applies | Bounds memory; no exemption to abuse |
| D15 | Lockfile sources checked on the host before install | Main control for R6 and part of R14 |
| D16 | Admission refuses when free disk is under 2 GB | Builds never start on a nearly full disk |
| D17 | Boot reconciles `SITES_DIR` with the database | A crash mid-publish can't lose a site or leave one without expiry |
| D18 | Each log rule lives in `logbus.ts` with a bounded line buffer | One place for the caps; no memory growth from output without newlines |
| D19 | Linux only: before each build, wait while `MemAvailable` < `BUILD_MIN_AVAILABLE_MB` (status stays `queued`, label shows "Waiting for memory", re-check every 5 s); threshold picked in M4, confirmed in M10 | Added by Aryan: leaves room for the portfolio |

Library details in this doc (node-tar options, yauzl attribute bits,
Fastify hooks, tsconfig flags) are a starting point; each is checked with
context7 at the milestone that uses it.

--------------------------------------------------------------------------------

## Doc updates on approval

Made in the same commit that records the decisions, so the docs stop
disagreeing (CLAUDE.md: "if two docs disagree, stop and ask").

| Doc | Change |
|---|---|
| DECISIONS.md | D1–D18, plus Q1–Q12 with Aryan's answers |
| SPEC.md 5 | Redeploy wording (Q5); new limit if Q8b |
| SPEC.md 6, 13 | Q2 and Q3 outcomes |
| SPEC.md 4 / 3.3 | Q4 outcome |
| SPEC.md 12 | New copy from Q11 |
| ARCHITECTURE.md 4 | `NODE_ENV`, `SITES_DOMAIN`, `BUILD_MIN_AVAILABLE_MB`, `BUILD_UID` default |
| ARCHITECTURE.md 5 | Drop `project_key` (if Q5 = b) |
| ARCHITECTURE.md 6 | Redeploy endpoint details; `/api/me` `deployments`; error shape `details` |
| ARCHITECTURE.md 7 | Q12 flag changes; badge tag; lockfile check; cleanup step |
| ARCHITECTURE.md 3, 10 | Zip-slip and symlink fixtures are generated in tests, not folders |
| INFRA.md | Image pull per Q10; uid 10001; `BUILDS_DIR` loop filesystem; R6 firewall rules; `encode` moved; CSP header; departed page block (section M8); Q1 outcome; `GITHUB_TOKEN` expiry note |

--------------------------------------------------------------------------------

## Additional Resources

*   [SPEC.md](SPEC.md), [DECISIONS.md](DECISIONS.md),
    [ARCHITECTURE.md](ARCHITECTURE.md), [DESIGN.md](DESIGN.md),
    [BUILD-PLAN.md](BUILD-PLAN.md), [INFRA.md](INFRA.md),
    [../PRODUCT.md](../PRODUCT.md)
*   Frames: see [Reference frames](#reference-frames).

## Future Improvements

*   Measure gVisor on the production server; adopt it if `npm ci` time and
    memory allow (Alternative F).
*   Re-attach to a running build container after an API restart, if M10
    shows the API being OOM-killed during builds.
*   A derived build image with the demo's npm cache, so the demo installs
    offline.
*   Admin UI (SPEC 15).

--------------------------------------------------------------------------------

## Detailed Implementation Plan

Rules for every milestone:

*   Work follows BUILD-PLAN order. A milestone ends with its BUILD-PLAN
    "done when" check, plus `npm run typecheck`, `npm run lint` and
    `npm test` passing, then Claude stops and reports to Aryan.
*   Rows tagged **(Qn)** assume that question's recommendation. If Aryan
    picks another option, the "If unanswered" behaviour replaces that row.
*   New dependencies are only those named here. Exact versions are the
    latest stable at M1, checked with context7, and pinned in the lockfile.
*   All packages are ES modules (`"type": "module"`).

### M1: Scaffold

| File | Change |
|---|---|
| `package.json` | Create. `private`, `"type": "module"`, workspaces `apps/*`, `packages/*`, `engines.node >=24`. devDependencies: `typescript`, `@types/node`, `vitest`, `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, `prettier`, `@playwright/test` (ask Aryan about the two ESLint plugins at M1). Scripts: `dev` → `node scripts/dev.mjs`; `build` → `tsc -b && npm run build -w apps/web`; `typecheck` → `tsc -b && tsc --noEmit -p apps/web`; `test` → `tsc -b && vitest run`; `test:e2e` → `playwright test`; `lint` → `eslint .`; `format` → `prettier --write .` |
| `scripts/dev.mjs` | Create. Section 14 |
| `tsconfig.base.json` | Create. `strict`, `noUncheckedIndexedAccess`, `module` and `moduleResolution` `nodenext`, `target` `es2024`, `verbatimModuleSyntax`, `composite` |
| `tsconfig.json` | Create. References `packages/shared`, `apps/api` |
| `eslint.config.js` | Create. Recommended sets; React hooks rules for `apps/web`; ignores `fixtures/**`, `**/dist/**`, `.data/**` |
| `.prettierrc.json`, `.prettierignore` | Create. Ignore `fixtures/**`, `**/dist/**`, lockfiles |
| `.gitignore` | Create. `node_modules/`, `dist/`, `.data/`, `.env*`, `test-results/`, `playwright-report/` |
| `vitest.config.ts` | Create. `test.projects` for `packages/shared`, `apps/api`, `apps/web`, all `environment: 'node'`; `exclude: ['**/e2e/**', '**/node_modules/**', '**/dist/**']` |
| `packages/shared/package.json`, `tsconfig.json` | Create. Name `@ship/shared`; `exports` → `./dist/index.js` (types `./dist/index.d.ts`) |
| `packages/shared/src/limits.ts` | Create. Every SPEC 5 number, log caps, SPEC 13 allowlist, SPEC 6 reserved and brand lists, `DEMO_REPO` |
| `packages/shared/src/status.ts` | Create. `STATUSES`, `Status`, `STEPS`, stamp per status |
| `packages/shared/src/errors.ts` | Create. Section 8 codes, HTTP status, message templates, `message(code, vars)` |
| `packages/shared/src/api.ts` | Create. Section 8 shapes |
| `packages/shared/src/index.ts` | Create. Re-exports |
| `packages/shared/src/errors.test.ts` | Create. Every SPEC 12 message matches SPEC word for word |
| `apps/api/package.json`, `tsconfig.json` | Create. Dependencies: `fastify`, `@fastify/multipart`, `@fastify/rate-limit`, `@fastify/cookie`, `better-sqlite3`, `yauzl`, `tar`, `@ship/shared`; dev: `@types/better-sqlite3`, `@types/yauzl` (tar ships its own types) |
| `apps/api/src/config.ts` | Create. Section 13 |
| `apps/api/src/server.ts` | Create. Fastify, logger without IPs, `trustProxy` in production, `GET /api/status` returning zeros from a `routes/stats.ts` stub |
| `apps/api/src/routes/stats.ts` | Create. Stub `GET /api/status` |
| `apps/web/package.json` | Create. `react`, `react-dom`; dev: `vite`, `@vitejs/plugin-react`, `@types/react`, `@types/react-dom` |
| `apps/web/tsconfig.json` | Create. Extends base but `module` `esnext`, `moduleResolution` `bundler`, `jsx` `react-jsx`, `noEmit` |
| `apps/web/vite.config.ts`, `index.html`, `src/main.tsx`, `src/App.tsx` | Create. `/api` proxy to `http://127.0.0.1:3001`; blank page |
| `apps/departed/index.html` | Create. Placeholder |
| `CLAUDE.md` | Modify. Fill in "Commands" |
| `docs/BUILD-PLAN.md` | Modify. Tick M0, then M1 |

**Check:** BUILD-PLAN M1 "done when" on Windows.

### M2: Landing UI (static)

| File | Change |
|---|---|
| `apps/web/package.json` | Modify. Four `@fontsource` packages |
| `apps/web/src/styles/tokens.css` | Create. DESIGN 3 colours, DESIGN 4 type scale, spacing, motion durations |
| `apps/web/src/styles/base.css` | Create. Reset, font imports, visible focus style, reduced-motion rules |
| `apps/web/src/components/Header.*` | Create. Wordmark, domain, links; `compact` prop |
| `apps/web/src/components/SourceTabs.*` | Create. `role="tablist"`, roving `tabindex`, Left/Right/Home/End |
| `apps/web/src/components/RepoForm.*`, `MoreOptions.*` | Create. Labelled input, Ship it, demo link; disclosure with branch and root folder |
| `apps/web/src/components/ZipForm.*` | Create. Real `<input type="file">` styled as a drop zone, name field |
| `apps/web/src/components/ManifestLabel.*`, `Stamp.*`, `Barcode.*`, `Countdown.*` | Create. DESIGN 6; `example` prop for the landing |
| `apps/web/src/pages/Landing.*` | Create. Hero, form, example manifest label, How it works, Limits (text from `limits.ts`), counter placeholder; phone layout |
| `apps/web/src/App.tsx` | Modify. Render Landing |

**Check:** BUILD-PLAN M2, with Impeccable, emil-design-eng and Unslop
passes and keyboard-only use.

### M3: API core and plain static deploys

| File | Change |
|---|---|
| `apps/api/migrations/001_init.sql` | Create. ARCHITECTURE 5 without `project_key`; indexes on `owner_ip_hash`, `owner_github_id`, `status`, `build_attempts(started_at)`; seed `settings` rows `paused=0`, `total_shipped=0` |
| `apps/api/src/db.ts` | Create. Creates `DATA_DIR`, opens `ship.db`, WAL, applies migrations by `PRAGMA user_version` |
| `apps/api/src/paths.ts` (+ test) | Create. `insideBase(base, target)`: resolve; `rel = path.relative`; inside when `rel` is not absolute, `rel !== '..'` and doesn't start with `'..' + path.sep`. Empty `rel` (the base itself) is inside. Tests: `..`, `..foo` (allowed), absolute, Windows drive paths |
| `apps/api/src/names.ts` (+ test) | Create. Section 6 project part, blocklist, id. Tests: cleaning, empty → `site`, 40 and 63 limits, reserved, blocklist with hyphens, unicode, `--`, Q2 fallback |
| `apps/api/src/identity.ts` (+ test) | Create. Section 2. Tests: IPv4; `::ffff:1.2.3.4` equals `1.2.3.4`; `::1`; compressed and full forms of one /64 hash the same; two /64s differ |
| `apps/api/src/limits.ts` (+ test) | Create. `checkLimits(person, kind)` and the transaction. Tests: each refusal and the order; reserved slots; in-flight (Q8b); a parallel admission refused by the re-check |
| `apps/api/src/logbus.ts` (+ test) | Create. Section 7 rules. Tests: ANSI removed; 600-char line cut to 500; 10 MB without newline stays bounded; 2,001st line is the truncation line; subscribers get lines after storage |
| `apps/api/src/queue.ts` (+ test) | Create. Section 3. Tests: order; demo jobs first; pause holds; scuttled queued job removed; next job waits for cleanup; memory wait (D19) holds the job with a stubbed `/proc/meminfo` reader and releases it when memory frees |
| `apps/api/src/pipeline/extract.ts` (+ test) | Create. Entry rules, zip precheck and extraction |
| `apps/api/src/pipeline/publish.ts` (+ test) | Create. Validate, badge, publish. Tests: badge before last `</body>`, uppercase `</BODY>`, no `</body>`; allowlist fail for build output; Q3 skip for static; symlink and FIFO refused (FIFO test skipped on Windows); 201 files; over 20 MB; modes set; discard when scuttled or expired |
| `apps/api/src/pipeline/run.ts` | Create. Section 4, static path only |
| `apps/api/src/pipeline/expire.ts` (+ test) | Create. Section 9 boot reconcile only (expiry in M8). Tests: missing label folder restored from `.old-*`; orphan folder deleted |
| `apps/api/src/routes/deployments.ts` | Create. Upload POST, `GET /:id`, `DELETE /:id` |
| `apps/api/src/routes/stats.ts` | Modify. Real `/api/status`; `/api/me` with `deployments` (Q7) |
| `apps/api/src/devSites.ts` | Create. Only when `DEV_SERVE_SITES=true`: Host `<label>.ship.localhost` → files from `SITES_DIR/<label>` through `insideBase`; Content-Type by extension from the SPEC 13 list; `X-Robots-Tag`, the Q1 CSP sandbox and `Access-Control-Allow-Origin: *`; the departed page with 404 on a miss |
| `apps/api/src/server.ts` | Modify. Origin hook, rate limit, cookie and multipart plugins, routes, `devSites`, DB open, boot steps |
| `apps/api/test/helpers/makeZip.ts` | Create. D12 writer, also used by e2e |
| `apps/api/test/extract.test.ts` | Create. zip-slip, absolute path, symlink entry, `node_modules`, 501 files, 51 MB, not a zip, size header that lies, folder entries not counted |
| `apps/api/test/routes.test.ts` | Create. `fastify.inject`: BAD_ORIGIN; missing Origin refused; admin bearer exempt; 11 MB upload → ZIP_TOO_LARGE; `file` before `name` → ZIP_INVALID; refused upload leaves no folder; DELETE with wrong token → FORBIDDEN; rate limit 429 |
| `fixtures/static/` | Create. `index.html`, `style.css`, `README.md`, `.gitignore` |
| `apps/web/public/badge.js` | Create. Section 12 |
| `packages/shared/src/api.ts`, `errors.ts` | Modify if M3 finds a missing field |

**Check:** BUILD-PLAN M3.

### M4: Build sandbox

First: the Windows bind-mount spike (section 14), the Q10 image measurement and the D19 memory threshold (from `MemAvailable` readings during a CRA build), reported to Aryan before the rest.

| File | Change |
|---|---|
| `apps/api/src/pipeline/detect.ts` (+ test) | Create. Section 4 step 2, including lockfile sources. Tests: each framework; Next refused; Q4 case; `resolved` outside npm refused; `git+https` and `file:` specs refused |
| `apps/api/src/pipeline/sandbox.ts` (+ test) | Create. Section 5. Tests: exact argument arrays for install, build, release and cleanup on `linux` and `win32` (no `--user`); a bad id throws |
| `apps/api/src/pipeline/run.ts` | Modify. Install and build, deadline, timeout handling, cleanup container |
| `apps/api/src/pipeline/expire.ts` | Modify. Boot: interrupted rows, leftover containers, empty `BUILDS_DIR` |
| `apps/api/src/server.ts` | Modify. Call the boot steps before `listen` |
| `fixtures/vite-react/`, `cra/`, `nextjs/` | Create. Lockfiles made with `docker run --rm --mount type=bind,source=<abs fixture>,target=/work -w /work <image> npm install --package-lock-only --ignore-scripts` |
| `fixtures/infinite-loop/` | Create. Build script loops forever |
| `fixtures/fork-bomb/` | Create. Build script starts child processes in a loop |
| `fixtures/huge-output/` | Create. Build writes 300 files; a second script writes one 25 MB file |
| `apps/api/test/sandbox.integration.test.ts` | Create. Skipped with a message unless `docker info` succeeds. vite-react and cra go LIVE; nextjs → UNSUPPORTED_NEXT; infinite-loop → TIMEOUT within 5 min 30 s and no container left; fork-bomb ends FAILED (BUILD_FAILED or TIMEOUT) while `GET /api/status` keeps answering; huge-output → OUTPUT_TOO_MANY and OUTPUT_TOO_LARGE; no `node_modules` outside `BUILDS_DIR/<id>/src`; restart with a row in `building` → INTERRUPTED |

### M5: Build view and deployment page

| File | Change |
|---|---|
| `apps/api/src/routes/events.ts` (+ test) | Create. Section 7. Tests: backlog then live lines; `Last-Event-ID` resumes; old-attempt id ignored; 21st stream from one IP refused |
| `apps/api/src/server.ts` | Modify. Register events route |
| `apps/web/src/router.ts`, `api.ts`, `tokens.ts`, `hooks/useDeployment.ts` | Create. Section 12 |
| `apps/web/src/components/BuildLog.*` | Create. Rows; current row in signal; cursor; auto-scroll unless scrolled up; "Jump to latest"; `aria-live="polite"` on the status line only |
| `apps/web/src/components/ConfirmScuttle.*` | Create. `<dialog>` with SPEC 10 copy |
| `apps/web/src/components/ManifestLabel.*` | Modify. Live data, copy URL, Visit site, Scuttle (token only) |
| `apps/web/src/components/ZipForm.*` | Modify. Submit through `api.ts` (`name` appended before `file`); show refusals |
| `apps/web/src/pages/Deployment.*` | Create. Layout per Q6; failure with Try again (CUJ 3); departed; not found |
| `apps/web/src/App.tsx` | Modify. Routes and the transition |
| `playwright.config.ts` (repo root) | Create. Projects at 1280, 390 and 360 px; `webServer` runs `npm run dev` with `DEV_SERVE_SITES=true`, waiting on `http://localhost:5173` |
| `apps/web/e2e/deploy.spec.ts` | Create. Build the static fixture zip with `makeZip` in `beforeAll`; landing → upload → LIVE → open the `.ship.localhost` site and find the badge; screenshots. Sandbox check (Q1): with Docker running, the vite-react and cra fixtures render under the CSP sandbox headers with no console errors, and the badge shows |

### M6: Repo URL source and demo repo

| File | Change |
|---|---|
| `apps/api/src/github.ts` (+ test) | Create. `getRepo`, `getBranch`, `tarball`, `listUserRepos`; 5-minute cache; 401 fallback; reads `X-RateLimit-Remaining`. Tests with a stubbed `fetch` |
| `apps/api/src/pipeline/fetch.ts` (+ test) | Create. Tarball path from section 4 step 1. Tests on a generated `.tar.gz`: prefix stripped; root folder only; symlink and hard link refused; 51 MB refused; redirect to another host refused |
| `apps/api/src/names.ts` (+ test) | Modify. Repo URL and branch rules. Tests: every SPEC 3.1 form; `tree/feature/x`; `.git`; trailing slash; other hosts; extra segments; branch with `..`, leading `-`, `%`, `?` |
| `apps/api/src/routes/deployments.ts` | Modify. JSON POST for repo sources |
| `apps/web/src/components/RepoForm.*`, `MoreOptions.*` | Modify. Submit through `api.ts`; show refusals |
| `packages/shared/src/api.ts` | Modify. Repo POST body type |
| `fixtures/ship-demo/` | Create. Small Vite + React page saying it was shipped by Ship; lockfile made in the build image. Aryan pushes it to `AwwwRyan/ship-demo` |

### M7: Connect GitHub

| File | Change |
|---|---|
| `apps/api/src/routes/auth.ts` (+ test) | Create. Section 10. Tests: bad `state` refused; cookie set and read; logout clears |
| `apps/api/src/server.ts` | Modify. Register auth routes |
| `apps/api/src/limits.ts` (+ test) | Modify. Account-or-IP cases: same account on two IPs; two accounts on one IP |
| `apps/web/src/components/GitHubPicker.*` | Create. Connect button, filter `<input>` over a list of buttons, then `MoreOptions` |
| `apps/web/src/components/SourceTabs.*` | Modify. Enable the GitHub tab |
| `packages/shared/src/api.ts` | Modify. Repo list type |

### M8: Lifecycle, extras

| File | Change |
|---|---|
| `apps/api/src/pipeline/expire.ts` (+ test) | Modify. Section 9 timer job. Tests with a fake clock: departs; sweeps; purges 7-day rows and 24-hour attempts |
| `apps/api/src/routes/deployments.ts` (+ test) | Modify. `/redeploy` (section 4.1). Tests: needs token; NOT_LIVE; REDEPLOY_ZIP; logs reset; failure keeps the old site and `expires_at` |
| `apps/api/src/routes/admin.ts` (+ test) | Create. Pause, resume, list, delete. Tests: wrong bearer 401; missing `ADMIN_TOKEN` → 404 |
| `apps/api/src/server.ts` | Modify. Admin routes; 5-minute timer |
| `apps/web/src/pages/Mine.*`, `components/Ticket.*` | Create. Q7 |
| `apps/web/src/components/Notice.*` | Create. Paused, full, busy and limit states |
| `apps/web/src/components/Header.*` | Modify. "My deployments" link when `/api/me` has any |
| `apps/web/src/pages/Landing.*`, `components/RepoForm.*` | Modify. Live counter; notices |
| `apps/departed/index.html` | Modify. DESIGN 6 departed page; CSS inline; fonts under `apps/departed/_departed/` (copied from `@fontsource`, OFL) |
| `docs/INFRA.md` | Modify. Departed block: `root * /srv/ship/app/departed`, `try_files {path} /index.html`, `file_server`, keeping status 404 |

### M9: Hardening

Changes only touch files created in M1–M8, plus `README.md`. No new
dependencies. The memory measurement follows Non-Functional Requirements.
The README explains the shared-domain trade-off (Q1, R1) and that real
platforms solve it with a separate domain or the Public Suffix List.

### M10: Production

Follows INFRA with Aryan. Decisions made here: the R4 pass mark and
`--memory-swap` fallback; confirming `BUILD_MIN_AVAILABLE_MB` (D19); the R9
`encode` check; the R6 firewall test; Search Console verification (R1);
raising the cap to 40 (Q8c).

### Verification Plan

*   **Build**: `npm run build`.
*   **Unit and route tests**: `npm test`.
*   **Integration**: part of `npm test`; Docker tests skip with a message
    when Docker isn't running, and must run before M4 and M9 are ticked.
*   **End to end**: `npm run test:e2e` (Playwright, 1280, 390 and 360 px).
*   **Static analysis**: `npm run typecheck`, `npm run lint`.
*   **UI review**: Impeccable, emil-design-eng and Unslop per screen.
*   **Coverage**: no percentage target; every rule in SPEC 5, 6, 12 and 13
    has at least one test that triggers it.

--------------------------------------------------------------------------------

*Drafted with EGM*
