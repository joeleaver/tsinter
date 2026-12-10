# Audit of dyn-vector element reads and copies: what a null slot does today

Source reading only; nothing was built or run. Paths are relative to packages/compiler/src/backend/wasm unless noted; FE = packages/compiler/src/frontend/lowering.

Key facts
- A null `$dyn` result is the dyn calling convention's "exception pending" marker. "wrong/pending" below means the null is returned as a result and callers unwind with no exception set.
- "arg" = read of a call's argument vector. Class I holds for those only because callers build the vector from values. `apply` (dyn.ts:15020 area) breaks that: it passes the user array's own payload as the argument vector, uncopied. Rows marked I* are reachable with a user vector through apply.
- With viewsLive, `arrPayload` of a view is a fresh snapshot (viewArrSnap, dense).
- `array<jsval>` (any[]) is VecInfo key "vec(dyn)", same struct and buffer types as the dyn payload ("dyn"), separate helper family, crossing BY REFERENCE in both directions. Rows marked [vd] act on it.
- With undefSlots, the [vd] helpers already use ref.null to mean undefined.

Columns: site | what | class | a null slot today

## 1. dyn.ts, outside invokeRaw

| site | what | class | null today |
|---|---|---|---|
| 819 | arrAt itself | - | returns null |
| 1435 | forOfAt (for-of step) | G | wrong/pending |
| 1534, 1538, 1545 | builtinMapDeepEq over builtinMapEntries | I (fresh pairs) | n/a |
| 3399 | callFn placeholder arg0 | I* | trap |
| 3682, 3731 | thisStack, raw arrayCopy / arrayGet (BYPASS) | I (internal stack of receivers; a receiver can be null only via apply/call aliasing) | trap (refAsNonNull) |
| 4104-4190 | view mirror / viewSetI walk | I (values being written) | n/a |
| 4252 | viewArrSnap | I (built from viewGetI; pending null aside) | n/a |
| 4303/4305/4315 | viewObjSnap keys (BYPASS of arrPayload) | I (viewKeys fresh) | n/a |
| 4547 | viewWriteBack: writes every slot to the typed array | C, preserve or delete in JS | trap in the typed accessor (S115 refuses holes now) |
| 4600 | viewSame | H/identity compare | trap (strictEq reads kind) |
| 4688 | viewWalk callback arg | I* | trap |
| 4857 | viewPush args | I* | trap later |
| 5045, 5048, 5051 | Object.assign entries pairs | I (pair value may be null from 10971) | wrong, stores null |
| 5135, 5293 | invokeB argAt, forEach callback | I* | trap |
| 6179, 6180 | deepEqDyn ARR elements | ? (Node strict deepEqual separates hole from undefined; loose does not) | trap |
| 6613 | toStr ARR (join) | G | trap |
| 7347 | toStrUser ARR (join) | G | trap |
| 7012, 7040 | joinEnter / joinLeave stack | I | n/a |
| 8489 | keyGetRaw index | G | wrong/pending |
| 9591 | hasOwn | H, N | fine (false) |
| 10315 | ownSymbols | I (objWalk keys) | n/a |
| 10971 | objWalk ARR arm: keys, values, entries, for-in source, JSON/inspect pair source | H | wrong: keys lists the index; values/entries push null (later trap) |
| 11281 | assignRaw key list | I | n/a |
| 11419, 11426, 11433 | assignRaw entries pairs | I (value may be null from 10971; spec: skip the hole) | wrong, stores null |
| 11747 | emitIterSteps (array destructuring, iterN/drain) | C, fills undefined | wrong, null propagates; captured N where JS re-reads length |
| 12022 | spreadPush | C, fills undefined; N | fine; captured N |
| 12204 | assignAll args | I* | trap |
| 12739 | fromError keys | I | n/a |
| 13379, 13383, 13387 | definePropsRaw pairs | I (value may be null from 10971) | trap |
| 13655 | flatInto | H, N | fine |
| 13830, 13935 | cbGate, idxArg | I* | trap |
| 14213-14256 | sortClass / sortCmp / sortInstance | H, N | fine (holes last, written as null) |
| 8965-9000 | islandSetIdxRaw | writer | n/a |

