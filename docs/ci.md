# How work lands and what CI checks

Work lands on `develop`; `main` only ever receives tested commits from it.

- **`develop` is the default branch.** PRs target it, and new branches and
  worktrees start from it. No change is pushed straight to `develop` or
  `main`; every change goes through a reviewed PR. (The one direct push is
  promotion, below.)
- **A PR merges into `develop`** once it is reviewed and its `PR tier` check is
  green. `develop` requires that check, enforced for admins too, so nothing
  reaches `develop` without it. The author's CI job ends there.
- **The old compiler's tests run only when the old compiler changes** (Joe,
  2026-12-31). Its fixes are paused, so that is rare.
  `.github/scripts/old-compiler-changed.sh` holds the list of its files; docs
  don't count, and neither do the new compiler's folders. Every other PR needs
  only the docs check and lands within a minute or so.
- **A PR on top of another PR's branch gets `Stacked PR`, not `PR tier`,** so it
  can't merge into `develop` yet. Once its base is `develop`, push to it or
  close and reopen it: then it is checked against `develop`.
- **Every push to `develop` runs the landing tier.** It compares `develop` with
  `main`, whose tree has passed the old suite. No difference in the old
  compiler's files: green in seconds. A difference: the full suite, about 50
  minutes. A run that has started finishes; of the pushes made meanwhile only
  the newest runs next. By hand on a branch:
  `gh workflow run ci-landing.yml --ref <branch>` (always the full suite; its
  check is called `Full run`, so it never lets an unlanded commit onto `main`).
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

| Tier | Runs on | Workflow → check | Always | Only when the old compiler changed |
|---|---|---|---|---|
| **PR** | every PR | `ci-pr.yml` → `PR tier` (required on `develop`) | the docs check (`.github/scripts/check-docs.mjs`: links, and the size of CLAUDE.md + AGENTS.md) | lint; typecheck; the CI shard-list guard; the order-parity baseline keys; the wasm census (`wasm-differential.test.ts` with `SCRIPTC_WASM_REFUSALS=1` and `TSINTER_CHECK_REMEMBERED_TYPES=1`, over 3 jobs); the test files the PR adds or modifies; the diagnostics corpus; the part-registry tests when the wasm backend, the lowerer or `partial-class/` changed |
| **Landing** | every push to `develop`; every PR into `main`; on demand | `ci-landing.yml` → `Landing tier` (required on `main`) | nothing yet | the full suite, `SCRIPTC_NO_CACHE=1 vitest run`, on Linux x64 with the toolchain of `scripts/cloud-setup.sh`, 3 shards |
| **Release** | promotions to `main` that change the old compiler; on demand; PRs that edit `ci-release.yml` | `ci-release.yml` → `Release tier`; `release.yml` publishes only a `main` commit this passed on | nothing | the Windows CLI smoke |

The new compiler's checks join the "always" column as its parts are built,
under the test rules in [CLAUDE.md](../CLAUDE.md#tests).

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

## Test runs outside CI

They go through `tsinter-tools/heavy.sh`, which picks joe-laptop or nico-top;
untrusted code and real apps run only on nico-top.

## Also

- The narrowing tables get a full sweep (`pnpm narrowing gate`) on `develop` weekly and after a merge
  that moves rows, run by the master session: see "The narrowing tables" in
  [first-compiler.md](./first-compiler.md). While the old compiler doesn't change, there is nothing to
  sweep.
- `release.yml` publishes only from the upstream `vercel-labs/scriptc` repository; on this fork its
  jobs are skipped.
