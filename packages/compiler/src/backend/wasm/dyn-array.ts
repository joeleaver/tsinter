/* The dynamic array's ELEMENT ACCESS (GH #214, docs/design/dynamic-array-holes.md
 * §2). A dynamic array is one vector `{ len, buf }` over a buffer of
 * `(ref null $dyn)`; the same struct and buffer types carry `any[]`
 * (`array<jsval>`, VecInfo key "vec(dyn)") by reference. Under the holes
 * design a NULL slot below `len` is a HOLE, so no code may read a slot
 * without saying what a hole means to it. This file is where the buffer is
 * read, and the only place that may read it raw:
 *
 *   arrGet   the slot as a JS VALUE: a hole reads as `undefined` (G rows:
 *            element reads, joins, conversions, copies that fill holes —
 *            spread, toReversed, with, destructuring). The only way a slot
 *            becomes a local, argument, result, property or another
 *            array's element (rule 3).
 *   arrHas   the slot, null when it is a hole (H rows: forEach/map/filter,
 *            indexOf, Object.keys, `in`, printing, deep equality): the
 *            caller tests presence before it treats the slot as a value.
 *   arrMove  the slot for a copy into ANOTHER VECTOR'S SLOT that keeps holes
 *            (C rows: slice, splice, concat, reverse, shift/unshift's
 *            slides, structuredClone). Never a value of its own.
 *   arrOwn   a slot of an INTERNAL vector that cannot hold a hole (I rows),
 *            with the reason at the call (OwnReason): a call's argument
 *            vector, a fresh key list or entry pair, an internal stack.
 *
 * H0 introduced the four names with no behaviour change. H1 (GH #214)
 * makes them mean what they say: `arrGet` maps a hole to `undefined` HERE,
 * in `emitArrGet`, one place; the H callers test presence (`arrHas`, or
 * `emitArrPresent` when only the presence matters); the C callers move
 * the slot. No writer in user-visible dynamic code makes a hole until H2,
 * except the test-only hook below; vacated slots are nulled from H1
 * (`arrTruncate`, design rule 4), so a slot past the length never holds a
 * stale value.
 *
 * NO BYPASS (§2 rule 2). A dyn vector's slots are read here and nowhere
 * else: builders that see dyn arrays only through deps read them through
 * `dynArrX` (tls.ts, dgram.ts) or a dep that calls an accessor (stream.ts),
 * and the generic vector helpers read a dyn-slot vector through
 * `dynElemHooks` (arrays.ts's `emitVecRead`/`emitVecCopy`; sort.ts only
 * moves slots between buffers, class C). The vector struct and buffer
 * TYPES stay shared for construction (array.new, struct.new) and the
 * length field. A source scan
 * (packages/compiler/test/wasm-dyn-array-access.test.ts) fails on a new raw
 * slot read or run copy of the dyn vector's buffer outside this file.
 *
 * CHECK MODE: SCRIPTC_WASM_HOLE_CHECK=1 (compile time, never on by default,
 * like U8's SCRIPTC_WASM_SHAPE_CHECK). Every `arrOwn` read whose reason
 * says the vector holds values (a call's arguments, a key list, an entry
 * pair, an internal stack) is asserted non-null — or null only with an
 * exception pending, the dyn calling convention's marker — and a violation
 * stops the program by name: the accessor and the compiler source line that
 * emitted the read. A hole there means an internal vector was built from a
 * user vector without `arrGet`. A stored value is covered by the read that
 * produced it: values reach a store only through these accessors or a call
 * result (null there means pending). Off, it emits nothing.
 *
 * `arrGet` carries no check from H1: it maps a hole to `undefined` itself,
 * so its result is non-null by construction
 * (wasm-dyn-array-check-stop.test.ts witnesses both: the mapping, and an
 * `arrOwn` stop on a vector built with null slots).
 *
 * THE WRITERS that make a hole (GH #214 H2): a write past the end and a
 * growing `length =` (`arrGrow`: the new slots are holes, up to
 * `DENSE_GROW_LIMIT`), `delete a[i]` (`emitDeleteElement`), and `map`'s
 * output step for an index its callback shrank the array past
 * (dyn-arr-callbacks.ts). Growth relies on rule 4: every slot at or past
 * the length is already null (`arrTruncate`, a fresh buffer's default).
 *
 * THE TYPED GAP (SEMANTICS.md S119 (b), design decision 3): an element
 * copied in from typed storage holds `undefined` where the typed array may
 * have had a hole, which no dynamic reader can tell apart. Once the program
 * has made a typed hole (the module's holes flag), a presence read
 * (`arrHas`, `arrPresent`) of a slot holding `undefined` stops by name
 * (`typedGapGuard`); dynamic writers never raise that flag. */
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_REF } from "./dynb/layout.js";
import { Code } from "./code.js";
import type { VecInfo } from "./arrays.js";
import type { A, X } from "./asm.js";
import { F64, I32 } from "./module.js";
import { emitCapClamp, emitDoubledCap, type VecGrowLimit } from "./vec-grow.js";