## 2. dyn.ts invokeRaw, per method (about 14310-16600)

| site | method | class | null today |
|---|---|---|---|
| 14342 | argAt | I* | trap |
| 14417 | arg read | I* | trap |
| ~15020 | Function.apply: M's payload passed as args, no copy | G (CreateListFromArrayLike fills undefined) | null reaches every arg read: trap or wrong. Aliasing itself differs from JS |
| 15031 | Function.call / bind tail | I* | copies null onward |
| 15063 | elemAt helper | - | per method below |
| 15077 | push args | I* | copies null in |
| 15100/15105 | pop / shift result | G | wrong/pending |
| 15127 | shift slide | C, preserve | fine |
| 15153 | unshift args gather | I* | copies null in |
| 15176 | unshift slide | C, preserve | fine |
| 15190 | unshift arg write | I* | copies null in |
| 15239 | slice | C, preserve | fine |
| 15246 | flat (flatInto) | H, N | fine |
| 15355 | at | G | wrong/pending |
| 15444 | lastIndexOf | H | trap (strictEq) |
| 15476 | indexOf arm (loop shared with includes) | H | trap (strictEq) |
| 15476 | includes arm (svZero) | G | trap |
| 15513 | join separator arg | I* | trap |
| 15551 | join elements | G | trap; no live-length re-read |
| 15595 | concat, this elements | C, preserve | fine |
| 15604 | concat, args | I* | trap |
| 15623 | concat, spread argument | C, preserve | fine |
| 15658/15664 | reverse | C, preserve | fine (swaps null; JS deletes) |
| - | sort (sortArr) | H, N | fine |
| 15751 | callback arg | I* | trap |
| 15882 | forEach / some / every | H | null given to callback: trap or wrong |
| 15882 | map | H (output hole kept) | same; output prefilled with undefined |
| 15882 | filter | H | same |
| 15882 | flatMap outer | H | same |
| 15829 | flatMap inner result array | H | wrong, pushes null |
| 15882 | find / findIndex | G | null given to callback; find returns null = pending. Live-length guard skips indices that JS visits with undefined |
| 15921, 16017 | reduce, findLast callback arg | I* | trap |
| 15945 | reduce / reduceRight seed | H | takes slot 0 / last unconditionally; null becomes the accumulator (JS: first PRESENT; none = TypeError) |
| 15976 | reduce / reduceRight step | H | null given to callback |
| 16035 | findLast / findLastIndex | G | null given to callback; findLast returns pending |
| 16090 | toReversed | C, fills undefined | wrong, keeps null |
| - | toSorted (toSortedArr / vecToSorted) | C, fills undefined; N | fine |
| 16195 | with | C, fills undefined | wrong, keeps null |
| 16275 | splice removed run | C, preserve | fine |
| 16289 | splice tail gather | C, preserve | fine |
| 16302 | splice inserted args | I* | copies null in |
| 16312 | splice tail write-back | C, preserve | fine |
| 16319 | fill | writer (Set), no read | fine |
| - | copyWithin, keys, values, entries, toSpliced, toLocaleString | fenced | n/a |
| 16527, 16532, 16543, 16561 | string method args | I* | trap |

## 3. sort.ts / arrays.ts (generic helpers)

"dyn" key instantiates newLen, pushOne, get, sort; the rest below matter only for [vd].

| site | helper | class | null today |
|---|---|---|---|
| sort.ts:92-225 | vecSort (BYPASS: BUF, arrayCopy 158/171) | H, N for "dyn" | fine; [vd] callers: see emitter 41640 |
| sort.ts:230-290 | vecToSorted (BYPASS) | C, fills undefined; N | fine |
| arrays.ts:160 | emitElemRead | G | trap; with undefSlots returns null |
| arrays.ts:190-212 | hasUndef [vd] | ? | tests null only, misses the DK.UNDEF box |
| arrays.ts:263, ~300 | getOrUndef(I32) [vd] | G | returns null (also for out-of-range) |
| arrays.ts:433 | get ("dyn" and [vd]) | G | as emitElemRead |
| arrays.ts:784-861 | pushSpread (arrayCopy 844/861) [vd] | C, fills undefined in JS | keeps null |
| arrays.ts:978 | search [vd] | H / G | no trap; ref identity, null != undefined box |
| arrays.ts:1058 | join [vd] | G | not followed for this element type |
| arrays.ts:1353 | slice (arrayCopy 1392) [vd] | C, preserve | fine |
| arrays.ts:1405 | splice (1468/1483) [vd] | C, preserve | fine |
| arrays.ts:1502 | toReversed [vd] | C, fills undefined | keeps null |
| arrays.ts:1566 | toSpliced (1643/1651/1667) [vd] | C, fills undefined | keeps null |
| arrays.ts:1687 | with (1760) [vd] | C, fills undefined | keeps null |
| arrays.ts:381, 712 | buffer growth copies | C, preserve | fine |

