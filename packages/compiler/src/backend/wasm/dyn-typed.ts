/* Typed arrays crossing the dynamic boundary (census item 10, PR 1).
 *
 * A Uint32Array, Int32Array, Float32Array or Float64Array held in a
 * dynamic value is a
 * JSVAL-tagged `$dynTyped { bytes, elem }` (dyn.ts typedT, unit I). Unit I
 * built the entrance: the static value's `$bytes` boxed by reference. This
 * module is the way back and the writes:
 *
 *   - the EXIT (dynCheck / dynMatch of a non-u8 `bytes` type): the
 *     `$dynTyped` of the same element kind hands back the very `$bytes` it
 *     holds, so a write on either side is seen on the other and `===`
 *     holds across any number of crossings, as in Node (SEMANTICS.md S014's
 *     bytes amendment). A value of another kind (a plain Array, a typed
 *     array of another element type) fails the check, which ends the
 *     program at the checked boundary's uncaught SC1100 fence, "expected
 *     Float32Array at $, got Uint32Array" (S009's validated exit, S122;
 *     Node has no boundary and runs on with the value);
 *   - the dynamic-side INDEX WRITE (`d[i] = v` on a dynamic typed array):
 *     a canonical index in range converts and stores through
 *     typed/element.ts's element write; one out of range, and a canonical
 *     numeric key that is no index ("-1", "1.5", "NaN"), are ignored, as
 *     in Node (SEMANTICS.md S043's unit I amendment);
 *   - LIVENESS: which modules can hold a `$dynTyped` at all.
 *
 * The emitter and dyn.ts keep only the dispatch hooks. */
import type { IrRecordShape, IrType, IrUnionDef } from "../../ir/nodes.js";
import type { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { TYPED_ELEMS } from "./dynb/names.js";
import { DK, DYN_KIND, DYN_REF } from "./dynb/layout.js";
import { I32 } from "./module.js";

export type TypedElem = "u32" | "i32" | "f32" | "f64";

/** The `$dynTyped` elem code of a non-u8 kind (dynb/names.ts TYPED_ELEMS). */
export function typedElemCode(elem: TypedElem): number {
  return TYPED_ELEMS.find(([e]) => e === elem)![1];
}

/** The constructor name of a non-u8 kind: the exit's "expected" noun. */
export function typedElemName(elem: TypedElem): string {
  return TYPED_ELEMS.find(([e]) => e === elem)![2];
}

/** Does a value of static type `t` carry (or, for a function, take or
 * give) a non-u8 typed array? A crossing of such a type is what puts a
 * `$dynTyped` into, or takes one out of, a dynamic value: a bare typed
 * array, a union arm, a record field (bridge.ts's `MeshOut`), an array
 * element, a function's parameter or result (a boxed `meshCheck`), a
 * promise payload. `named` holds the record and union ids that carry one
 * (typedCarrierIds). */
export function typeCarriesTypedArray(t: IrType, named: ReadonlySet<string>): boolean {
  switch (t.kind) {
    case "bytes":
      return t.elem !== "u8";
    case "array":
      return typeCarriesTypedArray(t.elem, named);
    case "promise":
      return typeCarriesTypedArray(t.inner, named);
    case "func":
      return t.params.some((p) => typeCarriesTypedArray(p, named)) || typeCarriesTypedArray(t.ret, named);
    case "record":
      return named.has(t.shapeId);
    case "union":
      return named.has(t.unionId);
    default:
      return false;
  }
}

/** The record and union ids whose values carry a non-u8 typed array,
 * directly or through other named types: the least fixpoint, so a
 * recursive shape carries one only if some member really does. */
export function typedCarrierIds(records: readonly IrRecordShape[], unions: readonly IrUnionDef[]): Set<string> {
  const named = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const r of records) {
      if (named.has(r.id)) continue;
      if (r.fields.some((f) => typeCarriesTypedArray(f.type, named)) ||
          (r.indexValue !== undefined && typeCarriesTypedArray(r.indexValue, named))) {
        named.add(r.id);
        changed = true;
      }
    }
    for (const u of unions) {
      if (named.has(u.id)) continue;
      if (u.arms.some((a) => typeCarriesTypedArray(a, named))) {
        named.add(u.id);
        changed = true;
      }
    }
  }
  return named;
}

