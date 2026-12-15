# Ship: decisions log

Settled decisions and the reason for each. Add new ones at the bottom with a
date. Don't reverse one without asking Aryan.

## Product

| Decision | Why |
|---|---|
| Ship is a portfolio demo that people can really use, not a hosting business | Shows deployment and cloud skills on Aryan's resume and domain |
| Static output only (plain HTML, Vite, CRA) | Serving files costs no memory; servers per site would not fit the box |
| Next.js not in v1; static export maybe in v1.1, labelled experimental | Next builds usually need more than the 512 MB container, so most attempts would fail |
| Three sources: GitHub connect, public repo URL (demo repo pre-filled), zip | Recruiters get a no-sign-up path; developers get the real flow |
| A public demo repo `AwwwRyan/ship-demo` | Fastest way for a recruiter to see a full build |
| Builds happen on Ship (not prebuilt-only) | A visible build log is the point of the demo |
| No email/password accounts; anonymous by IP, optional GitHub OAuth | Sign-up forms lose recruiters; storing passwords is unneeded risk |
| GitHub OAuth is identity-only in v1; private repos via GitHub App in v1.1 | Least access for v1 |

## Limits

| Decision | Why |
|---|---|
| 3 live sites per person; failed builds don't use a slot | Aryan's call: count what's actually live |
| 10 build attempts per person per rolling 24 h | Builds cost CPU even when they fail; stops someone tying up the queue with broken repos |
| Person = IP hash, or GitHub account; limits match either | Connecting GitHub shouldn't add 3 extra slots on the same network |
| Demo repo deploys count | Otherwise the demo could be spammed |
| Two people deploying the same repo = two deployments | Each person sees their own build and link |
| Redeploying the same project replaces it in place and keeps the original expiry | No extra slot used; sites can't live forever by redeploying |
| 25 live sites total | About 8 people with 3 sites; disk is ample but start conservative |
| 1 build at a time, 5 waiting | 1 GB server shared with the portfolio |
| 5-minute total build timeout | 3 minutes was too tight for npm ci + build on 1 CPU |
| 24 h lifetime | The product's core idea ("departs") |
| 10 MB zip, 500 source files, 20 MB / 200 files output | Small static sites only |

## Safety

| Decision | Why |
|---|---|
| Two containers: install with network but `--ignore-scripts`; build with `--network none` | Blocks install-script attacks and stops builds phoning home |
| Containers: 512 MB, 1 CPU, 256 pids, cap-drop ALL, no-new-privileges, read-only root, non-root user | Contain whatever user code does |
| Docker via `spawn` with argument arrays, never shell strings | Being in the docker group is root-equivalent; no injection paths |
| Badge injected into every deployed page | Makes any phishing attempt visibly temporary; advertises Ship |
| `noindex` on all deployed sites | Removes SEO value for spammers |
| Reserved and brand name blocklist | Stops `paypal-login-xxxx` style names |
| Store IP as HMAC hash only | No raw IPs at rest |
| Scuttle (early delete) with a per-deployment manage token kept in the browser | Lets users remove a site without accounts |

## Stack and hosting

| Decision | Why |
|---|---|
| Vite + React (static) frontend, Fastify API, SQLite | Smallest memory footprint; the portfolio stays the only Next.js server |
| npm workspaces, no extra monorepo tooling | Minimal |
| Same Lightsail server as the portfolio ($7, 1 GB, Sydney) | Budget: no extra spend |
| Portfolio always wins: OOM priority for portfolio and Caddy, Ship API killed first, pause switch before portfolio deploys | Aryan's hard requirement |
| Domain layout: app at `ship.aryansrivastava.dev`, sites at `<label>.ship.aryansrivastava.dev` | One domain for portfolio and Ship |
| Cloudflare records stay DNS-only (grey); wildcard TLS via Caddy + Cloudflare DNS-01 plugin | Cloudflare's free proxy cert doesn't cover `*.ship.…`; the advanced one costs money |
| Develop locally first; server setup last | Avoids idle Docker on the server and rework |

## Design

| Decision | Why |
|---|---|
| Own identity, not the portfolio's paper and green | Ship is a product, not part of the portfolio |
| Direction "A · Manifest" (concrete, ink, safety orange, condensed display + stencil + mono) | Picked by Aryan from six explored frames |
| After Ship it, the landing shrinks and the build log takes over, label on the side (frames D/E) | Picked by Aryan |
| No second accent color; statuses are stamps | Keeps the palette strict |

## Tooling

| Decision | Why |
|---|---|
| EGM for the design doc and big changes; Ponytail for logic only; Impeccable for layout/type; emil-design-eng for motion; Unslop as the final audit; Playwright for screenshots | Each tool has one job so they don't conflict |
| taste-skill not used | Overlaps with Impeccable |

## Design doc approval (2026-12-08)

From `docs/design-doc.md` (approved). Answers to its open questions:

| Decision | Why |
|---|---|
| Q1: one domain kept (no separate sites domain). Every response on `*.ship.aryansrivastava.dev` sends `Content-Security-Policy: sandbox allow-scripts allow-popups` and `Access-Control-Allow-Origin: *`; dev sends the same | Aryan won't buy a second domain. The sandbox stops site JS reading or setting cookies and submitting forms (closes cookie bombing and cross-site posts); the CORS header lets null-origin pages load their own module scripts, fonts and files. Sites using storage or cookies break, which SPEC 5 states |
| Q1: Safe Browsing flagging of the shared domain is an accepted risk | Mitigated by blocklist, noindex, 24 h expiry, limits, badge, admin scuttle and Search Console alerts. `SITES_DOMAIN` stays in config so a separate domain remains possible |
| Q2: repo or GitHub names hitting the reserved or brand list fall back to `site` (zip names are still refused) | No form field on the recruiter path; still blocks phishing-style names |
| Q3: static sites skip non-allowlisted files and dotfiles with a log line; built output still fails on them. The 500-file limit counts the chosen root folder | Most repo roots have README/LICENSE; a monorepo's site folder shouldn't hit the limit |
| Q4: `index.html` at root with a `package.json` that has no supported tool is served as static | SPEC 3.3 and 4 disagreed |
| Q5: redeploy only through `/redeploy` with the manage token, repo and GitHub sources only; zip owners scuttle and ship again | Matching by IP would let colleagues on one network overwrite each other's sites |
| Q6: build view follows SPEC 8.2 layout with frame D's console styling | SPEC is the authority for screens |
| Q7: "My deployments" uses frame E's look without the sidebar; `/api/me` returns the person's deployments | Only what SPEC describes |
| Q8: demo jobs go to the front of the queue; one queued-or-running build per person; global cap raised to 40 after the M10 measurements | Keeps the recruiter path open under abuse |
| Q9: shared office IPs share limits (accepted) | The live-limit refusal links to existing sites |
| Q10: build image (Alpine or Debian slim) chosen by measurement at the start of M4, pinned by digest | Native binary gaps in lockfiles; to be measured, not guessed |
| Q11: new refusal copy approved as written in the design doc, section 8 | |
| Q12: sandbox flag changes approved: `--pull never`, `--mount`, npm cache in `/work`, 64 MB `/tmp`, uid 10001 with release and cleanup containers | Containers no longer run as a docker-group user |