## 4. emitter.ts

| site | what | class | null today |
|---|---|---|---|
| 4267, 4274, 4314, 4455, 4487, 4589 | omThunk / codegenThunk args | I* | trap |
| 6802 | structuredClone transfer list | G, N | fine |
| 7060, 7066 | scClone memo | I | n/a |
| 7134, 7139 | scClone map entries | I | n/a |
| 7293 | scClone ARR | C, preserve; N | fine |
| 11327, 11371 | dynDoneThunk vecs.get (BYPASS) | I* | trap, or null with undefSlots |
| 15718, 15897, 18426, 55928 | stream / net / http / other args | I* | trap |
| 17700 | httpDynToHv header-value array | G | trap |
| 17810 | writeHead flat array | G | trap |
| 19493 | dynFrom generic array copy (BYPASS, typed source) | G | a typed null reaches the inner dynFrom |
| 20148 | jsonWriteHelper static array [vd] (BYPASS) | G | trap |
| 20312, 20463 | dynMatch tuple / array | G | trap |
| 20584, 20837 | dynFits tuple / array | G | trap |
| 21074, 21415 | dynCheck tuple / array | G | trap; dyn/jsval element: null passes through |
| 21729, 21799 | dyn thunk params / rest pack | I* | trap / copies null |
| 23572-23620 | forOf over [vd] (BYPASS; also statemachine.ts:2235) | G | trap, or null flows on |
| 25611, 25629 | arrayGet [vd] (BYPASS) | G | null / trap |
| 27692 | dyn index read from an array local | ? (probably I, an iterN result) | null would be pending |
| 29934, 30997, 31309, 31660 | host-parsed arrays | I | n/a |
| 37179 | arrHasUndef [vd] | ? | see hasUndef |
| 39893 | process.emitWarning args | I (null = absent by design) | n/a |
| 41385-41640 | emitArrIntrinsic: indexOf/includes/join/slice/splice [vd] | as arrays.ts | as arrays.ts |
| 41500-41558 | pop [vd] (BYPASS) | G | null (also for an empty array) |
| 41575-41617 | shift [vd] (BYPASS, arrayCopy 41604) | G + C preserve | null result; slide fine |
| 41640-41706 | sort/toSorted [vd] (BYPASS) | H | same marker for undefined and hole: writes ref.null for undefined |
| 41847 | dyn element class function | ? | null classed 1 (undefined); dyn.ts sortClass says 2 (hole) |
| 42605, 43133, 43146 | convThunk, fnEval args | I* | trap |
| 43305, 43487 | fnEval rest / array destructuring (iter results) | I (inherits 11747) | propagates |
| 43430 | keys | I | n/a |
| 54177, 54477 | promiseAll values | I (null until settled, exposed only then) | n/a |
| 54386 | promiseAll reads spreadPush output | I (filled) | n/a |

## 5. Other modules