/** The vector's length field, shared with the struct-level code in dyn.ts
 * (length reads, truncation). */
export const VEC_LEN = 0;
/** The vector's buffer field: private to this file (no bypass). */
const VEC_BUF = 1;

/** Why an `arrOwn` read needs no hole mapping: what the vector is. */
export type OwnReason =
  /** A call's argument vector, built from values by the caller (apply
   * copies through arrGet, design rule 3). Checked. */
  | "arg"
  /** A call's bound arguments (bind), copied from an argument vector.
   * Checked. */
  | "bound"
  /** A fresh list of property keys (objWalk, viewKeys, getOwnPropertyNames,
   * defineProperties' key list). Checked. */
  | "keys"
  /** A fresh list of entry pairs, or one `[key, value]` pair, built from
   * present members (objWalk entries, Map/Set walks). Checked. */
  | "pair"
  /** A value list the runtime built from values: an iterator drain, a
   * rest pack, a host-parsed list, a property-descriptor list. Checked. */
  | "built"
  /** A runtime-internal stack or memo (the join cycle stack, the
   * ambient-this stack, structuredClone's memo). Checked. */
  | "internal"
  /** Slots that are null BY DESIGN and never reach user code as values:
   * promiseAll's unsettled results, emitWarning's absent arguments.
   * Not checked. */
  | "nullable";

/** Is the hole check mode on for this build? Read per build, from the
 * compiler's environment (as SCRIPTC_WASM_SHAPE_CHECK is). */
export function holeCheckOn(): boolean {
  return process.env["SCRIPTC_WASM_HOLE_CHECK"] === "1";
}

type Kit = ReturnType<DynBuilder["arrKit"]>;
type Push = (c: Code) => void;

/** `buf[i]` of the vector the caller pushes: the one raw element read,
 * UNCHECKED (C's `d->v.arr.items[i]`). Walker loops carry the bound
 * themselves, so the vec helper's index check would be dead work (and its
 * trap the wrong answer). */
function rawRead(k: Kit, c: Code, pushVec: Push, pushIndex: Push): void {
  const v = k.deps.arrVec();
  pushVec(c);
  c.structGet(v.struct, VEC_BUF);
  pushIndex(c);
  c.arrayGet(v.bufType);
}

/** Check mode: the compiler source line that asked for the read, the
 * stop's name. The first stack frame outside this file, the builder's
 * delegating methods and dyn-arr-invoke.ts's per-class element readers
 * (so an ARR arm names its own line). */
function callerSite(): string {
  const frames = (new Error().stack ?? "").split("\n").slice(1);
  for (const f of frames) {
    if (/dyn-array\.[jt]s|dyn-arr-invoke\.[jt]s/.test(f) || /DynBuilder\.arr(Get|Has|Move|Own)\b/.test(f)) continue;
    const m = /([\w.-]+\.[jt]s):(\d+)/.exec(f);
    if (m !== null) return `${m[1]}:${m[2]}`;
  }
  return "an unknown site";
}

/** Check mode: `%w.dyn.holeCheck:<what>@<site>(v) → v`, stopping by name
 * when `v` is null with no exception pending. */