Decisions made in the design doc where the earlier docs were silent:

| # | Decision | Why |
|---|---|---|
| D1 | Origin must equal `APP_ORIGIN` on every non-GET request; bearer admin calls are exempt | Deployed sites are same-site with the app; curl sends no Origin |
| D2 | Session cookie is `__Host-ship_session` in production | Stops cookie tossing from deployed sites |
| D3 | Refusals at admission use no build attempt | The attempt limit guards build CPU |
| D4 | Repo, branch and size are checked with the GitHub API before queueing, cached 5 minutes; the demo repo skips the check | Distinct errors at once; refusals can't drain the token |
| D5 | Live = `live_at` set and `ended_at` null; queued or building first deploys reserve a slot | Redeploys stay live while building; caps can't be overshot |
| D6 | Limit checks run again inside the insert transaction | Parallel requests can't both pass |
| D7 | Badge tag carries `data-expires`; the badge makes no API call | No CORS on the API, no load from site visitors |
| D8 | No router library | Three routes |
| D9 | IPv4-mapped addresses normalized; IPv6 grouped by /64 before hashing | Stops address rotation; stops all IPv4 hashing the same |
| D10 | Fastify logger never logs client IPs | No raw IPs at rest, journald included |
| D11 | `tsc -b` builds `dist/` for dev and prod; no `tsx`, `dotenv` or `concurrently` | Prod runs `dist/server.js`; Node built-ins cover the rest |
| D12 | Test zips come from a small zip writer in the tests | No shelling out, no `yazl` |
| D13 | Demo jobs go to the front of the queue | One slow build can't hold the recruiter |
| D14 | SSE: 20 open streams per IP, 100 in total; normal rate limit applies | Bounds memory |
| D15 | Lockfile sources checked on the host before install (npm registry only; no git, file, link or URL specs) | Stops npm being pointed at internal addresses or huge downloads |
| D16 | Admission refuses when free disk is under 2 GB | Builds never start on a nearly full disk |
| D17 | Boot reconciles `SITES_DIR` with the database | A crash mid-publish can't lose a site or leave one without expiry |
| D18 | All log rules live in `logbus.ts` with a bounded line buffer | One place for caps; no memory growth from output without newlines |
| D19 | Linux only: before each build, wait while `MemAvailable` is below `BUILD_MIN_AVAILABLE_MB` (status stays queued, label shows "Waiting for memory", re-check every 5 s). Threshold picked in M4, confirmed in M10 | Added by Aryan: leaves room for the portfolio |

## Milestone 1 (2026-12-08)

| Decision | Why |
|---|---|
| TypeScript pinned to `~6.0.3`, not the latest 7.x | typescript-eslint 8.75 supports TypeScript `>=4.8.4 <6.1.0` only; move to 7 when typescript-eslint supports it |
| `@types/node` follows Node 24 (`^24`), not the latest major | Types should match the runtime in `engines` and on the server |
| typescript-eslint and eslint-plugin-react-hooks added | Approved by Aryan at M1 |
| Error-copy test reads `docs/SPEC.md` and compares both ways with `packages/shared/src/errors.ts` | The SPEC is the source of truth for copy; the test fails if either side drifts |

## Milestone 2 (2026-12-08)

| Decision | Why |
|---|---|
| Fontsource weights imported bare (`@fontsource/archivo/400`) with `declare module '@fontsource/*'` in `apps/web/src/fontsource.d.ts` | TypeScript 6 checks side-effect imports; the `.css` subpath resolves to `400.css.css` through the package's `./*` export |
| Counter renders only when `totalShipped` is at least 1 | Aryan's call: a zero or missing count shows nothing rather than "0 sites shipped" |
| How it works is written as frame A's log lines (`fetch AwwwRyan/ship-demo@main … ok`), with `npm run build` instead of the frame's `vite build` | Frame A's direction; `npm run build` is what Ship actually runs for every framework |
| Tracked-caps tag above the headline and "Use the demo repo" with the demo already filled are kept, though Impeccable flags them | Both are in frame A; DESIGN.md and the frames win over the design tools |
| Small caps labels are 11px everywhere (DESIGN allows 10–11) | Impeccable's 11px floor; readable on phones |
| Ship it and Connect GitHub stay inert until M5 and the OAuth milestone | M2 is static; the landing must not be deployed before M5 wires them |
| Hero "Gone by tomorrow." is ink on a `--signal` band per line (`box-decoration-break: clone`), not `--signal-text` | Aryan's call after M2; about 4.6:1. The band is a background sized to 0.76em, because a plain inline background fills the font's ascent box and overlaps lines at 0.86 line-height |
| Manifest label keeps Origin/Branch and Cargo/Build in two columns at narrow widths; values drop to 12px there | Aryan's call; reads as a label, not a list |
| Example label counts down from 23:59:59 with `Countdown`; frozen under `prefers-reduced-motion` | Aryan's call; shows the 24-hour clock is real |

## After M2 (2026-12-08)

| Decision | Why |
|---|---|
| Screenshots are taken at 1280, 390 and 360 px from now on | Aryan's call: 360 px is a common Android width, and the label and repo input were tight there |
| Under 380 px the page gutter is 16 px; manifest fields in a label under 330 px wide use 8 px side padding; the repo input inset is 12 px on phones | Keeps "Sealed · no network" and the demo URL on one line at 360 px without dropping mono below DESIGN's 12 px floor |

## Milestone 3 (2026-12-08)

