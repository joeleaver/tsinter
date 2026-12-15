# Holes in dynamic arrays (GH #214, #260)

Status: design note, 2026-11-30, against main `0e4e8b97`. Design only; Joe accepted all four recommendations (§7) on 2026-11-30. Building waits until PR 289 (U0) and P3 land.
Lanes: `wasm` and `wasm-native`. c and llvm kept S016 as written until N4, which deleted those lanes (December 2026); the WasmGC lanes are now the only ones.
Each claim is marked **RUN** (a program was run on nico), **READ** (from source) or **UNTESTED**.
The site table is [dynamic-array-holes-audit.md](./dynamic-array-holes-audit.md), all READ.

## 0. The problem

- TypeScript: a write past a dynamic array's end, growing `length`, and `delete a[i]` end at a named
  fence (S110 (f), S016). Corpus 2739 stops there. Broken by `40350319` (U1a); its parent padded. RUN.
- JavaScript: the same write pads with `undefined`, so `Object.keys`, `forEach`, `filter`, `reduce` and
  `indexOf(undefined)` answer wrongly and silently; printing, `in` and for-in fence. RUN.
- `map` whose callback shrinks its array leaves `undefined` where Node leaves holes, silently. RUN.

## 1. Representation: a null slot is a hole

A dynamic array stays one vector of nullable `$dyn`. A null slot below `length` is a hole. No new box,
kind, field or second table. An array with no holes has the bytes it has today.

**Cost.** nico, wasm under V8 and wasm-native, median of 7 (rd2: 9) runs minus the 0-round build, ms. RUN.
Load was 2.4 to 8.7; most min-to-max spreads were 5 to 30%. Small differences are noise.

| probe | lane | no check | null check (today) | sentinel `ref.eq` | per-array field |
|---|---|---|---|---|---|
| rd: 20M `xs[i]` | wasm | 202 | 198 | 205 | invalid build |
| rd | native | 82 | 96 | 90 | invalid build |
| rd2: 20M `xs[i]`, module with object keys | wasm | 138 | 147 | 146 | 151 |
| rd2 | native | 79 | 79 | 79 | 80 |

- U8's number-index read **already** maps a null slot to `undefined` (loop-num.ts `emitNumIndex`), so the
  hottest read gains nothing to pay. READ; the column "null check" is today's code. Against no check at all it costs up to 14 ms of 82 on native.
- Null check added to every `arrAt` through a helper: rd 226 against 198 (wasm, **14% slower**: the fast read is then checked twice, which the build would not do), 93 against 96 (native);
  wr 1173/1204 and 1035/1047; forEach 89/86 and 151/145; indexOf 78/74 and 38/38. Module size +45 to +89
  bytes on wasm, 0 to +8 on native. RUN. It is an estimate of the null checks only: skip logic for `forEach` and
  the like, `apply`'s copy and the new writers are not in it. UNTESTED until built.
- The per-array field was measured through an existing field (`idh`), which is not a bitmap: a real one
  also needs the field in every vector and upkeep in every move (slice, splice, sort, reverse).
  Its first build was invalid (the field exists only in modules with object keys); rd2 is the valid run.
- Interned boxes (0 to 1023, booleans) and property inline caches hold boxes and object entries, not
  array slots, so they cannot hold a hole. READ.

**What a forgotten check does** decides between null and a sentinel. Today's padding loop was patched to
store each candidate, readers unchanged, and 30 one-observer JS programs were run on wasm against Node. RUN.

| candidate | matches Node | named fence | trap | silently wrong |
|---|---|---|---|---|
| today (`undefined`) | 21 | 3 | 0 | 6 |
| **null** | 4 | 0 | **23** | 3 |
| sentinel, kind of its own | 12 | 0 | 9 | 9 |
| sentinel, kind `undefined` | 21 | 3 | 0 | 6 |

This ran on wasm only, from JavaScript, with one patched writer; wasm-native and TypeScript are UNTESTED.
There null fails loudly: its 3 wrong are `Object.keys`, `Object.values` and `filter`, which are wrong today.
The audit warned that a null `$dyn` result also means "exception pending", so a leaked hole could unwind
without an error. No program did that, but 30 programs are not a proof, and `b.push(a[1])` stores the null
with no trap (program 20). §2's rules exist for that case.

**Rejected:** a sentinel (misses are silent or quietly right until one is stored elsewhere); a bitmap
(upkeep in every mover, and a forgotten *mover* is silent); a sparse table (only far writes need it, §3.3).

## 2. Scope, and how later code cannot forget

