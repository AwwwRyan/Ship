# Ship: build plan

Work through these in order. Tick a milestone only when its "done when"
check passes, then tell Aryan before starting the next one. Everything up to
M9 runs on Aryan's Windows machine; the server comes in M10.

## M0: Design doc and review (EGM)

- [x] Read every doc in `docs/` and the reference frames.
- [x] Use EGM to write `docs/design-doc.md`: how you will build what SPEC and
      ARCHITECTURE describe, the risks, and anything unclear or contradictory.
- [x] Run EGM's goldfish review on it; fix what it finds.
- [x] Aryan reads and approves it.

**Done when:** Aryan has approved the design doc. No code before this.

## M1: Scaffold

- [x] npm workspaces: `apps/web`, `apps/api`, `apps/departed`, `packages/shared`.
- [x] TypeScript strict, ESLint, Prettier, Vitest; `.gitignore` (node_modules,
      dist, `.data/`, `.env*`).
- [x] `packages/shared`: limit constants, status enum, error codes and
      messages (from SPEC).
- [x] Root scripts: `dev`, `build`, `test`, `typecheck`, `lint`. Fill in the
      Commands section of CLAUDE.md.

**Done when:** `npm run typecheck`, `lint`, `test` and `build` all pass on
Windows; web dev server shows a blank page; API answers `GET /api/status`.

## M2: Landing UI (static)

- [x] Aryan runs `/impeccable hooks on` and approves the hook prompt.
- [x] Fonts, tokens, base styles from DESIGN.md.
- [x] Header, source tabs, repo input + Ship it, "More options", example
      manifest label, How it works, Limits, counter (static number for now).
- [x] Phone layout.
- [x] Impeccable audit, emil-design-eng pass on interactions, Unslop pass.


**Done when:** Playwright screenshots at 1280 and 390 px match frame A's
direction, pass Impeccable/Unslop audits, and keyboard-only use works.

## M3: API core and plain static deploys

- [x] SQLite + migrations; deployments, build_attempts, build_logs, settings.
- [x] Label rules, reserved and blocked names (with unit tests).
- [x] Identity: IP hash, limits (live, attempts, global, queue).
- [x] Zip upload with safe streaming extraction; every bad fixture refused.
- [x] Plain static deploy (no build): validate output, inject badge, publish
      atomically. Queue with concurrency 1.
- [x] `DEV_SERVE_SITES`: open `http://<label>.ship.localhost:3001`.
- [x] Manage token + scuttle endpoint.

**Done when:** uploading the `static` fixture zip produces a live site at
its `.ship.localhost` URL with the badge, the 4th live site is refused, all
extraction fixtures fail safely, tests pass.

## M4: Build sandbox

- [x] Framework detection (static / vite / cra / refused).
- [x] Install and build containers with every flag in ARCHITECTURE section 7.
- [x] One 5-minute deadline across steps; kill on timeout.
- [x] Stream logs into `build_logs` and an in-memory channel.
- [x] Restart recovery (mark interrupted, kill leftovers, clean builds dir).

**Done when:** `vite-react` and `cra` fixtures build and go live; `nextjs`
is refused with the right message; the infinite-loop fixture hits the
timeout; the fork-bomb fixture is contained; no `node_modules` ever appears
outside a container's mounted folder.

## M5: Build view and deployment page

- [x] SSE endpoint (backlog + live lines + status events).
- [x] Landing → build view transition (DESIGN section 7), URL becomes `/d/:id`.
- [x] Build log component, manifest label with live stamp and countdown,
      copy URL, visit, scuttle (when this browser has the token).
- [x] Failure state with the failing step marked and Try again.
- [x] `/d/:id` loads directly; works for departed deployments.

**Done when:** a Playwright test goes landing → upload fixture → watches
the log → LIVE → opens the site; screenshots at 1280/390/360 pass the audits.

## M6: Repo URL source and demo repo