/** Is the IR node `rec` a crossing that can move a non-u8 typed array
 * between the static and the dynamic world: a dynFrom / jsMarshal of a
 * carrying value, or a dynCheck / jsExit into a carrying type. */
export function isTypedCrossing(rec: Record<string, unknown>, named: ReadonlySet<string>): boolean {
  const kind = rec["kind"];
  if (kind === "jsMarshal" || kind === "dynFrom") {
    const t = (rec["value"] as { type?: IrType } | undefined)?.type;
    return t !== undefined && typeCarriesTypedArray(t, named);
  }
  if (kind === "dynCheck" || kind === "jsExit") {
    const t = rec["type"] as IrType | undefined;
    return t !== undefined && typeCarriesTypedArray(t, named);
  }
  return false;
}

/** With the walker's `$dyn` in local 0 (non-null), leaves i32: is it a
 * dynamic typed array of element kind `elem`. */
export function emitTypedIs(c: Code, b: DynBuilder, elem: TypedElem): void {
  const dynT = b.dynT();
  const typedT = b.typedT();
  c.localGet(0);
  c.structGet(dynT, DYN_KIND);
  c.i32Const(DK.JSVAL);
  c.i32Eq();
  c.ifResult(I32);
  c.localGet(0);
  c.structGet(dynT, DYN_REF);
  c.refTest(typedT);
  c.ifResult(I32);
  c.localGet(0);
  c.structGet(dynT, DYN_REF);
  c.refCast(typedT);
  c.structGet(typedT, 1);
  c.i32Const(typedElemCode(elem));
  c.i32Eq();
  c.else_();
  c.i32Const(0);
  c.end();
  c.else_();
  c.i32Const(0);
  c.end();
}

/** The dynCheck walker body for a non-u8 `bytes` target: `fail()` (the
 * walker's path-annotated failure: the uncaught SC1100 fence) unless the
 * value in local 0 is a dynamic typed array of that kind, then its
 * `$bytes`, the very struct the dynamic value holds. */
export function emitTypedExit(c: Code, b: DynBuilder, elem: TypedElem, fail: () => void): void {
  emitTypedIs(c, b, elem);
  c.i32Eqz();
  c.ifVoid();
  fail();
  c.end();
  c.localGet(0);
  c.structGet(b.dynT(), DYN_REF);
  c.refCast(b.typedT());
  c.structGet(b.typedT(), 0);
}

/** With a dynamic typed array in local 0, pushes its constructor name
 * (`lit` pushes a string literal): the noun a failed check reports
 * ("got Uint32Array"), the static side's dynDescOf spelling. Each arm
 * returns it from the enclosing function. */
export function emitTypedNameReturn(c: Code, b: DynBuilder, lit: (c: Code, s: string) => void): void {
  const typedT = b.typedT();
  for (const [, code, name] of TYPED_ELEMS) {
    c.localGet(0);
    c.structGet(b.dynT(), DYN_REF);
    c.refCast(typedT);
    c.structGet(typedT, 1);
    c.i32Const(code);
    c.i32Eq();
    c.ifVoid();
    lit(c, name);
    c.return_();
    c.end();
  }
  c.unreachable();
}

/** What the index write needs from dyn.ts and the emitter. */
export interface TypedKeySetFrame {
  c: Code;
  b: DynBuilder;
  /** Locals: the receiver `$dyn` (a dynamic typed array), the key
   * string, the value `$dyn`, and two i32 scratch locals. */
  d: number;
  key: number;
  v: number;
  ix: number;
  elemLocal: number;
  /** Pushes i32: the key's canonical array index, or -1 (dyn.ts canonIdx). */
  canonIdx: () => number;
  /** `(bytes) -> f64` element count. */
  bytesLen: () => number;
  /** `(dyn) -> f64` ToNumber over a primitive (emitter jsToNumber). */
  toNumber: () => number;
  /** `(f64) -> str` Number::toString. */
  f64ToStr: () => number;
  /** `(str, str) -> i32`. */
  strEq: () => number;
  /** Pushes a string literal. */
  lit: (c: Code, s: string) => void;
  /** `(bytes, f64 index, f64 value) -> ()` typed/element.ts setElem. */
  set: (elem: TypedElem) => number;
  /** The named runtime fence `<what> a typed array held in a dynamic
   * value is not supported yet` [SC1090]: uncaught, it ends the program
   * (dyn.ts typedFence; code after it is dead). */
  fence: (what: string) => void;
}