Audit rows: G (reads as undefined) 34, H (skips or reports absent) 23, C (copies) 24, I (internal, cannot
hold a hole) 62, undecided 5. Twelve G/H/C rows are null-safe already. READ. Rows group reads, so this
replaces the "about 108" grep count; the 5 undecided must be settled in unit H0.

Four rules:
1. **No raw read.** `arrAt` goes. Its replacements are `arrGet` (hole becomes `undefined`), `arrHas` (the
   slot and whether it is present), `arrMove` (copies a slot, hole kept) and `arrOwn` (an internal vector,
   with a reason at the call). Every caller has to choose, and TypeScript rejects one that has not.
2. **No bypass.** The vector's struct and buffer types become private to a new `dyn-array.ts`. Sites that
   go round `arrAt` today (tls.ts 854, 872, 900, 962, 2115; dgram.ts 1154; the `array<jsval>` helper family
   in emitter.ts and arrays.ts; sort.ts) move behind it. A lint row fails on a new `arrayGet` of that type
   outside the listed files. This is a source scan, so it is a net and not a proof.
3. **A hole never becomes a value.** `arrGet` is the only way a slot reaches a local, argument, result,
   property or another array's element. `Function.prototype.apply` passes the user's own vector as the
   argument vector, uncopied (dyn.ts about 15020, READ): it copies through `arrGet`. By reading, that makes
   the 27 argument-reading I rows safe; check mode must confirm it. It is observable when the receiver is the
   argument vector (`a.unshift.apply(a, a)`), so it is a fix with Node rows. Pairs from `objWalk`
   (dyn.ts 10971) reach other I rows and are H1's.
4. **Vacated slots are nulled.** pop, shift, splice and `length =` lower the length and leave old values
   behind (READ), which growing the length without writing would expose. They clear, in H1 and not before: join, iteration and JSON walk
   a captured length (dyn.ts 15551, 11747; jsonb/put-dyn.ts 142), so a callback that shrinks the array would make
   them read a null where they read a stale value today. Their live-length fix lands in the same unit.

**Check mode**, like U8's: every `arrGet` result, call argument and stored value is asserted non-null, or
null only with an exception pending, and a violation stops by name. The corpus and the §6 matrix run in it once per unit.

## 3. Semantics

### 3.1 Node v24.18.1, all RUN

