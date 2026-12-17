# Narrowed variables whose value may have changed

Status: **design, waiting for Joe.** Nothing here is built. Measured on main `b1d36816`, wasm-native,
against Node 24.18.1. Paths are under `packages/compiler/src`.

## 1. Summary

TypeScript keeps a narrowing across things that can replace the value:

```ts
let h: B | null = new D();
if (h instanceof D) { clr(); console.log(h === null); }   // clr() sets h to null; tsc still says D
```

Node reads what the variable holds now. tsinter trusts the type. Sometimes it is right anyway (the value
happens to fit), sometimes it stops, traps, or answers wrongly. P3 unit 1 (`45290f21`) checked every narrowed
read and kept a list of uses exempt from the check; two reviews found uses the list missed, because the
narrowed type also reaches **inference, slots and folded tests**, which no list of uses covers.

Recommendation: **find the reads that can be stale, and ask TypeScript again as if those reads were not
narrowed.**

1. A conservative analysis marks the narrowed reads whose value may have been replaced since the narrowing.
   Every other read compiles to exactly today's bytes.
2. Marked reads are given their *declared* type by the checker itself, so the slots, literals, `||`,
   generics, inferred returns, re-tests and folds that follow are all computed from the declared type.
3. Where the code cannot compile that way (`h.a`, with `a` only on `D`), the read keeps its narrowing and
   gets an exact run-time check. TypeScript decides which uses those are; nobody keeps a list.

Simulated over 10,450 generated programs with main's own compiler, step 2 alone turned 2,441 of the 2,783
named stops and 498 of the 526 traps into Node's answer, and made **no** right answer wrong when the value was replaced. 125 right
programs did not compile that way: they are what step 3 and unit N4 are for. When the value was *not* replaced, 6 right
programs went wrong, all through #307, which must be fixed first (§2). In 1,190 real files only 26
reads of 105,500 would be marked.

## 2. Measured: main today

Generated programs: 31 kinds of variable × about 90 uses × four places: a local (captured), a module global,
`this.s`, and a local narrowed by assignment. The writer between the narrowing and the use is a call.

| right | wrong, silently | named stop | trap / SC9001 | refused | crash | tsc rejects |
|---|---|---|---|---|---|---|
| 3,563 | **484** | 2,783 | 526 | 2,935 | 36 | 123 |

Most refusals have nothing to do with staleness (`instanceof` on a declared union, class-class unions until
P3, printing a class that has subclasses). Of the 484 wrong, 322 are a separate bug, #300 (`instanceof` on
`unknown`), which the `unk/any cls` column shows. The rest are this document's subject, plus #304 and #307.

By kind and use: `r` right, **w** wrong, `s` named stop, `t` trap, `x` refused, `c` compiler crash.
*sub* = `B` narrowed to subclass `D`, replaced by a class of the same layout, or another; *X|null* = class,
number, string, array, record; *C|scalar* = class with number, string, array, function; *rec* = record union.

| use | sub same | sub other | sub\|null | X\|null | X\|undef | num\|str | C\|scalar | arr arms | rec same | rec other | lit/bool/enum | unk/any cls | unk/any num |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| inherited/shared member, write, ++ | 11r 5x | 22t 10x | 28x 4c | 45s 11x | 11r 5x | 4s | 28x 4c | 5s | 11r 4**w** 1x | 15s 1x | 4r | 24r 2x 6c | 2r 6**w** |
| own member | 4**w** | 8t | 6x 2c | 12s | 4r | 4s | 12x 4c | 5s | 4**w** | 4s | 8r | 6r 2c | 6r 2**w** |
| method, getter | 8**w** | 16t | 12x 4c | 20s | 8r | 4s | 12x 4c | 1s | - | - | 4r | 14r 2c | 2r 6**w** |
| operators | - | - | - | 16s | 8r | 12s | - | - | - | - | 4r | - | 16r |
| re-test | 20r | 40t | 40x | 60**w** 48s | 32r | 20s | 48x | 25s | 20r | 20s | 55r | 36**w** 4c | 40r |
| === null/undefined | 8r | 16t | 4r 12x | 48s | 16r | 8s | 8r 24x | 10s | 8r | 8s | 32r | 16r | 16r |
| typeof, if, !, &&, or, ??, ?: | 28r 12x | 56t 24x | 14r 66x | 220s 20x | 72r 8x | 36s 4x | 28r 132x | 50s | 36r 4x | 36s 4x | 140r 20x | 80r | 80r |
| === value, indexOf | 4r 4x | 8t 8x | 2r 14x | 32s 24x | 12r 8x | 8s 4x | 4r 28x | 5s 5x | 4r 4x | 4s 4x | 48r | 16r | 24r |
| print, JSON, keys, spread, rest, in, destr | 4r 16**w** 31x | 40t 62x | 2r 100x | 163s 71x | 39r 31x | 19s | 2r 202x | 39s 5x | 11r 35**w** 5x | 46s 5x | 76r | 62r 16s 24x | 38r |
| copy, argument, return | 88r 8x | 24r 152t 16x | 27r 5s 160x | 72r 472s 24x | 176r 8x | 12r 80s 4x | 42r 16s 294x | 14r 100s 6x | 92r 4x | 12r 80s 4x | 344r 16x | 48r 136**w** 8x | 136r 48s 8x |
| into literal, ?:, or, generic | 87r 12x | 22r 152t 24x | 26r 2s 170x | 66r 528s | 198r | 11r 88s | 50r 1**w** 8s 337x | 14r 110s | 99r | 11r 88s | 396r | 16r 166**w** 16x | 106r 76s 16x |

What it says:

- **B1**: `!== null` re-tests are folded: wrong for every `X | null` (#292).
- **Same-layout values pass silently.** Overridden method, getter, own field, print, `Object.assign`, rest:
  wrong for same-layout subclasses. `in` with optional members, object spread, rest, keys, JSON, print:
  wrong for same-layout records (#301). A keyed read by a narrowed literal is folded (#302).
- **Another layout traps**, with no name (`illegal cast`): 526.
- **M1–M3 are where main is right and P3 stopped**: copies, arguments, returns, literals, `||`, `?:`,
  generics for *sub same*, *C|scalar*, *rec same* and *X|undef*, and the retests of them.
- For `X | null`, `num|str` and other-layout records main is already a stop for nearly every use, including
  ones that need nothing from the narrowing (`const c = h`). Those are programs Node runs.

**The writer does not matter.** 2,928 programs with the writer as an `await`, getter, setter, callback,
argument, loop back edge and `yield`: each gives the call's exact counts (109 right / 29 wrong / 108 stop /
27 trap). So do a parameter default and a `for…of` iterator. `new` is the same per program; a tagged template
and an implicit `toString` are refused today. A write in the *same function* through an alias (`o = this;
o.s = null`) needs no call at all and is equally wrong (#303).

**How common it is** (a prototype of §5.1 with symbol-keyed writers and a name-based call graph):

| code | files | reads | narrowed | after any call | may really be replaced |
|---|---|---|---|---|---|
| part of tsinter's compiler | 26 | 22,936 | 1,463 | 789 | 13 |
| corpus | 884 | 52,479 | 986 | 275 | 2 |
| braynard-racing | 88 | 14,228 | 70 | 26 | 3 |
| 3dimenshift-pw | 165 | 14,921 | 79 | 32 | 5 |
| playweft examples | 27 | 983 | 12 | 5 | 3 |
| **total** | 1,190 | 105,549 | 2,610 | 1,127 | **26**, in 15 files |

The prototype is not sound (it is not default-deny), so the real count will be higher; the order of magnitude
is the point. The third-to-last column is what P3 unit 1 would have checked.

Simulation of step 2 (the same programs, with the variable's narrowing removed before the use):

| main today | → right | → wrong | → stop | → trap | → refused | → tsc rejects |
|---|---|---|---|---|---|---|
| right 3,563 | 3,438 | 0 | 1 | 0 | 38 | 86 |
| stop 2,783 | 2,441 | 0 | 40 | 0 | 138 | 164 |
| trap 526 | 498 | 4 (#307) | 0 | 0 | 16 | 8 |
| wrong 484 | 110 | 327 (322 #300, 4 #307, 1 #304) | 0 | 0 | 32 | 15 |
| refused 2,935 | 307 | 0 | 0 | 0 | 2,400 | 228 |
| crash 36 | 5 | 0 | 0 | 0 | 4 still crash | 27 |

The one right → stop is `x!` on a value now `null`: in the overlay the stale read loses its `!` (§5.2).
`→ tsc rejects` is code that really needs the narrowing: it keeps it, and is checked (§5.3). Of the 86 that
are right today, 34 read a member through `unknown`/`any` narrowed to a class, 39 use an `undefined` value
where S119 already gives Node's result, and 13 an `unknown` narrowed to number, whose read is already
validated. `→ refused` is a gap in the lowering of the *declared* type (§6, N4).

**The natural case: the writer could replace the value and does not.** The same programs with a writer that
leaves the value alone (5,378; `this.s` and assigned locals). Main: 3,827 right, 0 wrong, 8 stops (printing a
class through `unknown`), 1,331 refused, 176 tsc rejects, 36 crashes. With every stale read retyped and *nothing* put back,
of the 3,827 right:

| → right | → tsc rejects | → refused | → wrong |
|---|---|---|---|
| 3,564 | 141 | 116 | **6**, all #307 (object rest of a base-typed class) |

So put-back is not a detail: those 257 (`s.length` and `for…of` on `X | string`, `h.method()` on `B | null`,
arithmetic on `number | null`, `Map`/`Set` of `unknown`, printing a base class) are ordinary code where the
value is still the old type. Put back, the check passes and they give main's answer. This was not run end to
end: it is N4's gate. The 6 are not caught by put-back at all, because nothing refuses: **#307 is a hard
prerequisite**. Retyping moves a value to a declared-type lowering, so a bug there becomes reachable.

## 3. Where main trusts the narrowing

**Reads.** `maybeNarrow` (`frontend/lowering/lower-exprs.ts:3595`): class to subclass `downcast` (:3646);
union to arm `unionNarrow` (:3659, :3682, :3694–3702); dynamic scalars `dynCheck` (:3606–3631, already
validated). Called for locals (:1957–1960), fields (~:3005), elements (~:9096, ~:9223). There are 68 sites in
that file and about 120 in some 20 files.

**What the check does.** `backend/wasm/emitter.ts:26138`, `unionNarrow`: `ref.test` on the arm's struct, so
same-layout arms pass; `undefined` passes (S119); anything else is the SC1100 stop (GH #126).
`emitter.ts:33406–33446`, `downcast`: a bare `ref.cast`: same layout passes, other layout traps. The exact
class-id test that `instanceof` uses is at :33679; union boxes already carry a tag (`backend/wasm/unions.ts`).

**Folded tests.** `lowerUnitComparison` (lower-exprs.ts:3718; constant ~:3745, `foldKeepingOperand`
:3785–3816, #292); `lowerLooseNullCompare` (~:3855–3890); union truthiness (:5645–5649); `typeof`
(:11908–11911, :12053); `instanceof` (:12541, :12590, :12713); `in` (:12837); the literal key of a keyed read
(`recordKeyTypeLiteralText`, ~:9273, #302). :3765 already carries one exception for a value that can change.

**Calls.** A method is devirtualized by the receiver's *static* class (`lower-calls.ts:10629–10642`), so a
stale `D` calls `D`'s method on a sibling of `D`.

**Slots and inference.** The large one. About 768 `typeOf(` calls in lowering (chokepoint `lowerer.ts:3945`)
ask the checker for the type of an *enclosing* expression: the slot of `const c = h`, the element type of
`[h]`, the type of `h || d`, the `T` of `id(h)`, an inferred return type. By then the narrowing is baked into
a type that no longer mentions `h`. `coerceToExpected` (about 15 files) then converts to that type.

This is why a check at the consumer cannot be completed by listing consumers: **the consumer's own type is
already wrong.** Every one of these goes through one facade, `frontend/ts7/checker.ts` (752 lines): all
`getTypeAtLocation` and symbol queries. Lowering does not read `symbol.declarations` around it.

## 4. Approaches

"Keeps" = every program main answers right stays right. "Fixes" = no silent wrong answer left.

| | keeps | fixes | what stops | run-time cost | inference, bytes | testable without a list |
|---|---|---|---|---|---|---|
| A. check every narrowed read, exempt uses listed (P3 unit 1) | no: M1–M3 | no: folds (B1) | ordinary code: `const c = h`, `[h]`, `h === null` | a test on all 2,610 reads, also in hot loops | wrong slots stay; bytes change everywhere | no |
| B. declared representation; convert at each use | only with every one of ~120 sites right | no: inference is still the checker's, folds need separate work | code needing the old type | a conversion per use, also where nothing changed | a second, hand-written inference; bytes change everywhere | no: sites are the list |
| C. split the statement per possible arm | yes | yes, for what it covers | nothing | a dispatch per statement | code size multiplies; a `const` inside has one slot per copy | partly |
| D. check at the write (write refuses to break a live narrowing) | no: stops at the write even if nothing later needs the old type | yes | the *write*, far from the cause: most natural code | every write pays, live narrowings registered at run time | none | yes |
| E. declared slots for everything (erase classes) | yes | yes | code needing the old type | a cast per member access on `this.x`, in every hot loop | bytes change everywhere | yes |
| F. refuse stale reads at compile time | no | yes | 100% of it, natural or not | none | none | yes |
| G. patch the type checker to drop narrowings at calls | yes, except uses needing it | yes | as H | none | fork of tsgo, carried for ever | yes |
| **H. analysis + ask the checker again + check the residual** | **yes** (§2, gated) | **yes** (gated) | only code that needs the old type, when the value did change | none on fresh reads; §5.5 | fresh: identical bytes | **yes** (§7) |

**Why not the single ideas.**

- *Declared representation alone (B, E).* Right in spirit: the variable is stored by its declared type and
  narrowing is only a view. But applied to every read it pays everywhere for what 26 reads in 105,500 need,
  and unless the checker is re-asked, `const c = h` still gets slot `D`. H is this idea, restricted to the
  reads that need it, and with the checker, not our code, doing the typing.
- *Invalidation alone.* Knowing that a read is stale says nothing about what to do. "Check" is A again, with
  the same breakage on fewer reads; "refuse" is F.
- *Checking at the re-read alone (A, or every re-read validated once after a writer).* It cannot be right for
  `h === null`, `typeof h`, `[h]`, `h || d`: these need no old type, so *any* stop there is a regression and
  *any* fold is a wrong answer.
- *Checking at the write (D).* Attractive for speed, but `state = next` inside a callback would stop in
  programs whose narrowed code never reads `state` again. Not knowing the future, it must over-stop.
- *C* is right for small unions and exists for dynamic objects (U2b). It remains a possible optimization of
  the residual; it cannot be the base because code size multiplies and types flow out of the statement.
- *G* gives the same typing as H without the rewriting trick. Rejected for the fork of a Go compiler we take
  as a pinned binary, and because it applies at every call, not only where a writer exists.

## 5. Recommended design

### 5.1 The invalidation analysis

A forward may-analysis over each function body, in evaluation order, with joins for branches, loops (to a
fixed point), labels, `try`/`catch`/`finally` and `switch`. State: for each reference TypeScript can narrow
(a root and a path: `x`, `this.s`, `o.a.s`, `a[0]`, `o[k]`), one bit, *may have been replaced since its last
read or assignment*. Roots and every prefix count: replacing `o` sets `o.a.s`; so does changing `k` for `o[k]`.

- A direct assignment or a read of the reference **clears** its bit. That is sound because a narrowing comes
  from a read of the reference or an assignment to it: if nothing could have replaced it since, the narrowing
  is true of the value. Clearing happens when the read is *evaluated*, so `isD(x)` (predicate that writes
  `x`), `x === f()`, `switch (x) { case f(): }` and `x instanceof C` with a `Symbol.hasInstance` end **set**.
- **Writers** are keyed by variable symbol, and for members by property *name*, whatever the object: an alias
  `o.s = v` in the same function sets `this.s` (#303). Element and dynamic writes, `Object.assign`,
  `delete`, array mutators and anything through `any` set every path whose last step they could be.
- **Calls** set whatever any reachable function may write. Call graph: whole program, by symbol for direct
  calls, by method name for methods, every escaping function value for a call through a value; `await`,
  `yield` and calls into host or library code that may call back set everything an escaped function writes.
- **Implicit calls** are calls: getters, setters, iterators (including `return()`), `toString`, `valueOf`,
  `Symbol.toPrimitive`, `Symbol.hasInstance`, `toJSON`, default parameters, tagged templates, `new`, field
  initializers, static blocks, `using`.
- **Default deny**: the pass lists node kinds it *understands*; any other kind sets every bit. A new syntax or
  a forgotten one costs a check, never a wrong answer. The same for a symbol it cannot resolve.

Three references are stale at **every** read, because a read proves nothing about the next one: an
accessor (its getter may return something else each time, also right after an assignment through a setter);
a reference narrowed through an aliased condition (`const ok = o.s !== null; … if (ok) o.s`, which TypeScript
allows on `readonly` members, when anything writes that member name outside its constructor); and a reference
whose root is dynamic and could be a `Proxy`.

M4 falls out: a `var` or a forward-captured `const` is a captured variable like any other, its writers are
its initializer and assignments, and *not yet initialized* is not staleness (the TDZ check is separate).
TypeScript already drops narrowings inside a closure for variables assigned after it, and member chains.

#### What a proven read guarantees (decided at N1)

*Proven* means: **no write may have reached the reference since the read or assignment its narrowing comes
from.** It says nothing about where TypeScript got the narrowed *type*. TypeScript derives types from other
narrowed reads, and when one of those is stale, a proven read can carry a narrowing that never held:

- a copy: `const c: T = x`, with x stale, narrows c to x's stale type;
- a comparison: `u.k === tag`, with tag stale, narrows u by tag's stale literal;
- an aliased tag const: `const t = tag; … u.k === t`, where t's *declared* type is tag's stale literal;
- a destructured alias: `const { k, v } = u; … k === tag` narrows v by tag's stale literal.

Inference carries such types on without limit, through generic calls, callbacks and closures, across
functions. N1 handles the two direct cases cheaply: a target assigned from code with a read that is not
proven is *after-stale*, and so is every reference in a comparison (`===`, `instanceof`, `in`, a case, a
call's arguments) where another part has such a read. This keeps the assert mode's stops attributed. N1 does
not track derived types further. Doing that soundly means modelling inference itself.

That puts a requirement on N2 and N3. **N3's overlay must re-derive every type TypeScript computed from a
stale read**: it re-asks the checker with each stale narrowed read widened, so TypeScript recomputes what
depends on it (copies, comparisons, inferred declarations, generic instantiations). A proven verdict is
trustworthy only on the overlay's answers. Until N3 lands, the assert mode's SC9003 can fire on a proven read
whose narrowing came from a stale read's type. The assert mode also checks stale and after-stale reads
(SC9004), so a wrong value a checked stale read lets through stops at that read, not later. A stale literal
or boolean narrowing has no bridge to check, so it can still surface downstream.

### 5.2 Asking the checker again

Nothing more happens for a program with no stale read, which is nearly all of them. Otherwise a second,
in-memory version of each affected file is made where each stale narrowed read `x` is written

```ts
((x = x as any), x)
```

and type-checked. It is never compiled. Assigning `any` is the operation by which TypeScript itself forgets a
narrowing: the read has its declared type, what follows is not narrowed, and a later `instanceof`, `=== null`,
discriminant test or `switch` narrows again. Probed on tsgo for locals, parameters, `var`, loops, `this.s`,
`o.x`, `a?.b.c`, `a[0]`, tuples, `o[k]`, `unknown`, `any`, literals and booleans
(`overlay-probe/t.ts`); a read-only target gives error 2540 inside the inserted text, which is ignored.

Lowering still walks the **original** tree. `CheckerFacade` translates a node to its counterpart (same shape,
shifted positions) and answers from the second program only, so no type is ever mixed between the two, and
positions, stack traces, `fn.toString()` and names are the original's. JS files use `/** @type {any} */(x)`;
a compound assignment's target (`x += 1`) is not rewritten, and is residual. (As built, the copy takes the
read's whole access chain, `!` and optional links included, and a shorthand `{ x }` is written out as a property:
"N3 as built" in §5.3.)

**What then needs the narrowing.** If the overlay has an error the original did not (outside the inserted
text), or lowering refuses or fences something it did not before, the stale read behind it is **put back** to
its narrowed form: the read in the failing expression; else the initializer of the binding that expression
names; else every stale read of that variable in the function; else of the program. (N4c refines the choice: "Reads that
lose their narrowing to a widened one", below.) Repeat. Each round puts at
least one read back, so it ends; if everything is put back, the result is main's typing with checks.
**Soundness never depends on this step**: whatever is put back is checked. A bad choice of what to put back
costs a stop, and the generator's gate (§7) finds it.

Errors that mean only "fewer paths are impossible now" (2366, 7027, 7030) are ignored.

Probed hazards, and what is done:

- The inserted assignment counts as an assignment, so a *closure* in the same function that kept a narrowing
  can lose it (`overlay-probe/t2.ts`: error 18047 at `x.a` in an arrow, caused by an insertion after it).
  Wider is sound. A new error at a read that was *not* rewritten puts back that variable's reads.
- A `let` with no type (`let e; e = 1`) becomes `any` instead of `number` (t2.ts). Such variables are never
  rewritten: their type *is* their assignments. Stale reads of them are checked.
- The inserted text can change how the code around it parses. See below.
- Order of checker queries affects type ids. The overlay is checked in one fixed order, and only its program
  is asked, so builds stay deterministic (#223).

**What the inserted text may not do.** The two trees pair node by node, so the second text must parse to the
original's tree everywhere but inside a rewrite. A rewrite begins with a `(` where the original has a read's first
token, and a `(` can mean more there. `overlay/place.ts` knows the three places where it does, and `rewriteFile`
asks it for every edit, whatever its kind:

| place | without care | what is done |
|---|---|---|
| a statement whose predecessor ends without `;` | `put()⏎x?.m()` becomes the call `put()((x = …))` | the predecessor gets its `;` |
| after `a < b, c >` | `f(a < b, c > x)` becomes the generic call `a<b, c>(…)` | the copy takes the comparison: `((x = x as any), c > x)` |
| in JavaScript, after a JSDoc comment | `/** @type {T} */ (…)` becomes a cast | an empty `/** */` goes in between |

The `;` goes at the *end of the previous statement*, not before the read. That is the semicolon the parser itself
supplied there (automatic semicolon insertion), so writing it out cannot change the tree: comments, line breaks
and directives keep their places. A `;` before the read would be an empty statement of its own, and where a single
statement is expected (`if (c)⏎x.m()`) it would be the body. Such a body has no statement before it in a list,
so it gets nothing, and needs nothing: what precedes it is a `)`, `else`, `do` or a label's `:`. The rule is
about the statement list, so it is the same in modules, blocks, functions, `switch` clauses, namespaces and static
blocks. It adds no `;` after a statement that ends in its own block.

The list of places is checked, not proved: `test/narrowing-overlay-places.test.ts` rewrites every possible read of
the corpus and the fixtures, widened and asserted, as written, without semicolons and behind comments, and compares the trees. If a place
was missed all the same, the trees part and **the build is refused** (SC1090, at the statement). Putting the reads
there back is not safe: one narrowed to a literal has no run-time check (N3's limits), so it would answer wrongly,
and the part of the tree that differs can hold reads of other variables.

#### Reads that lose their narrowing to a widened one (N4c)

The inserted assignment forgets the narrowing for every read after it, which is right for those that work on the
declared type. One that needs the narrowing is an error, and it is often not widened itself:

```ts
if (x.k === "a") { toB(); const c = x; console.log(c.k, c.n); toA(); console.log(x.a); }   // Node: b 2, 3
```

`x.a` is put back first, and is still an error: `const c = x`, widened, comes before it. N3 then put back every
read of `x`, so the copy was checked against `R1` and stopped. Instead the read gets its own narrowing again and
the copy stays widened. The overlay writes it as an assertion of the type `N` the original program gives it:

```ts
const c = ((x = x as any), x); … (x as R1).a
```

**Which reads.** A read `r` is *lost* when all of this holds: TypeScript narrows it in the original; it is not
widened; and the overlay gives it another type than the original does. For an error (or a
lowering's refusal) the choice is, in this order:

1. climbing from the error to its statement, at the smallest expression that has either: its widened reads are put
   back; if it has none, its lost reads are asserted; those that may not be (below) put back their own variable's
   reads, as in 3;
2. the same, in the initializers of the bindings the expression names (2 to 4 climb from the error, too: the smallest
   expression's names come first, the statement's last);
3. every widened read of the variables and `this.f` properties it names (in the outermost function, then anywhere),
   and the assertions of the same reads are dropped for good;
4. 2 and 3 again, for the bindings named where those bindings' values come from (an initializer, the value a pattern
   takes apart or a `for` runs over, the body of a function without a return type), nearest first: the way the type
   reached the error;
5. else everything.

All errors of a round are answered for the same reads, and their changes made together. An error at one variable so
puts another variable's reads back only where its type came from them, or, at 5, where no such way is found. N3 fell
to 5 in two other cases. A read of `this.f` starts at no variable, so 3 never found it, and an error at `this.f`
put every read back (generated program 0169: `this.f1.a` put `v0` back). And each error was answered after the reads
of the one before it were put back, so the second of two errors at `x` found no read of `x` left and took every
other variable's (0413: the errors at `v0.a` put `v2` back).

**Values last.** A read narrowed to a literal or a boolean has no check when it is put back (§5.3, limits), so what is
derived from it is wrong if it was replaced. `const q: B | number = c ? o[s] : z` fails for `z: B | null` alone; N3
put `s` back with it, and `o[s]` answered for the old `s`. So of the reads a choice names, those with a check go back
first, and the others only if the error stays. Among several of those, each is tried widened, and put back only if the
error is there without it. A value the error does need (`f(s)` with `f(v: "a")`) is still put back with no check.

Each round puts a read back, asserts one, or drops an assertion for good, so the rounds end. At the latest no read is
widened; then there is no overlay and no assertion, and the typing is main's, with checks.

**An asserted read is checked, exactly.** It is lowered only as a bridge with the
checked mark, whose test decides `N` and nothing less:

- a class: `N` is a class of no type parameters, its own or an enclosing function's, tested by its id interval;
- one arm of a union: the tag, and as many literal fields as it takes to tell `N` from the other members.

**A tag says how to read a value, not which member it is.** It records the layout of the *static type* the value had
when it was stored. Two members with one layout share a tag; `const v = { k: "b" as const, n: 2, q: 3 }` stored as
`B = { k: "b"; n: number }` beside `A = { k: "a"; n: number; q: number }` has `A`'s; so has a `B` without its
optional field; and `JSON.parse(…) as A | B` takes the first arm whose layout fits. So the tag alone decides `N` only
where the arm can hold nothing else: a class, a whole primitive type (`string`, not `"a"`) or an array of one, or a
record where every other member is a primitive, `null` or `undefined`. For the rest, each member of the declared
union outside `N` must be ruled out by a field that has only literal types in it and in `N`, with no value in common;
the bridge then tests those fields too (`checked.test`, `ir/member-test.ts`). It reads the record's own data slots:
no getter runs, and the read is evaluated once. If a member is left that nothing rules out (it differs in a field's
type, in an optional field, by a getter), nothing is asserted.

The members are compared as types, by identity: two modules or two scopes can each have an `R`. And the declared type
comes from the variable's or member's own declaration, in the overlay. At a shorthand (`{ s }`) that is the
variable's symbol, not the property's, whose type is the assertion's already. For a member (`x.s`) every narrowed
read in `x` must itself be proven or exactly checked, since a put-back one may hold another member (§5.3).

The member-directed check (§5.3) is not used for it: an arm that has `k` at the same representation would answer
`x.k` with `"b"`, where TypeScript derives from `"a"`. `null` and `undefined` where a member is read stay Node's
`TypeError`. If the lowering of reachable code asked for the read's type and did not build that bridge for it, the
assertion is dropped and the program lowered again, with the choice of 3. So these keep N3's put-back: a narrowing to
a literal or a boolean, to part of a union (`R1 | R2` of `R1 | R2 | null`), to records that share one layout where
that is the whole union (it has no tag) or where no literal tells them apart, of `unknown`, by a user's predicate to
a type that is no arm, an element access (`a[0]`), and every use whose lowering skips the read. And these are never
asserted: a link inside an optional chain, what `rewritableWhy` leaves alone, a read that starts the right side of
`a < b, c > x` (no copy takes the comparison), one whose type prints as `(Anonymous class)` (a mixin's, which is no
type's text), and reads in JavaScript files.

A narrowed type without a name (`{ k: "a"; n: number }`) is not written out, as that would declare a new type in the
inserted text. It is picked out of the variable's own: `(x as Extract<typeof x, { k: "a"; n: number }>)` is the
declared arm itself. Under a base that is narrowed too, its declared type is taken from the base's: `N["s"]`, with
`N` the type of `x`, for `x.s`. Where that is not `N` (or the program has another `Extract`), the assertion is dropped.

Whether a read is lost, and whether the inserted text gives it the original's type, compares types of two programs, so
by their printed text. That only chooses what to assert. `Extract` can pick another member, or more of them, than the
original narrowed to; whatever type the read has in the overlay is the `N` its check must decide.

**Why every read left widened is safe.** The overlay's types come from four places only: declared types; tests the
program runs; reads that keep their own narrowing (put back, or proven); asserted reads.

- A widened read has its declared type, true of any value the variable can hold. Whatever TypeScript derives from it
  (a copy, a comparison, an aliased condition, a discriminant, a generic, a closure) is derived from that in the
  overlay, before and after the change. Leaving it widened needs no check.
- An asserted read has type `N`, and its value has passed a test that decides `N`: what is derived from it is true.
- The assertion narrows that one read. TypeScript does not see `x` through `as`, so nothing later is narrowed by it,
  nor by a test made on it: later reads of `x` stay declared, and one that needs more is an error of its own. So in
  `x.a; x.a; x.a + x.n` each read of `a` is asserted and checked, and in `if (x.sub.k === "p") x.sub.q` so is the
  second `x.sub`, whose narrowing came from a test made through `(x as R1)`. One that is no error is used at a wider
  type, which is true of its value.
- A lost read comes after a replaced one without a test between them, so the analysis does not prove it, and it gets
  the checked mark like any other read not proven. One that were proven would get no check, and its assertion would
  be dropped. The reads that are *not* asserted go by the analysis' verdict on the original, which no part of the
  overlay changes.
- The check tests the value the read yields, when it yields it. A replacement between the read and the use of its
  value (`f(x.a, toB())`, `x.m(toB())`) changes nothing, as in Node; the next read has its own check. The receiver of
  a write (`x.a = 1`, `x.a++`, `delete x.o`) is a read, and is checked before the write.
- The reads that keep their own narrowing are a subset of N3's, with N3's checks and limits.

Putting back too little therefore costs a check or a stop at the read itself, never an unchecked type. The inserted
assignment also reaches backwards through a loop and into closures. Those reads are lost in the same way, and asserted.

### 5.3 The checked residual

A stale read that keeps its narrowing carries `checked: true` on its `unionNarrow` or `downcast`. It is the
only place a run-time check is added:

- exact: the tag for a union, the class id for a class. Not the layout;
- `null`/`undefined` where a member is read: Node's own `TypeError: Cannot read properties of null (reading
  'a')` (`assertedRecvGuardFor` exists), catchable as in Node; `undefined` elsewhere keeps S119;
- a **member access asks only for what the member needs**: the class declaring it, or the arms that have it at
  the same type. So `x.n`, inherited from `B`, is right whichever subclass `x` became;
- a method call through a checked receiver dispatches virtually from the declaring class, not `D` (fixes the
  overridden-method answers);
- no test of a checked value is folded by the narrowed type;
- anything else is the named S122 stop, saying the variable, the type the code assumed and the line.

After a check the value has been proved, so later reads are fresh until the next writer: `this.s.a` twice in
a loop body is one check.

#### N2 as built

- **Which reads.** Until N3, the reads assert mode does not prove (stale and after-stale) are the checked
  ones (`NarrowingAssert.isChecked`). They stop with the mode's SC9004; a checked bridge without the mode's
  mark stops with SC1100, which is what N3 builds. Proven reads keep N1's SC9003 check unchanged. With the
  mode off nothing here runs, and the build is main's, byte for byte.
- **The node.** `downcast` and `unionNarrow` carry `checked: { ref, assumed }` (`ir/checked-narrowing.ts`,
  which both halves read for the stop's text). The emitter tests the class id interval or the tag, as the
  class-union check does. `pureReemittable` answers false for a checked bridge, so every fold keeps it in front
  of its constant: `x === null` on a replaced `x` stops rather than answering `false`.
- **Member-directed, classes.** `Lowerer.typeOf` answers the root-most class that has the member at the same
  type (`memberClassType`). When that is the declared class or above it, there is no bridge at all: the read
  is an upcast. A method call then dispatches virtually from that class, through `lowerObjectMethodCall` as
  for any receiver of that type.
- **Member-directed, unions.** A member read or method call on a checked union read, where two or more arms
  have the member at the same type, reads it per arm (`perArmMember`): the value goes into a hidden local
  once, then a tag chain over the arms, the arguments evaluated once before it. Record fields, class fields,
  getters and class methods are covered; a primitive's or array's member takes the exact test.
- **TypeError.** A member read or call (not a write) on a checked read goes through `assertedRecvGuardFor`
  first, so null and undefined throw Node's catchable `TypeError`.
- **Limits, left for N3.** Each checked read is checked. The "one check per writer" above needs the analysis
  to treat a checked read as revalidating, which is N3's overlay. A write to a member through a checked
  union read (`x.a = 1`) takes the exact test, with no TypeError for null; through a class read it goes to the
  class the member needs, like a read. A member only the narrowed type has
  (`x.a` when `x` became a `D2`) stops by name where Node reads `undefined` or another class's field: that is
  N5's S122/S115 registration. A private `#name` is read only on the narrowed arm, because class members are
  keyed by spelling and another class's `#x` would look the same. So a union of a class and its own subclass
  stops where Node would read the shared brand. Comparing the declaring class instead of the spelling
  would lift that.
- **Pins.** `packages/compiler/test/wasm-narrowing-checked.test.ts`, both lanes, one row per property. Each
  property was mutated once to confirm its rows turn red.

#### N3 as built

`CompileOptions.narrowingOverlay` (internal until N4; the WasmGC lanes only, SC3001 elsewhere) turns it on.
The code is `frontend/overlay/` (rewrite, translate, checker, put-back, lost-reads) and `lowering/narrowing-setup.ts`.
With the switch off nothing here runs, and the build is main's, byte for byte.

- **What is widened.** The analysis' *stale* reads only (`NarrowingFacts.staleNarrowedReads`). A read after
  one of them (*after-stale*) sees the declared type in the overlay anyway, since the inserted assignment is
  what TypeScript forgets the narrowing by; it stays checked, as "proven" is decided by the analysis, not by
  the overlay (conservative, per §5.1). Proven reads are unchecked: they lower against the overlay's answers
  with no mark. Reads put back keep their narrowing and get N2's checked bridge, stopping with SC1100.
- **Which bridges are checked.** Without assert mode's marks, only a bridge over a reference read that
  TypeScript narrows (`NarrowingFacts.isNarrowedRead`) and the analysis did not prove is checked. A bridge
  over anything else, such as an `as` assertion's (`it.next().value as number`), has no verdict and is main's:
  checking it would change programs with no stale read (5 generator programs of the corpus did, before
  this rule).
- **The rewrite copies the access chain.** TypeScript matches a reference through parentheses and a
  comma's right operand, so `((x = x as any), x).k` is still the reference `x.k` and keeps the narrowing of
  `if (x.k === "a")`. The copy therefore takes the whole chain the read heads: `((x = x as any), x.k)`,
  `((x = x as any), x!.s.t)`, `((x = x as any), x["k"])`. The chain stops at a write target. `!` is kept,
  inside the copy, and so is another widened read there (`((x = x as any), x[((y = y as any), y)])`). JS files
  use `/** @type {any} */ (x)`.
- **Optional chains (N4c).** The copy takes the whole chain, its calls included: `((x = x as any), x?.n.m())`.
  Parentheses around a part of it would end the chain. A read that is itself a chain is assigned as it is,
  `((a?.b = a?.b as any), a?.b)`: error 2779, in inserted text, and TypeScript forgets the narrowing all the same
  (probed on 7.0.2). A chain whose type is the property's plus the `undefined` of its short circuit is not
  narrowed (`isUnnarrowed`). A member read `x?.n` on a union with no null or undefined arm lowers as
  `x.n`. A method call on one (`x?.m()`) does not, and neither does a chain on a union of several arms and
  null or undefined (`R1 | R2 | null`): such a read is put back, and stops if the variable was replaced.
  Arms are counted as compiled, so record types of one shape are one arm and all of it works.
- **Shorthands (N4c).** `{ x }` is written `{ x: ((x = x as any), x) }`, the one rewrite that changes a node's
  kind. The shorthand pairs with the property assignment and its name with the property's name, where the checker
  gives the same symbol, type and contextual type. The value's symbol is asked of the copy
  (`NodeTranslation.shorthandValueOf`). An error at the property's name maps to the shorthand. A shorthand's
  default in a pattern (`({ v = x } = q)`) is an ordinary read.
- **Several stale reads on one chain (N4c).** The one nearest the root is widened (`x` of `x` and `x.s.t`):
  assigning it forgets the narrowings under it, where widening `x.s.t` left `x` narrowed and checked. The same
  goes for an index (`a[x]` and `x`). When the root's is put back, the next one has its turn. TypeScript does not
  see `x` past a `!` or parentheses between two accesses (`x.s!.t`, probed). There the outer read is widened,
  and `x` stays checked.
- **Not widened in place** (`rewritableWhy`, counted in the build's `kept`): a write or destructuring target
  (a shorthand's name in a pattern included); the head of a deleted optional chain (`delete x?.a`); a shorthand
  in a JavaScript file's `module.exports = { x }`, which TypeScript exports as an alias; a heritage clause; a JSX
  tag name; anything inside a decorator; `arguments`; a variable typed by its assignments (§5.2); an import
  alias's target (`import A = x.y`); the target of a JavaScript assignment typed by its JSDoc comment. These stay
  checked. So does a read inside another widened read, which is copied with it.
- **Node translation.** `NodeTranslation` pairs every node of a changed file with its counterpart by
  walking both trees; a widened read pairs with the copy of its chain, and the inserted prefix pairs with
  nothing (asking for it throws). An unchanged file pairs with itself, or, when the client serves it as
  another object, by the same walk, done when first asked. A shape mismatch refuses the build (§5.2). `OverlayChecker` implements every public `CheckerFacade` method on translated nodes; the pins
  classify the facade's methods so a new one fails until it is placed.
- **Lost reads (N4c).** The rule is §5.2's. `LostReads` compares the two programs' types of a read by their text,
  a union's members in any order. `(x as N)` pairs with the read through `NodeTranslation.assertionOf`: the checker
  facade answers the type from the assertion, the symbol from the `x` in it. An assertion whose `N` does not mean the
  same type there is dropped in its round (`holds`). `lowering/narrowing-exact.ts` decides whether a bridge's test
  proves `N`, and after each lowering lists the assertions the module has code for and does not check; those are
  dropped and the program is lowered again. Code the module does not have is owed nothing.
- **Put-back** is by the checker's errors, and since N4 by the lowering's refusals: a new error, outside the
  ignored codes, maps to the original by position (the comma's error sits one past the inserted paren). Which reads
  it puts back, or asserts, is the list in §5.2 (N4c). A round then runs again. A round with no new error is kept.
- **tsgo.** A disposed newest snapshot makes the next `updateSnapshot` report no change, and the server keeps
  serving the old text; `Ts7Host` therefore holds the last overlay's snapshot until the next update.
- **Determinism.** Files by path, reads by position, one fixed round order; pinned by a stale-read build in
  #223's sweep (`source-world.test.ts`).
- **The callee's name, everywhere.** A widened read can make a call dynamic, and V8's "x is not a function"
  then names a callee that main spelled `value` when it was parenthesized or wrapped (`(x as any)()`, `new
  (x as any)()`, a tagged template, `this.x()` from an island). `v8CallSpelling` (lower-calls.ts) strips
  parentheses and TypeScript's wrappers as V8 does, for every call, `new` and tag, with or without the
  switch (`test/wasm-callee-spelling.test.ts`). It moved 27 `slots` rows from wrong to right in the tables.
- **Limits, for N4.** A put-back read narrowed to a literal or a boolean (`x === "a"` on a `string`) has no
  bridge to check: the representation is the same, so nothing stops if it was replaced. Destructuring a
  widened union (`const { k } = x` where `x` is now the union) refuses SC1031 until union destructuring is
  built.
- **Measured** (`pnpm narrowing gate --overlay` on 2026-12-03, all 26,980 programs, against the tables
  recorded without the switch): right → wrong 0, right → trap 0, right → crash or timeout 0. 195 right
  programs are LOST, all by name: 162 refused (SC1090 union operations, string conversions, SC1031
  destructuring, …) and 33 stopped (an optional chain kept checked, among others). Those are N4's. Gained:
  stop → right 4,903, trap → right 1,009, refused → right 636, wrong → right 329, crash → right 8. Every
  trap is gone (1,147 to 0), and wrong falls from 941 to 425. Right goes from 10,938 to 17,628. The sweep
  took 2,969 s, against 2,486 s without the switch.
- **Pins.** `test/narrowing-overlay.test.ts` (translation of every node kind in TS and JS, positions, the
  chain, rounds, put-back, each derived type) and `test/wasm-narrowing-overlay.test.ts` (rows on both lanes,
  bytes on a program with no stale read).

### 5.4 The reviews' findings

| finding | under this design |
|---|---|
| **B1**, #292 | `h` is stale after `clr()`; the second program types it `B \| null`; nothing to fold |
| **M1** `B \| number/string/null/array/function` then `typeof`, `if`, `!`, `===`, passing on | typed as declared; ordinary union operations, 0 stops |
| **M2** unions of arrays | the same; the copy/literal/pass-on uses have the declared slot |
| **M3** `\|\|`, `&&`, `??`, `?:`, literals, inferred returns, type arguments | all inferred by TypeScript from the declared type: no list to complete. Gaps that lowering refuses are N4's |
| **M4** `var`, forward-captured `const` | §5.1 |
| **M5** SEMANTICS.md | S122's text (~10637–10653) says a wrong arm comes only from lying dynamic values; that is false today (a call does it). N0 corrects it *before* anything else lands; N3 rewrites it to §5.3 |
| wrong on main: overrides, getters, spread, `in`, rest, JSON, keys | typed as declared, or checked exactly |
| class unions (`p3-split`): `let x: A \| B = new A(); sw(); [x]` right by luck, `x.a` wrong | the two reads are the same IR node, so no emitter check can tell them apart. Here `[x]` is retyped and `x.a` checked |

### 5.5 Cost

**Run time.** Fresh reads: none, byte-identical. Stale and retyped: the declared representation, which a
union already has (a tag test where code re-tests), and no more stops. Stale and checked: a union's check
exists today (`ref.test` becomes a tag compare); a class's `ref.cast` gains a class-id compare, a load and a
range test. For the hot loop of a game script, `this.x` of a declared class is not narrowed and costs
nothing; `while (this.target) { this.step(); this.target.hp -= 1; }` with a `step()` that writes `target`
gets one check per iteration. If nothing writes `target`, nothing.

**Build time.** The analysis is linear in the source. A program with a stale read is type-checked again, once
per round; rounds re-check only edited files' semantics but tsgo rebuilds the program. Expect the check time
(the cheap part of a build) to double for those programs. The numbers are N3's to report.

## 6. Units

Each is one agent's work, reviewed alone, landing in this order. N0 and N1 change no program's behaviour. After
N1 the results go to Joe, and N2 and everything after it are built only then (§8).

| unit | what | proof |
|---|---|---|
| **N0** | generator, runner and main's results as a checked-in table; S122's text made true (M5). No product change | the table reproduces from a clean checkout |
| **N1** | the analysis in its own module; an **assert mode** that checks every narrowed read it calls fresh (SC9003), and the stale ones too (SC9004), so each stop names its cause. "Proven" as defined in §5.1. Behaviour unchanged with the mode off | in assert mode over corpus and generator with every writer kind, no check fires; bytes identical when off |
| **N2** | checked `unionNarrow`/`downcast`: exact test, member-directed check, virtual dispatch, no folds, Node's TypeError, named stop. Reached only by tests and the assert mode until N3 | per-node pins, both lanes; a break of each property turns a pin red |
| **N3** | the overlay and the facade's translation, behind an internal flag; put-back by checker errors. The overlay re-derives every type computed from a stale read (§5.1, "What a proven read guarantees") | unit pins for the node translation (every node kind); bytes identical on programs with no stale read; generator under the flag: nothing right becomes wrong or trap |
| **N4** | put-back by lowering refusals, and the lowering gaps (below) | generator under the flag: right → anything else is **0** |
| **N5** | on by default; S122 and S115 entries; docs; corpus programs for #292, #301, #302, #303 and the review's B1, M1–M4 programs | all gates of §7; census unchanged; hot-loop benchmark unchanged |

If N4 is too large for one agent it splits into N4a (put-back) and N4b (gaps), with no shared files. The gaps
are 38 right programs of the replaced sweep, and 116 of the natural one (where put-back already saves them):
`&&`/`||` of a union outside a condition, compound write and `++` and destructuring
on a record union's shared member, JSON of `number | undefined`. They are ordinary missing lowerings that
written-out unions hit as well.

**N4 as built (2026-12-16).** Split as above.
- **N4a (#624)** puts back by lowering refusals. With the overlay on, a refused lowering (`module === null`) finds
  the widened reads behind each refusal by put-back.ts's ladder (`putBackForRefusals`), puts them back, and lowers
  again (`lowerToIr`'s rounds). A refusal no widened read causes still refuses, with its own code, once every read
  is put back. `--dynamic`'s import() subgraph joins the module order once, before the rounds, and every round gets
  its SC1016 cycle diagnostics. `OverlayStats.putBackByLowering` counts these reads.
  - Run-time *fences* do not trigger put-back. A widened read whose use lowers to a fence still stops by name at
    run time.
- **N4b** builds the four gaps:
  - `u && v` whose result leaves out u's always-truthy arms (exprs/logical-union.ts; `||` was already
    covered by the retag of the left into the result);
  - `=`, `op=`, `++`/`--` on a member every arm of a record union holds at one type (exprs/union-field-write.ts);
  - `const { n } = u` over a record union (binding-pattern-object.ts);
  - JSON.stringify of a union with an undefined arm (builtins/json.ts, S119's undefined value).

  Pins: `wasm-narrowing-putback-lowering.test.ts` and `wasm-union-value-gaps.test.ts` (both lanes); corpus 3210.

**Measured** (`pnpm narrowing gate --overlay`, all 26,980 programs, nico, against the recorded tables):
- 0 failures (no right → wrong, trap or crash) both before and after.
- **LOST** (right → a named stop or refusal): **168 on develop c229838b → 47** with N4a+N4b. No program is newly
  LOST.
- Right rises in every swept table: replaced 7,647 → 7,720, natural 4,123 → 4,229, slots 1,364 → 1,370,
  writer-nodes 1,196 → 1,200. Writers stays at 2,900, and random at 873.

Every one of the 47 is a named stop, and each belongs to something outside the gap list:

| count | cause |
|---|---|
| 12 | `(x \|\| opt) === opt` and `(x ?? opt) === opt`: `===` between two record-union values has no lowering (SC1090 "comparisons of union-typed values"). The read is put back, and the replaced value stops. |
| 12 | `x?.n`: an optional chain stays checked (N3's limit) |
| 7 | a shorthand `{ x }` is residual (N3's limit; includes `M3-z5`) |
| 7 | random sweep: a member only the narrowed arm has (`v0.a`), read after a replacement. Node reads `undefined`; the checked read stops by name (S122). |
| 6 | an object rest of a base-typed class (#307) |
| 2 | operations on a union of arrays (`.length` of `A[] \| B[]`, SC2011; M2-E1, M2-E11) |
| 1 | `subnull-null\|nonnull\|asg`: null is not representable in the target union |

The two `unk-cls|copy-com` programs (`mod`, `this`) of the note below still stop (S115), as they do without the
switch, so they are not LOST. Widening makes `c.n` a checker error on `unknown`; the put-back keeps `x` narrowed
to `D1`; the D2 then stops. To make them right, a read would have to be put back only as far as the member's
declaring class (`x as B`), which is a new mechanism and Joe's decision.

**N4c, the plan (2026-12-17).** Six of the seven causes above, 40 of the 47 programs. The seventh (the 7 random
programs that read a member only the narrowed arm has) and `x as B` put-back wait for Joe. Four PRs, independent of
each other, each from `develop`:

| PR | what | programs |
|---|---|---|
| **a** | the overlay widens two reads it kept checked: an optional chain's head (the copy takes the whole chain, `((x = x as any), x?.n)`) and a shorthand (`{ x }` is written `{ x: ((x = x as any), x) }`; a shorthand's default, `({ v = x } = q)`, is an ordinary read) | 12 + 7 |
| **b** | #307: an object rest of a base-typed class instance keeps the keys a subclass adds, instead of S125's stop | 6 |
| **c** | `===`/`!==` between two record-union values; and `x!` passed where the slot takes null, which is no conversion (`!` does nothing in JavaScript) | 12 + 1 |
| **d** | `.length`, index reads and `for…of` on a union of arrays (`A[] \| B[]`) | 2 |

What a widened read then asks of lowering (an optional chain over a union that cannot be null, for example) belongs
to the PR that widens it. Each PR's rows compare with Node on both lanes, with the overlay on and off. The whole
gate runs after the last one: the target is 7 LOST, 0 failures.

**After #300 (2026-12-03).** The #300 fix tests class identity, not layout, so 16 programs of the replaced sweep
that were right only because D1 and D2 share a layout now stop by name (S115). They are `unk-cls` and `any-cls`
crossed with `copy-com|mod`, `copy-com|this`, `copy-noread|mod`, `copy-noread|this` and
`obj-short|local|mod|this|asg`, each storing a D2 into a D1-typed field after a stale narrowing. They stay
stopped until N5 turns the overlay on. With the overlay on (N3, checked on #343 + #346), 14 of them are right
on both lanes. The two `unk-cls|copy-com` ones (`mod`, `this`) still stop: widening makes the checker error,
put-back keeps the narrowing, and the store stops. They need N4's put-back to handle this case; N4's gate counts
them.

N2 must not be reachable before N3: on its own it is P3 unit 1 again.

**Order against other work.**

- *Class unions* (`p3-split`) **first**, alone, as decided. They need nothing from here; if they keep main's
  layout-lucky reads, N2 replaces the test by the mark. Until N5, `x.a` on a replaced class union is whatever
  that unit decides, and its S122 note should say so.
- *#223 U1* **before N3**: both touch how the checker's program is made. U2 and U3 can come after, but their
  canonical type text must be computed on the overlay's answers; N3 pins a build with a stale read in their
  determinism sweep. N0–N2 do not wait for it; N2 waits for Joe's checkpoint after N1 (§8).
- *#214*: independent, any order.
- *P4–P6*: N0–N5 before P4 if silent wrong answers come first; nothing technical forces it. **P6 (hot
  reload)** must count the second check in its rebuild time, and must treat the overlay as derived state: an
  edit in one file can make a read in another stale (a new writer), so P6's unchanged-file shortcut has to
  key on the analysis' result, not only on the file's text.
- *#300, #304, #307, #305, #306* are separate bugs, fixed separately. **#307 must land
  before N5**: object rest of a base-typed class is right today when the value is unchanged, or a trap, and
  would become a silent wrong answer (§2: 6 and 4 programs). #300 should, so the `unknown` columns measure this design and not that bug.

## 7. Testing by generation

1. **Cross product**: kinds × places × writers × uses, Node as the oracle. Gate: right → anything else is 0;
   wrong = 0 except the named separate bugs; trap = 0; a stop only where put-back was needed.
2. **Uses generated from the syntax tree**: every (parent node kind, child slot) where TypeScript allows an
   expression, taken from the parser's own node tables. A slot with no generated program fails the test. New
   syntax shows up as a failure rather than as a missing use. The hand-written uses stay as named pins.
3. **Writers the same way**: every node kind that can run code must appear as a writer, or be on the
   analysis' understood-and-harmless list.
4. **Assert mode** (N1) over the corpus, the generator and the top-10 repositories' workloads: a fired check
   is a hole in the analysis, found without anyone having thought of the case.
5. **No-replacement sweep**: the same programs, where the writer *could* replace the value and does not.
   Everything right on main must be right. This is what natural code does nearly always.
6. **Random programs** with nested control flow, several references, aliases and exceptions, against Node.
7. **Byte equality** over the corpus for every program with no stale read.
8. **Put-back audit**: the list of residual reads per generated program is checked in. A change that moves a
   read from retyped to checked shows up in review.

## 8. Decisions for Joe

**Decided 2026-12-01: Joe approved all seven as recommended**, with one checkpoint, which the lead proposed:
after N1 the results (N0's table, N1's assert-mode run) go to Joe before N2, or anything else that changes what
a program does, is built.

1. **The code needs the old type and the value has changed** (`if (h instanceof D) { swap(); h.a }`, `h` is
   now another class without `a`). Node gives `undefined`. *Options*: stop by name at that line, or make the
   read dynamic and give `undefined`. **Recommend: stop by name**, as S122 does for a lying cast, with
   Node's own catchable TypeError when the value is now `null` or `undefined`. It is a program bug in
   practice, and the stop names it. (Code that only passes `h` on, compares it or re-tests it is right.)
2. **Is it acceptable that a right program may ever become a stop?** A few programs are right today only
   because two classes have the same layout. **Recommend: no exceptions**: the gate is zero, paid for by
   the member-directed check and N4.
3. **Builds of affected programs type-check twice.** 15 of 1,190 measured files. Everyone else pays the
   analysis only. **Recommend: yes.** The alternative is hand-written inference in our compiler.
4. **Writes we cannot see precisely** (through `any`, computed keys, host callbacks) count as writing
   everything they could reach. Programs that use them get some extra checks, never wrong answers.
   **Recommend: yes.**
5. **Close the lowering gaps as part of this** (N4) rather than leave them refused. Without it, 38
   generated shapes that run today would be refused or need a check. **Recommend: yes.**
6. **When.** After class unions and #223 U1, before P4: silent wrong answers before new features, and P6 can
   then be designed knowing about the second check. **Recommend: that order**; N0 and N1 can start now, N2 only
   after the checkpoint below.
7. **Tell the author?** A build note, off by default, listing the reads that carry a check ("`h` may have been
   replaced by `swap()` on line 12"). Useful for game scripts in hot loops. **Recommend: yes, under the
   existing coverage report, not as a warning.**

## 9. Evidence

In the session notes, `narrowing-design/`: `gen.py` (programs), `run.mts` (runner), `tab.py`, `cmp.py`,
`matrix.py` (tables), `freq.mts` (real-code count), `overlay-probe/`, all program files and outputs, and
`issues.txt`. Filed while measuring: #300, #301, #302, #303, #304, #305, #306, #307. The generator
and runner are in the repository since N0: `tests/narrowing/` (its README says how to run them and what differs
from the prototype's counts).

Not proved: the analysis of §5.1 exists only as the unsound counting prototype; node translation is designed,
not built; the put-back loop is simulated only as "everything reset" (§2), so the number of stops that remain
after it is an estimate: at most the `→ tsc rejects` and `→ refused` columns.
