# tsinter roadmap (written 2026-12-17, approved 2026-12-21)

Status: **approved by Joe on 2026-12-21.** He approved all eight section 5 recommendations as
written, which includes the order in sections 3 and 4. Section 5 records the decisions.

Companion: [root-causes.md](./root-causes.md), which groups the open bugs into clusters R1–R8. This
file says what "done" means for each goal, then orders the clusters' designs against those goals.

Sources:
- Joe's rulings recorded in the project memories: top-10 (2026-11-10), Playweft scripting (2026-11-11
  and 11-12), deployment targets (2026-10-21), avoiding QuickJS (2026-11-12);
- AGENTS.md, SEMANTICS.md, `docs/design/*`, the shared Playweft notes.

## 1. Where things stand (develop `43fdec98`)

- **Census:** saturated. 1280 of 1283 corpus programs are claimed; the 3 left are `module:embedded`. It
  no longer says what to build next.
  It remains a regression check, and CLAUDE.md used to call it the work queue. It runs on every PR
  (`tests/harness/wasm-differential.test.ts` prints the first-refusal histogram; with
  `SCRIPTC_WASM_REFUSALS=1` it also lists every program behind each refusal). A new refusal there is a regression to fix, not a work item. Run it
  locally only to check a change against it.
- **Top-10:** **0 of 10 run** (none builds). The last end-to-end number, from the session notes and not re-measured, is from 2026-11-26: paperclip's build had
  about 624 diagnostics. S125 copy refusals were the largest family. Since 12-03 the work has gone to
  Playweft, the narrowing series, the N4 native switch, and the oversize-file splits. The top-10 has
  not been re-measured since then.
- **Playweft:** the stdlib library build has 12 errors (2026-12-17, at `0eed170e`, measured by the pw-sweep session; from its notes). It was 73 on
  12-09. The game entry has 13 and the generated API entry 19. The `pw-sweep` and tuple (T1–T5) units
  are in flight. Library mode P0–P2 and P4 (budget, S153) are built; P5 (snapshots) and P6 (compile
  time) are not.
