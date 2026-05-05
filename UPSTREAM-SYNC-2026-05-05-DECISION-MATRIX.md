# Upstream Sync Decision Matrix — 2026-05-05

**Author:** b
**Date:** 2026-05-05 (wall-clock anchor 19:55 AEST)
**Status:** ANALYSIS DRAFT — feature branch only, NO MERGES executed
**Task:** task_1777974622465_465 (Phase 5 upstream sync ANALYSIS)
**Branch:** `analysis/upstream-sync-2026-05-05` off `fix/daemon-gap-detector-template-clean`
**Soak posture:** V1.1 P0 .dmg ~12h elapsed of 24h GREEN window. No main-branch action until soak GREEN.

---

## Summary

| metric | value |
|---|---|
| Upstream/main commits since our merge-base | **80** (was 8 in 2026-05-03 snapshot) |
| Files touched in upstream window | **219** (was 169 in 2026-05-03 snapshot) |
| Total upstream churn | **+40,079 / −1,403 lines** |
| Real merge conflicts (from `git merge-tree upstream/main fix/daemon-gap-detector-template-clean`) | **3 files** |
| Cron-signature packet items SUBSUMED by upstream | **1 of 3** (90853b7 update-cron-fire pairing) |
| Conflicts on `src/bus/experiment.ts` (our cycle-5 rollup) | **0** (memory said 1 MAJOR — REFUTED by refresh) |

**Recommendation: HOLD merge to main until V1.1 P0 soak GREEN. Then plan a staged rebase (NOT a flat merge) — see §6.**

---

## 1. Conflict zone (3 files, all in `templates/*/skills/cron-management/SKILL.md`)

`git merge-tree upstream/main fix/daemon-gap-detector-template-clean` reports:

```
CONFLICT (content): Merge conflict in templates/agent/.claude/skills/cron-management/SKILL.md
CONFLICT (content): Merge conflict in templates/analyst/.claude/skills/cron-management/SKILL.md
CONFLICT (content): Merge conflict in templates/orchestrator/.claude/skills/cron-management/SKILL.md
```

| our side (90853b7) | upstream side (Phase 5 cron-management rewrite) |
|---|---|
| Adds `update-cron-fire` mention to existing config.json-driven SKILL.md | Replaces the entire SKILL.md — daemon-managed `crons.json` + `cortextos bus add-cron / list-crons / remove-cron / update-cron / update-cron-fire` |
| Patches the legacy paradigm (config.json + /loop) | Rewrites the paradigm — config.json deprecated, daemon owns scheduling |

**Resolution direction: TAKE UPSTREAM.** The upstream Phase 5 rewrite SUPERSEDES our 90853b7 patch. Our local fix targeted a symptom (gap-detector pairing) that upstream fixed structurally (daemon now reads `cron-state.json` directly via `c653c79 fix(cron): scheduler catch-up reads cron-state.json` + `6457401 fix(cron): list-crons merges cron-state.json into Last Fire display`). Our additive line is unnecessary in the new paradigm.

---

## 2. Cron-signature packet status (per memory `project_three_cron_signatures_upstream_packet`)

Memory captured 3 cron-related daemon signatures bundled for upstream b-dispatch when #36 unlocks:

| signature | source | upstream Phase 5 status |
|---|---|---|
| **b daemon-detector pairing** (recovered via `update-cron-fire`) | 90853b7 (our local) | **SUBSUMED** — upstream Phase 5 (subtask 1.4 dad0779 + scheduler catch-up c653c79) makes the pairing a daemon-side concern, not an agent-prompt concern |
| **m morning/evening drift** (unfixed) | not in our local commits | **NOT SUBSUMED** — upstream Phase 5 doesn't directly target morning/evening drift; n=2 occurrence pattern unaddressed |
| **q prompt-queue starvation** (n=2, FIFO crowding hypothesis) | not in our local commits | **NOT SUBSUMED** — no upstream commit addresses prompt-queue ordering |

**Net: 1 of 3 cron-signature items subsumed.** Memory's "4/7 expected" was based on different counting; refreshed analysis shows 1/3.

The remaining 2 items (m morning/evening drift, q prompt-queue starvation) remain candidates for fleet-internal pattern characterization OR future upstream contribution. Neither requires action in this sync.

