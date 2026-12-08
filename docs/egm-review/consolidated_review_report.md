# Goldfish review: consolidated report

*   **Target:** `docs/design-doc.md` (first draft, 839 lines)
*   **Date:** 2026-12-08
*   **Mode:** consolidated (uninterrupted). Reviewers ran in fresh contexts with
    read-only tools. Stages 5, 6, 7 and 9 reviewed the same draft in parallel,
    because none depends on another's output. Stage 8 ran on the revised doc
    (see `intermediate_zoom_out_report.md`).
*   **Reviewers:** zoom-out, inventive catalyst (Stage 5); comprehension
    (Stage 6); design critic, structural, style (Stage 7); implementation
    readiness, codebase details (Stage 9).

Raw totals: 4 Blockers, 79 Majors, 50 Nits. After removing duplicates: 3
Blockers, 41 Majors. Each finding below shows where it came from (ZO =
zoom-out, IC = inventive catalyst, CO = comprehension, DC = design critic,
ST = structural, SY = style, IR = implementation readiness, CD = codebase
details) and what was done.

## 🔴 Blockers

| # | Finding | Source | Outcome |
|---|---|---|---|
| B1 | `scripts/dev.mjs` can't spawn `npm`/`tsc` on Windows without a shell (`.cmd` shims; EINVAL since the CVE-2024-27980 fix) | IR1, CD-B1 | Fixed: spawn `process.execPath` on the JS entry points; run one `tsc -b` before the watchers |
| B2 | Nothing limits disk use by a build; a full disk takes down SQLite, journald and the portfolio | DC-B1 | Fixed: R14, fixed-size loop filesystem for `BUILDS_DIR` (INFRA), free-space check at admission |
| B3 | Shared registrable domain allows cookie bombing and tossing against the portfolio, as well as Safe Browsing risk | DC-B2, IC4, ZO1 | Q1 strengthened: listed risks, recommendation to decide before M3; Aryan decides |

## 🟡 Major (deduplicated)