`mk()` is `[1]` with `a[3] = 4`. Callback rows show the visited indices, then the result.
```
forEach                [ [ 0, 3 ], undefined ]
map                    [ [ 0, 3 ], [ false, <2 empty items>, false ] ]
filter                 [ [ 0, 3 ], [] ]
some                   [ [ 0, 3 ], false ]
every                  [ [ 0 ], false ]
find                   [ [ 0, 1, 2, 3 ], undefined ]
findIndex              [ [ 0, 1, 2, 3 ], -1 ]
findLast               [ [ 3, 2, 1, 0 ], undefined ]
findLastIndex          [ [ 3, 2, 1, 0 ], -1 ]
flatMap                [ [ 0, 3 ], [ false, false ] ]
reduce                 '1,4'
reduceRight            '4,1'
reduce all holes       'TypeError: Reduce of empty array with no initial value'
indexOf undef          -1
lastIndexOf undef      -1
includes undef         true
slice                  [ 1, <2 empty items>, 4 ]
concat                 [ 1, <2 empty items>, 4 ]
reverse                [ 4, <2 empty items>, 1 ]
sort                   [ 1, 4, <2 empty items> ]
toSorted               [ 1, 4, undefined, undefined ]
toReversed             [ 4, undefined, undefined, 1 ]
flat                   [ 1, 4 ]
with                   [ 9, undefined, undefined, 4 ]
toSpliced              [ undefined, undefined, 4 ]
splice rest            [ [ <1 empty item> ], [ 1, <1 empty item>, 4 ] ]
copyWithin             [ <2 empty items>, 4, 4 ]
fill                   [ 1, 7, <1 empty item>, 4 ]
shift                  [ <2 empty items>, 4 ]
unshift                [ 0, 1, <2 empty items>, 4 ]
pop                    [ undefined, [ 1, <1 empty item> ] ]
push                   [ 1, <2 empty items>, 4, 5 ]
keys()                 [ 0, 1, 2, 3 ]
entries()              [ [ 0, 1 ], [ 1, undefined ], [ 2, undefined ], [ 3, 4 ] ]
values()               [ 1, undefined, undefined, 4 ]
spread                 [ 1, undefined, undefined, 4 ]
Array.from             [ 1, undefined, undefined, 4 ]
for-of                 [ 1, undefined, undefined, 4 ]
for-in                 [ '0', '3' ]
Object.keys            [ '0', '3' ]
values                 [ 1, 4 ]
entries                [ [ '0', 1 ], [ '3', 4 ] ]
objspread              { '0': 1, '3': 4 }
assign                 { '0': 1, '3': 4 }
in                     false
gOPN                   [ '0', '3', 'length' ]
gOPD                   undefined
join                   '1,,,4'
JSON                   '[1,null,null,4]'
structuredClone        [ 1, <2 empty items>, 4 ]
destr default          'd'
destr rest             [ undefined, undefined, 4 ]
apply                  [ 1, undefined, undefined, 4 ]
deepStrict hole/undef  'AssertionError: Expected values to be strictly deep-equal:'
deepEqual hole/undef   'AssertionError: Expected values to be loosely deep-equal:'
isDeep                 true
length grow            [ 1, <2 empty items> ]
length shrink          [ 1, <1 empty item> ]
delete                 [ 1, <1 empty item> ]
freeze hole write      'TypeError: Cannot add property 1, object is not extensible'
seal write present     [ 9, <2 empty items>, 4 ]
defineProperty past    [ <2 empty items>, 1 ]
proto index            [ 'P', true ]
far                    [ 4294967295, [ '4294967294' ] ]
past 2^32-2            [ 0, [ '4294967295' ] ]
Array(3)               [ <3 empty items> ]
from{length}           [ undefined, undefined ]
"'[1,null,null,4] [ 1, <2 empty items>, 4, [length]: 4 ]'"
100 gap                [ <150 empty items>, 1 ]
gaps count to 100      'tem>, 98,             <1 empty item>,\n  ... 149 more items\n]'
map keeps              [ 2, <2 empty items>, 8 ]
concat spread          [ 0, 1, <2 empty items>, 4, 1, <2 empty items>, 4 ]
sort cmp               [ 1, 3, undefined, <1 empty item> ]
```
Easy to get wrong: `find*` visit holes and `forEach`/`map`/`filter`/`some`/`every`/`reduce*`/`flatMap` do
not; `reduce` seeds from the first *present* element; `slice`, `splice`, `concat`, `reverse`, `copyWithin`
and `shift` keep holes, `toSorted`, `toReversed`, `with`, `toSpliced`, spread and `Array.from` fill them;
deep equality tells a hole from `undefined`, loosely too; `pop` of a hole returns `undefined` and shortens.
`structuredClone` keeps holes. A `JSON.parse` reviver can make one in Node; revivers are a compile refusal here
(lower-builtins.ts 3946, READ), and stay one.

### 3.2 Order and shrinking