---

## 3. Our local commits (3 ahead of upstream/main)

Branch `fix/daemon-gap-detector-template-clean` has 3 commits ahead of merge-base with upstream/main (657f3fa):

| commit | summary | post-sync disposition |
|---|---|---|
| 90853b7 | fix(templates): add update-cron-fire to heartbeat cycle across all templates | **DROP on rebase.** SUBSUMED by upstream Phase 5; the conflicting SKILL.md changes don't carry over because the legacy paradigm they patched is gone |
| 3c8fef3 | feat(experiment): add cycle→experiment rollup + backfill CLI verbs | **KEEP on rebase.** Touches `src/bus/experiment.ts` only; upstream/main has NOT touched experiment.ts in the 80-commit window. No conflict. |
| 6355947 | feat(experiment): metric-type-aware rollup — quantitative branch with mean/median + rollup_field | **KEEP on rebase.** Same as above — extends our cycle-5 rollup work, no upstream collision. |

**experiment.ts conflict status (memory said "1 MAJOR conflict") — REFUTED.**

`git log --oneline main..upstream/main -- 'src/bus/experiment.ts'` returns EMPTY. Upstream/main has not touched experiment.ts in the 80-commit window. The "MAJOR conflict" assertion in `project_upstream_sync_2026_05_03` memory is outdated or was misanalyzed at that snapshot.

**However:** branch `upstream/fix/pr212-evaluate-experiment-score` (commit 55efc39) DOES touch `src/bus/experiment.ts` (79 lines changed). That branch is NOT yet on upstream/main, but if it merges before we sync our experiment.ts work upstream, a conflict materializes. **Memory rule update needed:** the conflict is *future-pending* on PR #212 not *current-actual* on upstream/main.

---

## 4. Upstream/main commits classified by theme + risk

The 80 upstream/main commits since our merge-base group into 7 themes:

### 4.1 Phase 5 external persistent crons (~50 commits) — HIGH-VALUE, MEDIUM-RISK

Architectural feature: daemon now owns cron scheduling end-to-end via `crons.json` + `cron-state.json` + new bus commands.

Key surface:
- `src/bus/crons.ts` — schema + readers/writers for `crons.json`
- `src/bus/cron-state.ts` — fire timestamps + `update-cron-fire` server-side
- `src/daemon/cron-scheduler.ts` — daemon-side scheduling engine
- `dashboard/` — workflows page + CRUD forms + history viewer + fleet health dashboard

