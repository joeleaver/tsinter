/* Assembler part: a tuple type that meets its array type (the IR shape's
 * `opens`), laid out so the tuple IS an array.
 *
 * Its struct extends the array's vector struct: the vector's own fields
 * first (length, buffer, then the identity-hash, integrity-level and extras
 * slots, so both types name ONE set of them), then the elements inline.
 *
 *   closed (length -1)  the elements are the inline fields; the buffer is
 *                       the module's shared empty one. What a new tuple is.
 *   opened (length >= 0) the elements are in the buffer, as in any array.
 *
 * `tupleOpen` (below) moves a closed tuple's elements into a fresh buffer,
 * once; the pointer never changes. Code compiled for the array type only
 * ever holds opened values. Code compiled for the tuple type tests the
 * length at every element access.
 *
 * `opens: "either"`: the tuple type's slots can also hold a plain array (a
 * `number[]` handed back where a tuple was declared), so its reference type
 * is the vector struct itself, and a closed access casts first.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrRecordShape, type IrType, type SrcLoc, arrayOf } from "../../../../ir/nodes.js";
import type { VecInfo } from "../../arrays.js";
import { Code } from "../../code.js";
import { EQ_HEAP } from "../../dynb/layout.js";
import type { FieldType, ValType } from "../../module.js";
import type { TupleRecordInfo } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

const LEN = 0;
const BUF = 1;
/** The length of a closed tuple. */
const CLOSED = -1;

/** An opening tuple's layout (TupleRecordInfo.open). */
export interface TupleOpenLayout {
  shapeId: string;
  /** The array's vector, whose struct `ext` extends. */
  vec: VecInfo;
  /** The struct a tuple is allocated as. */
  ext: number;
  /** Whether a slot of the tuple type can hold a plain array. */
  either: boolean;
  /** Where the inline elements start: past the vector's fields. */
  base: number;
  elemVals: ValType[];
}

/** The array type an opening tuple shape extends; null for any other shape. */
export function openedArrayType(shape: IrRecordShape): (IrType & { kind: "array" }) | null {
  return shape.opens === undefined ? null : (arrayOf(shape.fields[0]!.type) as IrType & { kind: "array" });
}

/** The opening tuple shapes of a module, by id, with those array types. */
export function openedArrayTypes(mod: { records?: readonly IrRecordShape[] }): Map<string, IrType & { kind: "array" }> {
  const out = new Map<string, IrType & { kind: "array" }>();
  for (const shape of mod.records ?? []) {
    const t = openedArrayType(shape);
    if (t !== null) out.set(shape.id, t);
  }
  return out;
}

/** An element's position, which is its field's name. */
function position(name: string): number {
  return Number(name);
}

function pushDefault(c: Code, t: ValType): void {
  if (t.kind === "i32") c.i32Const(0);
  else if (t.kind === "f64") c.f64Const(0);
  else if (t.kind === "ref") c.refNull(t.typeIndex);
  else throw new Error(`wasm emitter bug: no default for a tuple element of kind ${t.kind}`);
}