Walks read the length once and test presence at each step, as ECMA-262 says. The audit lists where today's
code already differs without holes (find after a shrink, join's stale reads, spread's captured length,
concat's `isConcatSpreadable`); it misses JSON, whose loop also captures the length. All but concat's are
on lines H1 rewrites, and are fixed there with Node rows.

### 3.3 Far writes

Today, JS, both lanes, RUN: index 1,000,000 and 16,777,217 work; 2,147,483,639 traps with "requested new
array is too large" (S016's uncatchable band); 4,294,967,294 stops by name. TypeScript fences 1,000,000 (RUN); the others are UNTESTED there.
A slot is 4 bytes under V8 with pointer compression and 8 on wasm-native (wasm2c.ts 684), READ.
**Decided in H2: dense up to 2^26 elements, a named fence above it (S152, S122), replacing the trap.**
S119's 2^24 limit for `new Array(n)` was not reused: 16,777,217 ran before H2 and would have become a refusal.

H2 measured it on nico-top (RUN, 3 runs each, the medians): `const a: any = JSON.parse("[1]"); a[n - 1] = 1;`
then `a.length`, `a.indexOf(2)` (a walk over every hole) and `5 in a`; all three lanes print the same.
`/usr/bin/time` wall time and peak RSS of the whole process:

| n | wasm (V8 host) | wasm-native | Node v24 |
|---|---|---|---|
| 2^24 | 0.85 s, 240 MB | 0.09 s, 3 MB | 0.49 s, 64 MB |
| 2^25 | 1.05 s, 371 MB | 0.17 s, 3 MB | 0.84 s, 64 MB |
| 2^26 | 1.47 s, 632 MB | 0.35 s, 3 MB | 1.68 s, 64 MB |

The wasm lane's RSS grows about 8 bytes per slot (130 MB per 2^24 slots) over its host's ~110 MB start.
wasm-native's buffer is zero pages the walk only reads, so it is never resident: a program that fills the
slots pays 8 bytes each there (512 MB at 2^26). Node keeps a sparse (dictionary) array. At 2^26 both lanes
stay within Node's time; 2^27 would put the wasm lane past 1 GB, so 2^26 stays. Programs between 2^26 and
2,147,483,639 that ran (or trapped) before H2 now stop by name.

### 3.4 Other cases

- **Inherited elements** (`Array.prototype[1] = 'P'`): Node answers `'P'` and `true`. Needs writes to
  `Array.prototype` to stay refused; that they are is UNTESTED, so H0 gets a row, and a fence if not.
- **Frozen, sealed, non-extensible arrays:** `Object.freeze` of a dynamic array is a named refusal (RUN), so
  a hole write never meets one. Tagged templates' frozen arrays keep their write guard (READ).
- **Aliases:** one vector, so every alias sees one hole. `any[]` and `unknown[]` share it by reference. READ.
- **Printing:** `<N empty items>`, a run counting as one of the 100 shown entries, `<1 empty item>` singular.
- **Array elisions and `new Array(n)`** into `any[]`/`unknown[]` were build refusals in TS (RUN); **done in
  H3**: they make real holes, in TS and in untyped JavaScript, and `Array.from({ length })` makes `undefined`s.
  Found in H3: a JavaScript literal whose elements have a static type (`[1, , "x"]` is `(number | string)[]`)
  is a TYPED array, so its elision is a typed hole and keeps S119's fence; it was never a dynamic array.
  Making it one is typed-array work (the later unit), not H3's. Building the literal and its own binding as
  a dynamic array was tried in H3 and breaks the consumers tsc types from the literal: an element read
  `a[i]` refuses (SC1090), `a[5] = 1` on a `var` hits an internal error, and `const b = a` / `return a`
  stop at the typed slot (SC1100).

## 4. Crossings

| crossing | rule |
|---|---|
| dynamic to typed, checked copy | a hole reads as `undefined`, then the element check; stored as the typed `undefined` it raises S119's flag, since the typed array cannot hold the hole |
| typed to dynamic, copy | the element's `undefined` may have been a hole; see decision 3 |
| typed shared as a view (S110, S125) | unchanged: a gap write or `length` growth through a view stays its own named error |
| `any[]` | the same vector, nothing to convert; its helpers already write null for a gap under `undefSlots` (READ). Once null means hole, those that mean `undefined` (the static sort's write-back, emitter.ts 41677 and 41847; `Array.from({length})`'s `arrayNewLen`) would turn values into holes silently, so H1 fixes them before any reader changes |
| JSON | stringify writes `null`; parse makes no holes (revivers are refused) |
| structuredClone | holes kept |
| library host boundary | lists cross as typed values (READ, wasm-library-mode.md), so no dynamic vector crosses: an `unknown[]` parameter and an `any[]` result holding a hole both refuse at build with SC4003 (RUN, H2: `tests/library-wasm/p2-refuse-dyn-array-param`, `-result`) |
| spawn/TLS/dgram option lists | read through `arrGet` |

## 5. Register changes

- **S016:** the padded-slot paragraph, the `map` paragraph, the GH #86 and #204 amendments and U1a's and
  U1b's padding amendments are retired for TS and JS. Non-index keys and the bands above the cap stay.
- **S110 (f):** past-end writes and `length` growth are retired for dynamic arrays, and stay for views.
  The `delete` refusal goes; `keys`/`values`/`entries`/`toSpliced`/`copyWithin` on an island array stay refused.
- **S081-12** (growing `arguments.length`) changes with S110 (f): re-run against Node before rewording.
- **Hole text elsewhere** that becomes false or needs rescoping: S043 ("Padded slots are present", line 4378),
  the `map` padding near 1957, S151 (e) deep equality (13143), S119 (c) sort, S115's views (9683).
- **S016's silent `Object.assign` onto an array** is a separate silent divergence that index keys make worse
  (`Object.assign([], { 3: 1 })`): H2 writes index keys through, and a non-index key stops by name.
- **S119 (b):** dynamic writes stop setting the module's "a hole was made" flag, so a program with only
  dynamic holes no longer fences on an explicit `undefined`. Typed arrays keep the flag and the fences.
  The dynamic readers of the flag (hasOwn, dyn.ts 9598; printing, inspect.ts 4489) **stay**, now for typed holes
  copied in: a program that made a typed hole still fences on any dynamic array holding `undefined`. With a yes to
  decision 3 the silent observers join them; with a no those two stay and the rest keep today's answers.
- **S024:** the shrinking-comparator exception stays, for typed arrays only.

Typed-array holes are a later unit. `number[]` is a vector of f64 whose one reserved value is already
`undefined`, and `boolean[]`, unions and records each need their own second mark, so there is no null slot
to use and the hot numeric path would pay. Nothing here blocks it.

## 6. Units

Each lands as one commit, reviewed once, gated as usual (lint, tsc, packages, census) plus the wasm-native
rows. Sizes are estimates from the audit.

| unit | what | size | done when |
|---|---|---|---|
| **H0** | settle the 5 undecided rows; `dyn-array.ts` with the four accessors; every site moved; bypasses closed; check mode | about 150 sites, large | corpus unchanged and module bytes identical on both lanes (check mode off) |
| **H1** | readers: first the producers that write null for `undefined` (static sort and its classifier, `arrayNewLen`) and `apply`'s copy; then every G, H and C row handles null; then vacated slots clear. No writer makes a hole yet. Observable: the §3.2, `apply` and sort fixes, each with Node rows | about 80 rows, large | the matrix below, with holes made by a test-only hook; hand-breaking each row's check fails a cell |
| **H2** | writers: past-end write, `length` growth, `delete`, `map`'s shrink, `Object.assign` onto an array; far-write limit; flag split; register | about 10 sites, medium | **2739 green on both lanes**; the matrix without the hook; U1-PAD-01, GH204-09, S016's row rewritten as Node rows |
| **H3** | elisions, `new Array(n)`, `Array.from({length})` into `any[]`/`unknown[]`, and in JavaScript, where `new Array(3)` (SC2020) and a mixed `[1, , "x"]` (SC1090) stop at run time (RUN) | medium, frontend | rows against Node |

The **matrix** is every way of making a hole times every observer of §3.1, generated, each cell against
Node at test time on both lanes. An operation that stays refused (`keys()`, `values()`, `entries()`, `toSpliced`,
`copyWithin`, `freeze`, `defineProperty` on an array) is an explicit fence cell naming its text. Changing H1's null checks one at a time must fail at least one cell; that
run is the proof that the matrix covers them.

14 existing test files match `holesMade|may hold holes|maybe-hole|may be a hole|holes? Node leaves` (READ); those on dynamic arrays change with H2 or H3. dyn.ts (17,411 lines) and
emitter.ts (63,092) are far past 700 lines; H0 moves the array code of dyn.ts out, decision 4.

**Conflicts.** PR 289 touches one backend/wasm file, `statemachine.ts`, which H0 touches at line 2235: land
289 first. P3 (`pw/p3-171`) changes emitter.ts, unions.ts, lowerer.ts, lower-exprs.ts and lower-calls.ts: H0
moves emitter sites, so land P3 first too. Neither is needed by this work. READ (branch file lists).

## 7. Decisions for Joe

1. **Build real holes (H0 to H3)?** *Recommended: yes.* Programs that leave gaps run as in Node, and the
   silent wrong answers in JavaScript go away. It is the biggest change to the array runtime since U8. The
   alternative is padding TypeScript as JavaScript is padded: 2739 turns green and gaps answer wrongly.
2. **Far writes.** `a[50_000_000] = 1` would allocate the whole gap, and past a limit (about 67 million)
   the program stops with a clear message, where Node carries on. Memory is about 256 MB at that limit, 512 MB in native builds, and a program that
   writes past it and works today would stop. *Recommended: yes*, with the limit fixed after measuring. The alternative is a sparse
   array mode as in V8, a second representation in every reader, for programs nobody has reported.
3. **Arrays of numbers that had gaps, handed to untyped code.** Today `Object.keys` on one silently lists
   the gaps (RUN, both lanes: `0,1,2,3`, Node `0,3`). *Recommended: stop by name there* when the program made a
   typed gap and the array holds `undefined`. Some programs that print a wrong answer today would stop, and so would a correct one that holds a real
   `undefined` in any dynamic array once a typed gap was made anywhere.
4. **Split the array code out of dyn.ts in H0?** *Recommended: yes*, the array methods only, as a move-only
   commit first. Splitting the whole file is its own project. Without it, H0 grows a 17,000-line file.

## 8. Not established

The audit's 5 undecided rows were settled in H0 (audit §11); that no null reaches dyn code today through `any[]` (two routes refuse at
build and the sort route matches Node, RUN; the rest were not tried); the cost
of H1's skip logic and of `apply`'s copy; writes to
`Array.prototype`; that check mode catches every escape. Typed-array kinds (`Uint8Array` and so on) have no holes in JS.

Evidence (programs, logs, throwaway patch): master session's notes folder, `gh260-evidence/`; raw oracle in §3.1.
