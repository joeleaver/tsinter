# A runtime evaluator of tsinter's own, and removing QuickJS: design

Status: a design for Joe's review, written 2026-11-12 against `6c4b1812` (U3+U4).
No compiler code has changed. Nothing here is scoped in until Joe decides (§9).
Scope: the `wasm` and `wasm-native` lanes. The legacy c and llvm lanes, and
their QuickJS island, retire at N4 and constrain nothing here.

Every claim is pointed at code, measured (§1, §10), or marked **guess**.

---

## 0. Summary

**Joe's decision** is to remove the embedded QuickJS engine (`--dynamic`, "the
island") entirely. This document measures what that costs the top-10 projects,
and designs what replaces the one thing QuickJS can do that nothing else in
tsinter can: run JavaScript whose source text only exists at run time.

**What QuickJS does today on the WasmGC lanes is almost nothing.** The engine
is spliced into a wasm module only when the program reaches `__island_eval`,
an internal test hook (S103; `backend/wasm/engine.ts`, `emitter.ts`
`attachIslandEngine`). npm code that falls back to the island refuses on wasm
at emission (`module:embedded`, `emitter.ts` `run()`). Since U1 every `any`
and `unknown` value is compiled natively (`jsOp`, `objmodel.ts`). So on the
lanes we ship, every SC2010–SC2013 diagnostic, "runs in the embedded dynamic
engine", is already a hard refusal whose text promises an engine the lane does
not have. Removing QuickJS changes no wasm-lane program except five
`__island_eval` corpus programs and the island tests. What it does change is
the **story**: SC2010–SC2013 stop meaning "build with --dynamic" and become
what they really are, static gaps with names.

**The measurement (§1)**, over all ten workloads, at `6c4b1812`:

RESULTS-SUMMARY

**The design (§3–§7).** A runtime evaluator written in TypeScript and compiled
by tsinter itself, linked into a module only when the program reaches
`Function`, `eval` or `vm`:

- **Parser:** handwritten, typed TS, ESTree-shaped, with V8's SyntaxError texts
  (Vue prints them). acorn is the structural oracle in tests and a dogfooding
  target, not the product (§3.2).
- **Interpreter:** a tree-walking evaluator over typed AST classes whose JS
  values *are* the U3+U4 dynamic values (`$dyn`). An interpreted `a + b` is the
  evaluator's own `any + any`, which tsinter lowers to the same `jsOp add`
  compiled dynamic code uses. Objects, arrays, closures and errors cross between
  compiled and interpreted code with no bridge and no copies (§3.3).
- **Scope, in order:** `new Function` (global scope), indirect eval, then direct
  eval. Direct eval *inside interpreted code* is cheap (the interpreter owns
  the environment); direct eval *inside compiled code* is the hard one and is
  built last, only for the sites that need it (§3.4).
- **The standard library** reached from interpreted code is a *realm*: one
  table of builtins as dynamic values, written in TS against tsinter's existing
  lowerings. The same realm serves the compiled "builtin used as a value"
  sites that refuse today (§3.5).
- **Generators and async** in interpreted code run on a resumable evaluator
  written as TS generator functions, so tsinter's own state-machine lowering
  does the suspending (§3.6).
- **S132 changes** from "always EvalError" to "evaluate, as plain Node does".
  `--disallow-code-generation-from-strings` stays as a build flag that keeps
  today's exact behaviour, and is Node's own flag, so it needs no entry (§4).

**Plan (§8):** ten steps, about 7–9 units (**guess**). n8n's legacy
expressions and Vue's render functions are the acceptance workloads.

---

## 1. The measurement

MEASUREMENT

---

## 2. What QuickJS does today, and what depends on it

### 2.1 On the WasmGC lanes

- **The engine image.** `packages/runtime/vendor/quickjs-ng-wasm/engine.wasm`
  (1,074,816 bytes), quickjs-ng plus `packages/runtime/src/wasm/isl_core.c`,
  built by `scripts/build-engine-wasm.mjs` with `wasm-ld --emit-relocs`.
  `backend/wasm/engine.ts` (592 lines) parses it; `ModuleBuilder.attachEngine`
  (`module.ts`) splices it in, re-indexing relocated immediates; the module
  then has two memories (S103).
- **What reaches it:** only `__island_eval(src)` (`lower-calls.ts` ~3629), a
  testing hook that evaluates a string as an indirect eval and returns
  `String(result)`. Five corpus programs (`1100`–`1102`, `1120`, `1206`) and
  `test/wasm-island-engine.test.ts`, `wasm-island-a.test.ts` use it.
- **What does not reach it:** npm packages. Under `--dynamic` an island
  fallback package builds the embedded npm graph (`frontend/npm.ts`), and the
  wasm emitter refuses the module (`module:embedded`). Without `--dynamic`
  each use site refuses SC2013.
- **Its diagnostics.** SC2010–SC2013 are FENCE_CODES with status
  `dynamic-only` (`diagnostics/diagnostic.ts`), with "build with --dynamic …
  (adds ~620KB)" hints; `oneWorldDiag` (`lowerer.ts` ~3058) already rewrites
  SC2010–SC2012 on the WasmGC lanes to "this construct has no compiled form for
  them yet". SC2013 keeps the engine text.
