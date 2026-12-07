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
 *   - a DataView its crossing proves is one enters a dynamic value marked
 *     as a DataView (`isDataView`), so a failed boundary check names it.
 *
 * SEMANTICS.md S043 (the item-10 constructor clauses). */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { DYN, STRING, type IrExpr, type IrType, type SrcLoc } from "../../ir/nodes.js";

const TYPED_CTOR_NAMES: ReadonlySet<string> = new Set(["Uint8Array", "Uint32Array", "Int32Array", "Float32Array"]);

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

/** `new <Kind>(arg)` for a Uint32Array, Int32Array or Float32Array `type`
 * over an argument whose value is dynamic (`arg` lowered: a dyn, a jsval,
 * or a typed value the dynamic expression narrowed to), on the one-world
 * lanes: Node's construction from whatever the value turns out to be.
 * Null elsewhere (Uint8Array keeps its own checked arms). */
export function typedNewFromDyn(L: Lowerer, type: IrType, arg: IrExpr, loc: SrcLoc): IrExpr | null {
  if (L.sharedDynamic !== true || type.kind !== "bytes" || type.elem === "u8") return null;
  const asDyn: IrExpr =
    arg.type.kind === "dyn"
      ? arg
      : arg.type.kind === "jsval"
        ? { kind: "dynFromJsval", value: arg, type: DYN, loc }
        : L.coerceToExpected(arg, DYN);
  return { kind: "libCall", fn: "typed.newFromDyn", args: [asDyn], type, loc };
}

/** Does the program prove `node`'s value is a DataView: a `new
 * DataView(...)`, or a `const` whose initializer is one? A static
 * `DataView` type is no proof (an `any` can carry a Uint8Array there). */
function provablyDataView(L: Lowerer, node: ts.Expression, depth: number): boolean {
  if (depth > 8) return false;
  let n: ts.Expression = node;
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  if (ts.isNewExpression(n)) return ts.isIdentifier(n.expression) && L.isStdlibGlobal(n.expression, "DataView");
  if (ts.isIdentifier(n)) {
    const sym = L.resolveValueSymbol(n);
    const d = sym !== null ? L.checker.valueDeclarationOf(sym) : undefined;
    if (
      d !== undefined && ts.isVariableDeclaration(d) && d.initializer !== undefined && ts.isIdentifier(d.name) &&
      (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0
    ) {
      return provablyDataView(L, d.initializer, depth + 1);
    }
  }
  return false;
}

/** A bytes<u8> crossing into a dynamic value (`e`, lowered from `node`)
 * that the program proves is a DataView, marked as one. */
export function markDataViewCrossing(L: Lowerer, node: ts.Node, e: IrExpr): IrExpr {
  if (L.sharedDynamic !== true || (e.kind !== "dynFrom" && e.kind !== "jsMarshal")) return e;
  if (e.value.type.kind !== "bytes" || e.value.type.elem !== "u8" || e.isBuffer === true) return e;
  if (!ts.isExpression(node) || !provablyDataView(L, node, 0)) return e;
  return { ...e, isDataView: true };
}