function emitCheck(b: DynBuilder, c: Code, what: string): void {
  const k = b.arrKit();
  const site = callerSite();
  const fn = k.cached(`holeCheck:${what}@${site}`, [b.dynRef()], [b.dynRef()], (idx) => {
    const body = new Code();
    body.localGet(0);
    body.refIsNull();
    body.globalGet(k.deps.excKind());
    body.i32Eqz();
    body.i32And();
    body.ifVoid();
    k.deps.fence(
      body,
      (x) => k.deps.lit(x, `dyn-array check (SCRIPTC_WASM_HOLE_CHECK): a null slot escaped through ${what} at ${site}`),
      "",
    );
    body.end();
    body.localGet(0);
    k.mb.setBody(idx, [], body.bytes());
  });
  c.call(fn);
}

/** Element `i` as a JS value — a hole reads as `undefined` (Get(O, k) of
 * an absent index, ECMA-262; design §3.1's G rows). See the header. */
export function emitArrGet(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push): void {
  // block (result dyn): the slot when present, else the undefined box
  c.blockResult(b.dynRef());
  rawRead(b.arrKit(), c, pushVec, pushIndex);
  c.brOnNonNull(0);
  c.globalGet(b.undefinedGlobal());
  c.end();
}

/** i32: is element `i` present (not a hole)? For the H rows that only test
 * presence (`in`, getOwnPropertyDescriptor, Object.keys' walk). */
export function emitArrPresent(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push): void {
  emitArrHas(b, c, pushVec, pushIndex);
  c.refIsNull();
  c.i32Eqz();
}

/** `Get(O, k)` against the LIVE vector: element `i` as a value when `i` is
 * below the vector's current length, else `undefined` (an index the array
 * has shrunk past since the walk captured its length). For the walks that
 * capture the length and may run user code between steps (join's
 * conversions, JSON's toJSON and replacer; design §3.2). (vec, i) on the
 * stack → dyn. */
export function arrGetLive(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("arrGetLive", [b.arrRef(), I32], [b.dynRef()], (idx) => {
    const c = new Code();
    c.localGet(1);
    b.arrLen(c, (x) => x.localGet(0));
    c.i32LtU();
    c.ifResult(b.dynRef());
    emitArrGet(b, c, (x) => x.localGet(0), (x) => x.localGet(1));
    c.else_();
    c.globalGet(b.undefinedGlobal());
    c.end();
    k.mb.setBody(idx, [], c.bytes());
  });
}

/** `Get(O, k)` against the live vector, the operands pushed by the
 * caller: `arrGetLive`'s call. */
export function emitArrGetLive(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push): void {
  pushVec(c);
  pushIndex(c);
  c.call(arrGetLive(b));
}

/** `%w.dyn.deepEqSlots(x, y) → i32`: deep equality of two array SLOTS
 * (`arrHas` reads) — Node's strict and loose deepEqual both tell a hole
 * from `undefined` (design §3.1): two holes are equal, a hole and a
 * value never are, two values compare as deepEqDyn compares them. */