/** keySet's arm for a dynamic typed array (the receiver in `f.d` is one):
 * `d[k] = v`, Node's typed-array [[Set]]. The value goes through ToNumber
 * first, whatever the key; a non-primitive value refuses by name (its
 * valueOf would run, which this tier's conversion does not). Then an
 * array index stores the number converted to the element kind
 * (typed/element.ts's write: fround, ToUint32, ToInt32) when it is in range
 * and is ignored past the end; any other canonical numeric key ("-1",
 * "1.5", "-0", "NaN", "Infinity": ToString(ToNumber(k)) is k) is ignored
 * too. A key that is not numeric at all refuses by name: Node makes an
 * own expando property, which `$dynTyped` has no table for. */
export function emitTypedKeySet(f: TypedKeySetFrame): void {
  const { c, b } = f;
  const dynT = b.dynT();
  const typedT = b.typedT();
  // The value: a primitive converts (ToNumber, no user code); anything
  // else refuses.
  const valueCheck = (): void => {
    c.localGet(f.v);
    c.structGet(dynT, DYN_KIND);
    c.localSet(f.elemLocal);
    const primitive = [DK.NUM, DK.BOOL, DK.STR, DK.UNDEF, DK.NULL];
    primitive.forEach((k, i) => {
      c.localGet(f.elemLocal);
      c.i32Const(k);
      c.i32Eq();
      if (i > 0) c.i32Or();
    });
    c.i32Eqz();
    c.ifVoid();
    f.fence("assigning a non-primitive value into");
    c.end();
  };
  c.localGet(f.key);
  c.call(f.canonIdx());
  c.localTee(f.ix);
  c.i32Const(0);
  c.i32LtS();
  c.ifVoid();
  // CanonicalNumericIndexString(key): "-0", or ToString(ToNumber(key))
  // is the key itself. Such a key is never a valid index here (canonIdx
  // took every one that is), so after the value's ToNumber the write
  // does nothing.
  c.localGet(f.key);
  f.lit(c, "-0");
  c.call(f.strEq());
  b.boxStr(c, (x) => x.localGet(f.key));
  c.call(f.toNumber());
  c.call(f.f64ToStr());
  c.localGet(f.key);
  c.call(f.strEq());
  c.i32Or();
  c.ifVoid();
  valueCheck();
  c.return_();
  c.end();
  f.fence("assigning a non-index member of");
  c.end();
  valueCheck();
  // Past the end: no effect (the value is a primitive, so its ToNumber
  // has none either).
  c.localGet(f.ix);
  c.f64ConvertI32U();
  c.localGet(f.d);
  c.structGet(dynT, DYN_REF);
  c.refCast(typedT);
  c.structGet(typedT, 0);
  c.call(f.bytesLen());
  c.f64Ge();
  c.ifVoid();
  c.return_();
  c.end();
  c.localGet(f.d);
  c.structGet(dynT, DYN_REF);
  c.refCast(typedT);
  c.structGet(typedT, 1);
  c.localSet(f.elemLocal);
  for (const [elem, code] of TYPED_ELEMS) {
    c.localGet(f.elemLocal);
    c.i32Const(code);
    c.i32Eq();
    c.ifVoid();
    c.localGet(f.d);
    c.structGet(dynT, DYN_REF);
    c.refCast(typedT);
    c.structGet(typedT, 0);
    c.localGet(f.ix);
    c.f64ConvertI32U();
    c.localGet(f.v);
    c.call(f.toNumber());
    c.call(f.set(elem));
    c.return_();
    c.end();
  }
  c.unreachable();
}