export const tupleOpenPart = {
  /** The vector struct's own fields, as an extending struct repeats them. */
  vecFields(v: VecInfo): FieldType[] {
    const entry = this.mb.structFields(v.struct);
    this.mb.openStruct(v.struct);
    return entry;
  },

  /** The layout of an opening shape over its (already interned) vector:
   * the struct's fields, and what the accessor needs of it. */
  tupleOpenFields(shape: IrRecordShape, vec: VecInfo): { fields: FieldType[]; layout: Omit<TupleOpenLayout, "ext"> } {
    const head = this.vecFields(vec);
    const byPos = [...shape.fields].sort((a, b) => position(a.name) - position(b.name));
    const elemVals = byPos.map((f) => this.mapTypeSoft(f.type));
    return {
      fields: [...head, ...elemVals.map((storage) => ({ storage, mutable: true }))],
      layout: { shapeId: shape.id, vec, either: shape.opens === "either", base: head.length, elemVals },
    };
  },

  /** An opening tuple's reference type: what its slots hold. */
  tupleOpenRef(o: TupleOpenLayout): ValType {
    return { kind: "ref", nullable: true, typeIndex: o.either ? o.vec.struct : o.ext };
  },

  /** The one empty buffer every closed tuple of this vector points at (the
   * vector's buffer field holds no null). Nothing writes it: its length is
   * 0, and opening replaces it. */
  tupleEmptyBuf(v: VecInfo): number {
    const hit = this.tupleEmptyBufs.get(v.bufType);
    if (hit !== undefined) return hit;
    const init = new Code();
    init.arrayNewFixed(v.bufType, 0);
    const g = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: v.bufType }, false, (w) => w.raw(init.bytes()));
    this.tupleEmptyBufs.set(v.bufType, g);
    return g;
  },

  /** [] → [a closed tuple's own fields], what comes before its elements
   * in `struct.new`. */
  emitTupleOpenHeader(c: Code, o: TupleOpenLayout): void {
    c.i32Const(CLOSED);
    c.globalGet(this.tupleEmptyBuf(o.vec));
    // The identity-hash and level slots, then the extras table.
    const zeros = o.base - 2 - (o.vec.extras !== null ? 1 : 0);
    for (let i = 0; i < zeros; i++) c.i32Const(0);
    if (o.vec.extras !== null) c.refNull(EQ_HEAP);
  },

  /** [] → [tuple ref]: a closed tuple, every element at its default. */
  emitTupleOpenAlloc(c: Code, o: TupleOpenLayout): void {
    this.emitTupleOpenHeader(c, o);
    for (const t of o.elemVals) pushDefault(c, t);
    c.structNew(o.ext);
  },

  /** [] → [i32]: whether the tuple `pushRef` leaves is closed. */
  emitTupleClosed(c: Code, o: TupleOpenLayout, pushRef: () => void): void {
    pushRef();
    c.structGet(o.vec.struct, LEN);
    c.i32Const(0);
    c.i32LtS();
  },

  /** [] → [ext ref]: a value known to be closed, as its own struct. */
  emitTupleExt(c: Code, o: TupleOpenLayout, pushRef: () => void): void {
    pushRef();
    if (o.either) c.refCast(o.ext);
  },

  /** [ext ref, known to be closed] → [element]. */
  emitTupleClosedGet(c: Code, o: TupleOpenLayout, name: string): void {
    c.structGet(o.ext, o.base + position(name));
  },

  /** `%w.tup.fit.<shape>`: (vector) → (). Stops the program by name when
   * an OPENED tuple's length is no longer its arity (SEMANTICS.md S164). */
  tupleFitFn(o: TupleOpenLayout): number {
    return this.tupleOpenFn(`fit:${o.shapeId}`, [this.vecs.vecRef(o.vec)], [], (c) => {
      c.localGet(0);
      c.structGet(o.vec.struct, LEN);
      c.i32Const(o.elemVals.length);
      c.i32Ne();
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, `reading a whole tuple of ${o.elemVals.length} elements whose length an array alias changed is not supported yet (SEMANTICS.md S164)`));
      c.end();
    });
  },

  /** [] → [element]: reads one, `pushRef` leaving the tuple (up to three
   * times). Unless `single`, the reader counts on the arity: a resized
   * tuple stops. */
  emitTupleOpenGet(c: Code, o: TupleOpenLayout, name: string, single: boolean, pushRef: () => void): void {
    const i = position(name);
    this.emitTupleClosed(c, o, pushRef);
    c.ifResult(o.elemVals[i]!);
    this.emitTupleExt(c, o, pushRef);
    c.structGet(o.ext, o.base + i);
    c.else_();
    if (!single) {
      pushRef();
      c.call(this.tupleFitFn(o));
    }
    // The array's own read: past a shortened end it answers undefined (S119).
    pushRef();
    c.f64Const(i);
    c.call(this.vecs.getOrUndef(o.vec));
    c.end();
  },

  /** [] → []: writes one, `pushRef` and `pushValue` leaving the tuple and
   * the value. */
  emitTupleOpenSet(c: Code, o: TupleOpenLayout, name: string, pushRef: () => void, pushValue: () => void): void {
    const i = position(name);
    this.emitTupleClosed(c, o, pushRef);
    c.ifVoid();
    this.emitTupleExt(c, o, pushRef);
    pushValue();
    c.structSet(o.ext, o.base + i);
    c.else_();
    pushRef();
    c.structGet(o.vec.struct, LEN);
    c.i32Const(i);
    c.i32LeS();
    c.ifVoid();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, `writing position ${i} of a tuple an array alias made shorter is not supported yet (SEMANTICS.md S164)`));
    c.end();
    pushRef();
    c.f64Const(i);
    pushValue();
    c.call(this.vecs.set(o.vec));
    c.end();
  },

  /** `%w.tup.get.<shape>.<i>`: (tuple) → element, for the readers outside
   * a function body being lowered, which have no scratch local. They read
   * whole tuples (JSON, a dynamic copy): a resized one stops. */
  tupleOpenGetFn(o: TupleOpenLayout, name: string): number {
    return this.tupleOpenFn(`get:${o.shapeId}:${name}`, [this.tupleOpenRef(o)], [o.elemVals[position(name)]!], (c) =>
      this.emitTupleOpenGet(c, o, name, false, () => c.localGet(0)));
  },

  /** `%w.tup.set.<shape>.<i>`: (tuple, element) → (). */
  tupleOpenSetFn(o: TupleOpenLayout, name: string): number {
    return this.tupleOpenFn(`set:${o.shapeId}:${name}`, [this.tupleOpenRef(o), o.elemVals[position(name)]!], [], (c) =>
      this.emitTupleOpenSet(c, o, name, () => c.localGet(0), () => c.localGet(1)));
  },

  /** `%w.tup.open.<shape>`: (tuple) → the same object as its array type.
   * A slot's undefined (a null reference) passes through. */
  tupleOpenHelper(o: TupleOpenLayout): number {
    return this.tupleOpenFn(`open:${o.shapeId}`, [this.tupleOpenRef(o)], [this.vecs.vecRef(o.vec)], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.refNull(o.vec.struct);
      c.return_();
      c.end();
      this.emitTupleClosed(c, o, () => c.localGet(0));
      c.ifVoid();
      c.localGet(0);
      for (let i = 0; i < o.elemVals.length; i++) {
        this.emitTupleExt(c, o, () => c.localGet(0));
        c.structGet(o.ext, o.base + i);
      }
      // A packed element (boolean: i8) narrows here as any element store does.
      c.arrayNewFixed(o.vec.bufType, o.elemVals.length);
      c.structSet(o.vec.struct, BUF);
      c.localGet(0);
      c.i32Const(o.elemVals.length);
      c.structSet(o.vec.struct, LEN);
      c.end();
      c.localGet(0);
    });
  },

  tupleOpenFn(key: string, params: ValType[], results: ValType[], build: (c: Code) => void): number {
    const hit = this.tupleOpenFns.get(key);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.tup.${key}`);
    this.tupleOpenFns.set(key, idx);
    const c = new Code();
    build(c);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** In a function body being lowered: [tuple ref] → [element], the
   * closed/open branch inline. */
  emitTupleGetInline(info: TupleRecordInfo, name: string, single: boolean): void {
    const o = info.open;
    const code = this.fn.code;
    if (o === null) {
      info.elems.get(code, name);
      return;
    }
    const ref = this.tupleOpenRef(o);
    const r = this.acquireScratch(ref);
    code.localSet(r);
    this.emitTupleOpenGet(code, o, name, single, () => code.localGet(r));
    this.releaseScratch(ref, r);
  },

  /** [tuple ref, element] → [], the branch inline. */
  emitTupleSetInline(info: TupleRecordInfo, name: string): void {
    const o = info.open;
    const code = this.fn.code;
    if (o === null) {
      info.elems.set(code, name);
      return;
    }
    const ref = this.tupleOpenRef(o);
    const val = o.elemVals[position(name)]!;
    const v = this.acquireScratch(val);
    const r = this.acquireScratch(ref);
    code.localSet(v);
    code.localSet(r);
    this.emitTupleOpenSet(code, o, name, () => code.localGet(r), () => code.localGet(v));
    this.releaseScratch(ref, r);
    this.releaseScratch(val, v);
  },

  /** `%w.tup.len.<shape>`: (tuple) → f64, the arity while closed. */
  tupleOpenLenFn(o: TupleOpenLayout): number {
    return this.tupleOpenFn(`len:${o.shapeId}`, [this.tupleOpenRef(o)], [{ kind: "f64" }], (c) => {
      this.emitTupleClosed(c, o, () => c.localGet(0));
      c.ifResult({ kind: "f64" });
      c.f64Const(o.elemVals.length);
      c.else_();
      c.localGet(0);
      c.structGet(o.vec.struct, LEN);
      c.f64ConvertI32S();
      c.end();
    });
  },

  /** `%w.tup.check.<shape>`: (tuple) → the tuple, its length its arity. */
  tupleCheckFn(o: TupleOpenLayout): number {
    return this.tupleOpenFn(`check:${o.shapeId}`, [this.tupleOpenRef(o)], [this.tupleOpenRef(o)], (c) => {
      this.emitTupleClosed(c, o, () => c.localGet(0));
      c.i32Eqz();
      c.ifVoid();
      c.localGet(0);
      c.call(this.tupleFitFn(o));
      c.end();
      c.localGet(0);
    });
  },

  /** `tupleOpen` (the tuple as its array type, the same object),
   * `tupleLength` and `tupleCheck`: [tuple ref] → their value. */
  emitTupleOp(kind: "tupleOpen" | "tupleLength" | "tupleCheck", shapeId: string, loc: SrcLoc): void {
    const info = this.recordInfo(shapeId, loc, false);
    if (info === null) {
      this.fn.code.unreachable();
      return;
    }
    if (!info.tuple || info.open === null) throw new Error(`wasm emitter bug: ${kind} of shape ${shapeId}, which is not laid out as an array`);
    const o = info.open;
    this.fn.code.call(kind === "tupleOpen" ? this.tupleOpenHelper(o) : kind === "tupleLength" ? this.tupleOpenLenFn(o) : this.tupleCheckFn(o));
  },
} satisfies ThisType<Assembler> & PartMethods;

type Part = typeof tupleOpenPart;
declare module "../../emitter.js" {
  interface Assembler {
    vecFields: Part["vecFields"];
    tupleOpenFields: Part["tupleOpenFields"];
    tupleOpenRef: Part["tupleOpenRef"];
    tupleEmptyBuf: Part["tupleEmptyBuf"];
    emitTupleOpenHeader: Part["emitTupleOpenHeader"];
    emitTupleOpenAlloc: Part["emitTupleOpenAlloc"];
    emitTupleClosedGet: Part["emitTupleClosedGet"];
    emitTupleClosed: Part["emitTupleClosed"];
    emitTupleExt: Part["emitTupleExt"];
    emitTupleOpenGet: Part["emitTupleOpenGet"];
    emitTupleOpenSet: Part["emitTupleOpenSet"];
    tupleOpenGetFn: Part["tupleOpenGetFn"];
    tupleOpenSetFn: Part["tupleOpenSetFn"];
    tupleOpenHelper: Part["tupleOpenHelper"];
    tupleOpenFn: Part["tupleOpenFn"];
    emitTupleGetInline: Part["emitTupleGetInline"];
    emitTupleSetInline: Part["emitTupleSetInline"];
    tupleFitFn: Part["tupleFitFn"];
    tupleOpenLenFn: Part["tupleOpenLenFn"];
    tupleCheckFn: Part["tupleCheckFn"];
    emitTupleOp: Part["emitTupleOp"];
  }
}