- **Native:** N4 is done. wasm-native is the default and the C/LLVM lanes are deleted. The wasm-native host runs on Linux; the release tier also runs a Windows CLI smoke test (wasm builds).
  macOS is unsupported until ported (#83, #323).
- **Browser:** no browser host exists. Hosts today are the Node differential harness and the
  wasm-native runner.

## 2. What "done" means

Each criterion is meant to be checked by a command or a list, not by judgement.

### 2.1 Playweft scripting (engine-plugin target, first customer)

Playweft is done when all of these hold:
1. **It builds.**
   - The Playweft stdlib, a game entry, and the generated API entry (`api.ts`, which calls every
     member of every API interface) build in library mode with **0 errors**.
   - `pw.blueprint` is included, once Joe has ruled on it.
   - This is checked by the pw-sweep measuring script on develop.
2. **It is correct.**
   - Every Playweft-shaped program in the corpus matches Node byte for byte on both lanes.
   - "Playweft-shaped" means: the stdlib's own patterns, vec3 maths, held vec3s passed to API members,
     and class-union narrowing.
   - **0 open issues** labelled silent divergence that a Playweft program can reach. This needs a
     label (Q6).
3. **It is deterministic.**
   - The same source and the same compiler give the same `.wasm` bytes, on any checkout path
     (#223, #747).
   - The same module with the same import answers gives the same exports' results on wasmtime and V8.
     This needs a test row that runs one module on both.
4. **The library-mode pieces are built.**
   - P5: snapshot and restore of the whole guest state, GC heap included (#168). It is measured first,
     as Joe ruled.
   - Reactor modules (#167).
   - P6 compile time: a one-file edit recompiles under the hot-reload target in Q4 (0.5 s, warm).
5. **It is fast enough.** The T1b speed gate holds: a tight vec3 loop no more than 1.5x develop's, and
   whole vector functions within about 5%.

### 2.2 The top-10 Node-runnable TypeScript projects

Joe's definition (2026-11-10): tsinter builds the project from **unmodified source**, and a realistic
workload (its CLI on real input, or a driver over its main API) **matches Node byte for byte** (stdout,
stderr, exit code). The oracle is the dev-runner loader. Untrusted code runs only on nico-top, as
recorded.

Checkable form:
1. `tests/real-apps-top10/harness/run-all.sh` reports **N of 10 run**, per lane. Done is 10 of 10 on
   the wasm lane and on wasm-native.
2. Each project's driver cases all pass. A case that refuses by name counts as not run.
3. **Milestones:**
   - M1: a re-measure on develop, the first since 2026-11-26 (Q3).
   - M2: paperclip builds.
   - M3: paperclip runs (the first "1 of 10").
   - M4: 3 of 10.
   - M5: 10 of 10.
4. **Not part of done:** QuickJS or `--dynamic` (Joe, 2026-11-12). Runtime code (`eval`,
   `new Function`) throws EvalError (S132) until the runtime evaluator design lands. A project that
   needs it is blocked on that design, not on QuickJS.

### 2.3 The three deployment targets

Joe (2026-10-21): browser wasm, game-engine wasm plugin, native code. Host imports are OS-level,
never Node-shaped.

**Engine plugin.** Done when 2.1 holds, and:
- `docs/design/host-abi.md` lists every import a library-mode module can mint.
- A minimal host that is not Playweft (a wasmtime example in the repo) runs a library-mode module
  from that document alone.

**Native (wasm-native).** Done when:
- every program the wasm lane claims also runs on wasm-native matching Node (the census
  `CLAIM_FLOOR` is the check, already on every PR);
- the release tier is green on Linux;
- the top-10 workloads pass on wasm-native, which is part of 2.2.
- macOS, and a full Windows wasm-native host beyond today's CLI smoke test, are **not** in done until Joe says so (Q5).
- The native GC not being generational (#81) is a speed issue, not part of done.

**Browser.** Done when:
- a browser host exists: a JS file that instantiates a tsinter `.wasm` and supplies the imports a
  browser can supply, declining the rest loudly (S004);
- a named subset of the corpus (console, maths, strings, JSON, timers, `fetch`) runs headless in
  Chromium and matches Node;
- a Playweft library module gives the same results in the browser as in wasmtime.

What the browser target covers is Joe's call (Q4).

### 2.4 The compiler runs inside WebAssembly

The type checker, the lowering and the WasmGC backend run inside wasm: TypeScript in, wasm out,
without leaving wasm. Joe (2026-12-28) called this "the whole point" of tsinter. It was in the
project notes from the start (2026-07-29) but missing from this file until now.
Tracked in GH #1239.

**Today:** not built. The compiler is a Node program, and its type checker is TypeScript 7.0.2's
native Go executable, started as a child process (`packages/compiler/src/frontend/ts7/program.ts`).

Done when:
- one command runs the whole compiler in a wasm host, with no child process and no native program;
- for a named subset of the corpus, its output is byte-identical to the Node-hosted compiler's for the
  same source path;
- the same compiler runs in a browser worker.

**Open:** the route (the Go checker built to wasm, or a checker written in JavaScript; the rest of the
compiler on a JS engine in wasm, or compiled by tsinter itself). A spike measures both; Joe chooses.
Until then, new code should not add native programs or child processes to the `--backend wasm` path.

## 3. The designs, in order

Each design is a short note for Joe's checkpoint, then implementation units. The ordering weighs
three things: what the goals hit first, what is already in flight, and what later designs depend on.

| Order | Design | Clusters | Main goal served | Depends on | Size |
|---|---|---|---|---|---|
| 0 | (in flight) Narrowing N4c → N5 | R4 (narrowing half) | Playweft (#301 trap), every program | — | finishing |
| 0 | (in flight) Tuple unit T1a–T5 | R2 (tuple half), R5 | Playweft (spawn.ts, vec3s) | N4c (d) | finishing |
| **1** | **D1: one crossing contract** (views with one internal-ops table; functions and errors as views; one coercion per pair; matrix test) | R1, R5, prepares R6 | top-10 (JS packages, `any` everywhere), Playweft (host values) | — | L |
| **2** | **D2: object shape** (one own-keys iterator, presence in the record) | R3 | top-10 (printing and JSON are most of every workload's output) | — (can run beside D1) | M |
| **3** | **D3: records shared by subtyping** (the tuple layout trick for records, global field order) | R2 | top-10 (paperclip's largest refusal family), Playweft | T1b, D1 | L |
| 4 | D4: every fold asks the overlay | R4 (rest) | correctness everywhere | N5 | S–M |
| 5 | D5: object-model operations per representation | R6 | top-10 (zod-style libraries), Playweft #362/#384 | D1 | M |
| 6 | D6: job-queue audit | R7 | top-10 (CLIs are async) | — | S–M |
| — | R8 queue (#223, #747 first) | R8 | Playweft determinism | — | S each |

**Why D1 first.** It is the largest cluster (about 60 issues, 28 recent PRs) and it has the most
review leaks. Every new Playweft or top-10 feature adds crossings, and today each one is wired by hand.
D3, D5 and most of R5 build on its table. Its design can start now. It does not touch the files the
narrowing and tuple units are changing, except `coerce.ts`, which the design reads and does not change.

**Why D2 second, in parallel with D1.** It is independent of D1. It is well understood (#685 is
already a first step), and its symptoms are byte differences in output, which the top-10 workloads
will hit constantly once they build.

**Why D3 waits.** It reuses the tuple unit's accessor and layout rule. Designing it before T1b lands
would guess at what T1b settles. Its design can still be written in parallel, and its measurement
(paperclip's and Playweft's record types under one field order) is the first step.

**The general issue queue** switches to designed work once Joe approves a design:
- an issue inside an approved design's cluster waits for that design's units, unless it blocks a
  goal today;
- issues outside every cluster (root-causes.md section 10) stay per-issue, ordered by goal: a top-10
  workload stop first, then a Playweft stop, then the rest.

## 4. Order of goals

Decided 2026-12-21 (Q1, approved as recommended):
1. **Playweft keeps its own track** (one lead plus units). It is closest to done: 12 errors, with the
   design work running.
2. **The general track switches to D1 and D2 designs now**, then their units.
3. **The top-10 resumes with a re-measure (M1)** once D1's first unit lands, so the re-measure sees
   the new crossings. Paperclip again drives the queue for the section 10 issues.
4. **The browser host** is a small separate unit, after Playweft's P5, unless Joe wants it sooner.
5. **macOS and Windows native hosts** come after the top-10 reaches M4.

## 5. Decisions (decided 2026-12-21, approved as recommended)

Joe approved every recommendation below as written ("Approve all eight"). Each question keeps its
original wording, and the recommendation in italics is now the decision.

- **Q1. The order.** Approve sections 3 and 4 (D1 and D2 designs now, D3 after T1b, top-10 re-measure
  after D1's first unit)?
  *Recommend yes.*
- **Q2. Freeze per-symptom fixes inside R1–R3** once their design is approved, unless the issue blocks
  a goal today?
  *Recommend yes.* Per-symptom fixes in these clusters are the ones with the most review rounds and
  leaks, and each adds a site the design must later unwind.
- **Q3. Re-measure the top-10 now** as well as after D1? One heavy run on nico-top, about an hour
  per project at most.
  *Recommend after D1's first unit only.* A run now measures code about to change, and nico's queue
  is shared with the Playweft and tuple work.
- **Q4. The browser target's scope:** Playweft library modules only first, or general programs too?
  Related: Playweft's compile-time target for a one-file edit.
  *Recommend:* library modules first (Playweft needs it; it is a small host), general programs
  later. Ask the Playweft session for the compile-time number its hot reload needs; today it is
  2.4–4.5 s.
  **Playweft's hot-reload target** (a product default Joe may adjust, recorded 2026-12-21):
  - In a warm compiler process on beastie, a one-file edit in a script set of about 10 files
    compiles in **under 0.5 s**, measured from save to the new module.
  - A cold first build may stay at several seconds.
  - It is reached in the order Joe already ruled (`docs/design/wasm-library-mode.md` §9.2a, item 7):
    pipeline speedups first, then a warm compile server, then the stdlib cache.
- **Q5. macOS and Windows native hosts:** in done for the native target, or deferred?
  *Recommend deferred* until the top-10 reaches 3 of 10. Linux proves the design; the ports are
  mostly host work (#83).
- **Q6. A "playweft" issue label**, so Playweft's done criterion 2 can be checked by a query?
  *Recommend yes.* The label was created on 2026-12-21.
- **Q7. CLAUDE.md's "current focus"** says the census is the work queue. Replace it with a one-line
  pointer to this roadmap, in a follow-up docs PR?
  *Recommend yes*, once Joe approves the roadmap. Done: CLAUDE.md now points here, and the census's
  remaining role is in section 1.
- **Q8. Each design's done criterion includes its test matrix** (root-causes.md section 9)?
  *Recommend yes.* It is how reviews stop finding the next site one at a time.
