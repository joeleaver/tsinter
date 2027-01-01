# The first compiler: what we built, why we stopped, what we keep

Written 2026-12-31. **Reference only:** nobody needs to load this for daily work. Read it when you
design a part of the new compiler, or when you have to touch the old one. It replaces the survey
`docs/root-causes.md` and the roadmap of 2026-12-17; both, and every deleted design note, can be read
at commit `9c730055d`.

## In short

From July to December 2026 we built a TypeScript compiler on a fork of scriptc: type checker, typed
intermediate form, WasmGC out. It matches Node on nearly all of our own test programs. It did not
become a compiler for real programs: a large one took more than an hour to compile, and fixing one
mistake kept turning up the next. On 2026-12-31 Joe stopped further fixes and chose a new foundation.

| | |
|---|---|
| Size | about 491,000 lines of TypeScript in `packages/compiler/src` |
| Test programs matching Node | 1,280 of 1,283 (2026-12-17) |
| The ten most popular Node-runnable TypeScript projects that ran | 0 of 10 |
| Merged pull requests, December 3 to 31 | 442, of which 22 reverts |
| Open issues | 375 on December 17, 760 on December 31 |
| One large real program | 70 minutes: lowered 15 times, at least 106 passes, the first 14 results thrown away |

## What went wrong

### 1. It compiled by trial and error

A *pass* walks the whole program and generates code. When a pass learned something that an earlier
place should have known, it started again: 7 to 8 passes for one result. If any place was then
refused, the whole program was lowered again with other settings, because many choices were switches
for the whole program instead of decisions at one place. The later settings were also several times
as expensive as the first ones. Nothing piled up over time; why they cost so much was never found. Some passes
generated about 2,690 functions again because one or two had changed.

### 2. A safety rule turned into a structure

The rule was: no change may break a program that works today, however contrived. To keep it, every new
ability was switched on only after a refusal, as one more lowering of everything. Each step was safe
alone. Nobody added up the price.

### 3. Many representations, no single place that converts

A value could be a typed struct, a tuple, a typed array, a class instance, a closure, a tagged union or
a dynamic value. Each construct (a throw, a spread, a `??`, a parameter) chose its own conversion.
Some kept the object, some copied it, some trusted the static type. Most silent wrong answers came
from here, in these groups:

- typed values crossing into `any` and back: lost identity, second reads that differ
- records copied where Node shares them, above all when a record has more fields than declared
- key order, and a missing key against a key holding `undefined`
- the static type taken as a fact at run time, for instance after a call changed the variable
- no total conversion between union layouts
- gaps in the dynamic object model: prototypes, `defineProperty`, freezing
- order of microtasks

### 4. We had the diagnosis and kept patching

The survey of 2026-12-17 named all of this. For two more weeks most of the work still went into single
places. A reviewer tried the neighbouring place, found the next mistake, and the change grew or became
an issue.

### 5. We measured the wrong thing

Our own small programs were nearly all green while no real project ran. Compile time had no limit and
no check, so no test could fail when it went from seconds to an hour.

### 6. The paperwork grew with it

The semantics register reached 1.2 MB, one status log 228 KB. Sessions spent their time reading, and
decisions got lost in logs.

## What we keep

- **Node as the judge.** Real programs run both ways and compared byte for byte. The test programs
  carry over unchanged, whatever the compiler is written in.
- **Refuse by name.** A clear error is always better than a silent wrong answer.
- **What we learned about Node:** [SEMANTICS.md](../SEMANTICS.md), the corpus, the ports of number
  printing, dates, regular expressions and sorting.
- **The host contract:** small, operating-system-level imports ([host-abi.md](./design/host-abi.md)).
- **TypeScript's own checker** in front, and WasmGC behind.

## Questions every part of the new design must answer

1. Which facts does it need, and which earlier step provides them? It may not start anything again.
2. Is the choice made at one place? If it needs the whole program, why?
3. In which representation is the value, and who converts it? There is one table for that.
4. What happens with a record that has more fields than declared, with a missing key, with the order
   of keys, and when the same object is reached in two ways?
