# Agent Guide

Guidance for agents (and humans) working on this repository. These conventions apply repo-wide; the docs site under `docs/` additionally has its own conventions in `docs/AGENTS.md`.

## Build and test

```bash
pnpm install && pnpm -r build                    # build the workspace
pnpm lint && pnpm typecheck                      # eslint, tsc --noEmit (needs the build)
pnpm vitest run <file>                           # one test file (the path before any flag)
```

**On Joe's machine (beastie), no tests run at all**, not even one file, and no
compiled test programs: run them on a test host with
`/home/joe/dev/tsinter-tools/heavy.sh <worktree> -- <command>`. Only editing,
git, and one build, typecheck or lint at a time stay there. If no host is free,
the run waits. `tests/harness/local-guard.mjs` refuses vitest there.

While iterating, run only the test files for what you changed. What has to pass
before a change merges, and where the full suite runs, is set by the CI tiers in
[How work lands](#how-work-lands). (`pnpm test:sandbox` is upstream's Vercel
Sandbox gate; its credentials are not available on this fork.)

**Two lanes, both WasmGC.** `wasm` emits a `.wasm` module for any host;
`wasm-native` (the default build) translates that module to C and links it
with the native runner into a Linux executable. The suite tests these two
lanes and the frontend. The C and LLVM backends, their C runtime, FFI and
the format-1 (C archive) library mode were deleted at milestone N4
(December 2026); `--backend c|llvm`, `--from-c`, `--ffi` and a format-1
`--lib` profile are refused with a named error. Their code can be read at
commit `16658d6d`, the last `develop` commit before the deletion began.
Every harness file builds through the WasmGC backend; there is no legacy-lane
switch. The sanitized lane (`SCRIPTC_SAN=1`) links the wasm-native
executables a harness builds with UBSan, as the CLI's `--sanitize` does.
Fixture suites the tier cannot fully build yet (`server`, `fetch`,
`node-test`, `npm`) pin each fixture it refuses to its exact refusal through
`tests/harness/refusal-pins.ts`, exact both ways: a pinned fixture that starts
to build fails until its pin is removed and it runs against Node. A vitest
global setup (`tests/harness/openssl-prebuild.ts`) builds the vendored
OpenSSL archive the wasm-native TLS host links once, before any test and
outside test timeouts; CI restores and saves that archive with
`actions/cache` (the linux-toolchain action's `openssl` input). mbedTLS
survives only as a test fixture, `tests/fixtures/tls-review/mbedtls`. The
details are in [tests/harness/README.md](tests/harness/README.md).

`SCRIPTC_TEST_WORKERS` caps the vitest worker pool so concurrent agents don't
contend for cores; full local suites also queue behind an advisory lock per
lane.

Corpus programs are differential tests against Node: every program runs under Node and as a compiled program on each lane (wasm, wasm-native), and stdout, stderr, and exit codes must match byte-for-byte. A new feature lands with corpus programs that pin its behavior both ways. The wasm lane (`tests/harness/wasm-differential.test.ts`) attempts every corpus program under `--backend wasm` and histograms refusals into the work queue; out-of-tier programs must refuse loudly with a named diagnostic, never miscompile. A PR that adds a corpus program adds files, never lines in a shared list, so it does not conflict with other such PRs:
- **Lane claims:** a program a lane claims has `tests/harness/claims/<program>.claims` (`<program>` is its path under `tests/corpus`, such as `3270-foo.ts` or `3271-bar/main.ts`), one lane per line: `wasm`, and `wasm-native` when wasm2c translates its module (`#` lines are notes). The census checks both sets exactly, in both directions; its failure names each file to add or change. A program no lane claims has no file.
- **Order-parity baseline:** every corpus program and every `tests/diagnostics`, npm, strictness or node-types fixture has `packages/compiler/test/ts7/baselines/order-parity/<repo path>.json`, recorded by the NEW FIXTURE steps in `order-parity.test.ts`'s header; the PR tier fails while any entry has none.

## Source file size

`pnpm lint` fails on a `.ts` file under `packages/compiler/src` or
`packages/cli/src` (the two directories it lints) over 750 lines (blank
lines and comments count; aim for 700). Tests (`tests/`,
`packages/*/test`) and the native runner's C (`packages/runtime/src`) are not
covered. Split a file that nears the limit by responsibility, into
well-named modules. The exceptions are two lists at the top of
`eslint.config.mjs`: generated files and the files still waiting to be
split. The lists can only shrink:
lint fails on an entry that no longer needs to be there. No inline
directive can switch the rule off either: lint fails on a covered file with
an `eslint-disable` naming `max-lines` (or naming no rule) or an inline
`eslint` comment configuring it.

A split that only moves code proves it changed nothing with
`scripts/split-equiv.mjs` (usage in its header), run on nico: it builds the
compiler at the base commit and in the working tree, compiles the whole
corpus with each, and requires the same outcome, diagnostics, IR and `.wasm`
bytes for every program, and the same wasm-native translation (C text or
refusal) for every module the wasm lane emits. Its base must include U0's
`driver/compile.ts` change; use `--base "$(git merge-base HEAD origin/develop)"`.

A class too large for one file is split into parts: the wasm emitter's
`Assembler` (`backend/wasm/emitter.ts`) keeps its constructor and a few
fields (the others are in state base classes under
`backend/wasm/assembler/fields/`, and its construction is
`initAssembler` in `backend/wasm/assembler/init.ts`), and part files under `backend/wasm/assembler/` each export
an object of methods that `installPart` (`packages/compiler/src/partial-class/install-part.ts`, whose
header shows the pattern) puts on the prototype. Members are public (a part
is outside the class body); the class is not exported from the package.
`BytesBuilder` (`backend/wasm/typedarrays.ts`, parts under `backend/wasm/typed/`),
`DynBuilder` (`backend/wasm/dyn.ts`, parts under `backend/wasm/dynb/`),
`VecBuilder` (`backend/wasm/arrays.ts`, parts under `backend/wasm/vec/`),
`MapBuilder` (`backend/wasm/maps.ts`, parts under `backend/wasm/map/`),
`ObjModel` (`backend/wasm/objmodel.ts`, parts under `backend/wasm/om/`),
`StreamBuilder` (`backend/wasm/stream.ts`, parts under `backend/wasm/streamb/`),
`JsonBuilder` (`backend/wasm/json.ts`, parts under `backend/wasm/jsonb/`),
`InspectBuilder` (`backend/wasm/inspect.ts`, parts under `backend/wasm/inspb/`),
`NetBuilder` (`backend/wasm/net.ts`, parts under `backend/wasm/netb/`),
`PathBuilder` (`backend/wasm/path.ts`, parts under `backend/wasm/pathb/`),
`HttpBuilder` (`backend/wasm/http.ts`, parts under `backend/wasm/httpb/`),
`RegexInterpreterBuilder` (`backend/wasm/regex-interpreter.ts`, parts under
`backend/wasm/reinterp/`),
`UrlEngine` (`backend/wasm/url-whatwg.ts`, parts under `backend/wasm/urlw/`),
`FunctionLowering` (`backend/wasm/smb/function-lowering.ts`, parts under `backend/wasm/smb/`),
`FsBuilder` (`backend/wasm/fs.ts`, parts under `backend/wasm/fsb/`),
`RegexCompilerBuilder` (`backend/wasm/regex-compiler.ts`, parts under `backend/wasm/rxc/`),
`HostEvBuilder` (`backend/wasm/hostev.ts`, parts under `backend/wasm/hostevb/`),
`EventsBuilder` (`backend/wasm/events.ts`, parts under `backend/wasm/eventsb/`),
`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`),
`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`),
`ChildProcBuilder` (`backend/wasm/childproc.ts`, parts under `backend/wasm/childprocb/`),
`ZlibBuilder` (`backend/wasm/zlib.ts`, parts under `backend/wasm/zlibb/`),
`DateBuilder` (`backend/wasm/date.ts`, parts under `backend/wasm/dateb/`),
`TlsBuilder` (`backend/wasm/tls.ts`, parts under `backend/wasm/tlsb/`),
`X509Builder` (`backend/wasm/tls-x509.ts`, parts under `backend/wasm/tls-x509b/`),
`FnGen` (`backend/wasm/csubset.ts`, parts under `backend/wasm/csubsetb/`),
`StrBuilder` (`backend/wasm/strings.ts`, parts under `backend/wasm/stringsb/`),
`ProcessBuilder` (`backend/wasm/process.ts`, parts under `backend/wasm/processb/`),
`UriBuilder` (`backend/wasm/uri.ts`, parts under `backend/wasm/urib/`),
`CasingBuilder` (`backend/wasm/casing.ts`, parts under `backend/wasm/casingb/`),
`TimerBuilder` (`backend/wasm/timers.ts`, parts under `backend/wasm/timersb/`),
`FetchBuilder` (`backend/wasm/fetch.ts`, parts under `backend/wasm/fetchb/`),
`FsLaddersBuilder` (`backend/wasm/fs-ladders.ts`, parts under `backend/wasm/fsl/`),
`PromiseBuilder` (`backend/wasm/promises.ts`, parts under `backend/wasm/promisesb/`),
`BigBuilder` (`backend/wasm/bigint.ts`, parts under `backend/wasm/bigintb/`),
`DgramBuilder` (`backend/wasm/dgram.ts`, parts under `backend/wasm/dgramb/`),
`LlhttpBuilder` (`backend/wasm/http-llhttp.ts`, parts under `backend/wasm/llhttpb/`),
`CollationBuilder` (`backend/wasm/collation.ts`, parts under `backend/wasm/collationb/`),
`IdnaBuilder` (`backend/wasm/url-idna.ts`, parts under `backend/wasm/idnab/`),
`RegexStateBuilder` (`backend/wasm/regex-state.ts`, parts under `backend/wasm/regex-stateb/`),
`Code` (`backend/wasm/code.ts`, the instruction emitter, parts under `backend/wasm/codeb/`),
`Ropes` (`backend/wasm/ropes.ts`, the string concatenation nodes, parts under `backend/wasm/ropesb/`) and
the frontend's `Lowerer` (`frontend/lowering/lowerer.ts`, parts under `frontend/lowering/lowererb/`;
its field initializers that need no `this` live in state base classes there, see
`tools/split/f5-lowerer.mjs`)
are split the same way.
Each class's parts are listed, and checked against what its file installs,
in one of `packages/compiler/test/wasm-install-part-*.test.ts` (a split
unit's codemod names it as its host's `testFile`, see
`tools/split/lib/method-move-unit.mjs`); `installPart` itself is tested in
`wasm-install-part.test.ts`.