| Decision | Why |
|---|---|
| Server tests start the app and call `ready()` in `beforeAll`; Vitest's `hookTimeout` is 60 s | Cause of the one-off cold-start failure: Fastify loads about 250 modules lazily on the first `ready()`/`inject()`, which ran inside a test and counted against its 5 s timeout. On a cold 5,400 rpm HDD (E:, not excluded from Defender) that took over 11 s once more test files loaded in parallel. Reproduced with `--testTimeout=150` and again naturally |
| Tests and test helpers live in `src/` beside the code (`src/test/makeZip.ts`, `src/test/server.ts`), not `apps/api/test/` | `tsc -b` only covers `src`, so typecheck and lint cover the tests with no extra tsconfig |
| A zip over 50 MB unpacked is refused as ZIP_INVALID | No SPEC copy for it; "Zips can be up to 10 MB" would be wrong for a 3 MB zip bomb |
| Zip entries under `__MACOSX/` are ignored | Finder adds it to every zip; otherwise a Mac user's single top folder (SPEC 3.3) wouldn't be detected |
| Zip names with `\`, `:` or control characters are refused (ZIP_INVALID), on top of yauzl's own checks | Closes Windows drive-relative paths and alternate data streams in dev; no real site needs them |
| Symlinks and special files in output fail as OUTPUT_DISALLOWED with `(symlink)` / `(special file)` | SPEC 13 says they fail the publish but has no copy of its own |
| The failing step on a deployment is the step of its last log line | No new column; every failure writes a log line in its step |
| Boot marks interrupted rows and empties `BUILDS_DIR` from M3 (containers added in M4); boot runs in Fastify's `onReady` | `node --watch` restarts the dev API on every rebuild; without this a queued row would hold a slot and the in-flight lock forever |
| Scuttling an already ended deployment returns it unchanged (200) | Idempotent for a double click |
| A random id that would put a brand word in the label (`site-awsx`) is re-rolled | The blocklist applies to the whole label (SPEC 6), and a person shouldn't be refused for a random id |
| M3 serves any upload with `index.html` at its root as plain static (`shortcut:` in `run.ts`); `detect.ts` arrives in M4 | M3 is "plain static deploys"; detection order and lockfile checks belong with the sandbox |
| `@fastify/cookie` is registered in M7, not M3 | Nothing reads a cookie until Connect GitHub |
| The injected badge tag has no `integrity`/`crossorigin` (security-guidance finding, closed) | The script is first-party, from the server that writes the HTML. `crossorigin` would make the null-origin sandboxed page send a CORS request the app doesn't answer, and a pinned hash would break every live site's badge when `badge.js` changes |
| The badge's `innerHTML` is a constant template (security-guidance finding, closed); id, link and text go through `href` and `textContent` | No untrusted content reaches HTML parsing |
| The badge uses the system monospace stack, not JetBrains Mono | A sandboxed (null-origin) page can't load Ship's fonts without CORS on the app; the badge stays one request |
| The badge shows hours and minutes (`departs in 23:14`), ticking each second | SPEC 9's example format |
| The `static` fixture is uploaded as `static-fixture` in tests | `static` is a reserved name (SPEC 6), so the zip form's pre-filled name is refused for that fixture |

## Milestone 4 (2026-12-10)

| Decision | Why |
|---|---|
| Build image: `node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8`, overriding Q10's "Alpine on a tie" | Both images built the vite-react and cra fixtures, but every test lockfile came from npm 11, which records musl bindings. Real lockfiles (older npm, CI) often carry only `linux-x64-gnu` bindings, which fail on Alpine. Compatibility is worth more than 89 MB |
| Committed fixture and demo lockfiles are made inside the build image | The lockfile then has exactly the bindings the build container needs |
| `BUILD_MIN_AVAILABLE_MB=400` to start (D19) | The CRA fixture's container peaked at ~407 MiB during install and ~250 MiB during build (Docker Desktop, M4 spike). Confirmed in M10 with the idle server's `MemAvailable` |
| A job waits for memory at most 3 minutes (`BUILD_MEMORY_WAIT_MAX_MS`), then fails as LOW_MEMORY through the normal failure path; the next job gets its own full wait | Without a cap a busy server blocks the queue forever. Failing through `runDeployment` reuses its attempt close-out and folder cleanup. New SPEC 12 copy |
| Dev `BUILDS_DIR` can't stay on NTFS: CRA `npm ci` took 380–431 s on an NTFS bind mount vs 103 s on the Docker VM's ext4 | Over the 5-minute deadline on its own (design doc section 14 spike) |
| Dev `BUILDS_DIR` is `\\wsl.localhost\Ubuntu\home\<user>\ship-builds`, bind-mounted straight from the Windows API (option a); setup in ARCHITECTURE 9 | Measured: CRA install 60 s, build 13 s. The API, the tests and the production code path stay the same; only `.env` changes. Needs Docker Desktop's WSL integration for the distro |
| `--user BUILD_UID:BUILD_GID` on every platform, overriding "omitted on Windows dev" (design doc 5, 13); dev uses `1000:1000`. `dockerRunArgs` has no platform branch, and release and cleanup always run | With `--cap-drop ALL`, root in the container can't write to the WSL user's folders (EACCES on `node_modules`). Node on Windows can't delete `node_modules` through `\\wsl.localhost` (`ENOTEMPTY` after 70 s), so dev needs the cleanup container too. One code path for dev and production |
| Extraction never writes `.npmrc`, `.yarnrc` or `.yarnrc.yml` (any depth; one log line), and every container gets `-e npm_config_registry=https://registry.npmjs.org/` (replaces deleting `.npmrc` at detect, M4 review) | A project copy could point npm's registry or proxy at internal addresses: `replace-registry-host` would rewrite the lockfile's registry URLs, past the source check (R6). The env var beats project config for the registry; removing the files also covers proxies and scoped registries. The M6 tar path uses the same `isPackageManagerConfig` |
| Dependency specs are checked against an allowlist (semver ranges, dist-tags, `npm:` aliases, `$name` in `overrides`), in `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies` and `overrides`; the lockfile check walks every `resolved` and `version` key after `JSON.parse` (never a regex over the text) | A blocklist of git/file/URL forms is easy to miss a form of; a regex would miss a `resolved` key spelled with a JSON unicode escape, which `JSON.parse` (and npm) still read as `resolved` |
| `package.json` over 1 MB or `package-lock.json` over 10 MB fails at detect as BUILD_FAILED with a log line | They are parsed in the API process; a 50 MB lockfile would spike its 200 MB budget. Real lockfiles are well under (CRA fixture: 0.65 MB). No new copy needed: "The build failed at detect" reads right |
| Vite, CRA and Next.js are detected in any of the dependency fields, not only the ones SPEC 4 names | CRA projects often move `react-scripts` to `devDependencies`; checking Next.js everywhere only refuses more Next apps |
| `validateOutput` lstats the output folder itself: a symlink is OUTPUT_DISALLOWED `(symlink)`, a missing folder NO_INDEX | `readdir` follows a symlinked root, so a build leaving `dist -> /srv/ship/...` would have published host files |
| Boot empties `BUILDS_DIR` but keeps the folder (and `lost+found`) | In production it is a loop-mounted filesystem (INFRA 5); removing the mount point fails with EBUSY and the API would not start |
| Test servers skip boot's leftover-container removal (`bootContainers: false`) | Starting a test server would otherwise kill a build another test file is running |
| The Docker integration test is its own Vitest project, run with `npm run test:sandbox`, and lives in `apps/api/src/pipeline/` with the other tests | It takes about 12 minutes (the infinite-loop case waits out the 5-minute deadline), too long for every `npm test`. It still skips with a message when `docker info` fails |
| Restart → INTERRUPTED is covered by the boot unit test (`expire.test.ts`), not the Docker integration test | Boot's row handling doesn't involve Docker |
| `npm-shrinkwrap.json` is checked like `package-lock.json` and counts as a lockfile; a `package.json` with `workspaces` is refused as LOCKFILE_SOURCE (security-guidance findings, closed) | npm prefers the shrinkwrap, so checking only `package-lock.json` let it through. Workspace `package.json` files aren't checked, and small static sites don't need workspaces |
| Vite and CRA need `package-lock.json` or `npm-shrinkwrap.json`; without one the build is refused at detect as LOCKFILE_MISSING (new SPEC 12 copy), and install is always `npm ci` (Aryan, M4 review). Overrides SPEC 4's "npm install when there is no lockfile" | `npm install`, even `--package-lock-only`, fetches URL dependencies of sub-dependencies while resolving, so the SSRF would happen before any check. `npm-shrinkwrap.json` is accepted because `npm ci` uses it and it gets the same source check |
| Boot logs a build folder it can't remove and carries on (M4 review) | With Docker down at boot the cleanup container can't run, `rm` hits BUILD_UID's files, and a throw would keep the API from starting under systemd's restarts |
| The Docker integration test builds in `<BUILDS_DIR>-test`, a sibling of the dev builds folder (M4 review) | A dev server's boot (`node --watch` restarts it often) empties `BUILDS_DIR`, which would break a running test or, with a crashed test's leftovers, the boot |

