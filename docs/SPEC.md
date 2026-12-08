# Ship: product spec (v1)

## 1. What Ship is

Ship deploys static websites for 24 hours. A visitor gives it a source (a
public GitHub repo URL, a repo picked after connecting GitHub, or a zip
upload). Ship fetches it, builds it if needed inside a sandboxed Docker
container, and serves the result at its own HTTPS subdomain:

```
https://<project>-<id>.ship.aryansrivastava.dev
```

After 24 hours the site is deleted and the subdomain shows a "Departed" page.

### Goals

- A recruiter can go from landing page to a live site in under two minutes,
  using the demo repo, with no sign-up.
- The build is visible: a live log shows each step as it happens.
- It never harms the server it runs on, or the portfolio sharing that server.
- It looks designed by a person, not generated (see DESIGN.md).

### Non-goals (v1)

- Server-side apps of any kind: Next.js SSR, API routes, Node servers, PHP.
- Accounts with email and password.
- Custom domains, environment variables, build settings, teams, billing.
- Keeping sites longer than 24 hours.

## 2. Users

| Who | What they want |
|---|---|
| Recruiter or interviewer | Try it in a minute with the demo repo and see it work. Often on a shared office network, sometimes on a phone. |
| Developer | Deploy their own small static or Vite/React project. |
| Aryan (admin) | Pause builds, delete a deployment, see what's live. |

## 3. Sources

All three appear as tabs on the landing page: **GitHub**, **Repo URL** (default), **Upload zip**.

### 3.1 Repo URL (default tab)

- Accepts a public GitHub repo: `github.com/<owner>/<repo>`, with or without
  `https://`, `.git` or a trailing slash. Also accepts
  `github.com/<owner>/<repo>/tree/<branch>`.
- Optional fields under "More options": branch (default: the repo's default
  branch) and root folder (default `/`, e.g. `/site` or `/docs`).
- Pre-filled with the demo repo `github.com/AwwwRyan/ship-demo`, with a
  "Use the demo repo" link that restores it.
- Fetched as a tarball through the GitHub API with the server's token.
- Private or missing repos fail with: "Ship can't see this repo. It may be
  private or misspelled."

### 3.2 Connect GitHub

- "Connect GitHub" signs in with GitHub OAuth (identity only, no repo
  scopes). Ship stores the GitHub user id and login in a signed session
  cookie, nothing else.
- After connecting: a searchable list of the user's **public** repos, then
  the same branch / root folder options.
- Connecting changes the limit identity to the GitHub account (section 5).
- Private repos are v1.1 (GitHub App with read-only Contents permission).

### 3.3 Upload zip

- Drag and drop or pick a `.zip`, at most **10 MB**.
- A project name field (pre-filled from the zip name).
- Same build rules as a repo: if `package.json` with a build script exists,
  it is built; otherwise it is served as static files.
- If the zip contains one top-level folder, that folder is the root.

## 4. What Ship can deploy

Detection runs on the chosen root folder:

| Detected | Rule | Build | Output folder |
|---|---|---|---|
| Vite (any framework) | `vite` in dependencies or devDependencies | `npm ci --ignore-scripts`, then `npm run build` | `dist/` |
| Create React App | `react-scripts` in dependencies | same | `build/` |
| Plain static | no `package.json`, `index.html` at root | none | root |
| Next.js | `next` in dependencies | refused | n/a |
| Other `package.json` with no supported tool | | refused | n/a |

- `npm ci` needs a lockfile. With only `package.json`, use `npm install
  --ignore-scripts` and add a log line saying no lockfile was found.
- Yarn and pnpm lockfiles: v1 uses npm anyway and adds a log warning.
- Refusal messages:
  - Next.js: "Next.js apps aren't supported yet. Ship hosts static sites:
    plain HTML, Vite or Create React App."
  - Other: "Ship couldn't find a static site here. It needs an index.html, or
    a Vite or Create React App project."

## 5. Limits

