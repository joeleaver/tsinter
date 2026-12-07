/* The typed-array constructors as values, and typed arrays built from a
 * dynamic value (census item 10, PR 2; Playweft's stdlib.js:1565-1566,
 * `numbers(parts, key, 3, Float32Array)` then `new Kind(list)`).
 *
 * On the one-world WasmGC lanes:
 *   - `Uint8Array`, `Uint32Array`, `Int32Array` or `Float32Array` read as
 *     a value is the `typed.ctor` libCall: the interned constructor box a
 *     typed array's `constructor` reads as, so `Float32Array === new
 *     Float32Array(1).constructor` holds as in Node. `new` through it, a
 *     call without `new` and `instanceof` are the backend's
 *     (backend/wasm/dyn-typed-ctor.ts);
 *   - `new Float32Array(x)` (and the other 32-bit kinds) over a dynamic
 *     `x` is the `typed.newFromDyn` libCall: Node's construction from a
 *     length, an Array or a typed array;
 *   - `Float32Array.name`, `.length` and `.BYTES_PER_ELEMENT` fold, a
 *     32-bit typed array's `constructor` is the box, and `v instanceof
 *     Float32Array` over a dynamic `v` asks the box;
 *   - a DataView enters a dynamic value marked as one (`isDataView`), so
 *     a failed boundary check names it and a construction reads it as
 *     Node does.
 *
 * SEMANTICS.md S043 (the item-10 constructor clauses). */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { BOOL, DYN, F64, JSVAL, STRING, type IrExpr, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { locOf } from "../program.js";

const TYPED_CTOR_NAMES: ReadonlySet<string> = new Set(["Uint8Array", "Uint32Array", "Int32Array", "Float32Array"]);

const TYPED_32_NAMES = { u32: "Uint32Array", i32: "Int32Array", f32: "Float32Array" } as const;

/** Is `name` a typed-array constructor that has a value here? */
export function isTypedCtorValueName(name: string): boolean {
  return TYPED_CTOR_NAMES.has(name);
}

/** The stdlib typed-array constructor `name` read as a value: the
 * interned constructor box. Null off the one-world lanes and for any other
 * name (Float64Array and the other kinds have no lowering at all). */
export function typedCtorValue(L: Lowerer, name: string, loc: SrcLoc): IrExpr | null {
  if (L.sharedDynamic !== true || !TYPED_CTOR_NAMES.has(name)) return null;
  return { kind: "libCall", fn: "typed.ctor", args: [{ kind: "strLit", value: name, type: STRING, loc }], type: DYN, loc };
}

/** `Float32Array.name`, `.length` and `.BYTES_PER_ELEMENT` read straight
 * off a typed-array constructor (`expr`): Node's constants (each is a
 * non-writable property of the constructor). Null for any other member
 * (`from`, `of` and `prototype` keep their own lowering or fence) and off
 * the one-world lanes. */
export function typedCtorStaticMember(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (L.sharedDynamic !== true || !ts.isIdentifier(expr.expression)) return null;
  const ctor = expr.expression.text;
  if (!TYPED_CTOR_NAMES.has(ctor) || !L.isStdlibGlobal(expr.expression, ctor)) return null;
  const loc = locOf(expr);
  switch (expr.name.text) {
    case "name":
      return { kind: "strLit", value: ctor, type: STRING, loc };
    case "length":
      return { kind: "numLit", value: 3, type: F64, loc };
    case "BYTES_PER_ELEMENT":
      return { kind: "numLit", value: ctor === "Uint8Array" ? 1 : 4, type: F64, loc };
    default:
      return null;
  }
}

/** `v instanceof Float32Array` (or any of the four kinds) over a dynamic
 * `v` on the one-world lanes: the object model's instanceof against the
 * interned constructor box, which answers from the value's own kind
 * (backend/wasm/dyn-typed-ctor.ts isInstance; a DataView is no
 * Uint8Array, a Buffer is one). Null for any other shape (static operands
 * keep their kind tests). */
export function typedInstanceOfDyn(L: Lowerer, expr: ts.BinaryExpression): IrExpr | null {
  if (L.sharedDynamic !== true || !ts.isIdentifier(expr.right)) return null;
  const ctor = expr.right.text;
  if (!TYPED_CTOR_NAMES.has(ctor) || !L.isStdlibGlobal(expr.right, ctor)) return null;
  const leftT = L.mapTypeOf(L.typeOf(expr.left));
  if (leftT === null || (leftT.kind !== "dyn" && leftT.kind !== "jsval")) return null;
  const loc = locOf(expr);
  const left = L.lowerExprExpecting(expr.left, JSVAL);
  const right = L.coerceToExpected(typedCtorValue(L, ctor, loc)!, JSVAL);
  return { kind: "jsOp", op: "instanceOf", args: [left, right], type: BOOL, loc };
}

/** `x.constructor` for a static typed array `x` (`expr`) of a 32-bit
 * kind on the one-world lanes: `x` is evaluated, then the interned box.
 * A Uint8Array keeps the SC2020 member fence: its value may be a Buffer
 * or a DataView, whose `constructor` differs. Null when not claimed. */
export function typedCtorOfStatic(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (L.sharedDynamic !== true || expr.questionDotToken !== undefined) return null;
  const t = L.mapTypeOf(L.typeOf(expr.expression));
  if (t === null || t.kind !== "bytes" || t.elem === "u8") return null;
  const loc = locOf(expr);
  const receiver = L.lowerExpr(expr.expression);
  if (receiver.type.kind !== "bytes") return null;
  const name = TYPED_32_NAMES[t.elem];
  return {
    kind: "seqExpr",
    stmts: [{ kind: "exprStmt", expr: receiver, loc }],
    result: { kind: "libCall", fn: "typed.ctor", args: [{ kind: "strLit", value: name, type: STRING, loc }], type: DYN, loc },
    type: DYN,
    loc,
  };
}

/** `new <Kind>(src)` for a typed-array `type` over a static typed array
 * `src` of another 32-bit kind, on the one-world lanes: Node's converted
 * copy, built by the same construction as a dynamic source. Null for a
 * Uint8Array source (its value may be a DataView, which Node reads as an
 * array-like without a length, so the static copy cannot be trusted) and
 * off those lanes. */
export function typedNewCrossKind(L: Lowerer, type: IrType, src: IrExpr, loc: SrcLoc): IrExpr | null {
  if (L.sharedDynamic !== true || type.kind !== "bytes" || src.type.kind !== "bytes") return null;
  if (src.type.elem === "u8" || src.type.elem === type.elem) return null;
  return typedNewFromDyn(L, type, src, loc);
}

/** `new <Kind>(arg)` for a typed-array `type` (any lowered kind) over an
 * argument whose value is dynamic (`arg` lowered: a dyn, a jsval, or a
 * typed value the dynamic expression narrowed to), on the one-world
 * lanes: Node's construction from whatever the value turns out to be.
 * Null elsewhere. */
export function typedNewFromDyn(L: Lowerer, type: IrType, arg: IrExpr, loc: SrcLoc): IrExpr | null {
  if (L.sharedDynamic !== true || type.kind !== "bytes") return null;
  const asDyn: IrExpr =
    arg.type.kind === "dyn"
      ? arg
      : arg.type.kind === "jsval"
        ? { kind: "dynFromJsval", value: arg, type: DYN, loc }
        : L.coerceToExpected(arg, DYN);
  return { kind: "libCall", fn: "typed.newFromDyn", args: [asDyn], type, loc };
}

/** Is `node`'s checker type the standard library's DataView? Static
 * types are what tell a DataView from a Uint8Array here (both are
 * bytes<u8>), as the static `instanceof Uint8Array` answer trusts them
 * too. */
function isDataViewTyped(L: Lowerer, node: ts.Expression): boolean {
  const t = L.typeOf(node);
  const sym = t.getSymbol();
  return sym !== undefined && sym.name === "DataView" && L.isStdlibSymbol(sym);
}

/** A bytes<u8> crossing into a dynamic value (`e`, lowered from `node`)
 * whose checker type is DataView, marked as one: a failed typed-array
 * check names it, `new Float32Array(it)` reads it as Node's array-like
 * without a length, and `instanceof Uint8Array` is false. */
export function markDataViewCrossing(L: Lowerer, node: ts.Node, e: IrExpr): IrExpr {
  if (L.sharedDynamic !== true || (e.kind !== "dynFrom" && e.kind !== "jsMarshal")) return e;
  if (e.value.type.kind !== "bytes" || e.value.type.elem !== "u8" || e.isBuffer === true) return e;
  if (!ts.isExpression(node) || !isDataViewTyped(L, node)) return e;
  return { ...e, isDataView: true };
}