| site | what | class | null today |
|---|---|---|---|
| objmodel 1943, 1964 | defineProperties keys | I | n/a |
| objmodel 1967 | defineProperties descriptors, DS | I (filled from non-null keyGet) | n/a |
| objmodel 2124 | ownDesc ARR index | H | wrong: descriptor with a null value |
| objmodel 2395 | ownNames fn props | I | n/a |
| objmodel 2401-2406 | ownNames ARR arm (objWalk keys) | H through 10971 | wrong: lists the index |
| objmodel 2472 | getOwnPropertyDescriptors names | I | n/a |
| objmodel 2995 | keys | I | n/a |
| objmodel 3755 | concatArgs | I* | copies null |
| objmodel 3794 | boundThunk bound args | I (copied by bind; may hold a null via apply) | copies null |
| objmodel 3799 | boundThunk call args | I* | copies null |
| ic-call.ts:292 | passes an arg vector | I | n/a |
| inspect 3414-3421, 3488-3495, 4345-4354, 4850-4860, 4909-4935, 5529-5539 | objWalk ENTRIES pairs (18 reads) | I (value null only via 10971) | trap if so |
| inspect 4487 | ARR elements (S119 fence at 4489) | H ("<n empty items>", one output slot per run) | trap (reads kind) |
| inspect 4536 | first dropped element (value[100]) | G | trap |
| inspect 4565 | showHidden slot (value[101]) | G | trap |
| inspect 5836 | cfValue ARR elements (assert message) | H | trap in cfValue |
| json 5202 | stringify ARR elements | G ("null") | trap |
| json 5486-5556 (7 reads) | stringify OBJ pairs | I | n/a |
| dc 394, 2122, 2272 | argAt / runStores / bind args | I* | trap / copies null |
| dc 1315, 2403 | store/transform buffers of the dyn buffer type (BYPASS) | I (internal frames) | n/a |
| querystring 480, 483, 486 | objWalk pairs | I | n/a |
| querystring 493 | value array element | G | trap (reads kind) |
| loop-num 442 (emitNumIndex) | number-index read | G, N | fine: null maps to undefined |
| loop-num 334 | length only | - | fine |
| fetch 727, 731, 732 | headers init, objWalk pairs | I (from an OBJ) | n/a |
| fetch 1389 | argFn | I* | returns null |
| err-own 328 | JSON pair key | I | n/a |
| tpl-frozen 175 | keys | I | n/a |
| tpl-frozen 64 | length only | - | n/a |
| tls 854, 872, 900, 962, 2115 | ca / cert / key / crl / pem user arrays (raw aget, BYPASS, no arrPayload: a view is refCast directly) | G | trap (reads kind) |
| dgram 1154 | send buffer list (raw aget, BYPASS, no arrPayload) | G | trap |
| stream 4302-4304 | pipe ondata args[0] (BYPASS) | I (emit payload built from values; I* if a user calls emit through apply) | trap |
| typedarrays 892, 5643, 5732 | source arrays (Buffer.concat etc., typed vec) | not established as dyn | typed |
| emitter 5162/5208/36187, strings.ts | string vectors | not dyn | n/a |
| inline-hof.ts | IR inlining; reads are the helper's arrayGet | inherits arrayGet [vd] | as 25611 |
| ic-*.ts, proto-ic.ts, symbols.ts, events.ts | read object-entry / listener arrays | not dyn vectors | n/a |

## 6. Disagreements with ECMA-262 independent of holes

- find / findIndex (15882): stops calling the callback past a shrink; JS calls it with undefined to the captured length.
- join, toStr (6613, 7347, 15551): captured N, no live re-read; if a conversion shrinks the array, stale slots past LEN are read. toString ignores an own `join`.
- pop, shift, splice, `length=`: vacated slots are not cleared, so those stale reads return old values.
- spread / iteration (11747, 12022): captured N; the array iterator re-reads length each step.
- apply: argument vector aliases the array.
- concat: no Symbol.isConcatSpreadable.
- map after a shrink leaves undefined where JS leaves a hole (S016).
- viewWalk `map` pushes sequentially, so a skip compacts the output.
- reverse swaps null where JS deletes (same observable result).
- tls/dgram refCast an array VIEW's payload directly, without arrPayload (what DYN_REF holds for a view there was not confirmed).

## 7. Writers that can create a gap or change length

dyn runtime
- keySetRaw 9115-9200: index past the end pads with undefined, sets holesMade; `length=` shrink lowers LEN only (9197); growth fences.
- islandSetIdxRaw ~8985: past-the-end write fences (S110(f)).
- delete of an element: fence, objmodel 2599-2609.
- push, unshift, pop, shift, splice, fill, reverse, sort in invokeRaw (section 2); arrPush / arrSet / arrNewLen. map prefilled output (15790 area), filter, slice, concat, flat outputs.
- viewWriteBack 4547 (append then viewTrunc). viewPush 4857.
- loop-num emitNumIndex write: in-range arrSet only; else islandSetIdx.
- boxed builders: dynFrom 19330/19476, dynArrLit 32922, arrLit jsval 35577, templates 35024/36815, 42777, 54968, 55993, fs-ladders 364/431, events 638/644, stream 3094/4933/6088, emitter 15428/44798/45389. Dense. 