- **The `--dynamic` flag on WasmGC builds** means only "embed the engine for
  package code" (dynamic-values.md §4.1), which wasm then refuses. The
  `@dynamic` directive marks 87 corpus files; on the WasmGC lanes they compile
  through the one dynamic world, not the engine.
- **Coverage.** `tsinter coverage` reports a "runs with --dynamic" section
  (the island fallback list and the SC2010–SC2013 sites). Note it analyzes as
  the legacy lanes unless `analyze()` gets `backend: "wasm"`, which the CLI
  does not pass (`cli/src/main.ts` ~232); its counts therefore overstate the
  WasmGC lanes' `any` refusals.

### 2.2 Elsewhere

- **The c and llvm lanes** embed the native QuickJS island
  (`runtime/src/scr_island.c`, 10,076 lines; `vendor/quickjs-ng`, 3.4 MB of
  sources). They are untested and go at N4.
- **Shared tables.** `backend/wasm/regex-unicode-tables.ts` is generated from
  `vendor/quickjs-ng/libunicode.c` by `scripts/gen-wasm-regex-unicode-tables.mjs`,
  and the regex compiler is gated against libregexp's `lre_compile` bytes
  (`wasm-regex-runtime-compiler.test.ts`). These are build- and test-time
  dependencies on two quickjs-ng *files*, not on the engine; they stay
  (§7.1).

---

## 3. The evaluator

### 3.1 Where it lives and how it is built

The evaluator is an ordinary TypeScript package in the repo,
`packages/evaluator/src/` (parser, interpreter, realm), compiled by tsinter as
**program modules**, the way `--npm-static` compiles an npm package's JS today
(`frontend/npm-static.ts`): the frontend adds its entry to the module graph
when, and only when, the program reaches a code-generation entry point:

- `Function` / `new Function` (and every alias S132's lowering already
  tracks), `eval` direct or indirect, `Function.prototype.constructor`, the
  `AsyncFunction`/`GeneratorFunction` constructors reached through
  `.constructor`;
- `node:vm` (`runInThisContext`, `runInNewContext`, `Script`,
  `compileFunction`, `createContext`), once §3.4's stages exist;
- string timers (`setTimeout("code", …)`), which Node runs as indirect eval.

Everything else stays byte-identical, by the same prescan gating every dynamic
feature uses (`DynDeps`, `objModelLive`). The link point is three lowered
intrinsics: `%ev.function(params[], body, kind)`, `%ev.indirectEval(src)`,
`%ev.directEval(src, scopeHandle)` (§3.4).

