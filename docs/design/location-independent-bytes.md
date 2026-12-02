# Location-independent bytes (#223): design

Status: accepted by Joe on 2026-11-30, every recommendation in §9 included; U0 (the split) comes first, then U1. It replaces the mechanism of `pw/u223-deterministic-emit`
(01a197fa, 7283e3a1). **RUN** = executed for this design; **READ** = concluded from code or declarations; **UNTESTED** =
neither. Line numbers are 7283e3a1's where the reviews gave them, otherwise main's.

## 1. Recommendation
**Compile under canonical names.** Before any source is read, every file gets a name that does not depend on where it is on
disk (`/@app/~/lib/y.ts`). The checker, the resolver and the lowering see only those names. One module, the *source world*,
knows the real paths. Text then needs no cleaning: no real path is there to print, quote, escape, measure, cut or sort by.

The old branch let real paths in and removed them from printed text. That can't work in general: in printed text a path, a
string literal type and a template are the same characters.

## 2. The guarantee
> Two compiles with equal **inputs** give byte-identical modules, wherever the files are.

**Inputs:** the contents of the files under the root, and their paths relative to it; the name, version and contents of each
package used from outside the root, and what its imports resolve to; the settings Node and tsc read, even from above the root
(tsconfig and its `extends` chain, the governing package.json's `type`, `imports`, `workspaces`…), by content and never by
location; the entry, profile, flags and `TSINTER_*` variables; the tsinter version with its typings.

**Not an input:** the root's path, length or characters; the names of folders above it; a `name` in a package.json above it;
an ancestor called `node_modules`; the route to a package outside it; symlinks on the way to the root.

**Excluded (accepted, §9):**
1. Programs that compile in their own location because Node shows it: `__filename`/`__dirname` (lower-exprs.ts:1737, 2002),
   `import.meta.url/filename/dirname` (2612–2629), `require.main.filename`, a `createRequire` base (lower-builtins.ts:223),
   Node's import and JSON-attribute errors (program.ts:2556, 2846, 2855, 2903), require stacks and `ERR_MODULE_NOT_FOUND`
   (npm.ts:698, 1030), node:test positions (lower-test.ts:50). They keep Node's text. The compile *reports* that it used one,
   and which, so a game host can reject the module.
2. Programs whose source or config text contains an absolute path of their own: that text differs.
3. Comptime code that reads the clock, environment or disk.
4. Files that have no stable name (§4, decision 3).
5. Windows drives and UNC roots, until someone can run them (UNTESTED).

## 3. Inventory: how a location reaches the module today
Four methods, because each is blind somewhere:

| Method (all RUN on nico, on main) | Found | Cannot see |
|---|---|---|
| **Two roots.** The corpus compiled in a short root and in one that is long, accented, quoted and under a named package. Differences re-tested at equal length by swapping the root. | 1,140 programs: 685 same, 423 different, 3 refused alike, 29 not compared (the probe itself crashed while printing a difference). All 423 are equal after the swap: the path's text, never order or numbering. | What the corpus doesn't reach: invalid JSON, package installs, most type text. **This is why both earlier sweeps reported clean.** |
| **Taint.** The package suite (294 files, 8,322 passing tests) with every byte string, type text and symbol name checked for a real path. | 303 fence-site shapes and 45 other shapes (Node-observing, or the tests' own literals). 91 places read a symbol name holding a path (83 in types.ts, 8 in lower-builtins.ts), nearly all only comparing it. | A path that is escaped, cut, or rewritten. Branches no test takes: **`typeToString` gave a path at one caller in the whole suite**. |
| **Hostile surroundings.** 12 programs × 12 settings. | **A project under a folder named `node_modules` is taken for an npm package and compiles differently or refuses** (`isNodeModulesPath`, 20 uses). `"type":"module"` above changes a plain `.js` (Node's rule: an input). | Only what those 12 programs do; several refuse early. |
| **Reading** the sinks: every use of `.fileName`, `typeToString`, symbol names, node:fs. | The list below. | Anything the reader overlooks. It proves nothing by itself. |

**Routes in:**
(a) `[SC#### at file:line]`: lower-island.ts:137–156, stub-builtins.ts:322, lowerer.ts:903/936/4823, island-views.ts:1152,
lower-stmts.ts:241, lower-calls.ts:3118, several in lower-exprs.ts, emitter.ts:42513; with arm-failures.ts:79–82 stored by
judge-dyn-sites.ts:362/378.
(b) Document paths: lower-builtins.ts:351–365, lower-modules.ts:2082.
(c) Type text: ~60 `typeToString` sites.
(d) Module symbol names (`"/abs/lib/y"`): types.ts:925–934, lowerer.ts:4221, and the 91 readers.
(e) Diagnostic text captured into a fence: circular imports (program.ts:3214), JSON attributes (2561), resolution conflicts
(275), broken packages (2774, 2810).
(f) Decisions made on a path: `isNodeModulesPath`, package ownership, any future sort or map order.
(g) tsinter's own install path, through lib.*.d.ts and its bundled typings.
(h) Provenance sources.

No method here covers `--provenance-sources`, `--npm-static`'s mirror, library mode or comptime under two roots. The design
does not need the list to be complete: closing the one entrance closes unlisted routes too, and §6 tests the entrance.

## 4. Mechanism
### 4.1 The source world
`frontend/world/` is the only frontend code that may touch node:fs. Per compile, it offers `readText`, `exists`, `isFile`,
`isDirectory`, `readDir` and `realpath` **on canonical names**, plus:
- `hostPath(name, reason)`: the real path, for Node-observing lowerings only (§2.1). Every use is recorded and returned in
  the compile result. The list of callers is pinned by a test.
- `display(name)`: what a person reads (`lib/y.ts`, `dep@1.0.0/index.js`, `lib.es5.d.ts`): a prefix dropped from a *name*,
  never a search through text.
- `realDiagnostics(…)`: at compile()'s boundary, diagnostic locations and `sourceTexts` become real paths, so terminal and
  editor links keep working. Messages are built from names too, so diagnostics carry file names as data and the boundary
  renders them. No text is searched.

`Ts7Host` already installs all five tsgo callbacks; they are answered from the world. Parsing a tsconfig and its `extends`
happens in real space, and its path-valued fields are mapped (`paths`, `files`, `typeRoots`, included .d.ts).

**Path-keyed caches move onto the world.** Today several live as long as the process: dev-resolve's four, package-options,
npm-static's five, resolve's three, program.ts `importEdgeMemo`, dev-graph `usesCache`, shared.ts `workspacePackageDirs`,
provenance-registry. With canonical names two projects in one process would share keys and one would get the other's answers.
This is the design's main hazard. §6 has a row for it, since the prototype could not show it (both roots held the same
files).

### 4.2 Names
Each island has its own virtual parent, so ancestor lookups (node_modules, package.json) are answered from the right real
ancestors. A name is a function of file, root and package record only.

| File | Name |
|---|---|
| under the root, including its own node_modules | `/@app/~/<path from root>` |
| npm package found outside the root | `/@pkg/<name>@<version>/node_modules/<name>/…` (still an npm package to every classifier) |
| linked or workspace package outside the root | `/@link/<name>@<version>/~/…`, from the directory the *resolver* found, never a walk up |
| provenance source | `/@source/<name>@<version>/~/…`, from the tree root in the provenance record (new optional manifest field, default `dir`) |
| tsinter's typings; lib files | `/@tsinter/…`; `/@lib/lib.es5.d.ts` |

tsgo reads lib files beside its own binary under their real path and not through us (RUN), so they need one explicit mapping
where a location is made, decided by `isSourceFileDefaultLibrary`. They are scripts with no module symbol, so their path
cannot be in type text (READ).

An absolute specifier written in the source would load a second copy of a project file (RUN). Adding `paths: {"<real
root>/*": ["/@app/~/*"]}` makes it the one module (RUN). Other absolute specifiers stand as written.

### 4.3 The root
- **Library mode:** the profile's directory (index.ts:1630, as the sidecar does), or a `root` in the profile.
- **App builds:** `--root`, else the lowest directory holding the entry and every file reached through relative specifiers,
  tsconfig `paths` or `#imports` (tsc's common-directory rule), taken from `scanDevGraph` before the program is made.
  Packages never extend it, and nothing above it is asked.
- **No stable name:** a package without a name; two directories with the same name@version (pnpm peer variants in a monorepo
  do this); a lone symlinked file; a relative import out of a *declared* root. Numbering them would make bytes depend on
  discovery order. Decision 3.

### 4.3a Open: checker numbers that change from run to run
Found by U0's sweep after this design was accepted. Printed type text spells a symbol-keyed property `__@iterator@N`, and
N changes between compiles of the same files in the same place. RUN on main, 60 compiles of `npm/cases/jsval-iterate`:
N was 1 (36 times), 6 (19), 4 (3), 2 (2). There the text is in a refusal's message. The same text captured in a fence would
be in the module (READ: route (c); no module has been seen to differ). Canonical names do not fix it, the two-root runs
compiled each program once per root and could miss it, and **the guarantee in §2 does not hold until it is fixed.**
U2 must settle it before it merges: first find whether tsgo can assign N in a fixed order (UNTESTED: one checker,
single-threaded); if not, print such a type from its data. Editing the printed text is not an option, for §4.5's reason.
§6 gains a row: a captured fence with this text, compiled many times in fresh processes.

### 4.4 What was checked
| Claim | Evidence |
|---|---|
| A whole program can be served through the five callbacks under virtual names; type text, symbol names, `declarations` and the cut are then equal for plain and accented/quoted roots | RUN, tsgo 7.0.2 |
| `realpath` decides a symlinked package's name, including in type text | RUN |
| A package above the root and its own dependency resolve through virtual parents; leaving the root is visible as a request for `/@app/up.*` | RUN |
| Callback count is the same as today | RUN (one small program) |
| Type text is cut at a length that counts the path, and the path is escaped in it (`é`, `\"`) but raw in symbol names | RUN |
| ts7 has no hook to name modules or resolve specifiers | READ |
| **Prototype: 1,140 of 1,140 corpus programs gave identical modules in both roots, with no real path in any.** Against main: 1,136 equal after swapping the root, 3 refuse alike, 1 (2912, Node-observing) differs only in percent-encoding of the placeholder | RUN, nico |
| Cost: 77–80 s per quarter shard, against main's 80–83 s | RUN |

The prototype was one island (`/@app`) with patched node:fs. It did not include the real package islands, the root rule,
`display`, boundary diagnostics or the moved caches.

### 4.5 Rejected
- **Rewriting printed text** (the old branch): cannot tell a string from a path. Cause of most findings below.
- **Names from checker data** (the first direction to evaluate). It works in principle: `typeToTypeNode` returns import types
  as their own node kind, distinct from a string literal (RUN). But it means our own type printer, with tsc's truncation and
  aliases re-implemented, and ~60 text and ~91 name sites that must each use it, as must every future one. Type text printed
  *inside* tsgo's own diagnostics stays real. Route (f) stays open.
- **Virtual only at the checker:** 257 `.fileName` uses would mix two kinds of name.
- **Encoding `..` levels, or the nearest package.json above:** the surroundings change the name.

## 5. Open findings, and what removes each cause
"main≠/virtual=" means RUN end to end: main differs between two roots, the prototype doesn't.

| Finding | Cause removed by | Evidence |
|---|---|---|
| `"/api/users"` rewritten (7283e3a1) | no rewriting exists; text kept exactly | main≠/virtual= |
| `` `import("/etc/x")${string}` `` rewritten | same | main≠/virtual= |
| accents and quotes in the directory | escaped text is of the canonical name | main≠/virtual= |
| the 160-character cut | it measures the canonical name | main≠/virtual= |
| `typeof import("/abs")` in captured messages | the checker has no other name | main≠/virtual= |
| invalid and missing JSON documents | documents have names, shown by `display` | main≠/virtual= |
| absolute specifier `/nope/doc.json` | stands as written | main≠/virtual= |
| types.ts:925–934, lowerer.ts:4221 raw symbol names | the symbol's name is canonical | checker RUN; end to end the site was a lib file, which shows the lib mapping is needed |
| arm-failures.ts:79–82 / judge-dyn-sites.ts; lower-modules.ts:2082 | locations are names, shown by `display` | covered as a class by the prototype; no case of its own RUN |
| package.json name above the project | never consulted for a name | corpus RUN (root B had one) |
| symlinked project | root and files go through one `realpath` | READ |
| linked packages | `/@link` | checker RUN. End to end **not shown**: main differs, the prototype's shim could not resolve the package |
| fences in bundled or hoisted typings | `/@tsinter`, `/@pkg` | checker RUN. End to end **not shown**: the case refuses (SC2013) both ways |
| `--provenance-sources` in an unnamed monorepo | `/@source` with a recorded tree root | UNTESTED. With an old manifest (no tree root), files outside `dir` count as "no stable name" |

## 6. The check that keeps it true
1. **Tripwire at the entrance** (whole package suite). The harness puts projects in random directories. Every checker
   response (source payloads excepted) and every world answer is searched for the *real root, raw and escaped*; a hit fails
   with its caller. It does not need the leak to reach the module, a fence to be emitted, or an accent to be in the path. It
   would have caught (c), (d) and the linked packages of both rounds. It doesn't fire on programs that quote their path:
   `hostPath` is the one legal way and is recorded. Cost: one search per response, to be measured in U2 (UNTESTED).
2. **Two roots in the census.** Each program compiled again in a hostile root: accent, both quotes, longer than 160, named
   package.json above, `node_modules` as an ancestor. Bytes must be equal. A program that recorded a `hostPath` use is
   compared after substituting the root, which needs no list of exceptions. This catches routes the tripwire cannot, such as
   order, counters and decisions. Measured: about 80 s more per quarter shard, four in parallel on nico.
3. **Rows**: every case in §5 **end to end**, including the two not shown here; provenance offline through
   `SCRIPTC_PROVENANCE_MANIFEST`; the hostile settings (~150 compiles, ~45 s); **two different projects in one process**;
   library mode and wasm-native's C; the pinned `hostPath` callers.
4. **Lint:** `no-restricted-imports` bans node:fs in `frontend/` outside `world/`, where a new leak would start.

Blind spot left: a path reaching the frontend by neither node:fs nor the checker (say `process.cwd()` or a CLI argument).
`process.cwd()` and `process.argv` join the lint ban (ts7/program.ts uses the first three times); arguments enter only
through the world.

## 7. What carries over
**Kept:** `test/wasm-deterministic-emit.test.ts` (its rows, with new expected names); `test/row-paths.ts` and its 22 uses
(adapted); `real-path.ts`; the invalid-JSON and absolute-specifier *cases*, as rows; `emitter.ts`'s fence-site change; the
SEMANTICS and wasm-library-mode.md §4.5 text, rewritten.
**Dropped:** `diagnostics/site-path.ts` (SiteNamer, its walk up and patterns); `checker.ts` `typeText` and its ~60 call-site
edits; `L.sitePath`, `L.documentPath`; the old wasm-differential change (§6.2 replaces it).

## 8. Units and what users see
- **U1, the world, no behavior change.** Move ~13 frontend files' fs use and the caches behind it, with names equal to real
  paths. Gate: every corpus module byte-equal to main, plus the two-projects row. ~600–900 lines, mostly moved.
  *Built 2026-12-02:* `frontend/world/` (`source-world.ts`: the world, entered per compile through
  AsyncLocalStorage by `driver/frontend.ts`, whose Frontend re-enters it for the lowering; `world-cache.ts`:
  `WorldMap`/`WorldSet`; `provenance-cache.ts`: the fetched-tree cache). Every frontend node:fs use moved
  there, and the §6.4 lint ban on node:fs outside `world/` landed with it (the `process.cwd()` part stays
  U2's). Moved caches: dev-resolve's four, package-options, npm-static's three file-keyed ones, resolve's
  package.json and workspace members, the import-edge memo, dev-graph's uses, shared.ts's workspace dirs.
  Left for later: tsgo still reads files itself where our callbacks answer `undefined` (U2 answers them
  from the world when names stop being real paths); dev-resolve's package-named tsconfig `extends`
  goes through Node's `createRequire`, which probes the disk itself (U2, with name resolution);
  `provenance-registry` stays process state set by the
  CLI (U3, with `/@source`); npm-static's per-load decision state (opt-ins, offenders, views) stays
  module state, reset per load. Location still changes bytes after U1, as designed.
- **U2, canonical names.** `/@app`, `/@tsinter`, `/@lib`; the root rule; `hostPath`, `display`, boundary diagnostics;
  tripwire, census compare, lint. ~500–700 lines + ~400 of tests.
- **U3, outside the root.** `/@pkg`, `/@link`, `/@source`, the profile's `root`, unnameable files. ~300 + tests. Until U3 a
  file outside the root keeps its real name and the result says so. #223 closes with U3.

Sizes are estimates from call-site counts. ~12 of the touched files are over 700 lines (program.ts 3,851, index.ts 2,028,
npm.ts 1,520…): decision 5.

| Change someone can see | Status |
|---|---|
| Fences read `[SC1090 at lib/y.ts:4]` instead of an absolute path | not Node's text: amend **S122** before U2 merges |
| Messages captured in a fence print `import("/@app/~/lib/y")`; documents print from the root | same S122 amendment |
| `__filename`, `import.meta`, load errors, require stacks, node:test positions | unchanged, **match Node** |
| Compile errors | unchanged, real paths |
| A project under a `node_modules` folder compiles as a project | nearer Node; Node's own rule there (no type stripping for `.ts`) needs a check in U2: **S### entry** if we differ |
| Compile result lists what depends on location; library mode may refuse an unnameable file | new API field and named diagnostic. No run-time difference, no entry |

## 9. Decisions for Joe
**All six decided 2026-11-30: the recommendation, each time.**

1. **Compile under canonical names?** A game built on your laptop, a colleague's and CI is the same file, so hashes, caches
   and replays agree. The price is a real refactor (U1) first. *Recommend yes.*
2. **Where is a project's root?** Automatic needs nothing from anyone, but adding an import of `../shared/x.ts` moves the
   root up and renames everything once (the source changed anyway). Always requiring `--root` is stricter and breaks every
   current command. *Recommend automatic, `--root` to override, the profile's folder for games.*
3. **A file with no stable name?** Refusing means a game author must declare a larger root or give a package a name. Allowing
   means the game builds but is not reproducible. *Recommend: refuse in library mode; in app builds compile and say so in the
   result.*
4. **Fences name project files, not your disk.** Someone debugging a game sees `lib/y.ts:4`, finds it in their project, and
   no longer sees the builder's home directory in a shipped game; a terminal can't click it. Packages show their version, so
   a version bump changes bytes. *Recommend yes.*
5. **Splitting the oversized files U1 touches.** Within U1, the byte-equality gate covers the split too but the diff is hard
   to review. *Recommend a separate split-only unit first (U0: program.ts, npm.ts, npm-static-rewrite.ts, resolve.ts,
   index.ts), and lower-exprs, lower-builtins and lowerer, where this touches few lines, under their own issue.*
6. **Accept the exclusions in §2?** A game that prints `__filename` differs per machine because Node's does; a host can
   refuse it, since the compile says so. *Recommend yes.*