## Semantics register

Any deliberate divergence from Node's observable behavior gets a numbered
`S###` entry in [`SEMANTICS.md`](./SEMANTICS.md) **before** it merges. Code
comments cite entries as `SEMANTICS.md S###`; citing a nonexistent entry is a
bug. (Upstream scriptc comments cite bare-numbered entries from a register
that was never shipped — those citations are historical, not references into
our file.)

## New forms the compiler accepts

A form that `develop` refuses, or lowers to invalid IR, is compiled only behind a lift or in a whole second build after a failure. There is at most one such build, for all lifts that need one together. With the lift off, the lowering is `develop`'s to the byte. A refusal and invalid IR are not interchangeable: the choices around the place treat them differently. How: the headers of `refusal-lifts.ts` and `lowering-rounds.ts` in `packages/compiler/src/frontend/lowering/`.

## Where things live

- `packages/compiler` — the frontend (tsc API to IR), the typed IR with validator and serializer, and the WasmGC backend (`src/backend/wasm`), the only backend since N4.
- `packages/runtime` — the C linked into native builds. `packages/runtime/src/wasmnative` is the native runner: the wasm module translated to C (`backend/wasm2c.ts`) plus its collector, C host and driver — the `wasm-native` lane, `tests/harness/wasmnative-differential.test.ts`. `src/wasm` is the wasm tier's embedded engine, and `src/shared` holds the headers (several generated) that both use.
- `packages/cli` — `tsinter build | run | coverage`.
- `tests/` — the differential corpus, diagnostics snapshots, and the harness.
- `docs/` — the documentation site (standalone pnpm workspace); see `docs/AGENTS.md`.
- `scripts/` — repo tooling, including the release version stamp.

## How work lands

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

### CI tiers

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

### The narrowing tables

A PR whose change moves rows of `tests/narrowing/tables/` records only those
rows: `pnpm narrowing run --changed > run.log` (or `--name <program>` for each
program whose result it moves), then `pnpm narrowing record run.log`. That run
takes seconds to minutes, not the 45-minute sweep of all 26,980 programs.
`record` refuses a log that did not complete, a timeout, a mute or a new
crash, and keeps every other row as it was. The whole tables keep a full sweep
(`pnpm narrowing gate`) on `develop`: weekly and after a merge that moves rows,
run by the master session on nico until a scheduled workflow does it. Details:
[tests/narrowing/README.md](tests/narrowing/README.md).

### nico and `gate.sh`

Test runs outside CI go through `tsinter-tools/heavy.sh`, which picks
joe-laptop (02:00–17:00) or nico-top; `gate.sh`, real apps and the survey run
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

## Releases

Releases are maintainer-run; see [RELEASING.md](./RELEASING.md). A release
ships only a promoted `main` commit whose release tier passed. (`release.yml`
publishes only from the upstream `vercel-labs/scriptc` repository; on this fork
its jobs are skipped.)
