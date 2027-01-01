# How work lands and what CI checks

Work lands on `develop`; `main` only ever receives tested commits from it.

- **`develop` is the default branch.** PRs target it, and new branches and
  worktrees start from it. No change is pushed straight to `develop` or
  `main`; every change goes through a reviewed PR. (The one direct push is
  promotion, below.)
- **A PR merges into `develop`** once it is reviewed and its `PR tier` check is
  green. `develop` requires that check, enforced for admins too, so nothing
  reaches `develop` without it. The author's CI job ends there.
- **A PR tests what it changes, not everything.** PRs are small: the author
  runs the test files for the code it touches, and the reviewer runs the
  probes the review needs. Beyond the PR tier, no full suite, corpus-wide
  comparison, survey or sweep runs per PR; the landing run on `develop` covers
  the whole suite once per landing, and a red one is reverted (below). An extra
  run before merging is for a PR whose own claim is a measurement (a speed-up,
  a size change, a count of wrong answers), and measures only that. For a
  measurement PR, the landing workflow can still be started by hand on its
  branch (`gh workflow run ci-landing.yml --ref <branch>`, about 40 minutes;
  GitHub takes the workflow from the branch, so merge `develop` into an older
  one first). Its summary check is then called `Full run`, not `Landing tier`,
  so it never lets an unlanded commit onto `main`.
- **Every push to `develop` runs the landing tier**, the full Linux suite. A
  run that has started always finishes; pushes made meanwhile queue, and only
  the newest queued one runs next, so while merges come in quickly each run
  covers several.
- **Promotion** fast-forwards `main` to a `develop` commit whose `Landing tier`
  check passed:

  ```bash
  git fetch origin
  git push origin <sha>:main   # fails unless it is a fast-forward
  ```

  Promote whenever `develop` is green and has something worth shipping, at
  least daily while work is landing, and always before a release. Nothing
  else ever moves `main`.
- **`main` is protected:** no force pushes (so every update is a
  fast-forward), no deletion, and a required `Landing tier` check, enforced
  for admins too. A push of a commit without a passing landing run is
  refused.
- **A red `develop` stops the line.** Whoever watches `develop` (the master
  session) finds the merge that broke it, from the failing tests or by
  re-running them at the merges in between (on nico with `nico.sh`, or with the
  Landing workflow dispatched on a branch at a merge). They revert that merge
  at once: `git revert -m 1 <merge>` on a branch from `develop`, opened as a
  PR and merged as soon as its `PR tier` is green. The revert is not held for
  review or for a landing run. They send the failure to the PR's author, who
  fixes it in a new PR. Nobody fixes forward on a red `develop` while others
  keep merging on top of it.
- **An urgent fix for what's live** also goes through `develop` and
  promotion. If `develop` can't be promoted in time, open a PR into `main`
  (it runs the PR and landing tiers itself), merge it when green, then merge
  `main` back into `develop`.

## CI tiers

Every check runs in some tier. The first is the only one `develop` requires,
so it is kept to minutes. The slow checks run once per landing or per release,
never per PR into `develop`.