- [x] Parse repo URLs (SPEC 3.1), branch and root folder options.
- [x] Fetch tarballs with `GITHUB_TOKEN`, same extraction rules.
- [x] Create the demo repo content (a small Vite + React page that shows it
      was shipped by Ship) in `fixtures/ship-demo/`, pushed (at Aryan's request) to
      `github.com/AwwwRyan/ship-demo` as its first commit on `main`.
      The demo site must not use localStorage or cookies, so it works
      under the sandbox.

**Done when:** deploying `github.com/AwwwRyan/ship-demo` from the landing
page, with no extra input, ends LIVE in under 2 minutes locally.
✓ 2026-12-11: LIVE in 9–10 s (`apps/web/e2e/demo.spec.ts`); screenshots in
`docs/screenshots/m6/`.

## M7: Connect GitHub

- [x] OAuth (identity only), signed session cookie, logout.
- [x] Public repo picker with search.
- [x] Limits count account OR IP (SPEC section 5).

**Done when:** connecting, picking a repo and deploying works; limits apply
across account and IP as specified.
✓ 2026-12-11: real sign-in by Aryan (no repo scopes, back as @AwwwRyan,
picker listed repos, sign out). Stubbed-GitHub tests in
`apps/api/src/routes/auth.test.ts`, GitHub deploys in `deployments.test.ts`,
account-or-IP cases in `limits.test.ts`; full e2e passed. Screenshots in
`docs/screenshots/m7/`.

## M8: Lifecycle, extras

- [x] Expiry job, purge job, departed page (static) and its Caddy note.
- [x] Redeploy in place keeping the original expiry; failed redeploy keeps
      the old version.
- [x] Failed repo builds get a Try again button (same behaviour as the zip
      form, re-submitting the same repo, branch and root folder).
- [x] "My deployments" tickets view.
- [x] Public counter, `GET /api/status` wiring, paused state.
- [x] Admin endpoints.

**Done when:** a site with expiry forced to 1 minute departs and its
subdomain shows the departed page; redeploy keeps the subdomain and expiry.
✓ 2026-12-12: on the dev stack (default 5-minute job) a site with its expiry
set 1 minute ahead departed at the next run: subdomain 404 with the departed
page (fonts 200), site folder deleted, `/d/:id` DEPARTED with its log. e2e
(`deploy.spec.ts`) repeats it with a 5 s job and retakes the M5 departed
shots from it; `demo.spec.ts` checks Redeploy keeps the label and `expiresAt`
and repo Try again. Unit tests for expiry, redeploy and admin; full e2e
passed. Screenshots in `docs/screenshots/m8/`.

## M9: Hardening

- [x] security-guidance findings all closed.
- [x] Abuse pass: rate limits, oversized and malicious inputs, label tricks
      (unicode, `--`, 63+ chars), path checks.
- [x] Accessibility pass (contrast, focus, screen reader on the log status).
- [x] Final Impeccable / Unslop audit of every screen; Playwright screenshots.
- [x] Memory check: API idle and during a build stays under its budget.
- [x] README for the repo (what it is, how it works, architecture diagram,
      link to the live app). Unslop pass on it.

**Done when:** all of the above, and Aryan signs off.

## M10: Production

Follow `docs/INFRA.md` with Aryan. Claude writes and checks the steps;
Aryan runs them on the server.

**Done when:** ship.aryansrivastava.dev deploys the demo repo end to end,
the portfolio is untouched (`curl -I https://aryansrivastava.dev` → 200
throughout), and a forced expiry shows the departed page.
✓ 2026-12-15: done on the production server with `docs/M10-RUNBOOK.md`. The
demo repo (`ship-demo-f449`) and the CRA fixture deployed end to end; the
portfolio answered 200 at every step (p95 0.086 s during a CRA build); the
forced expiry of `site-sbah` gave a 404 with the departed page and a
DEPARTED `/d/sbah`. Found and fixed in production: publish cleared the sites
folder's setgid (9b2835f). Measurements in INFRA 11; global cap raised to 40.
