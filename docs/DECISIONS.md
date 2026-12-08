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