Static arrays, including [vd]
- `new Array(n)`: FE stdlib-members/array-length-fill.ts lowerNewArrayLength pushes slotUndef n times (ref.null for a jsval element) and raises the flag with an empty `holes` literal. Called from FE lower-classes.ts:5728 only if the type maps to an array.
- `a.length = n` on typed arrays: FE stdlib-members/array-length-fill.ts lowerArrayLengthWrite; growth pushes slotUndef, raises the flag; shrink is splice.
- Elisions `[1,,2]`: emitter 25450 (flag).
- Array.from({length:n}) with no mapper: FE lower-containers.ts:3410 -> arrayNewLen 25490 (null slots; only unions filled; no flag). With mapper: pushes.
- set past the end: arrays.ts setGrow/growGap 640-747 (fills null for dyn elements, sets flag).
- emitArrIntrinsic pop/shift/splice/toSpliced/sort; arrays.newLen 398; promiseAll newLen 54177/54477.

## 8. holesMade / holesMadeGlobal

Set: dyn.ts 9130-9136 (keySet pad); arrays.ts 743-745 (growGap); emitter 25450 (elision literal; also raised through it by new Array(n) and length growth).
Read: dyn.ts 9598-9603 (hasOwn fence); inspect.ts 4489-4494 (fence); emitter 37179 (arrHasUndef).
Plumbing: dyn.ts 466; inspect.ts 250; arrays.ts 75; emitter 12605, 12816, 37286, 42000, 42081-42086.
Not set by: Array.from({length}), map's prefilled output, viewWriteBack, arrays.newLen, pop on empty, [vd] sort.
The flag is module-global, not per array.

## 9. Crossings between dyn and typed arrays

By reference, array<jsval> <-> dyn payload: dynFrom 19461; dynCheck 21385; jsExit 36947-36975; jsExitArrFn/adoptAs 53730; jsBridgePromise any[] 56606.
Copying typed -> dyn: dynFrom tuple 19330, array 19476-19500; regex rows 36187; host arrays 29934/30997/31309/31660.
Copying dyn -> typed: dynMatch 20312/20463, dynFits 20584/20837, dynCheck 21074/21415, httpDynToHv 17700/17810, querystring 493, tls/dgram lists, typed-array construction from a dyn array (typedarrays.ts, not followed).
Views: viewArrSnap 4252, viewWriteBack 4547, viewSame 4600, viewSetI/viewGetI, loop-num view arms.
FE producers/consumers of array<jsval>: lower-builtins.ts 7914, 7967; lower-exprs.ts 3671; lower-containers.ts 291, 535, 1195, 2621; lower-stmts.ts 3318, 3941, 3964; lowerer.ts 5331, 5682, 5789, 8055; lower-calls.ts 8050; lower-classes.ts 5948; lower-island.ts 66; types.ts 1401.

## 10. Not determined