export function deepEqSlots(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("deepEqSlots", [b.dynRef(), b.dynRef()], [I32], (idx) => {
    const c = new Code();
    c.localGet(0);
    c.refIsNull();
    c.localGet(1);
    c.refIsNull();
    c.i32Or();
    c.ifResult(I32);
    c.localGet(0);
    c.refIsNull();
    c.localGet(1);
    c.refIsNull();
    c.i32And();
    c.else_();
    c.localGet(0);
    c.localGet(1);
    c.call(b.deepEqDyn());
    c.end();
    k.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.arrTruncate(vec, n)`: the length becomes `n` (at most the
 * current length; every caller shrinks) and the vacated slots [n, len) are
 * NULLED, so a later growth of the length exposes holes, never the old
 * values (design §2 rule 4): pop, shift, splice and `length =`. */
export function arrTruncate(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("arrTruncate", [b.arrRef(), I32], [], (idx) => {
    const v = k.deps.arrVec();
    const c = new Code();
    const VEC = 0;
    const N = 1;
    const I = 2;
    c.localGet(N);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    b.arrLen(c, (x) => x.localGet(VEC));
    c.i32GeU();
    c.brIf(1);
    emitArrSet(b, c, (x) => x.localGet(VEC), (x) => x.localGet(I), (x) => x.refNull(b.dynT()));
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(VEC);
    c.localGet(N);
    c.structSet(v.struct, VEC_LEN);
    k.mb.setBody(idx, [I32], c.bytes());
  });
}

/** `%w.dyn.arrValues(vec) → vec`: a fresh vector of the elements as
 * VALUES, a hole as `undefined` — CreateListFromArrayLike, which
 * `Function.prototype.apply` runs over its argsArray (design §2 rule 3):
 * the argument vector is never the user's own vector, so an argument read
 * never meets a hole and a callee that changes the array (`a.unshift.apply(a,
 * a)`) does not change its own arguments. */
export function arrValues(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("arrValues", [b.arrRef()], [b.arrRef()], (idx) => {
    const c = new Code();
    const SRC = 0;
    const OUT = 1;
    const I = 2;
    b.pushNewArr(c);
    c.localSet(OUT);
    c.block();
    c.loop();
    c.localGet(I);
    b.arrLen(c, (x) => x.localGet(SRC));
    c.i32GeU();
    c.brIf(1);
    c.localGet(OUT);
    emitArrGet(b, c, (x) => x.localGet(SRC), (x) => x.localGet(I));
    c.call(b.arrPush());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(OUT);
    k.mb.setBody(idx, [b.arrRef(), I32], c.bytes());
  });
}

/** Element `i`'s slot, null when it is a hole: the caller tests presence.
 * In a module that can make typed holes, a slot holding `undefined` passes
 * the typed-gap guard first (header). */
export function emitArrHas(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push): void {
  rawRead(b.arrKit(), c, pushVec, pushIndex);
  if (b.arrKit().deps.holesMade !== undefined) c.call(typedGapGuard(b));
}

/** Element `i`'s slot, null when it is a hole, for a runtime-internal
 * comparison that observes nothing of the program's array (viewSame's
 * snapshot check): no typed-gap guard. */
export function emitArrSlot(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push): void {
  rawRead(b.arrKit(), c, pushVec, pushIndex);
}

/** `%w.dyn.typedGapGuard(slot) → slot` (header, "the typed gap"): stops by
 * name when the slot holds `undefined` and the program has made a typed
 * hole; a hole (null) or any other value passes through. */
function typedGapGuard(b: DynBuilder): number {
  const k = b.arrKit();
  const holesMade = k.deps.holesMade!;
  return k.cached("typedGapGuard", [b.dynRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    c.globalGet(holesMade());
    c.ifVoid();
    c.localGet(0);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(0);
    c.structGet(b.dynT(), DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    k.deps.fence(c, (x) => k.deps.lit(x, TYPED_GAP_STOP));
    c.end();
    c.end();
    c.end();
    c.localGet(0);
    k.mb.setBody(idx, [], c.bytes());
  });
}

/** The typed-gap guard's stop (SEMANTICS.md S119 (b)). */
export const TYPED_GAP_STOP =
  "observing a dynamic array element that holds undefined once the program has made a hole in a typed array (the undefined may be a hole Node keeps, which a dynamic array cannot tell apart once copied — SEMANTICS.md S119)";

/** Element `i`'s slot for a copy into another vector's slot, hole kept. */
export function emitArrMove(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push): void {
  rawRead(b.arrKit(), c, pushVec, pushIndex);
}

/** Element `i` of an internal vector that cannot hold a hole. */
export function emitArrOwn(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push, why: OwnReason): void {
  rawRead(b.arrKit(), c, pushVec, pushIndex);
  if (why !== "nullable" && holeCheckOn()) emitCheck(b, c, `arrOwn(${why})`);
}

/** Element `i` = a value — the UNCHECKED write, C's `d->v.arr.items[i] =
 * ...`. The vector is pushed FRESH by the caller (a preceding pad loop may
 * have grown and REPLACED the buffer, so the buffer read has to happen
 * after it, not before). */
export function emitArrSet(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push, pushValue: Push): void {
  const v = b.arrKit().deps.arrVec();
  pushVec(c);
  c.structGet(v.struct, VEC_BUF);
  pushIndex(c);
  pushValue(c);
  c.arraySet(v.bufType);
}

/** The dyn BUFFER type, for an internal stack that reuses it as raw
 * storage (dyn.ts's ambient-this stack). Its reads go through
 * `emitBufOwn`, never a raw `array.get`. */
export function dynBufType(b: DynBuilder): number {
  return b.arrKit().deps.arrVec().bufType;
}

/** `buf[i]` of an internal stack over the dyn buffer type, (buf, i) on the
 * stack: an internal read (`arrOwn`'s class) of storage that is not a
 * vector. */
export function emitBufOwn(b: DynBuilder, c: Code, why: OwnReason): void {
  c.arrayGet(dynBufType(b));
  if (why !== "nullable" && holeCheckOn()) emitCheck(b, c, `bufOwn(${why})`);
}

/** A raw run copy between two internal stacks over the dyn buffer type
 * (array.copy's operands on the stack): a growth copy, holes kept. */
export function emitBufCopyOwn(b: DynBuilder, c: Code): void {
  const t = dynBufType(b);
  c.arrayCopy(t, t);
}

/** How a generic vector helper (arrays.ts, sort.ts) reads one element:
 * the four accessor classes, for a raw (buf, i) already on the stack. */
export type ElemClass = "get" | "has" | "move" | "own";
/** How a generic vector helper copies a run of elements between buffers
 * (array.copy's operands already on the stack): "preserve" keeps holes
 * (slice, splice, growth, a sort's work buffer), "fill" makes values
 * (toReversed, toSpliced, with, spread into an array). */
export type CopyClass = "preserve" | "fill";

/** The element hooks arrays.ts and sort.ts take (VecDeps.dynElems): for a
 * vector over dyn slots (keys "dyn" and "vec(dyn)", one wasm type) every
 * element read and run copy is named by its class here. A "get" read maps
 * a hole to `undefined`, as `arrGet` does; a "fill" copy writes
 * `undefined` where the source has a hole; "has", "move" and "preserve"
 * keep the slot. */
export interface DynElemHooks {
  /** Is `v` a vector over dyn slots? */
  owns(v: VecInfo): boolean;
  /** One element read of class `cls`, (buf, i) on the stack. */
  read(c: Code, v: VecInfo, cls: ElemClass): void;
  /** One run copy of class `cls`, array.copy's operands on the stack. */
  copy(c: Code, v: VecInfo, cls: CopyClass): void;
  /** Pushes the element's `undefined`: the undefined box, never a null
   * slot (which is a hole). */
  undef(c: Code): void;
  /** The length limit of a dyn-slot vector's growth (S152, vec-grow.ts). */
  growLimit: VecGrowLimit;
}

/** `%w.dyn.holeToUndef(d) → d`: a slot as a value (a hole, null, reads as
 * the undefined box). The generic helpers' "get" read, whose (buf, i)
 * arrive on the stack. */
function holeToUndef(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("holeToUndef", [b.dynRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    c.blockResult(b.dynRef());
    c.localGet(0);
    c.brOnNonNull(0);
    c.globalGet(b.undefinedGlobal());
    c.end();
    k.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.vecCopyFill(dst, d, src, s, n)`: array.copy's run copy, then
 * every hole the run brought into dst[d, d + n) becomes `undefined` — the
 * value-making copies (toSpliced, with, spread into an array). */
function vecCopyFill(b: DynBuilder): number {
  const k = b.arrKit();
  const bufT = k.deps.arrVec().bufType;
  const buf = { kind: "ref" as const, nullable: true, typeIndex: bufT };
  return k.cached("vecCopyFill", [buf, I32, buf, I32, I32], [], (idx) => {
    const c = new Code();
    const DST = 0;
    const D = 1;
    const N = 4;
    const END = 5;
    for (let i = 0; i < 5; i++) c.localGet(i);
    c.arrayCopy(bufT, bufT);
    c.localGet(D);
    c.localGet(N);
    c.i32Add();
    c.localSet(END);
    c.block();
    c.loop();
    c.localGet(D);
    c.localGet(END);
    c.i32GeU();
    c.brIf(1);
    c.localGet(DST);
    c.localGet(D);
    c.arrayGet(bufT);
    c.refIsNull();
    c.ifVoid();
    c.localGet(DST);
    c.localGet(D);
    c.globalGet(b.undefinedGlobal());
    c.arraySet(bufT);
    c.end();
    c.localGet(D);
    c.i32Const(1);
    c.i32Add();
    c.localSet(D);
    c.br(0);
    c.end();
    c.end();
    k.mb.setBody(idx, [I32], c.bytes());
  });
}

/** The hooks, over the builder `b()` gives: resolved only when an
 * element read or copy is emitted, so wiring them into VecBuilder
 * declares nothing early. */
export function dynElemHooks(b: () => DynBuilder): DynElemHooks {
  return {
    owns: (v) => v.key === "dyn" || v.key === "vec(dyn)",
    read: (c, v, cls) => {
      c.arrayGet(v.bufType);
      if (cls === "get") c.call(holeToUndef(b()));
      // As emitArrOwn: an internal read ("own", which has no "nullable"
      // reason here) is checked. A value read ("get") maps a hole to
      // undefined above, so it has nothing left to check.
      if (cls === "own" && holeCheckOn()) emitCheck(b(), c, `vec ${v.key} ${cls}`);
    },
    copy: (c, v, cls) => {
      if (cls === "fill") c.call(vecCopyFill(b()));
      else c.arrayCopy(v.bufType, v.bufType);
    },
    undef: (c) => c.globalGet(b().undefinedGlobal()),
    growLimit: denseLimit(b),
  };
}

/** One element read of a generic vector, (buf, i) on the stack: packed
 * storage unsigned, a dyn-slot vector through `hooks` by class, any other
 * a plain `array.get`. arrays.ts's reads that a hole changes go here. */
export function emitVecRead(c: Code, v: VecInfo, hooks: DynElemHooks | undefined, cls: ElemClass): void {
  if (v.storage === "i8" || v.storage === "i16") c.arrayGetU(v.bufType);
  else if (hooks?.owns(v) === true) hooks.read(c, v, cls);
  else c.arrayGet(v.bufType);
}

/** One run copy between two buffers of `v`'s type, array.copy's operands
 * on the stack: a dyn-slot vector through `hooks` by class. arrays.ts's
 * value-making copies (spread, toSpliced, with) go here; its growth,
 * slice and splice copies keep holes and stay raw (class C). */
export function emitVecCopy(c: Code, v: VecInfo, hooks: DynElemHooks | undefined, cls: CopyClass): void {
  if (hooks?.owns(v) === true) hooks.copy(c, v, cls);
  else c.arrayCopy(v.bufType, v.bufType);
}

/** A dyn array value's length and elements in asm.ts's `$` form, for the
 * builders that see dynamic values only through their deps (tls.ts,
 * dgram.ts): the length field and the accessors, never the buffer.
 *
 * The payload is the ARR value's vector by a DIRECT cast of its ref field,
 * exactly the unbox these builders emitted before H0 (the same bytes), and
 * not `arrPayload`: under live views that calls `arrOf()`, which
 * snapshots a view's array — a new array per call, here per element, and a
 * behaviour change H0 does not make. The cast is O(1) per use. A live view
 * reaching these options (tls ca/cert/key/crl, a dgram buffer list) fails
 * the cast as it did before H0; that is recorded in the audit (§11), not
 * changed here. */
export interface DynArrX {
  /** The length of the ARR value `d` pushes, as an i32. */
  len($: A, d: X): X;
  /** Element `i` of the ARR value `d` pushes, as a JS value (arrGet). */
  get($: A, d: X, i: X): X;
}

/** The `$`-form reads over builder `b`. */
export function dynArrX(b: DynBuilder): DynArrX {
  const vecOf = (c: Code, d: X): void => {
    d();
    c.structGet(b.dynT(), DYN_REF);
    c.refCast(b.arrKit().deps.arrVec().struct);
  };
  return {
    len: ($, d) => $.raw((c) => b.arrLen(c, () => vecOf(c, d))),
    get: ($, d, i) => $.raw((c) => b.arrGet(c, () => vecOf(c, d), () => i())),
  };
}

/** `delete a[i]` of an in-range element of the ARR value `pushDyn` pushes
 * (om/delete.ts's delete, its ARR arm; `pushIndex` the canonical index):
 * the slot becomes a hole, as in Node, and the caller answers `true`. A
 * view (a typed array shared as a dynamic value, S115) refuses by name
 * through `fence`: its typed storage has no hole to write, and the
 * snapshot payload would swallow the write. */
export function emitDeleteElement(b: DynBuilder, c: Code, pushDyn: Push, pushIndex: Push, fence: (c: Code, msg: string) => void): void {
  if (b.viewsLive) {
    b.isView(c, pushDyn);
    c.ifVoid();
    fence(c, "'delete' of an element of an array shared from typed code (the hole Node leaves; typed storage has none — SEMANTICS.md S115) is not supported yet");
    c.end();
  }
  emitArrSet(b, c, (x) => b.arrPayload(x, pushDyn), pushIndex, (x) => x.refNull(b.dynT()));
}

/** The largest length a write that leaves holes may grow a dynamic array
 * to (SEMANTICS.md S152, design §3.3): the gap is allocated densely, one
 * slot per hole, so a far write stops by name above this instead of
 * failing the allocation. Measured on both lanes in the design note. */
export const DENSE_GROW_LIMIT = 2 ** 26;

/** `arrGrow`'s stop above the limit (SEMANTICS.md S152). */
export const DENSE_GROW_STOP =
  `a write that grows a dynamic array past ${DENSE_GROW_LIMIT} elements while leaving holes (Node keeps a sparse array; this build allocates every hole — SEMANTICS.md S152) is not supported`;

/** The stop of every OTHER growth past the limit — push, unshift, splice,
 * concat and spread appends, an append at the end (SEMANTICS.md S152): no
 * dynamic array's storage is allocated past it on either lane. */
export const DENSE_LIMIT_STOP =
  `growing a dynamic array past ${DENSE_GROW_LIMIT} elements (this build's limit on an array's storage — SEMANTICS.md S152) is not supported`;

/** The limit as the vector helpers take it (vec-grow.ts), over the
 * builder `b()` gives, resolved only when a growth is emitted. */
function denseLimit(b: () => DynBuilder): VecGrowLimit {
  return {
    max: DENSE_GROW_LIMIT,
    stop: (c) => {
      const deps = b().arrKit().deps;
      deps.fence(c, (x) => deps.lit(x, DENSE_LIMIT_STOP));
    },
  };
}

/** `%w.dyn.arrGrow(vec, n f64)`: the length becomes `n`, which is past the
 * current length, and every new slot is a hole — a write past the end
 * (the caller then stores slot n - 1) or a growing `length =`. Above
 * `DENSE_GROW_LIMIT` it stops by name. The new slots need no store: a
 * fresh buffer is null by default, and every slot at or past the length
 * of the old one was nulled when the length last fell (`arrTruncate`,
 * design rule 4). Capacity grows to max(2 * capacity | 4, n), the vec
 * helpers' rule, capped at the limit (vec-grow.ts). */
export function arrGrow(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("arrGrow", [b.arrRef(), F64], [], (idx) => {
    const v = k.deps.arrVec();
    const c = new Code();
    const VEC = 0;
    const NF = 1;
    const N = 2;
    const CAP = 3;
    const NB = 4;
    c.localGet(NF);
    c.f64Const(DENSE_GROW_LIMIT);
    c.f64Gt();
    c.ifVoid();
    k.deps.fence(c, (x) => k.deps.lit(x, DENSE_GROW_STOP));
    c.return_();
    c.end();
    c.localGet(NF);
    c.i32TruncF64U();
    c.localSet(N);
    c.localGet(N);
    c.localGet(VEC);
    c.structGet(v.struct, VEC_BUF);
    c.arrayLen();
    c.i32GtU();
    c.ifVoid();
    emitCapClamp(c, denseLimit(() => b), (x) => {
      emitDoubledCap(x, (y) => {
        y.localGet(VEC);
        y.structGet(v.struct, VEC_BUF);
        y.arrayLen();
      });
      x.localTee(CAP);
      x.localGet(N);
      x.localGet(CAP);
      x.localGet(N);
      x.i32GtU();
      x.select();
    });
    c.arrayNewDefault(v.bufType);
    c.localSet(NB);
    c.localGet(NB);
    c.i32Const(0);
    c.localGet(VEC);
    c.structGet(v.struct, VEC_BUF);
    c.i32Const(0);
    b.arrLen(c, (x) => x.localGet(VEC));
    c.arrayCopy(v.bufType, v.bufType);
    c.localGet(VEC);
    c.localGet(NB);
    c.refAsNonNull();
    c.structSet(v.struct, VEC_BUF);
    c.end();
    c.localGet(VEC);
    c.localGet(N);
    c.structSet(v.struct, VEC_LEN);
    k.mb.setBody(idx, [I32, I32, { kind: "ref", nullable: true, typeIndex: v.bufType }], c.bytes());
  });
}