Subtask sequence (PRs #266–#275 plus follow-on fixes):
- 1.1–1.6: schema, atomic file I/O, scheduling engine, bus commands, execution logging, backtests
- 2.1–2.6: daemon auto-load, config.json → crons.json migration, /loop scrub, skill rewrite
- 3.1–3.5: comprehensive docs pass + backtesting
- 4.1–4.6: dashboard workflows page, forms, history viewer, health dashboard, test-fire, sign-off
- 5.1–5.7: E2E system simulation, user journey backtests, failure mode tests, performance, compliance, docs validation, final sign-off

Plus follow-on fixes after merge:
- `3d21d9d fix(cron): salt inject + advance nextFireAt + remove vestigial watchdogs` (#284)
- `8bfe90f fix(daemon): clamp session timer to int32 setTimeout max` (#282)
- `889f291 fix(cron): defer reload for in-flight fires to prevent double-fire race`
- `2abd618 fix(cron): lazy-create scheduler when reload hits start-window gap`
- `73b258e test(cron): pin remove-cron mid-fire (no double-fire) + flag iter 9 bug`
- `d069015 fix(cron): distinguish legitimately-empty from corrupt in lastGoodSchedule fallback`
- `155632f test(cron): pin iter 10 daemon-crash mid-fire double-fire (iter 11 fix flagged)`
- `a025ae1 fix(cron): persist last_fire_attempted_at to prevent crash-mid-fire double-fire`
- `f71834c test(cron): pin iter 12 — concurrent bus update-cron lost-update race`
- `81009eb fix(cron): serialize bus add/remove/update-cron to fix iter 12 lost-update race`
- `c653c79 fix(cron): scheduler catch-up reads cron-state.json`
- `6457401 fix(cron): list-crons merges cron-state.json into Last Fire display`
- `7e3ce7e feat(cli): add bus upgrade-cron-teaching scanner (Part A of #292 follow-up)`
- `fc10d6b docs(migration): document upgrade-cron-teaching for existing workspaces (Part B)`
- `3e0ef46 feat(daemon): emit cron-teaching upgrade banner during migrate-crons (Part C)`
- `dbbcda9 fix(daemon): drop redundant agent-name prefix from cron-teaching banner`
- Template SKILL.md rewrites (`0ccb3c9`, `b10711a`, `836f475`)

**Risk: MEDIUM.** This is the canonical solution to the cron-gap-detector pairing problem (and more). Adopting it requires:
- Migrating our existing config.json crons → crons.json (auto-migration via subtask 2.2 `88b5b9f`)
- Updating our agent prompts/templates to use the new paradigm
- Validating no regression on our cron-signature behavior (m morning/evening drift, q prompt-queue starvation)

**Recommendation: ADOPT in a single staged rebase. Test in scratch fleet before promoting.**

### 4.2 Hooks framework (PR #272 + follow-on) — HIGH-VALUE, LOW-RISK

`da437c3 feat(bus): hooks framework — Day-1 stub + Day-2 per-handler wiring + telemetry (#272)`

Adds a hooks framework for bus events (presumably PreToolUse / PostToolUse / Stop equivalents at the bus layer). Standalone — no conflict with our work.

**Risk: LOW.** Pure addition.

**Recommendation: ADOPT.**

### 4.3 Telegram + UX fixes (~10 commits) — LOW-RISK

- `eb119a9 fix(telegram): validate BOT_TOKEN and CHAT_ID against Telegram API before enable + setup writes .env (#235)` — useful onboarding hardening
- `5f1943e fix(telegram): switch to HTML parse mode — eliminates silent content drops (#181)` — addresses the long-standing markdown-escape pain
- `b6e4515 fix(daemon): use CronCreate directly on boot to skip /loop cloud-prompt (#210)` — only relevant if we keep /loop crons (deprecated post-Phase 5)
- `b5608ba fix(ux): update AGENTS.md templates to skip boot msg on handoff restarts`
- `519c195 fix(ux): suppress boot message and cold-restart phrasing on handoff restarts`
- `657f3fa fix(daemon): make handoff pickup message a concrete tool call, not prose instruction` — already in our merge-base
- `9d3b92c fix(daemon): pass handoff doc on Tier 3 force-restart + elevate pickup message priority (#197)` — already in our merge-base
- `ac7fb9e fix(pty): rotate stdout.log at 50 MB to prevent file-cache pressure (#175)`

**Risk: LOW.** All standalone fixes.

**Recommendation: ADOPT.** Especially `5f1943e` (HTML parse mode) — eliminates the recurring backtick / markdown escape friction we hit in agent messages.

### 4.4 Daemon stability fixes (~15 commits) — LOW-MEDIUM RISK

- `113d2e7 fix(daemon): stagger gap nudges + guard duplicate cron verification (issue #182) (#183)`
- `32013a7 fix(daemon): skip type=disabled cron entries in gap detector and verification (#176)`
- `b85cb69 fix(daemon): extend gap detection to cron-expression crons (#169) (#184)`
- `a803002 fix(daemon): guard worker PTY null-write + add crash visibility (#223)`
- `2ee1db2 fix(daemon): guard PTY write callbacks against null to prevent daemon crash (#196)`
- `737be8e fix(daemon): pre-arm .force-fresh at Tier 2 handoff to break --continue loop (#194)`
- `259432e fix(daemon): restore getAgentDir/getConfig + consumeHandoffBlock to AgentProcess`
- `60a2677 feat(daemon): context-aware handoff + hard restart watchdog`
- `4de3246 Merge pull request #174 from grandamenium/fix/ctx-watchdog-ux`
- `49ecb3f fix(ctx-watchdog): clear stale handoff deadline on new session`
- `fda2f98 fix(ctx-watchdog): persist circuit breaker state across --continue restarts`
- `b9d45df fix(ctx-watchdog): Tier 1 Telegram warning fires once per session only`
- `b8a2901 feat(daemon): context-aware handoff + hard restart watchdog`
- `a38ef7a fix(bus): hard-restart now sends IPC restart-agent to terminate the session (#217)` — relevant to our hard-restart usage
- `3420b5b fix(test): use relative timestamps in channels route test (#226)`

**Risk: LOW-MEDIUM.** Some of these could affect runtime behavior of long-running agents (b/m/q). Daemon stability commits should be folded in but tested against our fleet's actual behavior.

**Recommendation: ADOPT, with smoke test on staging fleet first.**

### 4.5 Hermes runtime + community (~3 commits) — LOW-RISK

- `b94aa8f feat(hermes): Hermes agent runtime support` — new runtime; opt-in
- `485708a feat(community): add security agent template` — new template; opt-in

**Risk: LOW.** Pure additions.

**Recommendation: ADOPT.**

### 4.6 Phase reports relocation — LOW-RISK COSMETIC

- `0af4175 chore: move PHASE-N-REPORT.md files into docs/phase-reports/`

**Risk: LOW.**

**Recommendation: ADOPT.**

### 4.7 Changelog/version bumps — INFORMATIONAL

- `f71c976 docs(changelog): bump Unreleased to v0.2.0 + add Phase 5.4 entries`

**Recommendation: ADOPT (auto-incorporates with merge).**

---

## 5. Risk classification summary

| risk | count | examples |
|---|---|---|
| HIGH | 0 | (none — no breaking compat changes outside Phase 5) |
| MEDIUM | ~50 | Phase 5 crons (paradigm shift; migration auto-runs but worth scratch-fleet validation) |
| LOW | ~30 | Telegram/UX/daemon-stability/community/hooks/cosmetic |

No HIGH-risk commits. The MEDIUM cluster is concentrated in Phase 5; everything else is LOW.

---

## 6. Recommended merge plan

**HOLD until V1.1 P0 soak GREEN** (gates ~08:14 AEST 2026-05-06). Then execute the staged rebase below.

### Step 1 — scratch fleet validation
- Create a throwaway fleet directory pointed at a fresh clone of upstream/main + our 3 ahead-of-merge-base commits cherry-picked (DROP 90853b7, KEEP 3c8fef3 + 6355947).
- Boot 1-2 test agents with synthetic crons.
- Verify: cron auto-migration runs cleanly, daemon scheduler fires correctly, gap-detector behaves, dashboard workflows page renders.
- Estimated time: 30–60min.

### Step 2 — staged rebase (NOT flat merge)
- Branch: `chore/upstream-sync-phase-5` off `fix/daemon-gap-detector-template-clean`.
- `git rebase --onto upstream/main 657f3fa fix/daemon-gap-detector-template-clean`.
- Drop 90853b7 during rebase (it conflicts and is subsumed by upstream Phase 5).
- Keep 3c8fef3 + 6355947 (no conflicts — clean apply).
- Result: 2-commit feature branch on top of upstream/main with our cycle-5 rollup work intact.

### Step 3 — fleet smoke test on rebased branch
- Build the rebased branch (`npm run build`).
- Run our existing test suite (`npm test`).
- Run the cycle-5 rollup verbs against b's experiment data to confirm `evaluate-experiment` + `cycle-rollup` still work post-rebase.
- Validate at least one heartbeat cycle on the agent (b or m) before promoting.

### Step 4 — promote
- Fast-forward `main` to the rebased tip.
- Pin a tag for rollback: `git tag pre-phase5-sync-2026-05-05 76b44d5`.
- Restart fleet agents with the new build.
- Monitor for 24h: cron firing pattern, gap-detector behavior, dashboard health.

### Step 5 — fork sync
- After main is GREEN, push to fork (`git push fork main`).
- Continue normal feature-branch flow off the new main.

### Hold conditions
- DO NOT merge if V1.1 P0 soak FAILS or shows mid-window degradation.
- DO NOT merge during overnight unattended hours — surface for Dillon morning review.
- DO NOT push to fork without Dillon's explicit approval per `feedback_approval_gate_public_actions`.

---

## 7. Open questions for Dillon morning review

1. **Phase 5 paradigm shift acceptance** — adopting the daemon-managed cron pattern means our agent prompts (HEARTBEAT.md, etc.) need updates to match. Auto-migration handles config.json → crons.json, but template-level guidance changes are manual. OK to adopt the rewrite, or do we want a hybrid (keep our pattern for fleet-internal, adopt upstream for new-agent templates)?

2. **PR #212 (evaluate-experiment --score) — wait or pre-empt?** PR #212 (commit 55efc39, NOT on upstream/main) DOES touch experiment.ts and would conflict with our 3c8fef3 + 6355947. Options:
   - (a) Hold our cycle-5 rollup contribution upstream until PR #212 lands; rebase after.
   - (b) Push our cycle-5 rollup upstream first as a PR; let PR #212 rebase onto ours.
   - (c) Keep cycle-5 rollup fork-only; never upstream.
   - Recommendation: probably (b) — our cycle-5 rollup is fleet-validated whereas PR #212 has open review.

3. **Cron-signature packet items 2 + 3 (m drift, q starvation)** — these remain unfixed in either upstream or our branch. Should they be:
   - (a) Bundled as a fleet-internal rule + memory pattern, no code action?
   - (b) Investigated for upstream contribution after Phase 5 lands?
   - (c) Held until n≥3 for promotion to a code-level fix?

4. **Memory rule correction for `project_upstream_sync_2026_05_03`** — the "1 MAJOR conflict on experiment.ts" claim is REFUTED by the refresh. Should the memory be updated in-place or marked as "frozen at 2026-05-03 snapshot, see decision matrix 2026-05-05 for current"?

---

## 8. EVIDENCE-DELTA section (per cycle-6 ADD task_pass_rate)

This is iter-1 on the 2026-05-05 sync analysis — there is a prior analysis (the 2026-05-03 snapshot stored in memory) that this iteration partially refutes:

- **Prior diagnostic data (iter-N-1, 2026-05-03 snapshot):** "8 upstream commits, 3 hit our cron-signature packet, 1 MAJOR conflict on experiment.ts."
- **Iter-N-1 hypothesis NOW FALSIFIED by current data:** Two specific claims are wrong:
  - "8 upstream commits" → actual 80 (10x growth in 2 days; massive Phase 5 landed).
  - "1 MAJOR conflict on experiment.ts" → REFUTED. `git log main..upstream/main -- 'src/bus/experiment.ts'` returns empty. Zero conflict on experiment.ts in current state.
- **Iter-N hypothesis the new data supports:** the conflict zone has SHIFTED from `src/bus/experiment.ts` to `templates/{a,a,o}/.claude/skills/cron-management/SKILL.md` because upstream Phase 5 rewrote the cron-management paradigm. Our 90853b7 is now SUBSUMED, and our experiment.ts work is now CLEAN-APPLY.

Memory rule `project_upstream_sync_2026_05_03` is stale relative to current upstream/main. This decision matrix supersedes it for sync planning purposes.

---

## 9. EVIDENCE GATES section (per cycle-6 ADD code_review_pass_rate)

Pre-emptive at iter-1 since this analysis carries dispatch weight:

- **(a) grep-exhaustion** — confirmed via `git log --oneline main..upstream/main` (n=80) + `git diff --stat main..upstream/main` (n=219 files). Conflict surface confirmed via `git merge-tree upstream/main fix/daemon-gap-detector-template-clean | grep CONFLICT` (n=3 files, all in templates/*/cron-management/SKILL.md).

- **(b) verify-script-imports-prod confirmation** — analysis used the actual upstream/main + actual fix/daemon-gap-detector-template-clean refs, not a stale snapshot or summary. `git fetch upstream` was run fresh at the start of T-B (within 5min of writing this matrix).

- **(c) production-mirror code-path coverage** — verified that:
  - `updateCronFire` IS exported from `src/bus/cron-state.ts` on upstream/main.
  - `bus update-cron-fire` IS a registered command in `src/cli/bus.ts` on upstream/main.
  - `src/daemon/cron-scheduler.ts` reads `cron-state.json` on catch-up (commit c653c79).
  - All three confirm Phase 5 SUBSUMES our 90853b7 update-cron-fire pairing rule.

---

## 10. Decision matrix raw output

For Dillon morning review — full upstream commit list captured at `/tmp/upstream-commits.txt` (80 lines, available verbatim). Summarized in §4 by theme.

---

**END OF MATRIX. NO MERGES EXECUTED. FEATURE BRANCH ONLY.**