| Limit | Value | Notes |
|---|---|---|
| Live sites per person | **3** | Failed builds don't count. A 4th is blocked: "You have 3 sites live. Scuttle one or wait for one to depart." with links to their live sites. |
| Build attempts per person | **10 per rolling 24 h** | Includes failed builds. Abuse guard only; normal use never hits it. |
| Live sites in total | **25** | At the cap: "Ship is full right now. A spot opens when a site departs." with the time until the next expiry. |
| Build queue | 1 building, **5 waiting** | Full queue: "Ship is busy. Try again in a few minutes." |
| Build timeout | **5 min total** | Covers fetch, install and build. On timeout the container is killed. |
| Build container | 512 MB RAM (1.5 GB with swap), 1 CPU, 256 processes | See ARCHITECTURE.md for every flag. |
| Zip upload | 10 MB compressed, 50 MB uncompressed | |
| Source files | 500 max | `node_modules/` anywhere is rejected. |
| Built output | 20 MB, 200 files | |
| Site lifetime | **24 h** from first going live | |

### Who counts as a "person"

- Not connected: the visitor's IP address (stored only as an HMAC hash).
- Connected to GitHub: the GitHub account. Their deployments also record the
  IP hash. A limit counts deployments matching **either** the account or the
  IP, so connecting doesn't add 3 extra slots on the same network.
- Demo repo deploys count like any other.

### Redeploying the same project

- "Same project" = same person + same source (same `owner/repo` and root
  folder, or same zip project name).
- A redeploy rebuilds and **replaces the site in place**: same subdomain, same
  **original expiry** (it does not reset to 24 h).
- It uses a build attempt, not a new live-site slot.
- If the redeploy fails, the previous version stays live.

## 6. Naming

- Subdomain label = `<project>-<id>`.
  - `<project>`: from the repo name or zip name, lowercased, every run of
    characters outside `[a-z0-9]` becomes `-`, trimmed of `-`, cut to 40
    characters. Empty after cleaning: `site`.
  - `<id>`: 4 random characters from `a-z0-9` minus look-alikes (`0 o 1 l i`).
- Full label is at most 63 characters and matches `^[a-z0-9]([a-z0-9-]*[a-z0-9])?$`.
- Reserved, refused as a project name: `www, api, admin, app, ship, mail,
  static, assets, cdn, status, docs, login, auth, account, dashboard`.
- Brand blocklist, refused anywhere in the label: `paypal, google, apple,
  microsoft, amazon, aws, github, facebook, meta, instagram, whatsapp,
  netflix, bank, wallet, crypto, binance, coinbase, metamask, login, signin,
  verify, secure, support, password`. Message: "That name isn't allowed. Try
  another." No explanation of which word matched.

## 7. Deployment lifecycle

```
queued → fetching → installing → building → publishing → live → departed
                         ↘ (any step) failed
live → scuttled   (deleted early by its owner or the admin)
```

Plain static sites skip `installing` and `building`.

| Status | Stamp shown | Meaning |
|---|---|---|
| queued | QUEUED · #2 | Waiting; shows position and rough wait (position × 2 min) |
| fetching / installing / building / publishing | LOADING | In progress; the log shows the current step |
| live | LIVE | Serving. Under 1 hour left: stamp reads FINAL HOUR |
| failed | FAILED | Log stays visible, failing step marked, plain-language reason |
| departed | DEPARTED | Expired and deleted |
| scuttled | SCUTTLED | Deleted early |

## 8. Screens

Reference frames are in `docs/design/` (see DESIGN.md for the visual rules).

### 8.1 Landing (`/`), frame "A · Manifest"

- Header: stencil wordmark SHIP, `ship.aryansrivastava.dev`, links (How it
  works, Limits, GitHub repo of Ship itself).
- Headline: "Load it. Ship it. Gone by tomorrow." Short paragraph.
- Source tabs, input, **Ship it** button, demo repo link.
- An example manifest label on the right (static example, clearly marked
  EXAMPLE).
- A short "How it works" (source → sandboxed build → live for 24 h) and a
  "Limits" section listing section 5 in plain words.
- Public counter: "N sites shipped" (total ever).
- Works on a 390 px wide phone: the label moves below the form.

### 8.2 Build view, frame "D · Manifest × Console"

Shown right after pressing Ship it, on the same page with no reload. The URL
changes to `/d/<id>`.

