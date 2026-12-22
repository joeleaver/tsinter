# Root causes behind the open bugs (survey, 2026-12-17)

Status: **a survey.** The roadmap built on it was approved by Joe on 2026-12-21. It feeds
[roadmap.md](./roadmap.md), which orders the designs proposed here.

Sources:
- the 375 open issues on joeleaver/tsinter on 2026-12-17 (two have closed since: #740 and #748);
- the 236 PRs merged since 2026-12-03, and the 13 open compiler PRs (their bodies and comments);
- SEMANTICS.md from S115 up;
- the shared design notes (`tuple-identity-design.md`, `tuple-audit.md`, the `pw-*` notes);
- `docs/design/*`.

Code pointers are under `packages/compiler/src` at develop `43fdec98`. A pointer lands at or near the code it names (sometimes on its header comment). Everything here comes from
reading. No survey, sweep or corpus run was made.

## 1. The short version

Most silent wrong answers come from one missing piece. The compiler has several **representations** of
a JavaScript value: a typed struct, a tuple struct, a typed array, a class instance, a function closure,
a union with tags, the dynamic `jsval`, and the checked-dynamic `dyn` tree. It has **no single contract
for moving a value from one representation to another.**

Each construct (a throw, an ambient call's result, a `??`, a spread, a parameter, an iterator, a regex
result) picks its own conversion. Some conversions keep the object. Others copy it, re-encode it, or
trust the static type to say what the value is. Each fix wires one more site, and review then finds the
next unwired site next to it, often as a silent wrong answer.

Hypothesis check:
- **(a) typed values crossing into `any`:** confirmed. It is the largest cluster. The defect is
  precisely "no single crossing contract": the shared machinery (S115 views, S125 width copies) exists,
  but every site is wired by hand.
- **(b) key order patched per operation:** confirmed. It belongs to a wider cluster, *object shape*:
  key order and key presence (absent vs `undefined`).
- **(c) union layouts chosen case by case:** partly confirmed. It is better split in two:
  - **R4**, the static type trusted as a run-time fact. Narrowing after calls is part of this, and so
    are literal key types and "tag = layout".
  - **R5**, coercion between union representations, which has no total rule. It shows up as SC1090
    "not representable in the target union" and as SC9001 internal errors.

Two clusters the hypothesis didn't name: **async ordering (R7)** and **build determinism and compiler
robustness (R8)**. The second matters for Playweft.

The rest of the open issues do not share a root cause (section 10). They are Node-library fidelity, one
API at a time; performance; tooling and coverage; and features not built yet.

| # | Cluster | Open issues (about) | Recent PRs | Design size |
|---|---|---|---|---|
| R1 | Crossing contract: typed ↔ dynamic, identity and second reads | 60 | 28 | L (3–5 PRs) |
| R2 | Records copied where Node shares them (S125 width copies) | 25 | 13 | L, after the tuple unit |
| R3 | Object shape: key order and key presence | 25 | 6 | M (2–3 PRs) |
| R4 | Static type trusted as a run-time fact | 30 | 12 | M; mostly in flight (N4c, N5) |
| R5 | No total coercion between representations (SC1090 / SC9001) | 30 | 7 | M, falls out of R1 + R2 |
| R6 | Dynamic object model gaps (prototype, defineProperty, freeze, hasInstance) | 25 | 5 | M |
| R7 | Async and microtask ordering | 10 | 0 | S–M |
| R8 | Build determinism and compiler robustness | 12 | 2 | S each, independent |

The issue counts are hand-sorted from titles and are approximate. Some issues sit in two clusters.

**Process finding (not a code cluster).** Five of the merged PRs since 12-03 turned develop red on the
landing run and were reverted, then re-landed: 602→626, 522→530, 340→346, 622→635, 630→643. Two more
fixed develop forward (#592, #674). The per-PR tier runs only a PR's own test files, so tests that
span several PRs fail only on develop. The landing tier caught all of them, so the gate works; it costs
a revert each time.

The census is saturated: 1280 of 1283 programs are claimed, and only `module:embedded` refuses (PR-tier
log, 2026-12-18). CLAUDE.md no longer calls it the work queue ([roadmap.md](./roadmap.md) Q7, done
2026-12-21).

---

## 2. R1: the crossing contract (typed ↔ dynamic)

**Symptoms.** A value typed in one place and handled as `any`/`unknown`, or by JavaScript code,
somewhere else:
- loses its identity (`===`, `includes`, `Map` keys);
- loses its own members (an Error subclass's fields, a function's `name`, a static);
- or reads differently a second time (a `matchAll` iterator that restarts).

**Issues.**
- Values in general: #14 #24 #35 #37 #60 #66 #71 #84 #190 #197 #198 #251 #261 #262 #263 #270 #272
  #297 #328 #373 #374 #377 #385 #386 #395 #411 #441 #572 #573 #591 #608 #645 #656 #670 #678 #690 #706
  #735 #736 #737 #738 #739 #741 #744 #750.
- Functions: #14 #18 #162 #164 #224 #273 #649 #664 #668 #679 #689 #697 #698 #728 #730 #731.
- Errors: #100 #151 #152 #153 #154 #193 #202 #210 #212 #524 #700 #729.

**Recent fixes**, each inventing its own form:
- #710: a per-throw lifter, which leaked #738 and #739.
- #724: a `viewResult` flag on an ambient call. It left #727 as a named stop.
- #715: a class cursor for iterators.
- #688: one interned `String`/`Number` function. It was redesigned after review and leaked #728–#731.
- #742 (open): a match iterator. It leaked #741.
- #445: integrity in the view.
- #505 and #511: an extras table for array members.
- #372: `$dynTyped` for typed arrays. It found 3 pre-existing bugs.
- #543: a field arm.
- #642: String through `any`.
- #669: destructuring defaults on `any`. It leaked #667 and #668.

**Mechanism.**
- `frontend/lowering/lowererb/coerce.ts:35`, `coerceToExpected`: about 550 lines of per-kind cases. It
  chooses among `dynFrom` (:82, :281), `dynFromJsval` (:90, :188, :278), `jsvalLiftExpr`
  (:151, :162), `classViewOf` (:119), `dynCheck` (:227, :339, :382), `widthCoerce` (:476) and
  `unionWrap` (:504–561).
- `lowererb/jsval.ts:141`, `jsvalLiftExpr`: a second per-kind chain.
  - regex by reference (:146)
  - arrays and records become views (:148)
  - `boundarySafe` types are *copied* through `jsMarshal` (:153)
  - functions get a box (:172)
  - class instances become class views (:187)
  - anything else refuses (:204)
- **Two dynamic worlds.**
  - The `jsval`/island world keeps identity through views: `island-views/view-of.ts:62`,
    `frontend/lowering/class-views.ts:72`.
  - The checked `dyn` tree (`backend/wasm/assembler/dyn/from.ts:35–467`) is a deep copy that
    `dyn/check.ts` reads back. Its `object` case (:128) takes only error classes.
- **The way back is judged one exit at a time:** `island-views/exits.ts:16, :39, :73`,
  `freshness.ts:117, :249`, `judge-dyn-sites.ts`.
- **Errors** are re-encoded as an object with a reserved `"%error"` key
  (`backend/wasm/dynb/error-encoding.ts:55`). This is why `Object.keys(err)` lists `%error` (#193,
  #202) and why subclass fields need S138.
- **Functions.** A conversion between function types goes through an adapter, which is a new closure
  (`frontend/lowering/lowererb/fn-adapters.ts`, `assembler/dyn/fn-boundary.ts`). `name` and `length` are stamped at the
  box site (`fn-names.ts`, best effort). That is why one function can be `!==` itself (#649, #697,
  #698) and can report the variable's name (#731).

In all, there are 8 to 10 distinct typed→dynamic conversions, each with its own way back. Views and
`fromError` keep identity. `dynFrom`, `jsMarshal` and width copies copy.

**One designed answer.**
- **Rule.** Every representation gets exactly one way into the dynamic world: a *view* that holds the
  original object, with one shared table of ES internal operations (get, set, has, delete, own keys,
  define, prototype, integrity, call). Every way back is a checked *unview* to the original
  representation. A copy is never the answer.
- **One function.** `coerceToExpected` becomes the only place a crossing is decided, and it calls one
  function per (from, to) pair. The IR validator rejects any other producer of a dynamic value from a
  typed one.
- **Errors** become class views like any other class; the `%error` encoding retires.
- **Functions** get one box per function object. The box carries the real `name` and `length`. An
  adapter points at its original, so `===` compares originals.
- **The `dyn` tree** stays only where Node itself copies (`structuredClone`, JSON).
- **Tests.** The design comes with a *matrix test*: every representation × every crossing site
  (parameter, return, field, element, throw/catch, iterator, ambient call, `??`/conditional, spread,
  callback) × every observer (`===`, write then read, keys, print, `name`). It replaces "review finds
  the next site". Section 9 explains why.

**Size.** L. Design about 1 week of agent time, then 3 to 5 PRs (about 3–4k lines changed, roughly
1.5k removed). The S115 own-view machinery is the starting point and is kept.

**What it would retire.**
- Most of S115's per-kind text and S138.
- S022's caught-record stops (#738, #739).
- The `"%error"` encoding.
- Per-site exits in `island-views/exits.ts` and `freshness.ts`.
- About 60 issues.
- Future Playweft and top-10 "crossing" stops by construction, rather than one PR each.

---

## 3. R2: records copied where Node shares them (S125)

**Symptoms.** A record passed through a slot whose type is wider or narrower (a different "width"), an
`Object.assign`, a spread, a `??`, or a return into another type is a *copy*. A write through one name
is not seen through the other. A search by identity misses it. Extra keys drop when printed.

**Issues.** #157 #158 #190 #221 #222 #309 #312 #313 #316 #364 #552 #575 #577 #658 #661 #662 #672
#684 #701 #706 #708 #709 #712 #721 #727 #744.

**Recent fixes.** #681, #365, #370 and #376 (S125 parts M/A/C), #576 (fresh-result rule, several
rounds, each closing an older miscompile), #589, #476, #475. #705 and #723 are open.

**Mechanism.**
- A record type's struct is laid out per type. A value of type `{a, b}` in a slot of type `{a}` cannot
  be the same struct, so it is copied (`widthCoerce`, `coerce.ts:476`).
- S125 then *judges* which copies are safe to make: `width-copies.ts`, `width-instances.ts`,
  `width-lift.ts`, `width-uses.ts`, `width-copy-fresh.ts`, `width-fresh-callee.ts`, `width-reach.ts`,
  `judge-width-sites.ts` and more: about 3,000 lines in 11 files under `frontend/lowering/`, plus `lowererb/width.ts` and one more there (about 4,500 lines in all).
- Only a direct call of a plain function shares the object, through per-call-site instances.
- S125 alone is about 900 lines of SEMANTICS.md (lines 11395–12289).
- In paperclip's build (2026-11-24, `docs/design/s125-copy-family.md`), S125 refusals were the
  largest family: about 135 to 156 sites.

**One designed answer.** Use the layout the tuple unit chose for tuples
(`tuple-identity-design.md`, T1–T5, approved 2026-12-17) for records too:
- WasmGC lets one struct type extend another. When a program flows record type `W` into a slot of
  narrower type `N`, `W`'s struct is declared as a subtype of `N`'s, so the pointer *is* an `N`. No
  copy is made.
- Where two unrelated record types meet (neither is a prefix of the other), one canonical field order
  per program (a global field numbering) makes one of them extend the other. Where no subtyping works,
  the slot holds a view (R1), never a copy.
- The width judge then has nothing left to judge and goes away.

Unchecked:
- whether a global field numbering stays acyclic on real programs (paperclip, Playweft);
- what it does to struct sizes.

The design's first job is to measure both on paperclip and Playweft.

**Size.** L. Design plus measurement, then about 3 PRs. It should start after tuple T1b lands, since it
reuses its accessor and "every reader goes through one accessor" rule.

**What it would retire.** Most of S125, most of the roughly 4,500 lines of width judging, and about 25 issues. It is
also the largest block of paperclip's build refusals as last measured.

---

## 4. R3: object shape (key order and key presence)

**Symptoms.** `Object.keys`, JSON, `console.log`, spread, `Object.assign` and `structuredClone` list
keys in the wrong order. Or they drop a key that holds `undefined`. Or they show a key that was never
set (a `declare` field printing `0`).

**Issues.**
- Order: #106 #157 #227 #235 #267 #271 #310 #633 #662 #703 #733.
- Presence: #159 #160 #161 #176 #195 #309 #426 #661 #699 #702 #704 #708.

**Recent fixes.** #685 (open: typed spreads in Node's order; retires S123), #554, #523, #419 (amends
S091 and S041). Review of #681 turned three named stops into wrong answers through this cluster.

**Mechanism.**
- **Typed records** use one model. `frontend/lowering/record-order/shape.ts:14–42` keeps a fast path
  (declared order) plus an order vector once a record leaves it. The numbering is
  `ir/nodes/classes.ts:328`, `recordOrderFields`.
- **Many consumers ask it, each in its own way:** `containers/object-iter.ts`,
  `calls/object-static-keys.ts`, `index-merge.ts:206`, `fresh-literal-keys.ts:63` (its own
  comparison), `inspect/helper.ts`, `backend/.../record/key-walk.ts:177`, `json/write.ts`.
- **Dynamic objects** have a second model, insertion order (`backend/wasm/dynb/keys-order.ts`), with
  its own spread, assign and rest copies.
- **Presence.** S091 gives the key surfaces one rule for "absent vs `undefined`" and printing another.
  An optional field cannot tell "never set" from "set to `undefined`" without the order vector.

**One designed answer.**
- **One own-keys iterator per object**, used by every surface, in both worlds. A typed record
  reports its order and presence through it.
- **The static fast path** is kept only where the compiler can prove Node's order equals the declared
  order. "Prove" means no optional field written out of order, no delete, and a literal spelled in
  declared order.
- **Presence** is part of the record: an optional field is *absent*, *undefined*, or a value. S091's
  printing exception goes.
- **Tests.** A matrix of every key surface × every way a key appears (literal, spread, assign,
  optional write, `delete`, `declare`, index signature), against Node.

**Size.** M. Design, then 2 or 3 PRs. #685 is a first step in this direction.

**What it would retire.** S123, S091's exception and about 25 issues. Top-10 workloads print objects
and JSON constantly, so this cluster turns into byte differences there quickly.

---

## 5. R4: static type trusted as a run-time fact

**Symptoms.** The compiler folds or specializes code because the checker's type says so, but at run
time the value is something else:
- a narrowing kept after a call replaced the value;
- a literal key type used instead of the key the program holds;
- a union tag that records the layout, not which member it is;
- `typeof` folded on an `unknown`.

**Issues.**
- Narrowing: #292 #301 #302 #303 #306 #629 #686 #693 #694 #695 #718 #719 #720.
- Literal types: #716 #722.
- Layout-as-member: #293 #314 #659 #660.
- Folds: #96 (the identifier `undefined`, about 25 sites) #262 #577 #680 #699.

**Recent fixes.**
- The narrowing series: N1 #335/#338, N2 #339, N3 #343/#349, N4a #624, N4b #628/#638, N4c
  #691 (merged), #650 #653 #646 #675 #696 (open).
- #723 (S162: the key the program holds). It had 2–3 rounds and filed #718–#722 and #744.
- #340/#346: class identity, not a structural `ref.test`. It moved 16 programs from right to stopped.
- #682: `Object.is`.

**Mechanism.**
- **Narrowing.** `frontend/narrowing/` is the N1 invalidation analysis. `frontend/overlay/` is N3: it
  widens stale reads and re-asks the checker. The hookup is `frontend/lowering/narrowing-setup.ts:49`.
- **Literal keys.** `frontend/lowering/exprs/keyed-reads.ts:48` (the site #723 fixes).
- **Tags.** Union tags are assigned per layout in `frontend/types/map-type-union.ts`. Two members with
  one layout share a tag (#660).
- **Folds.** The other folds ask the checker type directly, at each fold site.

**One designed answer.**
- **One rule:** the checker's type is a *claim*. A fold or specialization may use it only through one
  query that answers "proven at this point". That query is the overlay (N3), extended from narrowing
  to every fold: literal keys, `typeof`, null compares, event names, library options.
- **Union tags identify the member, not the layout.**
- Most of this is in flight:
  - N4c (a)–(h) finish the narrowing half;
  - N5 turns it on by default and ends the #301 trap;
  - #723 and #696 do the literal-key and tag halves.
- **What is not covered** is the folds outside narrowing. A small design should list every fold site
  that reads a checker type and route it through the query.

**Size.** M, mostly underway. After N4c/N5 it is a small design plus 1 or 2 PRs.

**What it would retire.** About 30 issues, and the habit of "fold, then find the counterexample in
review".

---

## 6. R5: no total coercion between representations

**Symptoms.** A correct program builds, then stops at run time with SC1090 "not representable in the
target union". Or the build stops on an internal error, SC9001 "fieldGet receiver: expected record,
got jsval". This is an IR validation failure: one representation reached code that expected another.

**Issues.**
- SC1090: #175 #209 #331 #364 #645 #648 #658 #693 #701 #749.
- SC9001 and other internal errors: #95 #196 #218 #219 #249 #288 #291 #305 #315 #317 #318 #336
  #427 #654 #663 #666 #709 #714 #735 #736 #750.

**Recent fixes.** #628 and #691 (union reads, `T | undefined`), #675 (union equality), #564 (union text
arm by arm), #554, #705 (open).

**Mechanism.**
- A union's layout is fixed when the type is mapped (`frontend/types/map-type-union.ts`).
- Each mismatch is then bridged by a per-construct helper in `lowererb/union-retag.ts`:
  `unionRetagHelper` :206, `narrowedRetagHelper` :76, `narrowedArmHelper` :315. Their misses become
  the SC1090 fences at :196, :272 and :361.
- `narrowedArmHelper` alone is called from 9 places, among them `exprs/as-expression.ts:257`,
  `exprs/logical-union.ts:77`, `width.ts:178` and `coerce.ts:470`.
- Casts (`as`, downcasts, `Record<string, …>` views of records) take yet another path, and those are
  where most SC9001 internal errors sit.

**One designed answer.** This is mostly the same answer as R1 and R2. One coercion function per
(from, to) pair of representations, total. Every pair either converts, keeping identity, or is a
compile-time named refusal. A pair is never a run-time fence for a value the target union's TypeScript
type admits. The matrix test enumerates the pairs. It is worth its own section because its symptoms
(internal errors, run-time stops in correct programs) differ from R1's silent wrong answers, and
because the cast paths need explicit coverage.

**Size.** M, but best designed *inside* R1 (one table) rather than separately.

**What it would retire.** About 30 issues, most SC1090 "target union" fences, and the SC9001
internal-error family.

---

## 7. R6: dynamic object model gaps

**Symptoms.** These ES object-model operations are missing or wrong on some representations:
prototypes, `Object.defineProperty`, freeze on dynamic arrays, `__proto__` in literals,
`Symbol.hasInstance`, `Object.create(fn)`.

**Issues.** #13 #36 #57 #68 #178 #230 #238 #244 #245 #277 #279 #280 #283 #284 #362 #383 #384 #399
#477 #605.

**Recent fixes.** S156 typed freeze (#419 #424 #436 #445 #452/#455), S158 and S160 (`defineProperty`
onto arrays and records), S161 (prototype literals), #603. Reviews here were mostly clean: S156 was
designed up front, and it shows.

**Mechanism.** Integrity has one slot per representation (`backend/wasm/assembler/integrity/typed-integrity.ts:1`),
with a whole-program pass deciding which representations carry it (`integrity-writes.ts`). Prototype,
define and hasInstance support is added one representation at a time.

**One designed answer.** It is R1's table of internal operations. Once each representation implements
get/set/has/delete/ownKeys/defineOwnProperty/getPrototypeOf/setPrototypeOf/preventExtensions in one
place, these issues become rows in that table, not separate units. Listed apart because the remaining
work is mostly *building* those operations for representations that lack them, and Playweft hits some
(#362, #384).

**Size.** M, after R1.

**What it would retire.** About 20 issues, and #362/#384 for Playweft.

---

## 8. R7 and R8: smaller clusters

**R7, async and microtask ordering.**
- Issues: #3 (`.finally` returning a promise), #5, #41, #54, #58
  (nextTick vs queueMicrotask in CJS), #59 (dynamic import). (#717 and #755, awaiting a void value that later
  gains `then`, and #46, `return promise` in an async try, are fixed: SEMANTICS.md S083.)
- No recent PRs. These are wrong answers, independent of R1–R6.
- Answer: an audit of the job-queue model against the ES spec's job steps: `PromiseResolveThenableJob`,
  await on thenables, `finally`, nextTick ordering. Then one PR.
- Size S–M. Retires about 10 issues.

**R8, build determinism and compiler robustness.**
- Determinism: #223 (the same source gives different `.wasm` bytes with a lambda) and #747 (the
  absolute checkout path embedded in the build). Both are hard requirements for Playweft, which ships
  one `.wasm` that every peer must agree on.
- Robustness: #63 and #220 (lone surrogates), #671 (recursive union overflows the compiler stack),
  #745 (open PR for the now-closed #740, mutually recursive nested functions), #173 (typescript-go panic), #350, #354, #361.
- Each is small and independent. Not a design; a short queue.

---

## 9. Why reviews keep finding the next site

Every cluster above has the same review pattern. A PR fixes a symptom at one site. The reviewer tries
the same construct at a neighbouring site (another observer, another crossing, a second read) and finds
a silent wrong answer. The PR grows or files an issue. Recent examples:
- #688 filed #728–#731;
- #723 filed #718–#722 and #744;
- #710 filed #738 and #739;
- #696 filed #693–#695.

The tests are written per symptom, so nothing tells the author which neighbours exist.

Each design proposed here should therefore come with an **enumerated test matrix** as its done
criterion: the representations (or key sources, or fold sites) × the operations × the observers. Each
cell is a small program checked against Node, generated rather than hand-written where possible. A
review then checks the matrix's dimensions instead of hunting for neighbours. S156 (integrity) is the
closest existing example and had the cleanest reviews.

## 10. What doesn't cluster

About 150 of the 375 open issues have no shared compiler cause:
- **Node-library fidelity, one API at a time.** fs (#62 #201 #205 #242 #290), process and env (#28 #29
  #30 #43), Buffer (#34 #42 #64), regex (#69 #70 #94), `util.inspect` (#207 #226 #228 #368 #369),
  timers (#45 #51), events (#208 #728), streams (#47 #692), child_process (#177), tls and dgram (#9
  #321), assert (#265 #711). These are a queue ordered by what the top-10 workloads and Playweft hit.
- **Performance.** #10 #50 #53 #61 #81 (native GC not generational) #98 #276 #278 #282 #287. U8
  targets are unmet.
- **Tooling and coverage accounting.** #16 #31 #67 #73 #90 #294–#299 #610–#612.
- **Platform.** #83 and #323 (macOS/Windows hosts), #379 and #597 (docs site).
- **Features not built (refusal gaps).** #6 #21 #23 #72 #78 #82 #92 #171 #189 #208 #344 #347 #601
  #725 #726 #753.
- **JavaScript-source semantics.** #15 (CommonJS strict), #112, #150, #174, #179–#182, #217, #258,
  #298. Many of them reduce to R1 or R6 once a JS value is a view.

These stay per-issue work. The roadmap orders them by goal (top-10 workload stops first, then
Playweft), not by number.