| # | Finding | Source | Outcome |
|---|---|---|---|
| 1 | Origin check would refuse admin curl calls (no Origin header) | ZO1, CD-M3, DC-M17 | Fixed: exact rule written; bearer routes exempt; hook in `server.ts` |
| 2 | No anti-framing headers (clickjacking Scuttle) | DC-M17 | Fixed: `frame-ancestors 'none'` on the app |
| 3 | Redeploy on POST lets a shared-IP colleague take over a site and its token | ZO4, DC-M3 | Fixed: redeploy needs the manage token; Q5 rewritten |
| 4 | Admission race: limits checked, GitHub awaited, then insert | DC-M1, IR5 | Fixed: re-check and insert in one synchronous transaction |
| 5 | Queued/building builds don't count toward caps (24 live + 6 admitted = 30) | DC-M2 | Fixed: in-flight first deploys reserve a slot |
| 6 | Upload saved under an id that doesn't exist yet; refused uploads never deleted; multipart field order | ZO2, IR5, CD-M9, DC-N1 | Fixed: id first, delete on refusal, `name` before `file`, `truncated` check, sweep stale build folders |
| 7 | Redeploy failure transition and log cap across redeploys undefined | DC-M4, IR11 | Fixed: section 4.1 |
| 8 | Crash between renames loses a site, or leaves a folder with no expiry | DC-M5 | Fixed: boot reconciles `SITES_DIR` against the DB |
| 9 | Log splitter buffer unbounded on output without newlines | DC-M6 | Fixed: bounded buffer, drain after cap |
| 10 | docker CLI children count against `MemoryMax`; measuring `process.memoryUsage()` misses them | DC-M7 | Fixed: measure cgroup `memory.peak` |
| 11 | No global SSE cap; backlog loaded with `.all()`; exemption from rate limit is a hole | DC-M8, ZO7a | Fixed: SSE stays under the normal limit, global cap 100, backlog iterated |
| 12 | Timed-out container may still run when the next build starts | DC-M9 | Fixed: kill CLI child, `docker rm -f`, confirm gone, then clean and pump |
| 13 | R6 iptables rules would block AWS DNS and miss host traffic (INPUT chain); not persisted | DC-M10, CD-M10 | Fixed: lockfile URL check on the host is now the main control; INFRA rules rewritten as defence in depth, checked at M10 |
| 14 | Refusals free, so GitHub token quota can be drained, breaking the demo | DC-M11 | Fixed: 5-minute lookup cache, demo repo skips lookups, quota in `/api/status` |
| 15 | Tarball download has no size cap | DC-M12 | Fixed: refuse repos over 100 MB; cap compressed bytes |
| 16 | Branch names go into GitHub URLs unvalidated | DC-M13 | Fixed: ref-name rule and per-segment encoding |
| 17 | Build containers run as `ship`, which is in the docker group | DC-M14 | Proposed D16: dedicated uid 10001; cleanup runs in a container |
| 18 | Sandbox alternatives dismissed without reasons | DC-M15, ST4 | Fixed: Alternative F with reasons |
| 19 | Memory risk only measured at M10, no threshold | DC-M16, SY-M6, IC2 | Fixed: threshold, earlier measurement, admission memory check |
| 20 | Demo build stuck behind a 5-minute hostile build | IC1 | Fixed: demo jobs go to the front of the queue |
| 21 | "Smaller choices" included limit and sandbox changes; no list of doc edits | ZO5, CD-M12 | Fixed: those moved to Questions; "Doc updates on approval" section added |
| 22 | Q2 site-name field adds UI against PRODUCT and the non-goals | ZO3 | Q2 now recommends the zero-UI `site` fallback |
| 23 | Undefined vocabulary, frames, statuses vs stamps, milestones, tools | CO2,3,4,7,8, SY-M10 | Fixed: Glossary, Frames, Status table, Milestone map, Tools |
| 24 | Whether install has network unclear; flags only referenced | CO1 | Fixed: per-step sandbox table |
| 25 | `project_key` undefined | CO5, IR4 | Resolved by Q5: redeploy uses the manage token, so the column is dropped |
| 26 | Demo detection rule unstated | CO6, DC-N4 | Fixed: exact match rule |
| 27 | Data model fields relied on but not summarized | CO9 | Fixed: lifecycle field table |
| 28 | Error codes, HTTP statuses and response shapes undefined | IR3 | Fixed: error table and response fields |
| 29 | `server.ts`/shared types not listed as modified per milestone | IR2, CD-M4 | Fixed |
| 30 | IPv4-mapped IPv6 would collapse all IPv4 into one person | IR7 | Fixed |
| 31 | Dependencies, module format (`"type": "module"`), web tsconfig unspecified | IR8, CD-M1, CD-M13 | Fixed |
| 32 | `typecheck`/`test` depend on `dist/` that may not exist | CD-M2 | Fixed: `tsc -b` emits first |
| 33 | Production detection and required env vars undefined | IR9, CD-M5 | Fixed: `NODE_ENV`, env table |
| 34 | SSE needs `reply.hijack()` in Fastify 5 | CD-M6 | Fixed |
| 35 | node-tar v7 details (`onReadEntry`, web stream, link types, strip order) | CD-M7 | Fixed, with "verify with context7 at M6" |
| 36 | yauzl symlink detection not specified; precheck counts folders | CD-M8, CD-M9 | Fixed |
| 37 | Departed page assets would be rewritten to HTML | CD-M11 | Fixed: inline CSS, fonts under `/_departed/` |
| 38 | Web wiring rows missing; `MoreOptions` never created | IR10, CD-M17 | Fixed |
| 39 | Lifecycle gaps: Try again for zips, DELETE while queued, seed rows | IR11 | Fixed |
| 40 | Test cases too thin; no route-level tests | IR12, CD-M15 | Fixed: test list per file |
| 41 | Vitest picks up Playwright specs; e2e setup unspecified | IR13, CD-M14 | Fixed |
| 42 | D10 reason wrong (workspace links resolve to real paths) | CD-M16, SY-M7 | Fixed: reason restated |
| 43 | Q intro promised defaults that items lacked | ST3, SY-M1 | Fixed: uniform Problem / Options / Recommendation / If unanswered |
| 44 | Unsupported claims (npm bug, "normal use never notices", D13 reason, "exactly") | SY-M2,3,4,8 | Fixed or narrowed |
| 45 | M9/M10 "no decisions" contradicts deferred items | SY-M9 | Fixed: M10 decision points listed |
| 46 | Risk table not in the stated order | SY-M5 | Fixed: re-ordered |
| 47 | Structure: H3s under Decisions, broken list numbering, inconsistent alternatives | ST1, ST2, ST4 | Fixed |

## Declined

| Finding | Source | Reason |
|---|---|---|
| Re-attach to running containers after an API restart | IC3 | Contradicts the stated non-goal; only worth it if M10 shows the API being killed. Recorded in Future Improvements |
| Bake the demo's npm cache into a derived image | IC1(b) | A second image to maintain; demo priority plus the Debian image cover the main risk. Future Improvements |
| Exact expiry timer instead of a 5-minute sweep | IC (optional) | 5 minutes of extra life is acceptable for v1 |
| Trim all config-level detail from the plan | ZO8 | Partly done (Prettier width, focus-ring pixels, base64 call removed). Kept details that the implementation readiness reviewers asked for |
| Group IPv6 by /56 | DC-N5 | /64 is the common per-subscriber unit; /56 would merge neighbours on some ISPs. Revisit if abuse shows |
| Raw stage reports saved separately | EGM default | Reviewer output is summarized here with sources; the full text is in this session's transcript |
