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
 * H0 (this unit) introduces the four names with NO behaviour change: no
 * writer in dynamic code makes a null slot yet, so every accessor emits the
 * raw read and module bytes are unchanged. H1 makes `arrGet` map a hole to
 * `undefined` HERE, in `emitArrGet`, one place, and teaches the H and C
 * callers their presence tests; H2 adds the writers. `arrAt`, the old raw
 * read, is gone, so TypeScript rejects a caller that has not chosen.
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
 * like U8's SCRIPTC_WASM_SHAPE_CHECK). Every `arrGet` result and every
 * `arrOwn` read whose reason says the vector holds values (a call's
 * arguments, a key list, an entry pair) is asserted non-null — or null only
 * with an exception pending, the dyn calling convention's marker — and a
 * violation stops the program by name: the accessor and the compiler source
 * line that emitted the read. A stored value is covered by the read that
 * produced it: values reach a store only through these accessors or a call
 * result (null there means pending). Off, it emits nothing.
 *
 * Before H1 no program reaches a null slot below `len`: every producer of
 * one refuses by name first (an `any[]` index write or `length` grown past
 * the end, SC1090; `new Array(n)`, SC2020; `Array.from({ length })`,
 * SC2011) and dynamic code pads gaps with `undefined`. So the check is
 * silent on today's programs, and its stop is witnessed by a direct build
 * (wasm-dyn-array-check-stop.test.ts). Once H1 lifts those refusals, a
 * "get" read of a hole that was not mapped stops here by name. */
import { DYN_REF, type DynBuilder } from "./dyn.js";
import { Code } from "./code.js";
import type { VecInfo } from "./arrays.js";
import type { A, X } from "./asm.js";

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

/** Element `i` as a JS value — a hole reads as `undefined` (from H1; H0
 * has no hole writer, so it is the raw read). See the header. */
export function emitArrGet(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push): void {
  rawRead(b.arrKit(), c, pushVec, pushIndex);
  if (holeCheckOn()) emitCheck(b, c, "arrGet");
}

/** Element `i`'s slot, null when it is a hole: the caller tests presence. */
export function emitArrHas(b: DynBuilder, c: Code, pushVec: Push, pushIndex: Push): void {
  rawRead(b.arrKit(), c, pushVec, pushIndex);
}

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
 * element read and run copy is named by its class here. In H0 each emits
 * exactly what the helpers emitted before; H1 gives "get" and "fill" the
 * hole mapping. */
export interface DynElemHooks {
  /** Is `v` a vector over dyn slots? */
  owns(v: VecInfo): boolean;
  /** One element read of class `cls`, (buf, i) on the stack. */
  read(c: Code, v: VecInfo, cls: ElemClass): void;
  /** One run copy of class `cls`, array.copy's operands on the stack. */
  copy(c: Code, v: VecInfo, cls: CopyClass): void;
}

/** The hooks, over the builder `b()` gives: resolved only when check mode
 * emits, so wiring them into VecBuilder declares nothing early. */
export function dynElemHooks(b: () => DynBuilder): DynElemHooks {
  return {
    owns: (v) => v.key === "dyn" || v.key === "vec(dyn)",
    read: (c, v, cls) => {
      c.arrayGet(v.bufType);
      // As emitArrGet and emitArrOwn: a value read ("get") and an internal
      // read ("own", which has no "nullable" reason here) are checked.
      if ((cls === "get" || cls === "own") && holeCheckOn()) emitCheck(b(), c, `vec ${v.key} ${cls}`);
    },
    copy: (c, v) => {
      c.arrayCopy(v.bufType, v.bufType);
    },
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