5. What does it cost in compile time on a large program?

## Design notes of the first compiler

`docs/design/` belongs to the first compiler, except `host-abi.md` and `wasm-library-mode.md`, which
describe contracts that stay. The notes remain as long as the old code cites them.

## Appendix: working on the old compiler

Fixes are paused. This is for reverts, and for work Joe has asked for. Don't add native programs or
child processes to the `--backend wasm` path.

### Lanes and tests

```bash
pnpm install && pnpm -r build                    # build the workspace
pnpm lint && pnpm typecheck                      # eslint, tsc --noEmit (needs the build)
pnpm vitest run <file>                           # one test file (the path before any flag)
```

**On Joe's machine (beastie), no tests run at all**, not even one file, and no
compiled test programs: run them on a test host with
`/home/joe/dev/tsinter-tools/heavy.sh <worktree> -- <command>`. Only editing, git
and one build at a time stay there; lint and typecheck go to a test host too. If no host is free,
the run waits. `tests/harness/local-guard.mjs` refuses vitest there.

While iterating, run only the test files for what you changed. What has to pass
before a change merges, and where the full suite runs, is set by the CI tiers in
[How work lands](./ci.md). (`pnpm test:sandbox` is upstream's Vercel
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
details are in [tests/harness/README.md](../tests/harness/README.md).

`SCRIPTC_TEST_WORKERS` caps the vitest worker pool so concurrent agents don't
contend for cores; full local suites also queue behind an advisory lock per
lane.

Corpus programs are differential tests against Node: every program runs under Node and as a compiled program on each lane (wasm, wasm-native), and stdout, stderr, and exit codes must match byte-for-byte. A new feature lands with corpus programs that pin its behavior both ways. The wasm lane (`tests/harness/wasm-differential.test.ts`) attempts every corpus program under `--backend wasm` and histograms refusals into the work queue; out-of-tier programs must refuse loudly with a named diagnostic, never miscompile. A PR that adds a corpus program adds files, never lines in a shared list, so it does not conflict with other such PRs:
- **Lane claims:** a program a lane claims has `tests/harness/claims/<program>.claims` (`<program>` is its path under `tests/corpus`, such as `3270-foo.ts` or `3271-bar/main.ts`), one lane per line: `wasm`, and `wasm-native` when wasm2c translates its module (`#` lines are notes). The census checks both sets exactly, in both directions; its failure names each file to add or change. A program no lane claims has no file.
- **Order-parity baseline:** every corpus program and every `tests/diagnostics`, npm, strictness or node-types fixture has `packages/compiler/test/ts7/baselines/order-parity/<repo path>.json`, recorded by the NEW FIXTURE steps in `order-parity.test.ts`'s header; the PR tier fails while any entry has none.

### Source file size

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

### New forms the compiler accepts

A form that `develop` refuses, or lowers to invalid IR, is compiled only behind a lift or in a whole second build after a failure. There is at most one such build, for all lifts that need one together. With the lift off, the lowering is `develop`'s to the byte. A refusal and invalid IR are not interchangeable: the choices around the place treat them differently. How: the headers of `refusal-lifts.ts` and `lowering-rounds.ts` in `packages/compiler/src/frontend/lowering/`.

### The narrowing tables

A PR whose change moves rows of `tests/narrowing/tables/` records only those
rows: `pnpm narrowing run --changed > run.log` (or `--name <program>` for each
program whose result it moves), then `pnpm narrowing record run.log`. That run
takes seconds to minutes, not the 45-minute sweep of all 26,980 programs.
`record` refuses a log that did not complete, a timeout, a mute or a new
crash, and keeps every other row as it was. The whole tables keep a full sweep
(`pnpm narrowing gate`) on `develop`: weekly and after a merge that moves rows,
run by the master session on nico until a scheduled workflow does it. Details:
[tests/narrowing/README.md](../tests/narrowing/README.md).

**Deleted notes.** Comments in the old code still name `docs/root-causes.md`, `docs/cloud-env-probe.md` and
`docs/design/tier-floor-history.md`. Read them at commit `9c730055d`: `git show 9c730055d:<path>`.