**Why TypeScript compiled by tsinter, not wasm emitted by hand.** The regex
compiler (`regex-compiler.ts`, 2,969 lines of hand-emitted wasm) shows the
hand-emitted route works for a small language, but a JS evaluator is ten
times larger, and the decisive point is semantic: a TS evaluator manipulates
JS values as `any`, and tsinter already lowers `any` operations to the one
dynamic world's ops. The evaluator therefore gets the dynamic world's exact
semantics (ToPrimitive, `==`, property lookup with accessors and prototypes,
calls with `this`) for free and can never disagree with compiled dynamic code.
Every fix to the dynamic world fixes the evaluator, and every evaluator test is
a compiler test. Its *own* data (AST nodes, scopes, the parser's state) is
typed TS: classes, numbers, strings, arrays, lowered at typed speed.

What it needs from the compiler that compiled JS does not already have (a
step of its own, §8 E1):

1. **A FUNC box backed by an interpreter closure.** `%ev.makeFn(name, length,
   kind, sourceText, call, construct)`: a `$dynFn` (`dyn.ts`) whose thunk
   calls the evaluator's `call(fnObject, thisArg, args, newTarget)`; `name`,
   `length` (non-writable, configurable, as V8) and `toString()` source text
   (the `$dynFn` already carries `src`) are per function, the thunk is shared.
2. **`[[Construct]]` and `new.target`** on such a box, so `new F()` from
   compiled code builds the object over `F.prototype` (U4's dynamic
   constructor path) and the interpreter sees `new.target`.
3. **A realm handle** (§3.5) and a **global object** that compiled code and
   interpreted code share.

### 3.2 The parser

Three candidates:

| | acorn compiled through tsinter | handwritten typed TS | port of V8's parser |
|---|---|---|---|
| correctness of acceptance | excellent (test262-clean upstream) | as good as its tests: acorn and Node are both oracles | excellent, but C++ |
| SyntaxError text | acorn's (`Unexpected token (1:5)`) | **V8's** (`Unexpected token '}'`) | V8's |
| AST representation | dynamic objects (`$dyn` OBJs, property reads by string key) | **typed classes** (field reads) | n/a |
| size in the module | ~220 KB of ES5 prototype-style JS, dynamic-heavy (**guess** 400–700 KB wasm) | ~4–5k lines typed TS (**guess** 150–250 KB) | too large |
| dogfooding | strongest: real npm JS through the whole U3+U4 stack | the evaluator is TS through the typed stack | none |
| depends on | the dynamic world being complete enough for acorn (prototype methods, regexes, `String.fromCodePoint`, ...) | nothing new | a C++ subset compiler far past `csubset.ts` |

**Recommendation: handwritten.** Two facts decide it:

- **The error text is observable in the top 10.** Vue's dev-mode
  `detectErrors` (`src/compiler/error-detector.ts`) catches the SyntaxError of
  `new Function('return ' + exp)` and prints `invalid expression: ${e.message}`.
  The `vue bad` workload case prints that message, so it must be V8's text.
  acorn would need a message-mapping layer over every one of its raises, which
  is a second parser's worth of work.
- **The interpreter walks the AST in every call.** With acorn the AST is
  dynamic objects, and §5 measures a dynamic property read at 30–40× a typed
  one (dynamic-values.md §5). A typed AST makes every node visit a struct
  field read.

acorn still earns its place, twice: as the **structural oracle** (a test
harness parses a corpus under Node with acorn, and the evaluator's parser,
compiled by tsinter, must produce the same ESTree after normalisation; every
divergence is a bug in one of them), and as a **dogfooding target** for the
static gap work (it is pure ES5 prototype code, the U4 shape). V8 is the oracle
for verdicts and messages: every parser test row runs `new Function(src)` under
Node and compares the SyntaxError's `message`.

Scope of the grammar: ES2025 script goal, sloppy and strict, including `with`,
regex literals (handed to the existing run-time regex compiler,
`%w.rec.compile`), template literals, classes, destructuring, spread,
optional chaining, `async`/generators, BigInt literals (the S137 value). Not
modules (`import`/`export` declarations are a SyntaxError in `Function` and
`eval` bodies, as in Node). Early errors V8 reports at parse time (duplicate
`let`, `return` outside a function, strict-mode `with`, octal literals in
strict code) are part of the parser, with V8's texts.

### 3.3 The interpreter

- **Values are the dynamic world's values.** `$dyn` boxes: numbers, strings,
  booleans, `undefined`/`null`, OBJ (linked, with attributes and prototypes,
  U3), ARR, FUNC, BIGINT, and every HANDLE/BYTES/PROMISE payload compiled code
  produces. The interpreter has no value type of its own, so there is nothing
  to marshal: a compiled function returning an object to interpreted code, or
  an interpreted closure stored in a compiled `Map`, is the same reference.
- **Operations are the evaluator's own `any` operations,** lowered by tsinter:
  `binary("+", a, b)` is `a + b` on `any`; member reads are `o[k]` (U3's
  `om.get`: own keys, hidden keys, accessors, the prototype chain); calls are
  `f.apply(thisArg, args)` through the FUNC box (U4). Where a JS operation has
  no `any` spelling in TS (`typeof` on an undeclared global, `delete` of an
  identifier, `in` with a computed key), the evaluator calls a named
  intrinsic.
- **Environments** are typed: a `Scope` class with a slot array resolved at
  parse time (each identifier reference becomes `(depth, slot)` when the scope
  analysis can prove it, which is every reference not under `with` or a sloppy
  direct `eval`), and a dictionary fallback for the dynamic cases. `with`
  pushes an object environment record that consults `Symbol.unscopables`
  (stored under U3's reserved-symbol key scheme).
- **Closures:** an interpreted function value is §3.1's FUNC box over a typed
  `InterpFunction { node, scope, thisMode, homeObject }`. Compiled code calls it
  like any FUNC box; interpreted code calling a compiled function goes through
  the same `callFn`.
- **`this`, `arguments`, strictness:** per function, from the parse.
  Sloppy functions box a primitive `this` and see `globalThis` for
  `undefined`; `arguments` is the mapped exotic object in sloppy functions with
  simple parameters (a small `%ev.arguments` object kind) and an unmapped one
  otherwise, where S081 already gives compiled code a real array.
- **Control flow:** completion records as a typed `{ kind, value, label }`
  result, no host exceptions for `break`/`continue`/`return`; `throw` uses the
  compiled exception protocol (the pending-flag unwind), so a throw from
  interpreted code is caught by a compiled `catch` and vice versa, with the
  same value.

### 3.4 Scope: three stages

1. **`new Function` / `Function(...)`** (global scope only). The body parses
   as `(function anonymous(p1,p2\n) {\nbody\n})`, V8's exact wrapper, so
   `toString()`, line numbers and the parameter-list SyntaxErrors are V8's.
   The function closes over the global environment only: the realm's globals,
   `globalThis` properties, and global `let`/`const` the program declared by
   earlier evaluations. This stage alone covers n8n's tournament, Vue's
   render functions and every probe found in §1.
2. **Indirect eval** (`(0, eval)(s)`, `globalThis.eval(s)`, `eval` called
   through any alias, string timers, `vm.runInThisContext`). Global scope;
   `var` and function declarations at its top level become properties of the
   global object (sloppy), `let`/`const`/`class` go into the global lexical
   environment; the completion value is returned. Small once stage 1 exists.
3. **Direct eval** (`eval(s)` spelled as a call of the unshadowed identifier).
   - *Inside interpreted code* it is cheap: the interpreter owns the
     environment chain, so eval code runs in it, including `var` hoisting into
     the enclosing function scope in sloppy mode. deepseek's loader
     (`new Function('ctx','expr','with (ctx) { return eval(expr) }')`) is this
     case and needs no compiler work beyond stage 1.
   - *Inside compiled code* it is the hard one. The eval code can read and
     write every binding in scope, and in sloppy mode declare new `var`s in
     the calling function. The compiler must then (a) materialise every
     binding visible at the call site into a **scope handle**, a
     compiler-built object with one getter/setter pair per binding over the
     compiled locals and closure cells (the cells already exist for captured
     bindings; uncaptured locals in such functions are promoted to cells),
     and (b) in a sloppy function, route every free identifier in the
     function through a dynamic lookup after the eval, because the eval may
     have declared it. The cost is confined to functions that contain a
     direct eval, and only their bindings lose register allocation. Sites:
     §1 found ONE-DIRECT-EVAL-COUNT direct-eval sites in compiled code across
     the ten workloads, so this stage is built last and may never be needed;
     until then a direct eval in compiled code runs as stage 2's indirect eval
     **only when its source text references no binding of the enclosing
     function** (decided at run time from the parse), and otherwise stops by
     name (§3.8).
4. **`node:vm`** maps onto the same stages: `runInThisContext` is indirect
   eval, `compileFunction(code, params)` is stage 1. `createContext` /
   `runInNewContext` need a second realm (a fresh global object over the same
   builtins); that is a realm feature, not an evaluator one, and is deferred
   (§9).

### 3.5 The standard library from interpreted code: the realm

Interpreted code reaches the standard library through identifiers (`Math`,
`JSON`, `Object`, `Array`, `parseInt`, `Date`, `Promise`, `Symbol`, `Buffer`,
`console`, `process`, `globalThis`) and through methods on values (`"a".at(0)`,
`[].map`). The second kind already works: method calls on `$dyn` receivers
dispatch by kind in the dynamic world (`jsOp callMethod`). The first kind does
not: on wasm, `jsOp globalGet` refuses everything but `fetch` (`emitter.ts`
~34116), and builtins used as values refuse SC1090 ("the builtin 'RegExp' used
as a value … is not supported yet", GH #84).

**The realm** is a TS module of the evaluator package that builds, once, the
global object as a dynamic object: each namespace is an object of FUNC boxes
whose bodies are ordinary TS calls (`max: (...a: any[]) => Math.max(...a)`,
`parse: (s: any, r?: any) => JSON.parse(s, r)`), each constructor a FUNC box
with `[[Construct]]` (§3.1) whose body is the compiled `new Map(it)`,
`new Date(...)`, and so on. Because the bodies are TS, tsinter lowers each to
the implementation compiled code already uses, so `Math.max` interpreted and
compiled are the same code, and every fence a member has in compiled code it
has in interpreted code (§3.8). Attributes (`name`, `length`, non-enumerable
members, `prototype` links, `Object.prototype.toString` tags) are set through
U3's object model so that `Object.keys(Math)` is `[]` and inspect prints
`Object [Math] {...}`.

The realm has three consumers, which is why it is its own step (§8 E2):

- the evaluator's global environment;
- compiled code's **builtin-as-value** sites (`data.Math = Math` in n8n's
  `Expression.initializeGlobalContext`, `typeof x === "function" && x ===
  Function`, `instanceof RegExp` on dynamic values): today SC1090 static
  gaps, afterwards reads of the realm;
- `globalThis` as a dynamic object, which `jsOp globalGet` reads.

**Size.** Interpreted code's reach is unknown at compile time, so a module
with the evaluator carries the whole realm. **Guess**: 300–600 KB of wasm for
the realm, mostly the formatting, Date, Intl-shaped and regex surfaces that a
typed program usually leaves out. Two mitigations: (1) the realm is split by
namespace, and a constant-string analysis of the program's own `Function`
bodies (§3.9) can drop namespaces none of them could name, which helps only
when every evaluated string is constant; (2) a build flag
`--eval-surface=<list>` that keeps only the named namespaces and fences the
rest by name. Neither is needed for correctness. QuickJS for comparison was
1,074,816 bytes before any shim.

### 3.6 Generators and async inside interpreted code

A tree-walking interpreter cannot suspend in the middle of an expression with
an ordinary call stack. The options:

- **(a) CPS or an explicit stack machine** for the whole interpreter: every
  function suspendable, every function slower.
- **(b) A second, resumable evaluator written as TS generator functions**
  (`function* evalExpr(n, env): Generator<Suspend, any>` with `yield*` down
  the tree), used only for the bodies of interpreted generator and async
  functions. tsinter lowers TS generators to heap state machines
  (`statemachine.ts`), so the suspension is the compiler's existing machinery,
  and an interpreted `await` is the compiled `await` of the same promise.
- **(c) Compile interpreted generator bodies** to bytecode with explicit
  frames.

**Recommendation: (b).** It reuses lowering that is already gated, keeps the
fast path for ordinary functions, and makes interpreted async functions
interleave with compiled ones in the one microtask queue, which Node's ordering
requires (S083's ordering rows are the test). The cost is two evaluators to
keep in step; they share every helper below the statement and expression
switch, and the test rows run each construct in both modes (plain, and inside
an `async function` and a `function*`). Async arrow functions, async
generators and `for await` follow from the same evaluator.

### 3.7 Errors and stacks

- **Errors are the dynamic world's errors.** A `TypeError` thrown by an
  interpreted `undefined.x` is built by the same helper compiled code uses
  (`om.get` on undefined), with V8's text, including V8's naming of the
  receiver (`Cannot read properties of undefined (reading 'x')`). Where V8's
  text names the source expression (`a.b is not a function`), the interpreter
  passes the expression's source spelling, which it has, where compiled code
  passes the lowering's.
- **`SyntaxError`** from the parser: V8's text (§3.2), thrown at the call
  to `Function`/`eval`, catchable.
- **`stack`.** This tier gives errors no frames: `e.stack` of a caught error is
  `undefined` in JavaScript (S027 and its amendments). Interpreted code keeps
  that: no evaluator-specific stack format to diverge with. An uncaught error
  from interpreted code reports through S007 like any other. If stacks are
  ever added to the tier, the interpreter has exact positions to offer V8's
  `eval at <anonymous> (file:line:col), <anonymous>:l:c` frames.
- **Depth.** The interpreter recurses on the wasm stack (each interpreted call
  is several wasm frames). It counts interpreted call depth and throws V8's
  `RangeError: Maximum call stack size exceeded` at a fixed depth, chosen
  below where the host stack would trap. That makes runaway recursion
  catchable as in Node, but at a different depth: a registered divergence
  (§4, S1xx (b)).

### 3.8 Runtime refusals

Interpreted code meets refusals only at run time, so every one is an S122
fence: `tsinter: unsupported: <message> [<code> at <where>]`, exit 1,
uncatchable. Three sources, each named:

1. **A construct the evaluator does not support yet** (during the steps of
   §8: e.g. a direct eval in compiled code that references local bindings
   before stage 3). New code **SC2040**, "constructs the runtime evaluator
   does not run yet", with the construct's name and the location *inside the
   evaluated text*: `[SC2040 at <anonymous>:3:14, evaluated at
   src/expr.ts:12]`. The parse knows the construct before it runs, so the
   fence fires when the construct is reached, not when the string is parsed
   (a probe that parses but never runs it keeps working).
2. **A realm member with no lowering** (`Intl.Segmenter`, a stub builtin per
   S129): the realm's FUNC box body is the compiled code's own fence, so the
   text and code are the ones the compiled program would get (SC2020 or
   SC1090), with the evaluated location appended.
3. **A dynamic-world fence** the interpreted operation hits (e.g. U3's "not
   built" list: `delete` of an array element, `defineProperty` on arrays):
   the existing fence text and code, with the evaluated location appended.

The evaluated location is `<anonymous>:line:col` for `Function` bodies (V8
counts lines from the wrapper's first line, so a body's first line is line 3)
and the call site of `Function`/`eval` in the program.

### 3.9 Constant strings: compile them ahead of time

Many `Function` and `eval` sites pass constant strings: feature probes
(`new Function('return 1')`, drizzle's `jitCompatCheck`), bundler-evasion
idioms (`new Function("specifier", "return import(specifier)")` in paperclip
and open-design), deepseek's loader. When every argument folds to a constant
at compile time (the regex compiler does the same for `new RegExp` with
constant arguments, `regex-buildtime.ts`), the lowering parses the text at
build time with the same parser and compiles it as an ordinary function
expression in global scope, in the program's own lowering. Such a site needs
no evaluator at all, so the evaluator is linked only when a non-constant
string reaches one of the entry points. Under S132 today a probe answers false;
compiled ahead of time it answers true, as plain Node does.

### 3.10 Performance

**Guesses** (to be measured in step E3 on n8n's 18 expressions and Vue's SSR
workload), relative to Node running the same code:

- **Parse:** a typed recursive-descent parser compiled by tsinter, roughly
  2–5× slower than V8's parser. Both n8n (`FunctionEvaluator._codeCache`) and
  Vue (`compileToFunctions`' cache) parse each string once.
- **Execution:** an AST walker over boxed `$dyn` values. Every number read
  allocates a box today (dynamic-values.md §1.1), and a dynamic property read
  is 30–40× a typed one (§5 there). Expect interpreted code at 50–200× slower
  than V8's JIT and 2–5× slower than QuickJS's bytecode interpreter, which
  was compiled from C with an optimizing compiler. dynamic-values.md's part D
  (hidden-class shapes, inline caches, unboxed numbers) speeds up compiled
  dynamic code and the interpreter alike, since they share the ops.
- **Where it matters:** n8n evaluates each expression once per item, and the
  expressions are short; Vue's render functions run once per render. Both are
  dominated by the compiled code they call (n8n's data proxy and extension
  functions, Vue's `_c`/`_v` helpers). **zod** is the counter-case: under S132
  its `allowsEval` probe answers false and zod takes its compiled path; with
  real evaluation the probe answers true and zod builds its object-schema fast
  path with `new Function` (`core/doc.js` `Doc.compile`), which then runs
  *interpreted*, likely slower than zod's own static path. The output is the
  same either way (zod's JIT is meant to be invisible). §9 decision 3 is
  whether a build may keep `--disallow-code-generation-from-strings` for
  this reason.
- **Memory:** an AST per evaluated string, kept as long as the function lives.

---

## 4. The S132 change

S132 today: `Function` and `eval` throw Node's
`--disallow-code-generation-from-strings` EvalError, always.

After step E3, by default, `Function`/`eval` evaluate as plain Node does, and
S132 is **retired** (its rows move to the plain-Node oracle). The behaviour
S132 describes stays available as a **build flag of the same name**,
`--disallow-code-generation-from-strings`, under which the evaluator is never
linked and every entry point throws exactly as today. Under that flag the
program matches `node --disallow-code-generation-from-strings`, which is
Node's own observable behaviour, so it needs no S-entry: the corpus rows
simply run the oracle with the flag (`wasm-u3u4-eval.test.ts` already does).

A new entry is registered before E3 merges, for what the evaluator does
differently from V8 and cannot avoid, at minimum:

- (a) `e.stack` of an error thrown in interpreted code: as S027 (no frames);
- (b) the interpreted call depth at which `RangeError: Maximum call stack
  size exceeded` is thrown;
- (c) `Function.prototype.toString` of an interpreted function is exact, but of
  a *compiled* function seen from interpreted code it is whatever the compiled
  tier returns today (its own entry, if it diverges);
- (d) any realm member whose compiled lowering already carries an S-entry
  carries it into interpreted code unchanged (no new entry; a cross-reference).

---

## 5. Removing QuickJS, and category (a) during the transition

### 5.1 What goes, and when

QuickJS removal does not wait for the evaluator: on the WasmGC lanes nothing
but `__island_eval` uses the engine (§2.1). Removal is one step (§8 E0):

1. **Delete** `backend/wasm/engine.ts`, `ModuleBuilder.attachEngine` and the
   engine-memory reservation, the `%isl.*` bridge and `attachIslandEngine` in
   `emitter.ts`, `__island_eval`'s lowering, `vendor/quickjs-ng-wasm/`,
   `scripts/build-engine-wasm.mjs`, `runtime/src/wasm/isl_core.c`, the
   embedded-npm-graph path for WasmGC builds (`module:embedded`), and the
   island tests (`wasm-island-engine.test.ts`, `wasm-island-a.test.ts`).
2. **Convert** the five `__island_eval` corpus programs: the ones testing the
   bridge go; the ones testing a JS behaviour (marshalling unicode, web
   globals' encoders, regex mixes) become plain JS corpus programs on the one
   dynamic world, or `Function`-based rows once E3 lands.
3. **Retire S103** (the engine on the wasm lane) and amend S108/S110/S114
   (island-only parts), leaving their c/llvm halves until N4.
4. **`--dynamic` on WasmGC builds** becomes an error naming its replacement
   ("`--dynamic` was removed: dynamic values are compiled; npm packages
   compile with `--npm-static`"), and the `@dynamic` corpus directive is
   dropped from the 87 files (they already run in the one world on these
   lanes; their c/llvm variants stay behind `SCRIPTC_LEGACY_LANES`).
5. **Rename the diagnostic family.** SC2010–SC2013 lose `status:
   "dynamic-only"` and their "embedded engine … --dynamic (~620KB)" texts and
   hints. They become ordinary static-gap codes whose message names the
   missing feature: SC2013's "values from the 'X' package run in the embedded
   dynamic engine" becomes "the 'X' package does not compile statically yet:
   <the --npm-static reason>" (the reason is already computed,
   `NpmStaticStatus.detail`); SC2011's type-shape texts drop the engine
   clause (what `oneWorldDiag` already does for `any`). The coverage report's
   "runs with --dynamic" section becomes "static gaps", ranked by feature.
6. **Keep** `vendor/quickjs-ng/libunicode.c` and `libregexp.c` as build- and
   test-time references for the regex tables and the regex-compiler gate until
   N4 deletes the c/llvm lanes; after N4, vendor the generated tables and the
   gate's expected bytes and drop the directory.

### 5.2 Category (a) during the transition

Nothing regresses: every category-(a) site refuses today on the WasmGC lanes
and keeps refusing, with a better name, until the feature lands. The ranked
list in §1.4 is the work queue for that, and it is the same queue the top-10
push is already working through (npm default/namespace imports, `@types`
pairing, minified packages, type shapes). Two of them interact with the
evaluator:

- **Builtins as values** is both a static gap (n8n's
  `initializeGlobalContext`) and the evaluator's realm. Build it once (§8 E2).
- **Proxy.** n8n evaluates every expression against `WorkflowDataProxy`, a tree
  of `Proxy` objects (`workflow-data-proxy.ts`, 10 `new Proxy` sites), and Vue
  dev mode renders through a `has`-trap Proxy (`src/core/instance/proxy.ts` `initProxy`, enabled when `isNative(Proxy)`, i.e. when `Proxy.toString()` contains `[native code]`). Proxy is not in
  the dynamic world (U3's "not built"), so these workloads need it
  independently of the evaluator. It belongs in the object model (a PROXY
  payload whose get/set/has/ownKeys/deleteProperty/defineProperty/
  getOwnPropertyDescriptor traps `om.*` consult); it is §8 E4.

---

## 6. What n8n's tournament and Vue actually evaluate

Read on nico-top from the pinned trees (n8n `packages/workflow` and its
workspace `packages/@n8n/tournament` 1.16.0; Vue 2.7 `src/`).

### 6.1 n8n: `@n8n/tournament`

The workload's `expr` case runs 18 expressions through
`Expression.getParameterValue` on the default engine. `Expression` has three
engines (`expression.ts`: `'legacy' | 'vm' | 'quickjs'`, default `legacy`) and
an off-by-default native subset; the workload takes **legacy**, which is
`@n8n/tournament` (`expression-evaluator-proxy.ts`):

1. `splitExpression` cuts `"=Hello {{ 'world' }}!"` into text and code chunks.
2. Each code chunk is parsed by **esprima-next** (`Parser.ts`) and rewritten
   with **recast**/**ast-types** visitors: n8n's sandbox hooks
   (`expression-sandboxing.ts`: reserved names, `__sanitize` wrapping of
   computed member keys, no `with`, no destructuring tricks, no class
   extension), the extension rewrite (`'x'.toTitleCase()` becomes an
   `extend(...)` call), and `jsVariablePolyfill`, which rewrites every free
   identifier `x` into `("x" in ___n8n_data ? ___n8n_data : global).x`.
3. `getExpressionCode` assembles a program and **prints it with recast**:

   ```js
   var global = {};
   var ___n8n_data = this;
   return [ "Hello ", function (v) { try { return … } catch (e) { E(e, this) } ; }.call(this) ].join("");
   ```

   (shape from `ExpressionBuilder.ts`; a single code chunk returns the value
   directly, wrapped in `try`/`catch` when it reads a member or calls).
4. `FunctionEvaluator.getFunction` caches per expression string and runs
   `new Function('E', code + ';')`; `evaluate` calls it as
   `fn.call(data, errorHandler)`, where `data` is `WorkflowDataProxy`'s
   object: `$json`, `$node`, `$workflow`, … as **`Proxy` objects** (10 `new
   Proxy` sites in `workflow-data-proxy.ts`), plus `Expression`'s global
   context, which puts the *builtins themselves* on it as values
   (`data.Math = Math`, `data.JSON = JSON`, `data.Number = Number`,
   `data.Symbol = Symbol`, …, `expression.ts` ~760) and `extend` /
   `extendOptional` (compiled n8n functions).

So the evaluated text is **machine-generated, sloppy-mode ES5**: `var`,
function expressions, `.call(this)`, `try`/`catch`, `in`, conditional member
reads, array `join`, template literals and arrow functions only where the
user wrote them, calls into compiled code. It never uses `eval`, `with`,
generators or async. Its values come from three places, all compiled: the
data Proxy tree, the builtins placed on `data`, and n8n's extension functions.
The source text comes from the workflow's parameter strings (user data).

What the evaluator needs for it: stage 1 (`new Function`), the realm
(builtins as values, because n8n passes them *in*), and **Proxy** (E4). esprima-next,
recast and ast-types are island-fallback packages today (§1), so the
compiled half of the pipeline also needs their static gaps closed
(`tslib`, `inferred export surface`, namespace imports).

n8n itself shows the two alternatives the design rejects: the `vm` engine
runs expressions in **isolated-vm** (a native V8 addon) and the `quickjs`
engine in **quickjs-emscripten**, both category (b) and neither reached by the
workload. And its `native-evaluation/` (2,018 lines, off by default) is an
interpreter for a closed subset of the grammar written in TS, which tsinter
would compile statically like any other program code.

### 6.2 Vue 2.7

- **Render functions.** `src/compiler/codegen/index.ts` emits
  `with(this){return _c('div',…)}`; `to-function.ts` `createFunction` runs
  `new Function(code)`; the SSR optimizing compiler
  (`packages/server-renderer/src/optimizing-compiler/codegen.ts`) does the same
  with `_ssrNode`/`_ssrList` helpers. The text is generated from templates,
  which are program constants in the workload but pass through Vue's
  compiler at run time, so they are not compile-time constants to tsinter.
  Needs: stage 1, **`with`** over a Proxy with a `has` trap in dev mode
  (`initProxy`), calls into compiled helpers (`_c`, `_v`, `_s`, `_l`).
- **Probes.** `to-function.ts` runs `new Function('return 1')` in dev mode and
  warns about CSP if it throws (S132 today makes it throw, then every render
  function is `noop`).
- **Error detection.** `error-detector.ts` runs `new Function('return ' +
  exp)` and `new Function('var ' + ident + '=_')` on every template expression
  in dev mode and prints the caught SyntaxError's **message**: the `bad` case
  prints V8's text, which is why the parser must reproduce it (§3.2).

### 6.3 The rest of the top 10

RUNTIME-REST

---

## 7. Testing contract

- **Oracle:** plain Node for every row, and Node with
  `--disallow-code-generation-from-strings` for the flag's rows.
- **Parser rows:** a corpus of accept and reject cases; each runs
  `new Function(src)` under Node and through the compiled parser, comparing
  verdict and `e.message`. Structural rows compare the ESTree against acorn's
  (normalised). test262's `language/` parse tests, filtered to script goal,
  as a later bulk gate.
- **Interpreter rows:** each construct three ways, plain, inside an `async
  function` and inside a `function*`, so the two evaluators stay in step; and
  each interop shape both directions (a compiled callback called by
  interpreted code, an interpreted closure stored and called by compiled code,
  an exception crossing either way, a promise awaited across).
- **Workload rows:** n8n `expr` and Vue `compile`/`ssr`/`bad` from the top-10
  harness, byte for byte.
- **Size and speed rows** (not gates): module size with and without the
  evaluator; §3.10's timings.

---

## 8. Step plan

Sizes are in our usual units (design + build + one review), **guesses**.

| step | what | needs | size |
|---|---|---|---|
| **E0** | Remove QuickJS from the WasmGC lanes (§5.1): engine splice, `__island_eval`, `--dynamic` → named error, `@dynamic` directive dropped, S103 retired, SC2010–SC2013 renamed to static-gap texts with the `--npm-static` reason, coverage's section renamed. | – | 0.5–1 |
| **E1** | Evaluator plumbing: `packages/evaluator` compiled as program modules on reach; `%ev.*` intrinsics; FUNC boxes backed by interpreter closures with `[[Construct]]`, `new.target`, `name`/`length`/source text. A stub evaluator that handles only a constant `return <literal>` proves the link. | E0 (not strictly) | 1 |
| **E2** | The realm: builtins as dynamic values, `globalThis` as a dynamic object, `jsOp globalGet` reading it; compiled builtin-as-value sites (GH #84) switch to it. | E1 | 1–1.5 |
| **E3** | Parser + interpreter, stage 1 (`new Function`, sync code): full ES2025 script grammar with V8 texts; the interpreter over the dynamic world; constant-string AOT (§3.9); S132 retired, the flag kept; the new S-entry. Acceptance: probes, deepseek's loader, schemastery callbacks, Vue `compile`/`bad`. | E1, E2 | 2 |
| **E4** | Proxy in the object model. Acceptance: n8n `expr` (tournament's legacy engine over `WorkflowDataProxy`), Vue `ssr` dev-mode render proxy. | U3 | 1 |
| **E5** | Generators and async in interpreted code (§3.6). | E3 | 1 |
| **E6** | Indirect eval and string timers; `vm.runInThisContext` and `vm.compileFunction`. | E3 | 0.5 |
| **E7** | Direct eval inside interpreted code (cheap) and, where §1 shows a site, inside compiled code (scope handles). | E3 | 0.5 + 1 |
| **E8** | Speed: parse caches, slot-resolved scopes, and the share of dynamic-values.md part D (shapes, inline caches, unboxed numbers) that the interpreter's hot ops need. | E3 | 1 |
| later | `vm.createContext` / `runInNewContext` (a second realm); `--eval-surface`. | E2 | – |

E0 can land at once and on its own. E1–E4 make n8n's and Vue's workloads
evaluate; E5–E7 widen it; E8 is driven by measurement. Category (a) features
from §1.4 proceed in parallel in the regular top-10 queue.

---

## 9. Decisions for Joe

1. **E0 now, ahead of the evaluator?** Recommended: yes. It removes 1 MB of
   vendored engine and a second memory from the WasmGC module format, and it
   changes no wasm-lane program outside the island tests. The cost is that
   `__island_eval`'s JS-behaviour corpus rows go or move.
2. **The parser: handwritten (recommended) or acorn compiled through tsinter?**
   Handwritten gives V8's SyntaxError texts (Vue prints them) and a typed AST;
   acorn gives a battle-tested grammar and the strongest dogfooding, but needs
   a message-mapping layer and walks a dynamic AST. acorn stays as the test
   oracle either way.
3. **Keep `--disallow-code-generation-from-strings` as a build flag?**
   Recommended: yes. It is Node's own flag, so a build with it is Node-exact,
   and it gives a program that does not want the evaluator (size, or zod's
   interpreted JIT being slower than its static path) today's behaviour.
4. **Direct eval in compiled code (E7's second half):** build it only when a
   workload needs it (recommended), or as part of the plan regardless.
5. **Realm size:** accept the whole realm in modules that evaluate strings
   (recommended), or build `--eval-surface` early.

---

## 10. Reproducing

The measurement scripts are committed with this document; no third-party
source is.

- `tests/real-apps-top10/harness/island-census.mjs`: per project, `analyze()`
  with `backend: "wasm"` and `npmStatic: "auto"` (no `--dynamic`), past the
  type-check gate (sites.mjs's hook), keeping every SC2010–SC2013 / SC2030
  diagnostic and deferred fence; the `--npm-static` verdicts; and a text scan
  for runtime-code patterns over every non-`.d.ts` file `analyze()` loaded,
  plus the JS reachable from each island-fallback package's entry (a naive
  `require`/`import` crawl). Reads files only.
- `tests/real-apps-top10/harness/island-census.sh`: runs it over the ten
  workload entries (drivers placed as `lane.py` places them), one process per
  project, openclaw last. On nico-top:
  `SURVEY_HEAP_MB=10000 nico.sh <worktree> -- bash tests/real-apps-top10/harness/island-census.sh`.
  Output: `~tsinter/.cache/tsinter-dl/top10/res/island/<project>.json`.
- `tests/real-apps-top10/harness/island-classify.py <dir> [--runtime]`: the
  (a)/(b)/(c) classification, the tables of §1, and the raw runtime-code hits.
- `tests/real-apps-top10/results/island-6c4b1812/`: the classifier's output
  and the per-project summaries (counts, messages, package names and project
  file paths; no source lines).
