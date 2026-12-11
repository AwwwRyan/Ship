# Ship

A small, self-hosted deployment platform: someone points Ship at a GitHub repo
(or uploads a zip), Ship builds it in a locked-down Docker container and serves
it at `<name>-<id>.ship.aryansrivastava.dev` for 24 hours, then deletes it.

It is a portfolio project. Its job is to show recruiters real cloud and
deployment engineering, and to work every time they try it. It is not a real
hosting business.

Owner: Aryan (GitHub: AwwwRyan). Live app (once deployed): https://ship.aryansrivastava.dev

## Read these first, in this order

1. `docs/SPEC.md`: what Ship does, every limit, every screen, every error.
2. `docs/DECISIONS.md`: what is already decided and why. Do not reopen these
   without asking Aryan.
3. `docs/ARCHITECTURE.md`: stack, folders, data model, build pipeline, API.
4. `docs/DESIGN.md`: the "Manifest" visual identity. Reference frames are in
   `docs/design/`.
5. `docs/BUILD-PLAN.md`: milestones in order, each with a "done when" check.
6. `docs/INFRA.md`: the production server. Server work happens LAST.

The docs are the source of truth. If two docs disagree, or the code and a doc
disagree, stop and ask.

## Hard rules

- **The portfolio must never go down.** Ship shares a 1 GB AWS Lightsail server
  with Aryan's portfolio (Next.js, systemd service `portfolio`, port 3000,
  Caddy in front). Never change, restart or reconfigure the portfolio, its
  service or its Caddy blocks. Ship must stay inside the memory budget in
  ARCHITECTURE.md.
- **Untrusted code only runs in the sandbox.** Anything from a user's repo or
  zip (package.json scripts, vite.config, build output) runs only inside the
  build container with the flags in ARCHITECTURE.md. Never `npm install`,
  build, `require` or execute user files on the host or in the API process.
- **No shell strings.** Start Docker and every other process with
  `spawn(cmd, [args])` and an argument array. Never build a command string
  from user input. Never pass user input into a docker flag except the
  validated deployment id.
- **Validate names and paths.** Subdomain labels follow the rules in SPEC.md.
  Every path built from user input is resolved and checked to stay inside its
  base folder.
- **No secrets in git.** `.env*` files are ignored. Secrets live in env vars,
  never in code or docs.
- **Ask before adding a dependency.** Prefer the platform and the stack's own
  features.
- **Server and DNS changes are Aryan's job.** Write the steps in INFRA.md; do
  not SSH into the server or touch Cloudflare.

## How the plugins and skills split the work

| Tool | Use it for |
|---|---|
| EGM | Milestone 0 (design doc + goldfish review before any code), and any later change to the architecture, data model, sandbox or limits. Not for small fixes. |
| Ponytail | Keep logic, architecture and dependencies minimal. It does NOT apply to UI polish: states, spacing, transitions and accessibility are required work. |
| Impeccable | Layout, typography, spacing, color and anti-pattern rules for every UI change. Run its audit/critique on each screen before calling it done. |
| emil-design-eng | Motion and interaction: what animates, easing, duration, feel. Follow the motion rules in DESIGN.md. |
| Unslop | Final pass on each finished screen to catch generic, AI-looking design. |
| Playwright MCP | Before calling any UI done: screenshot it at 1280, 390 and 360 px wide, look at the screenshots, fix what's off. |
| context7 | Check current docs for Fastify, Vite, React and better-sqlite3 APIs before using them. |
| security-guidance | Runs on its own. Its findings block the milestone. Ship executes strangers' code, so treat everything as hostile input. |
| Figma MCP | Only if Aryan shares a Figma link. |

If two design tools disagree, DESIGN.md wins, then Impeccable for layout/type,
then emil-design-eng for motion.

## Working style

- One milestone at a time, in BUILD-PLAN.md order. When a milestone meets its
  "done when" check, tick it in BUILD-PLAN.md and tell Aryan before starting
  the next.
- When you make a decision the docs don't cover, add it to `docs/DECISIONS.md`
  with the reason, in the same commit. That file is the project's memory
  across sessions.
- Run typecheck, lint and tests before saying anything is done.
- Development happens on Aryan's Windows machine (PowerShell, Docker
  Desktop). Keep scripts cross-platform (no bash-only npm scripts).

## Git

- Commit as AwwwRyan only. Never add `Co-Authored-By` lines or "Generated
  with Claude" text to commits or PRs.
- Small commits with plain messages: `api: add zip extraction limits`.
- Don't push or open PRs unless Aryan asks.

## Commands

Run from the repo root (PowerShell or any shell). Node 24+.

| Command | What it does |
|---|---|
| `npm install` | Install all workspaces |
| `npm run dev` | `tsc -b`, then `tsc -b --watch` + API on :3001 (`node --watch`, loads `.env` if present) + Vite on :5173 (proxies `/api`). Stops all of them however it ends (Ctrl-C, a crash, the process killed) |
| `npm run typecheck` | `tsc -b` (shared, api) and `tsc --noEmit` for web |
| `npm run lint` | ESLint over the repo |
| `npm test` | `tsc -b`, then Vitest (projects: shared, api, web) |
| `npm run test:sandbox` | Real Docker builds of the M4 fixtures (about 14 minutes). Windows: needs `BUILDS_DIR` in WSL2 (ARCHITECTURE 9) |
| `npm run build` | `tsc -b` (api to `apps/api/dist`), then Vite build to `apps/web/dist` |
| `npm run test:e2e` | Playwright: starts the dev stack on its own `.data/e2e/` data, deploys the fixtures through the UI (Docker needed). Changes no files. First time: `npx playwright install chromium` |
| `npm run screenshots` | The same Playwright tests, also writing `docs/screenshots/<milestone>/` |
| `npm run format` | Prettier, writes changes (docs and `*.md` are ignored) |

Dev URLs: app http://localhost:5173, API http://127.0.0.1:3001/api/status.