| Tier | Runs on | Workflow → check | Checks |
|---|---|---|---|
| **PR** | every PR (into `develop` or `main`) | `ci-pr.yml` → `PR tier` | `pnpm lint`; `pnpm typecheck` (tsc `--noEmit`, compiler and CLI); the CI shard-list guard (`tests/harness/ci-shard-list.test.ts`); the order-parity baseline keys (`packages/compiler/test/ts7/order-parity-keys.test.ts`: every corpus program and fixture `order-parity.test.ts` knows has a recorded baseline); the wasm census (`wasm-differential.test.ts` with `SCRIPTC_WASM_REFUSALS=1`, and `TSINTER_CHECK_REMEMBERED_TYPES=1`, which maps every remembered type again and fails on a difference (`frontend/types/remembered-types.ts`); split by case over 3 jobs), which also checks the wasm-native claim floor (the claims files naming `wasm-native`) by translating every module the wasm lane claims; every test file the PR adds or modifies, whole; the diagnostics corpus (`tests/harness/diagnostics.test.ts`, about 20 s: every `tests/diagnostics` program refuses with its snapshotted named diagnostics), on every PR; the part-registry tests (`packages/compiler/test/wasm-install-part*.test.ts`) when the PR touches `packages/compiler/src/backend/wasm/`, `packages/compiler/src/frontend/lowering/lowerer.ts` or `lowererb/`, or `packages/compiler/src/partial-class/` |
| **Landing** | every push to `develop`; every PR into `main`; on demand | `ci-landing.yml` → `Landing tier` (required on `main`); `Full run` when started by hand on a branch other than `develop` | the full suite, `SCRIPTC_NO_CACHE=1 vitest run`, on Linux x64 with the toolchain of `scripts/cloud-setup.sh` (Node 24.18.1, clang 21.1.8, wasmtime 47), 3 shards |
| **Release** | every push to `main` (promotion); nightly on `develop`; on demand; PRs that edit `ci-release.yml` | `ci-release.yml` → `Release tier`; `release.yml` publishes only a `main` commit this passed on | the Windows CLI smoke (path regressions, the Sandbox path row, a `--backend wasm` build run under Node, and the flagless native build's named SC3001 `wasm-native:target` refusal). No macOS jobs: see below |

"Tests of what changed" in the PR tier means the PR's own test files plus the
census and the diagnostics corpus, plus the part-registry tests for any change to the wasm backend's
source, the frontend lowerer's or installPart's. Those check that every builder's parts are installed on its
prototype, so a new part that isn't registered breaks them even though the PR
never edits them: #452 reached `develop` that way. The diagnostics corpus runs
on every PR for the same reason: nearly any compiler change can move one of its
rows without editing it, and #628 broke three on `develop`. A change to source, a
corpus program or a test helper with no test file of its own is covered by
the census (wasm lane) and then by the landing tier (everything).

The census's wasm-native claim floor is the same set (the claims files
naming `wasm-native`) that `wasmnative-differential.test.ts` checks on landing (GH #631: #609 added
claims to the wasm lane and not to it, and only `develop`'s landing run saw
it). The wasm-native lane claims exactly the programs whose module wasm2c
translates, so translating each claimed module in the census decides that
set without linking or running anything.

If a tier goes red on your PR, first compare the failing tests with the last
run of the same tier on `develop`: a failure that is already red there is not
yours (it should already be reverted or tracked in an issue).

**macOS is not a supported host** until the wasm-native runner's host is
ported to darwin, which is deferred and tracked in GH #83 (the port lands in
one piece, with the macOS bugs the suite found there). Until then no tier runs
on macOS: the release tier's macOS shards came out on 2026-12-07, after the
macOS suite had not passed since 2026-07-30. GH #83 records what it failed on.
The port puts the macOS plain and ASan shards back into the release tier.

The Linux tiers run Node 24.18.1 and pnpm 10 from `scripts/cloud-setup.sh`,
the same as nico. The Windows lane runs the
`.node-version` Node (24.15.0) with pnpm 11, so a byte-exact Node answer that
changed between those versions can differ between tiers.

The sharded tiers run the suite in two steps per shard: file-sharded (vitest
`--shard`) for most files, and case-sharded (`SCRIPTC_TEST_SHARD`,
`tests/harness/shard.ts`) for the corpus harnesses listed in each workflow's
`CASE_SHARDED`. A file must never go through both, or two thirds of its cases
silently never run; the shard-list guard keeps the lists complete.

## nico and `gate.sh`

Test runs outside CI go through `tsinter-tools/heavy.sh`, which picks
joe-laptop or nico-top; `gate.sh`, real apps and the survey run
only on nico-top. The tiers above are the merge gate now, not `gate.sh`, and the
two line up:

| `gate.sh` stage | CI tier |
|---|---|
| `a-lint`, `a-tsc` | PR (`pnpm lint`, `pnpm typecheck`) |
| `c-census` | PR (the census) |
| `b-packages`, `d-wasmnative`, `e-diag` | Landing (each is a subset of the full run) |
| `f-full` | Landing (the same `SCRIPTC_NO_CACHE=1 vitest run` on the same toolchain) |

So a red in a tier reproduces on nico with the matching stage or the failing
file. Use nico for what CI doesn't give you quickly: iterating on your own
rows, bisecting a red `develop`, and a PR's own measurement (above). The
survey and real-app runs are in no tier and never run per PR.

## Also

- The narrowing tables get a full sweep (`pnpm narrowing gate`) on `develop` weekly and after a merge
  that moves rows, run by the master session: see "The narrowing tables" in
  [first-compiler.md](./first-compiler.md). While the old compiler doesn't change, there is nothing to
  sweep.
- `release.yml` publishes only from the upstream `vercel-labs/scriptc` repository; on this fork its
  jobs are skipped.
