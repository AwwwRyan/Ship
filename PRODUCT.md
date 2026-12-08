# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Recruiter or interviewer (primary).** Tries Ship once, for about a minute,
  with the pre-filled demo repo and no sign-up. Often on a shared office
  network, sometimes on a phone. When their needs conflict with anyone
  else's, theirs win.
- **Developer (secondary).** Deploys their own small static or Vite/React
  project from a repo URL, GitHub connect or a zip. Developer features must
  not slow down or clutter the recruiter path.
- **Aryan (admin).** Pauses the queue, lists and scuttles deployments. API
  only in v1, no admin UI.

## Product Purpose

Ship deploys a static site from a GitHub repo or zip, builds it in a
locked-down Docker container, and serves it at
`<project>-<id>.ship.aryansrivastava.dev` for 24 hours, then deletes it.

It is a portfolio project. Its job is to show recruiters real cloud and
deployment engineering, and to work every time they try it. It is not a
hosting business. Success: a recruiter goes from landing page to a live site
in under two minutes, watching every build step happen.

Full behaviour, limits, screens and exact error copy: `docs/SPEC.md`.

## Positioning

The build is the show. The sandboxed build streams as a live log, and the
24-hour lifetime is the product's main feature ("departs"), not something
tucked into the fine print. Every deployment is a shipment with a manifest
label: destination, origin, cargo, departure time and a status stamp.

## Operating Context

- Visitors come from Aryan's portfolio or resume, open the landing page, press
  **Ship it** on the demo repo, watch the log, then visit the live site.
- The deployment page `/d/<id>` is a shareable link. It keeps working after
  the site departs, until the record is purged 7 days later.
- Every deployed site carries an injected "Shipped with Ship · departs in …"
  badge linking back to its deployment page.
- Ship runs on a 1 GB server it shares with Aryan's portfolio. The portfolio
  must never go down.

## Capabilities and Constraints

- Static output only: plain HTML, Vite, Create React App. Next.js and other
  server apps are refused with set copy.
- Limits (3 live sites per person, 10 builds per 24 h, 25 live sites in
  total, 1 build running and 5 queued, 5-minute timeout, size caps) are in
  `docs/SPEC.md` §5. Hitting a limit is a normal state that needs a designed
  screen, not an edge case.
- Status set: queued, fetching, installing, building, publishing, live (final
  hour), failed, departed, scuttled.
- No accounts. Visitors are anonymous by IP hash, with optional
  identity-only GitHub OAuth. Scuttle (early delete) works through a manage
  token kept in the browser. If storage is unavailable, Scuttle is not
  offered.
- Terminology: shipment, manifest label, destination, origin, cargo, departs
  or departure, scuttle, stamp, the yard (forms), the console (build log).
- Settled decisions are in `docs/DECISIONS.md`. Don't reopen them without
  asking Aryan.

## Brand Commitments

- Name: **Ship**, at `ship.aryansrivastava.dev`. It has its own identity,
  separate from the portfolio's.
- Visual direction "A · Manifest" was chosen by Aryan and lives in
  `docs/DESIGN.md` and `docs/design/`. That file is the visual authority.
- Voice: freight words for labels, stamps and actions (Ship it, Scuttle,
  Departs in, DEPARTED). Errors and explanations are literal, short and
  plain, as in SPEC §12. Don't stretch the metaphor into headlines or
  microcopy beyond what SPEC already uses.
- It should look like a person made specific choices. If a choice could
  appear on any SaaS landing page, it's the wrong choice.

## Evidence on Hand

- Ship's own source repo is public, so the header link to it is real.
- **Not yet available:** the demo repo `github.com/AwwwRyan/ship-demo` and
  real deployment counts. The "N sites shipped" counter must show a real
  number from the API, never a seeded or made-up one.
- No testimonials, users, metrics or press exist. Don't invent any.
- Example data in the reference frames (times, counts, repo names) is
  placeholder.

## Product Principles

1. **The recruiter's two minutes come first.** No sign-up, demo pre-filled,
   one button to the log.
2. **Show the machinery.** The live log, the resource line (512 MB · 1 CPU ·
   no network) and the stamps are the proof of skill, so keep them visible.
3. **Departure is the feature.** Expiry gets a countdown and a stamp,
   presented openly and never apologised for.
4. **Every limit is a designed state.** Full, busy, paused, failed and
   departed each get clear copy and a next step.
5. **Hostile input, calm surface.** The sandbox is strict. The UI explains
   refusals in one plain sentence and doesn't blame the visitor.

## Accessibility & Inclusion

WCAG AA contrast (the passing pairs are listed in `docs/DESIGN.md`), full
keyboard use, visible focus, real form labels, and `aria-live="polite"` on
the build status line only. Respects `prefers-reduced-motion`. Every screen
must work at 390 px wide.