- The landing hero collapses into a slim header bar (wordmark + "New
  shipment" link).
- Left, wide: the **build log**, streaming line by line, with a timestamp and
  step on each line, the current line highlighted, and resource info in its
  header (512 MB · 1 CPU · no network during build).
- Right: the **manifest label** for this deployment: destination (subdomain),
  origin, cargo (framework), status stamp, and once live the countdown
  ("Departs in 23:59:12"), a copy-URL button, a "Visit site" link and
  "Scuttle".
- On failure: the failing step is marked in the log and the label shows
  FAILED with a one-sentence reason and a "Try again" button.
- On phone: the label stacks above the log.

### 8.3 Deployment page (`/d/<id>`)

The same layout as the build view, loadable directly (shareable link).
After departure it shows the label stamped DEPARTED and the saved log, until
the record is purged (7 days after departure).

### 8.4 My deployments (header link, shown only when the person has any)

- Tickets (frame "E") for the person's live and recent deployments, with
  status stamps and countdowns.
- The "Scuttle" action appears only where this browser holds the manage token.

### 8.5 Departed page (served on a dead subdomain)

A static page in Manifest style: "This shipment has departed. Sites on Ship
live for 24 hours." Link to ship.aryansrivastava.dev. HTTP status 404.

## 9. On every deployed site

- **Badge:** a small fixed pill in the bottom-right corner: "Shipped with
  Ship · departs in 23:14", linking to the deployment page. Injected as one
  `<script>` tag before `</body>` in every `.html` file at publish time. The
  script renders inside a Shadow DOM so the site's CSS can't break it, and
  the user's CSS can't hide it easily. It can be collapsed to a dot but not
  removed.
- **Headers:** `X-Robots-Tag: noindex, nofollow` on every response.

## 10. Scuttle (early delete)

- Creating a deployment returns a **manage token** (32 random bytes,
  base64url). The API stores only its SHA-256 hash.
- The browser keeps tokens in `localStorage` (`ship.tokens`, a map of
  deployment id → token). Wrap every read and write in try/catch; if storage
  is unavailable, Scuttle simply isn't offered.
- Scuttle asks for confirmation ("Delete this site now? This can't be
  undone."), then deletes the files and frees the slot right away.

## 11. Admin

- `ADMIN_TOKEN` env var; admin requests send `Authorization: Bearer <token>`.
- v1 is API only, documented in INFRA.md with curl examples:
  - pause / resume the build queue (running build finishes; new builds wait;
    the landing shows "Ship is paused for maintenance")
  - list deployments
  - scuttle any deployment

## 12. Error messages (exact copy)

| Case | Message |
|---|---|
| Bad repo URL | "That doesn't look like a GitHub repo URL." |
| Repo not found / private | "Ship can't see this repo. It may be private or misspelled." |
| Branch not found | "There's no branch called `<branch>` in this repo." |
| Root folder not found | "There's no `<folder>` folder in this repo." |
| Too many source files | "This project has more than 500 files. Ship is for small static sites." |
| node_modules present | "Remove node_modules and try again. Ship installs dependencies itself." |
| Zip too large | "Zips can be up to 10 MB." |
| Not a valid zip | "That file isn't a zip Ship can open." |
| Unsupported project | see section 4 |
| Build failed | "The build failed at <step>. The log shows the last error." |
| Timeout | "The build took longer than 5 minutes, so Ship stopped it." |
| Output too large | "The built site is bigger than 20 MB." |
| Output too many files | "The built site has more than 200 files." |
| Disallowed output files | "The build produced files Ship doesn't host (<ext>)." |
| Live limit | section 5 |
| Attempt limit | "You've used your 10 builds for today. Try again in <time>." |
| Queue full | "Ship is busy. Try again in a few minutes." |
| Global cap | section 5 |
| Paused | "Ship is paused for maintenance. Try again soon." |

## 13. Allowed files in published output

`.html .htm .css .js .mjs .json .map .txt .xml .webmanifest .svg .png .jpg
.jpeg .gif .webp .avif .ico .woff .woff2 .ttf .otf .mp4 .webm .mp3 .wav .pdf`.
Everything else fails the publish step. Symlinks anywhere fail it too.

## 14. Accessibility and quality bar

- WCAG AA contrast (DESIGN.md lists passing pairs), full keyboard use,
  visible focus, real form labels, `aria-live="polite"` on the build log
  status line (not every log line).
- Respects `prefers-reduced-motion`.
- Landing is usable at 390 px wide.

## 15. v1.1 and later (not now)

- Private repos through a GitHub App (read-only Contents).
- Next.js static export (`output: 'export'`), only if it builds reliably
  inside the same container limits; labelled experimental.
- Admin page in the UI.
