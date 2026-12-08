# Ship: design ("Manifest")

## 1. The idea

Ship is named for what it does, so the brand is literal: **freight**.
Every deployment is a shipment with a manifest label: a destination
(subdomain), an origin (repo or zip), cargo (framework), a departure time
(expiry) and a rubber stamp for its status. The 24-hour limit isn't hidden
in fine print; it's the departure, which is the whole point.

Two surfaces:
- **The yard** (landing, forms): concrete grey, black ink, safety orange,
  heavy condensed type. Industrial, flat, printed.
- **The console** (build log, deployments): warm near-black, monospace,
  orange signal. Where the machinery is visible.

The design should look like a person made specific choices. If a choice could
appear on any SaaS landing page, it's the wrong choice.

## 2. Reference frames

In `docs/design/`, exported from the design canvas:

| File | Frame | Use it for |
|---|---|---|
| `01-landing.pdf` | A · Manifest | Landing page |
| `02-build-view.pdf` | D · Manifest × Console | Build view: yard on one side, console on the other |
| `03-deployments.pdf` | E · Manifest × Console app | Deployment tickets and the console layout |

These set the direction, not pixel specs. Match their feel, palette, type and
components. Improve spacing, states and responsiveness. The deployment data
in them (times, counts, repo names) is placeholder.

## 3. Color tokens

```css
/* yard */
--concrete:      #D7D4CE;  /* page ground */
--label:         #F2F0EB;  /* manifest label / input fill */
--ink:           #16161A;  /* text, borders, dark strips */
--ink-muted:     #4A4945;  /* secondary text on concrete/label */
--signal:        #E8480F;  /* safety orange: fills, stamps, buttons */
--signal-text:   #C2410C;  /* orange TEXT on concrete, large (24px+) only */
--signal-text-sm:#9A3412;  /* orange TEXT on concrete/label below 24px */

/* console */
--console:       #14130F;  /* console page ground */
--console-panel: #0F0E0B;  /* log panel */
--console-raise: #1C1A15;  /* inputs, cards */
--console-line:  #2E2C25;  /* borders */
--console-text:  #E8E2D4;
--console-body:  #C9C3B5;  /* log lines */
--console-muted: #A39E91;
--console-time:  #8A8476;  /* timestamps */
```

Contrast rules (checked against WCAG AA):
- Ink on concrete, label or signal: passes.
- `--signal` as **text on concrete fails** (about 2.7:1). The hero's last line
  ("Gone by tomorrow.") is ink on a `--signal` band per line (about 4.6:1), not
  orange text. `--signal-text` is kept for orange text that has to be orange
  (the LIVE stamp). `--signal` is for fills: the hero band, buttons,
  stamps, the badge, the orange ticket.
- Ink on signal (the Ship it button): about 4.6:1, passes.
- Signal text on the console: about 4.9:1, passes.
- Console muted and time colors on console grounds: pass at 12px+.
- Never place text on a pattern (barcode, dashes).

Only one accent. No second hue for success: LIVE uses the stamp, not green.
Failure uses the ink stamp with the word FAILED, not red.

## 4. Type

| Role | Font | Notes |
|---|---|---|
| Display | **Big Shoulders Display**, 800–900, uppercase | Headlines, label destination, ticket names, countdown on the label, Ship it button |
| Stencil | **Saira Stencil One** | Wordmark SHIP and status stamps ONLY |
| Mono | **JetBrains Mono** 400/600 | Log, URLs, field labels, metadata, small caps labels |
| Body | **Archivo** 400/500/600 | Paragraphs, help text |

Self-host all four through @fontsource (check package names with context7).
Load only the weights listed. `font-display: swap`.

Scale (desktop / phone):
- Hero: 96 / 56 px, line-height 0.86, letter-spacing -1px
- H2: 48 / 36 px display
- Label destination: 30–34 px display
- Body: 16–17 px Archivo, line-height 1.55
- Mono UI: 12–14 px; small caps labels 10–11 px, letter-spacing 1.5px, uppercase

## 5. Shape and space

- Spacing on a 4 px grid; the common steps are 8, 12, 16, 24, 32, 48.
- Borders: 2 px ink on the yard; 1 px `--console-line` in the console.
- Inside labels: 1 px **dashed** ink dividers between fields.
- Radius: **0** everywhere. The only rotated things are stamps.
- No shadows, no blur, no gradients, no glass. The barcode is the only
  pattern (CSS repeating-linear-gradient, decorative, generated from the
  deployment id so each one differs).

## 6. Components

- **Header**: stencil wordmark, domain in mono, uppercase mono links.
  Collapses to a slim bar in the build view.
- **Source tabs**: three joined segments with 2 px ink borders; the
  selected one is filled ink. Real tablist semantics, arrow-key navigation.
- **Repo input + Ship it**: one bordered row; input on label fill, button
  on signal with display type. "More options" (branch, root folder) expands
  below.
- **Manifest label**: ink header strip ("SHIPPING MANIFEST" + id), dashed
  field grid (DESTINATION, ORIGIN, BRANCH, CARGO, DEPARTS IN), stamp,
  barcode with id under it. The main object of the product.
- **Stamp**: stencil word in a 2–3 px border box, rotated -6° to +5°
  (fixed per state). States: QUEUED · #n, LOADING, LIVE, FINAL HOUR,
  FAILED, DEPARTED, SCUTTLED.
- **Build log**: console panel, header with a status dot and resource line,
  rows of `time  step  message`, current row in signal color with a block
  cursor. Auto-scrolls to the bottom unless the user has scrolled up (then
  show "Jump to latest").
- **Countdown**: HH:MM:SS, ticks once a second, tabular numbers.
- **Ticket**: the compact label for lists (frame E).
- **Badge** (on deployed sites): small ink pill, signal dot, mono text
  "Shipped with Ship · departs in 23:14". Shadow DOM, bottom-right, 12 px
  from the edges, collapsible to the dot.
- **Departed page**: concrete ground, a big DEPARTED stamp, one sentence,
  link back.

## 7. Motion (emil-design-eng owns the details)

Motion only where something actually changes state:
- **Landing → build view**: the hero collapses into the header bar and the
  console slides in, about 300 ms, ease-out, transform and opacity only.
- **Stamp change**: a short "thunk" (scale ~1.12 → 1 with a slight rotate
  settle, ~180 ms) when the status changes. Nothing else bounces.
- **Log lines**: appear instantly. No fade-in per line.
- **Buttons/tabs**: 120–150 ms color changes; pressed state moves 1 px.
- `prefers-reduced-motion`: no transforms, instant state changes.

Never: parallax, scroll-triggered reveals, looping decorative animation,
animated gradients, typing effects on headlines.

## 8. Copy voice

Short, concrete, a little dry. The shipping metaphor is the vocabulary
(ship, manifest, cargo, departs, departed, scuttle), not a pun every line.
Error messages are plain and exact (SPEC section 12). No exclamation marks,
no "seamless", "effortless", "blazing fast", "magic", no emoji.

## 9. Banned (the generic-AI tells)

Purple or blue gradients, glassmorphism, Inter or system-font-only, rounded
pill cards, soft drop shadows, glowing borders, emoji icons, three-column
"feature cards" with icons, testimonial sliders, fake stats, stock
illustrations, "Get started for free" buttons.

## 10. Responsive

- ≥1100 px: as in the frames.
- 700–1100 px: label narrows; log and label stay side by side if they fit,
  else stack.
- <700 px: one column. Hero 56 px; tabs scroll horizontally if needed;
  label above the log; touch targets ≥ 44 px.