- deepEqDyn's exact need per Node API. emitter 27692's caller.
- Whether each [vd] route is reachable for any[] in practice. **Settled in H1: unreachable from TS today.** By the source, nulls in any[] come from: new Array(n), length growth, gap write, sort, pop-on-empty result. The evidence:
  - An `any[]` or `unknown[]` local, field, parameter or return is a dyn value, not a static array<jsval>: mapType absorbs a jsval element into JSVAL (types.ts ~1363, Unit H, board #259). Sort, pop and toSpliced on such locals go to `%w.dyn.invoke:*`.
  - H1 instrumented `VecBuilder.info` to log every vector key containing dyn or jsval, then compiled all 1169 corpus entries (1138 compiled, 31 refused) and 27 route probes with the wasm backend. No corpus program logged `vec(dyn)`. Only three probes did, and all were the RESULT of `.map`/`.flatMap` with an any-returning callback over a typed array: map-to-any, flatMap-any and split-map-any. The routes that found nothing: class fields, params and returns, rest parameters, tuples, generics, `Array<any>`, `Array.isArray` narrowing, nested arrays, concat, destructuring rest and the JSON cast.
  - Every use of such a result is refused at compile time with SC1090 ("'any[]' values crossing into dynamically-executed ('any'-typed) code", lib-boundary.ts ~237). That covers printing it, binding it, and chaining any call on it: indexOf, includes, lastIndexOf, join, `[i]`, at, pop (including on an empty source), sort with and without a comparator, toSorted, toReversed, with, fill, slice, `.length`, and spread. H1 tried 22 probe programs (map callbacks that shrink the source, undefined-returning callbacks, flatMap with undefined), and all were refused.
  - So the mutation proof could not kill M02 (vec get maps a hole), M03 (vec fill copy maps holes), M18/M19 (the emitter's static sort classifier and hole write-back), M20 (static sort for jsval, also SC2011), M21 (arrayNewLen) or M22 (any[] empty pop). In each case the patched code never runs in a program that compiles. The code stays: it is the correct semantics for the static path once SC1090 is lifted for array<jsval>. Whoever lifts SC1090 for array<jsval> must add matrix rows that kill these mutants.
- Whether `thisStack` can be pushed a null in practice (needs an apply-aliased null).
- dynCheck element behaviour for inner dyn/jsval beyond the identity.
- arrays.ts join / search instantiation for [vd]; typed-array sources.

## 11. The five `?` rows, settled in H0

H0 gave every site an accessor (dyn-array.ts: arrGet G, arrHas H, arrMove C, arrOwn I with a reason). The five rows above marked `?` were settled as follows; line numbers are the audit's.

- dyn.ts 6179, 6180, deepEqDyn ARR elements: **H, arrHas.** Node's strict AND loose `deepEqual` both tell `[,1]` from `[undefined,1]` (design §3.1's oracle; the loose note in the row is wrong), so the walk needs the slot itself, presence first. H1 compares presence before values.
- arrays.ts:190-212, hasUndef [vd]: **H, the "has" read** (`emitVecRead(..., "has")`). It asks whether a slot holds undefined OR is a hole, so it must see the null slot, not a mapped value. Missing the DK.UNDEF box stays a separate gap (§6), not a holes question.
- emitter 27692, the `dyn.arrAt` IR read (producers FE lower-containers, lower-inspect, lower-stmts' Map/iterator-pack walks): **G, arrGet.** The element becomes a local's value. Most producers are iterator packs (I, no hole), but one route reads a user array, and arrGet is exact for both: on a vector with no hole it is the raw read. The IR name stays `dyn.arrAt` (shared with the LLVM backend).
- emitter 37179, arrHasUndef [vd]: **H**, through hasUndef above (one helper, one decision).
- emitter 41847, the [vd] sort classify function: **H.** It receives the work buffer's slot as the sort driver moved it (class C), so it sees the hole. H1 classes a null as 2 (hole) for `vec(dyn)`, as dyn-arr-sort.ts sortClass already does, so `any[]` and dynamic sorts agree.

Found in H0's review, classed in the H0 follow-up commit:

- maps.ts `addAll` (`new Set(seed)`, emitter's Set-with-seed lowering): **G.** A seed `any[]`'s slot becomes a Set key, so a hole must read as `undefined` (`new Set([, 1])` holds `undefined`). The read is the caller's `emitVecRead(..., "get")`, so it moves with arrays.ts's other "get" reads in H1.
- dc.ts's own `(ref null $dyn)` lists (a channel's subscribers, a store's transforms, an async frame's values) and box-intern.ts's number-box table: **I.** They share the dyn buffer's wasm type but are never a dyn array's payload; the access scan lists them by name and count (wasm-dyn-array-access.test.ts `ALLOWED`).
- tls.ts / dgram.ts (`dynArrX`): the ARR payload is read by a direct cast, as before H0. With live views on, a VIEW passed as a tls `ca`/`cert`/`key`/`crl` array or a dgram buffer list fails that cast (a trap, not a named refusal), before and after H0. The fix, unboxing through `arrPayload` (a view's snapshot, read once, not per element), is a behaviour change outside H0's no-change contract; it is left for a unit of its own.
