# Stage 8: intermediate zoom-out report

*   **Target:** `docs/design-doc.md`, revised after Stages 5, 6, 7 and 9
*   **Date:** 2026-12-08
*   **Verdict:** approve with changes. No Blockers, 5 Majors, 8 Nits.
*   **Question asked:** did the fixes for earlier findings add complexity,
    scope or contradictions that the project's purpose doesn't need?

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | Major | uid 10001 breaks publish: `ship` can't read `0600` files the build writes as 10001, so the copy fails on Linux (Windows dev skips `--user`, so dev wouldn't show it) | Fixed: a **release** container (`chmod -R a+rX` on the output) runs before validation; Q12 now lists the full cost |
| 2 | Major | BUILD_IN_FLIGHT built as settled while Q8b is open | Fixed: tagged (Q8b) everywhere; Q8 recommends (a) only, (b) optional |
| 3 | Major | `BUILD_MIN_FREE_MB` memory gate is a speculative setting with no copy, and could hold the demo indefinitely | Fixed: removed; it comes back at M10 only if the R4 pass mark fails |
| 4 | Major | R6 firewall rules on the shared box risk the portfolio more than they protect | Fixed: reduced to one `DOCKER-USER` drop for `169.254.169.254`; lockfile check stays the main control |
| 5 | Major | Landing redeploy offer clutters the recruiter path | Fixed: Redeploy only on `/d/<id>`; Q5 asks whether zip redeploy is needed in v1 |
| 6 | Nit | D19 depended on Q5 | Fixed: moved into Q5 |
| 7 | Nit | Cleanup glob misses `..foo` and is a shell string | Fixed: `find /work -mindepth 1 -delete` as an argument array |
| 8 | Nit | GitHub "degraded" fallback unused by any screen | Fixed: removed; error log on a 401 plus the INFRA expiry note |
| 9 | Nit | `lastRedeployFailed` duplicated derivable state | Fixed: derived from `status` + `error` |
| 10 | Nit | Sweep exception dead once boot reconciles | Fixed: removed |
| 11 | Nit | Low disk reuses QUEUE_FULL copy | Fixed: raised in Q11 |
| 12 | Nit | Unverified library detail written as design | Fixed: one note that each detail is checked with context7 at its milestone |
| 13 | Nit | Link to this report pointed at a missing file | Fixed: this file |

Checked and judged proportionate by the reviewer: R14 loop-mounted
`BUILDS_DIR` and the 2 GB check, SSE caps and attempt-scoped event ids, the
demo-first queue, the Q2 `site` fallback, the Q3 static skip, the
`__Host-` cookie and Origin rule, boot reconciliation, `SITES_DOMAIN`.

Not re-run: a second full Stage 7 and Stage 9 pass on the revised doc.