## Milestone 5 (2026-12-11)

| Decision | Why |
|---|---|
| SSE sends stored lines in pages of 200 (`.all()` with `seq >`), waiting for `drain` between pages, instead of one `.iterate()` | An open better-sqlite3 iterator blocks every other query on the connection; waiting for `drain` while it is open would make the running build's log writes throw |
| Status events come from a `changed()` signal on `LogBus` (run.ts status writes, the queue's `onChange`, scuttle); each stream re-reads its row and sends only when it differs | One emitter for lines and status; queue positions change for every waiting job at once |
| A stream ends after `done`, sent once the status is `live`, `failed`, `departed` or `scuttled`; the pipeline signals LIVE after its "Live at" line | Nothing more happens to the build after that; the countdown runs in the browser |
| A `Last-Event-ID` past the stored lines sends `reset` and the whole log (`shortcut:` in `events.ts` until redeploy adds attempts in M8) | `build_logs` has no attempt column yet |
| SSE responses send `Connection: close`, and a `preClose` hook ends open streams | Without both, `app.close()` waited forever on open streams (found in tests; a systemd restart would hang until SIGKILL) |
| An over-cap stream gets an empty 503; the web app reconnects itself after a closed EventSource | EventSource doesn't retry on an HTTP error, only on a dropped connection; a dev API restart (`node --watch`) also closes it |
| Playwright runs one Chromium project at 1280 px; screenshots at 1280, 390 and 360 px are taken inside the tests (`shoot()`), overriding the design doc's three projects | Three projects would run every Docker build three times and hit the 3-live-sites and 10-builds limits; the layout checks only need the three widths |
| `npm run test:e2e` starts `npm run dev` itself on `.data/e2e/<run>/` (data and sites) and `<BUILDS_DIR>-e2e`, reading `.env` first; it refuses to reuse a running dev server | A run never touches the dev database, dev sites or their limits, and the dev API's boot can't empty a build the tests are running. First run on a machine needs `npx playwright install chromium` |
| The departed `/d/:id` test stubs the two API calls with `page.route` | Departure is the M8 expiry job; the page only reads `status` |
| The badge test opens the closed shadow root by patching `attachShadow` in a test init script | Locators can't reach into a closed root; the shipped badge stays closed |
| Landing → build view uses the View Transitions API: the header morphs into the slim bar, the example label into the real one, the console rises 24 px; 280 ms ease-out. No transition without browser support or under reduced motion | Transform and opacity on snapshots, no animation code in components (DESIGN 7, emil-design-eng) |
| The stamp thunk is a 180 ms keyframe that runs only when the stamp's word changes after first paint | A stamp shouldn't land on every page load |
| The label's header strip is signal while queued or building, ink otherwise (Q6) | Frame E's active-ticket mark |
| Before LIVE the Departs field reads "24 hours, once live" (failed: "Not shipped"); ended shipments show "Ended <date, time>" | A row of dashes in 52 px display type read as a broken bar, and 00:00:00 pushed the stamp onto a second line |
| Source tab panels share one grid cell; hidden ones are `visibility: hidden` | Switching tabs no longer moves the page (the tallest panel sets the height) |
| `parseRepoUrl` lives in `packages/shared`; the Repo URL tab checks the format and, until M6, says "Repo deploys come next" instead of deploying | M6's API check reuses the same parser; no fake behaviour before then |
| Try again on a failed zip returns to the Upload tab with the project name (the label minus `-<id>`) | CUJ 3: the zip was deleted and must be picked again |
| The build view has a visually hidden `h1` ("Shipment <label>"); in-app navigation moves focus to `<main>`, the first load doesn't | Impeccable audit; StrictMode ran the focus effect twice and stole focus from the skip link |

## M5 polish (2026-12-11)

| Decision | Why |
|---|---|
| A silent install or build step gets a stored "still installing… 45 s" line after every 15 s without output (`LogBus.heartbeat`); it counts toward the normal 2,000-line cap and nothing else | Long `npm ci` pauses looked like a hang; stored, so `/d/:id` and reconnects show the same log |
| Install and build start with a log line naming the command (`npm ci --ignore-scripts`, `npm run build · network none`) | The header's step timer counts from the step's first line, which must exist before the container prints anything |
| The step timer ticks in its own component, outside the `aria-live` status text | A per-second tick would re-render up to 2,000 rows and be read aloud every second |
| Lines starting `npm warn` and heartbeat lines use `--console-muted` (about 7.2:1 on the log panel) | Kept for the record, de-emphasised so errors stand out |
| The log body sets `overflow-anchor: none` and re-pins to the bottom on resize | Chrome's scroll anchoring moved `scrollTop` when rows rewrapped at 390/360 px, which un-pinned the log and showed "Jump to latest" |
| `framework` can be `next`, recorded only when detect refuses a Next.js app; Cargo reads "Next.js", Build reads "None" | Shows what Ship found instead of "Unknown" |

## Milestone 6 (2026-12-11)

| Decision | Why |
|---|---|
| The tarball redirect is followed by hand (`redirect: 'manual'`): only an `https` `Location` on `codeload.github.com`, fetched without `Authorization` and with `redirect: 'error'`; anything else fails at fetch | With `fetch`'s own follow the request to another host would already have been made before the check; this way it never is |
| A repo whose root folder unpacks to more than 50 MB (summed tar header sizes) is REPO_TOO_LARGE | Same 50 MB unpacked rule as zips; "This repo is bigger than 100 MB" is slightly off for 60 MB, but no SPEC copy fits better and "Ship is for small static sites" is the point |
| GitHub 403/404/451 on a lookup mean "can't see this repo"; a used-up rate limit or any other GitHub failure refuses with QUEUE_FULL ("Ship is busy") and an error log | Both are temporary from the visitor's side; no new copy needed |
| `GITHUB_TOKEN` rejected (401): log "GITHUB_TOKEN rejected" at error level and retry the call without a token | The design doc's "401 fallback": public repos keep working at 60 requests an hour until the token is renewed |
| Tar extraction runs node-tar v8 with `strict: true`; any tar warning (`TAR_*`) is UNSAFE_ARCHIVE | A warning means tar skipped or changed an entry (`..`, absolute path); a partly extracted repo shouldn't build |
| The root folder is applied with `strip` (1 + its depth), so its contents land straight in `src/`; a missing root, or a file in its place, is ROOT_NOT_FOUND | Detection and the build then run on `src/` exactly as for zips |
| Root folder input is trimmed, `..` refused before `posix.normalize`, then shown as `/site`; at most 200 characters, no `\` or control characters | `normalize('/../x')` silently becomes `/x`; refusing is clearer than guessing |
| `source_ref` is `owner/repo@branch:/root`; the demo repo stores an empty branch (fetched as the default branch, shown as "default"), other repos store the default branch from the lookup | The demo skips lookups (D4), so its default branch isn't known; the others' is, for free |
| `POST /api/deployments` refuses `{ type: 'github' }` as BAD_REPO_URL until M7 | Connect GitHub isn't built; no half path |
| The URL is read up to 500 characters; a branch or folder echoed in a refusal is cut to 100 | Bounds what a request can make the API parse and send back |
| Repo refusals show under the form as a `Notice`; BAD_REPO_URL, REPO_NOT_FOUND and REPO_TOO_LARGE also mark the URL input invalid | Same pattern as the zip form; branch and folder errors name the field in their copy |
| `GITHUB_TOKEN` must be a fine-grained token with public-repository access only (INFRA step 5) | Security review: the tarball download sends the token, so a token that could read private repos might fetch one that turned private after the (cached) lookup. Scoping the token closes it without a second lookup per build |
| A tar entry's header size counts toward a 1 GB total for the whole tarball, entries outside the root folder included (REPO_TOO_LARGE) | Security review: the 100 MB download cap counts compressed bytes; tar's own 1000x ratio guard (a `TAR_ABORT`, so UNSAFE_ARCHIVE) still allowed inflating up to 100 GB of skipped data |
| The demo site (`fixtures/ship-demo`) uses Ship's Manifest look and fonts (latin subsets only, imported bare as in M2) and reads its id and departure time from the injected badge tag (`data-ship`, `data-expires`) | It shows a real shipment, not placeholder data, with no API call (D7) and no storage. 18 output files, 533 KB |
| The M6 e2e lives in `apps/web/e2e/demo.spec.ts`, skips when `api.github.com` doesn't answer or `SHIP_E2E_OFFLINE` is set, and scuttles its site at the end | Needs the network; files run alphabetically, so the M5 tests after it keep their 3 live slots |
| The demo site screenshots are taken with a viewport as tall as the page, not `fullPage` | A stitched full-page capture paints the fixed badge mid-page at 390 px; on a phone it sits at the bottom of the screen |
| Fixture changes reach the demo repo by `git archive HEAD:fixtures/ship-demo` into a separate clean repo, pushed as `AwwwRyan` with a normal (never forced) push | No git repo nested inside Ship; only committed files leave |

## Milestone 7 (2026-12-11)

| Decision | Why |
|---|---|
| A `github` source is `{ type: 'github', repo, branch?, root? }`; the owner is always the session's login, and the name goes through the repo URL parser (`github.com/<login>/<repo>`, no `/tree/`) | The picker only lists the account's own repos; taking the owner from the signed cookie means a request can't name someone else's repo as a GitHub source. Other repos still work from the Repo URL tab |
| New error NOT_CONNECTED (401) "Connect GitHub to pick one of your repos." for the repo list or a GitHub deploy without a session; added to SPEC 12 | No SPEC copy fit; the picker uses the 401 to show Connect GitHub |
| The session cookie holds `{ id, login, exp }`, signed with `SESSION_SECRET`, Max-Age and `exp` 7 days; logout only clears it | No server-side session store (Ponytail). `exp` inside the signature stops an old copied cookie living forever. It carries no GitHub token, so a leaked one only changes whose limits count |
| The OAuth `state` lives in its own signed cookie (`ship_oauth_state`, `__Host-` in production), 10 minutes, cleared on the callback whatever the outcome | Single use; same `__Host-` reasoning as D2 |
| The callback always redirects back to the landing: `/?github=connected` or `/?github=failed` (bad state, denied, GitHub error) | A JSON error page in the middle of a browser redirect is a dead end; the landing opens the GitHub tab and says what happened |
| The user token from the code exchange is used once for `GET /user` and dropped, not revoked | Identity-only scopes give it no repo access; revoking needs another call with the client secret for little gain |
| `/api/github/repos` uses the GitHub client's 5-minute lookup cache, keyed by login | A picker reload shouldn't spend the server token's quota |
| The GitHub tab asks `/api/github/repos` only once the tab is first opened: 200 shows the picker, 401 NOT_CONNECTED shows Connect GitHub, 404 says Connect GitHub isn't set up on this server (the button is hidden) | One call gives all three states; most visitors stay on Repo URL and never send it, so their console shows no 401 |
| The picker pre-selects the most recently pushed repo; the chosen `owner/repo` sits where the Repo URL input is, beside Ship it | Saves a click, and Ship it lines up across tabs |
| The web `call()` treats a body whose `error` isn't an object (Fastify's own 404) as no ErrorBody, and a 404 as NOT_FOUND | It used to build an ApiRefusal with an undefined code from `error: "Not Found"` |
| The M7 signed-in screenshots use a session cookie signed with the dev-only default `SESSION_SECRET` for `AwwwRyan` (real public repo list from GitHub); the real OAuth flow was checked by hand | A scripted run can't complete GitHub's sign-in page; the picker renders the same either way |

## Before M8 (2026-12-11)

| Decision | Why |
|---|---|
| `npm run dev` preloads `scripts/dev-watchdog.mjs` into every node process it starts (`NODE_OPTIONS --import`, `SHIP_DEV_PID`); each exits within a second once dev.mjs is gone. dev.mjs also stops its children on SIGINT, SIGTERM, SIGHUP, SIGBREAK, an uncaught error, any child exiting, and its own parent (the shell npm starts) dying | A killed process runs no handlers. On Linux and macOS its children (and `node --watch`'s inner API) kept 3001 and 5173: reproduced in a Linux container, gone with the watchdog. On Windows, libuv's job object already ends the tree when node is killed. Stopping the npm layer above dev.mjs (as a tool or task manager does) left dev.mjs and the ports alive until it watched its parent too |
| Screenshots are written only by `npm run screenshots`: a second Playwright project (`screenshots`) over the same tests; `npm run test:e2e` runs project `e2e`, which keeps the per-width layout checks and writes nothing | A normal test run must not change files in `docs/screenshots/`. Overrides M5's "screenshots are taken inside the tests" for `test:e2e` |

## Milestone 8 (2026-12-11)

| Decision | Why |
|---|---|
| Scuttle, admin delete and expiry all end a deployment through one `endDeployment()` in `expire.ts`: mark it ended, take a queued job out of the queue (its attempt `cancelled`), delete its build folder and site folder, signal streams | One path, so the three can't drift; a running build sees `ended_at` at publish and discards itself |
| The expiry job departs rows with `expires_at <= now`, sweeps `.incoming-*` / `.old-*` and build folders by their own mtime (skipping the running job and every queued one), and purges in one transaction | A queued zip can wait longer than 10 minutes in a full queue; its upload must survive the sweep |
| `EXPIRY_INTERVAL_MS` (default 5 minutes) sets the job's period; e2e runs use 5 s | The e2e suite checks a real departure without waiting 5 minutes; production never sets it |
| A redeploy whose expiry passes before publish discards the build and returns the row to `live`; the next job run departs it | The old version is still the one being served until then; no separate "expired" state |
| SSE event ids are `<attemptId>-<seq>` (attempt 0 once attempts are purged after 24 h). A `Last-Event-ID` of another attempt, or one that doesn't parse, gets `reset` and the whole log. A redeploy that starts while a stream is open sends `reset` on it | Replaces the M5 `shortcut:`; a reconnect after a redeploy never skips the new log's first lines |
| A second redeploy while one is queued or running is refused as BUILD_IN_FLIGHT, whoever asks | The per-person in-flight check misses the same browser on another network |
| The Origin rule skips matched `/api/admin/*` routes (by route pattern, not raw URL) and requests that match no route; admin routes answer 401 to a missing or wrong bearer token. A valid admin token no longer exempts any other route | D1's "bearer admin calls are exempt", narrowed: the admin token opens only the admin API. A wrong token gets 401, not BAD_ORIGIN, and with `ADMIN_TOKEN` unset every admin path is a plain 404 |
| Admin 401 bodies are Fastify's plain `{ statusCode, message }`, not an ErrorBody with SPEC copy | The admin API is curl only (SPEC 11); no screen shows it |
| `GET /api/admin/deployments` lists every row still on record, newest first, as `PublicDeployment`; pause and resume answer `{ paused }` | What "list deployments" needs, from shapes that already exist |
| My deployments (`/mine`) is one page of frame-E tickets from `GET /api/me`: "Live and in the yard" (building or live), then "Ended · kept for 7 days"; it refreshes every 10 s only while one is building | One request already returns everything; a stream per ticket would be heavier than the page |
| The header shows "My deployments" only when `/api/me` lists at least one deployment (or on `/mine` itself) | A first-time visitor has nothing there; the link appears with their first shipment |
| The landing reads `GET /api/status` once on load and shows paused, GLOBAL_CAP and QUEUE_FULL as a notice above the source tabs, before anyone clicks Ship it | SPEC's paused and full states; a refusal after picking a zip wastes the upload |
| GLOBAL_CAP's "Next departure in" ticks with the shared `Countdown` | A frozen time read at render goes stale while the notice is up |
| Try again on a failed repo build sends the same source type: a `github` source again as `github` (repo name from `origin`), a URL source as `github.com/<origin>`, with its branch and root | A connected visitor's retry shouldn't turn into a public-URL build, or the reverse |
| The departed page loads its four fonts from `/_departed/*.woff2`. Dev and Caddy serve those with 200 and every other path on a dead subdomain with the page and 404 | `handle_errors` keeps the 404 status for files it serves; the fonts must not be 404s or some browsers drop them |
| The real-departure e2e sets one site's `expires_at` to now + 3 s in the e2e database and waits for the 5 s job | The done-when asks for a real departure, not a stubbed page; waiting 24 h isn't a test |
| The header asks `/api/me` once per page load until the answer is yes, then keeps that yes for the session | It mounted on every navigation; a quick run of pages hit the 60-a-minute API limit with `/api/me` alone |
| `/d/:id` retries its first read every 3 s on any error but NOT_FOUND, instead of opening the stream | After a 429 it used to open the stream, which can't report "not found", so an unknown id showed Loading forever |
| Playwright's web server waits for `/api/status` through Vite's proxy; the last e2e test clears `build_attempts` before its repo check | The first test could start before the API listened; the M8 tests use the day's 10 builds, and that test checks the form, not the limit |

## Milestone 9 (2026-12-12)

| Decision | Why |
|---|---|
| `apps/api` and `packages/shared` tsconfigs exclude `*.test.ts` and `src/test/`; a root `tsconfig.test.json` (no emit) typechecks them, run by `npm run typecheck`. M10 builds from a clean checkout | `dist` is what gets deployed and carried every compiled test and test helper. `tsc -b` never deletes old outputs, so a reused `dist` would keep them. Fixtures live at the repo root and INFRA 9 copies only build outputs |
| Independent security review (fresh-context agent, read-only) before fixing; its findings were triaged with Aryan. Fixed: every high, medium and low finding, as in the rows below | M9's "abuse pass". Nothing reached the sandbox or the host; every finding was about availability or defence in depth |
| Fastify `requestTimeout: 120_000`; the `ship-api` unit gets `LimitNOFILE=8192` | Default 0 let a trickled upload hold a socket, a file and a build folder forever; enough of them starve the API of descriptors. 120 s, not 60, so a full 10 MB zip on a ~0.7 Mbps phone link still fits. SSE is a response, so streams aren't cut |
| The rate limiter and the SSE per-IP cap key on `normalizeIp(req.ip)` (the /64 for IPv6) | Same grouping as the limits (D9); one IPv6 subnet could rotate addresses past both |
| The demo tarball comes straight from `codeload.github.com/AwwwRyan/ship-demo/tar.gz/HEAD`, without the token and without the API. Other repos keep the API lookups; draining the token's quota with lookups of missing repos is an accepted risk | Anyone can spend the shared quota (refused lookups cost no build attempt), and the demo's API tarball call used it too, against D4. With the /64 rate limit, draining 5,000/hour takes about nine /64s; admin can pause |
| The demo skips the 5-waiting queue cap and may use `DEMO_EXTRA_SLOTS` (10) past the global cap of 25. Its per-person limits (3 live, 10 a day, 1 in flight) and the paused and disk checks stay. On the Repo URL tab the landing's pre-click notice uses the demo's thresholds | Q8/D13 promise the demo stays open under abuse; front-of-queue alone didn't do it, since about six people could fill the queue. Sites cost disk, not memory, and builds stay one at a time. A non-demo URL on that tab still gets the exact refusal on submit |
| The output walk streams with `opendir` and counts every entry (folders and skipped files too) against `OUTPUT_MAX_ENTRIES` (5 × 200) | `readdir` read a whole folder into memory before the 200-file check; a build writing 200k files could push the API past `MemoryMax` |
| The free-disk gate takes the smaller of `SITES_DIR` and `BUILDS_DIR` | In production BUILDS_DIR is the 4 GB loop image, so the check never saw the root disk R14 is about |
| The badge goes before the last `</body>` found case-insensitively in the original string | `toLowerCase()` can change a string's length ("İ"), which put the tag at the wrong offset |
| Callers share one in-flight `/api/me`, and the header keeps its "has deployments" yes in `sessionStorage` | A scripted 5-minute visit (landing tabs, a build, `/d/:id` with reloads, My deployments, back and forth) hit 429 in dev: every reload asked `/api/me` from the header and from My deployments. After the change, the production bundle took 205 API requests in 5 minutes, at most 43 in any minute, and no 429. The abuse limits are unchanged |
| Scuttle, admin delete and expiry stop a running build at once: `endDeployment` aborts the run's deadline with its own reason, and the run ends as `cancelled` with "The shipment ended; the build was stopped" | Before, the container kept its CPU and 512 MB until the 5-minute deadline while its owner could already queue another build. Replaces M8's "a running build sees ended_at at publish" |
| On abort, `runContainer` removes the container (retrying every 0.5 s, up to 10 s) and lets the `--rm` CLI exit by itself; it kills the CLI only after that | Killing the CLI first could beat the daemon's create and leave a container nobody removes. The scuttle-while-building Docker test caught this |
| Short docker commands (`rm -f`, `ps`) are killed after 30 s | A wedged daemon would otherwise hold the single build slot until a restart |
| A log sink returns before splitting once the log is past its 2,000-line cap | A build printing a flood of newlines kept the event loop splitting output that was dropped anyway |
| A zip may hold at most 2,000 entries, folders included (`ZIP_MAX_ENTRIES`, refused as TOO_MANY_FILES), in the precheck and again during extraction | Only files counted, so 10 MB of empty-folder entries meant 200k mkdirs |
| docker CLI error lines (`docker: …`) in a build's stderr become "The container couldn't start."; the build's own stderr is unchanged. Request logs keep the path without the query | Those lines carry host paths and daemon details into a public log; OAuth `code`/`state` values reached journald |
| In production the API refuses to start with `IP_HASH_SECRET`, `SESSION_SECRET` or `ADMIN_TOKEN` under 32 characters; `dockerRunArgs` refuses `BUILD_UID`/`BUILD_GID` 0 | A short secret is guessable, and uid 0 would run builds as root without any error |
| Sites and the departed page also send `X-Content-Type-Options: nosniff` (Caddy and `devSites`) | Caddy may not know a type such as `.map` and the browser would sniff it |
| The failing step's log lines lose their signal rule down the left side; their message and step name stay signal | A one-sided accent bar (Impeccable's ban list); the text already marks the lines. A raised-row tint was tried and dropped: signal on `--console-raise` is 4.44:1, under 4.5 |
| The skip link uses the house ink focus ring | Its signal ring sat on concrete at about 2.6:1, under the 3:1 a focus indicator needs (DESIGN 3 already lists signal on concrete as failing) |
| README.md at the repo root: what Ship is, a Mermaid architecture diagram, the pipeline, the security model, the shared-domain trade-off and the Public Suffix List, local setup | M9; GitHub renders Mermaid, so the diagram stays text |
| Memory, measured on Windows (Docker Desktop), production build of the API run with plain `node`: idle 66–75 MB working set; during the CRA fixture's build the API peaked at 73 MB, 96 MB with its docker CLI children, and the build container at 260 MB (`docker stats`) of its 512 MB. All under ARCHITECTURE 8 (API ≤ 120 MB, `MemoryMax=200M`) | M9's memory check. A Windows working set isn't a Linux RSS, so M10 repeats it on the server with the `ship-api` cgroup's `memory.peak` (design doc, Non-Functional Requirements) |

## After M9 (2026-12-12)

| Decision | Why |
|---|---|
| Notices keep a full 2 px ink border, without the 8 px left edge | A one-sided accent (Impeccable's ban list); Aryan's call after the M9 audit. The landing's tag line above the hero stays as frame A has it |
| `npm run screenshots` writes every image into the current milestone's folder (`MILESTONE` in `apps/web/e2e/shots.ts`, now `m9`); earlier folders stay as they were | Each test named its own folder (m5, m6, m8), so a run never produced one complete set |
| The README opens with the landing and the build view mid-build, both at 1280, from `docs/screenshots/m9/` | A recruiter sees the product before reading about it |

## Milestone 10 (2026-12-13)

| Decision | Why |
|---|---|
| The step-by-step production setup lives in `docs/M10-RUNBOOK.md` (exact commands, expected output, a portfolio check after each risky step, a rollback per step); INFRA.md keeps the what and why | Aryan runs every server command and pastes output back; one ordered list is easier to follow and check than INFRA's sections |
| Ship runs on its own Node 24 in `/opt/ship-node` (nodejs.org tarball, SHA-256 checked), never the system `node` | The API needs Node 24 (`engines`, `import.meta.main`); upgrading the system Node could change the portfolio, which the hard rules forbid |
| Each release is a fresh clone in `/srv/ship/api/releases/<commit>`, built as `ship`; `/srv/ship/api/current` is a symlink to the live one, and the unit runs `current/apps/api` | The API needs the workspace layout (`@ship/shared` link, `migrations/` beside `dist/`) and `better-sqlite3` built for the server. A clean clone answers M9's "build from a clean checkout"; rollback is a symlink flip |
| Release builds run in a `systemd-run` unit: `MemoryMax=450M` (swap allowed), `CPUQuota=150%`, `Nice=10`, `IOWeight=10` | `npm ci` plus `tsc` and Vite on the 1 GB box must not squeeze the portfolio |
| The portfolio's OOM priority is set on its running processes with `choom` plus a drop-in, without a restart (overrides INFRA 3's restart) | Same protection with no downtime; the drop-in applies at its next normal start |
| Caddy proxies to `127.0.0.1:3001`, not `localhost:3001` | The API listens on 127.0.0.1 and trusts `X-Forwarded-For` only from there; `localhost` can resolve to `::1` first |
| The `BUILDS_DIR` loop mount has `nofail` in fstab and is checked with `findmnt --verify` | A failed mount must never stop the shared server booting |
| `GITHUB_TOKEN` has no expiry; revoke and replace it if it leaks | Aryan's call; an expiring token would break every repo deploy on the day it lapses |
| Secrets are typed into their files on the server with `nano`; checks print only names and lengths; the three random secrets are generated into `.env` and never shown; curl reads bearer headers from a process substitution | Secrets never reach the chat, shell history or the process list |
| `BUILD_MIN_AVAILABLE_MB` is set before the first build (runbook 11c): lowest of three idle `MemAvailable` readings with everything running; under 450 MB → lowest − 50, rounded down to 50. Step 14a confirms it (Aryan, runbook review) | A threshold above the idle value would make the very first demo build wait and fail LOW_MEMORY |
| Ship's Node tarball is checked against nodejs.org's `SHASUMS256.txt` and against the pinned hash (Aryan, runbook review) | Two sources must agree; a pinned value alone can't show a typo in the doc |
| Monthly maintenance (INFRA 13, runbook 19): `caddy upgrade`, Docker packages upgraded with the queue paused, build image only through a code change; the `pre-ship-2026-12-13` snapshot is deleted after a clean week (Aryan) | Caddy is held in apt, so it gets no automatic security updates; a Docker upgrade restarts the daemon and would kill a running build |
| Release installs run `/opt/ship-node/bin/npm ci --ignore-scripts` (runbook 8 and 17), and `asship` names npm by its full path | First server run: `systemd-run` resolved `npm` on its own search path to the system npm, which ran `node-gyp rebuild` for `better-sqlite3` and failed (no `make`). No package in the lockfile needs an install script (`better-sqlite3` 13 ships prebuilds and sets `gypfile: false`; `fsevents` is macOS only), so ignoring scripts installs the same tree with no build tools on the server |
| `/srv/ship/builds.img` is mode 600 | The raw image holds build sources; it was world-readable after `fallocate` |
| `publish` no longer `chmod`s folders; `mkdir(…, 0o750)` sets their mode and they keep the setgid inherited from `SITES_DIR`. Files are still `chmod 0640`. A Linux-only test checks the setgid survives | First production deploy: Caddy 404'd the live site. `chmod(dir, 0o750)` clears the inherited setgid (confirmed on a Linux kernel), so files got the API's group `ship` and Caddy (group `caddy`) couldn't read them. `0o2750` can't fix it: the kernel drops setgid when the caller isn't in the folder's group. The mode tests are skipped on Windows, which is why M3–M9 never saw it |
| `BUILD_MIN_AVAILABLE_MB` stays 400 and `--memory-swap` stays as is (runbook 14, numbers in INFRA 11) | Idle `MemAvailable` 484–491 MB; during a CRA build the portfolio's p95 was 0.086 s and `MemAvailable` never fell below 240 MB; the forced memory wait failed LOW_MEMORY after 180 s as designed |
| Global live-site cap raised from 25 to 40 (Q8), deployed with runbook 17 | Live sites are static files Caddy serves, so they cost disk, not memory: 50 sites (40 + 10 demo) × 20 MB output is at most 1 GB of 30 GB free. Builds stay one at a time, so the step 14 memory numbers still hold |
| Reboots go through the monthly maintenance (INFRA 13, runbook 19): pause, reboot, then check services, the builds mount, OOM priorities and the metadata rule before resuming | The server showed "System restart required" during M10. A reboot is the one routine change that takes the portfolio down, and `nofail` means a missing builds mount wouldn't stop the boot, so it must be checked |
