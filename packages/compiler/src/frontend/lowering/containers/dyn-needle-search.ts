/* `list.includes(x)` / `list.indexOf(x)` where `x` is a dynamic value
 * (`any`, `unknown`, an item of an unknown list): GH #1321. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { boxedForEquality } from "../exprs/binary-dynamic.js";
import { holeFenceStmt } from "../exprs/holes.js";
import { undefinedAsAbsent } from "../exprs/undef-values.js";
import { asDynOperand } from "../exprs/unary.js";
import { countedForLoop } from "./loop-builders.js";
import { BOOL, DYN, F64, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc, typeKey } from "../../../ir/nodes.js";

type Search = "indexOf" | "includes";
/** The kinds a run-time test tells apart and a checked extraction gives back. */
const TESTS: Partial<Record<IrType["kind"], "string" | "number" | "boolean" | "null" | "undefined">> =
  { string: "string", f64: "number", bool: "boolean", nullT: "null", undefinedT: "undefined" };

/** The typed search of a list for a value of its own item type. `missing`:
 * the value is undefined, not one of a known kind. */
type TypedSearch = (a: IrExpr, x: IrExpr, missing: boolean) => IrExpr;

/** An item as the dynamic value it is to dynamic code: a class instance or a
 * regex as `x === item` boxes it, a record, array, function, typed array or
 * bigint as it crosses anywhere (one view per typed value, SEMANTICS.md
 * S115), and a union of those records and arrays with plain values. Null for
 * other items; a union with another arm is left to the caller, which checks
 * the value into the union. */
function boxedItem(L: Lowerer, v: IrExpr, node: ts.Node): IrExpr | null {
  const t = v.type;
  const box = boxedForEquality(L, v);
  if (box !== null) return box;
  if (!L.sharedDynamic) return null;
  const crosses = t.kind === "union"
    ? (L.unions.get(t.unionId)?.arms ?? []).every((a) => TESTS[a.kind] !== undefined || a.kind === "record" || a.kind === "array") && L.jsvalLiftable(t)
    : t.kind === "bigint" || (["record", "array", "func", "bytes"].includes(t.kind) && L.jsvalLiftable(t));
  return crosses ? asDynOperand(L.jsvalIn(v, node)) : null;
}

/** `name` of `receiver`, whose items are `elem`, for the dynamic `needle`
 * (and `from`, includes' second argument): the needle's own kind picks the
 * typed search `typed` builds, at that kind's place in `elem`, and a value of
 * a kind no item has is not found. So the answers, holes and missing items
 * included, are the typed searches' own. One helper per element type, passed
 * the operands: each is evaluated once, in Node's order. Items that may be
 * objects are compared as `x === item` compares them (boxedSearch). Null
 * where an item has no dynamic value to compare (boxedItem). */
function dynNeedleSearch(L: Lowerer, name: Search, receiver: IrExpr, elem: IrType, needle: IrExpr, from: IrExpr | null,
  typed: TypedSearch, node: ts.Node, loc: SrcLoc): IrExpr | null {
  const arms = elem.kind === "union" ? L.unions.get(elem.unionId)?.arms ?? [] : [elem];
  if (arms.length === 0) return null;
  const item = arms.every((a) => TESTS[a.kind] !== undefined) ? null : boxedItem(L, { kind: "varRef", localId: "v.0", type: elem, loc }, node);
  if (item === null && arms.some((a) => TESTS[a.kind] === undefined)) return null;
  const type = name === "indexOf" ? F64 : BOOL;
  const args = from === null ? [receiver, needle] : [receiver, needle, from];
  const key = `dyn-${name}${from === null ? "" : "-from"}:${typeKey(elem)}`;
  let callee = L.arrHofHelpers.get(key);
  if (callee === undefined) {
    callee = `%arr.dyn.${name}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, callee);
    const names = ["a", "x", "from"].slice(0, args.length);
    const [a, x, start] = names.map((n, i): IrExpr => ({ kind: "varRef", localId: `${n}.0`, type: args[i]!.type, loc })) as [IrExpr, IrExpr, IrExpr?];
    // What is left from `from` on is what `includes` looks through.
    const items: IrExpr = start === undefined ? a : { kind: "arrIntrinsic", method: "slice", receiver: a, args: [start], type: a.type, loc };
    const missing: IrExpr = { kind: "slotUndef", type: elem, loc };
    const at = (arm: IrType): IrExpr => {
      if (arm.kind === "undefinedT") return missing;
      return L.coerceToExpected(arm.kind === "nullT" ? { kind: "unitLit", unit: "null", type: arm, loc } : { kind: "dynCheck", value: x, type: arm, loc }, elem);
    };
    const tests = [...arms.filter((arm) => arm.kind !== "undefinedT"), { kind: "undefinedT" } as IrType];
    const body: IrStmt[] = item !== null ? boxedSearch(name, items, elem, item, x, arms.some((a) => a.kind === "f64"), loc) : tests.map((arm) => ({
      kind: "if", cond: { kind: "dynTest", test: TESTS[arm.kind]!, value: x, type: BOOL, loc },
      then: [{ kind: "return", value: typed(items, at(arm), arm.kind === "undefinedT"), loc }], else_: null, loc,
    }));
    body.push({ kind: "return", value: name === "indexOf" ? { kind: "numLit", value: -1, type: F64, loc } : { kind: "boolLit", value: false, type: BOOL, loc }, loc });
    const params: IrFunction["params"] = names.map((n, i) => ({ localId: `${n}.0`, name: n, type: args[i]!.type }));
    L.liftedFns.push({
      name: callee, params, returnType: type,
      locals: [
        ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
        ...(item !== null ? [
          { id: "l.0", name: "l", type: receiver.type, mutable: false }, { id: "n.0", name: "n", type: F64, mutable: false },
          { id: "i.0", name: "i", type: F64, mutable: true }, { id: "v.0", name: "v", type: elem, mutable: false },
          { id: "d.0", name: "d", type: DYN, mutable: false }, { id: "nan.0", name: "nan", type: BOOL, mutable: false },
        ] : []),
      ],
      body, loc,
    });
  }
  return { kind: "call", callee, args, type, loc };
}

/** The loop over items the dynamic value is compared with whole, by strict
 * equality. includes is SameValueZero, so where an item may be a number a NaN
 * finds a NaN. Node's indexOf skips holes, which only an undefined can tell
 * from an item (SEMANTICS.md S119). */
function boxedSearch(name: Search, items: IrExpr, elem: IrType, item: IrExpr, x: IrExpr, numbers: boolean, loc: SrcLoc): IrStmt[] {
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const test = (value: IrExpr, of: "number" | "undefined"): IrExpr => ({ kind: "dynTest", test: of, value, type: BOOL, loc });
  const both = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
  const l = ref("l.0", items.type), i = ref("i.0", F64), d = ref("d.0", DYN);
  const isNaN = (v: IrExpr): IrExpr => both(test(v, "number"), { kind: "dynScalarEq", left: v, right: v, negated: true, type: BOOL, loc });
  const nan = name === "includes" && numbers;
  const same: IrExpr = { kind: "dynScalarEq", left: d, right: x, type: BOOL, loc };
  const hit: IrExpr = nan ? { kind: "logical", op: "||", left: same, right: both(ref("nan.0", BOOL), isNaN(d)), type: BOOL, loc } : same;
  const found: IrExpr = name === "indexOf" ? i : { kind: "boolLit", value: true, type: BOOL, loc };
  return [
    { kind: "varDecl", localId: "l.0", init: items, loc },
    { kind: "varDecl", localId: "nan.0", init: nan ? isNaN(x) : { kind: "boolLit", value: false, type: BOOL, loc }, loc },
    ...(name === "indexOf" ? [{ kind: "if", cond: test(x, "undefined"), then: [holeFenceStmt(l, "Array.prototype.indexOf", loc)], else_: null, loc } as IrStmt] : []),
    { kind: "varDecl", localId: "n.0", init: { kind: "arrIntrinsic", method: "length", receiver: l, args: [], type: F64, loc }, loc },
    countedForLoop(loc, [
      { kind: "varDecl", localId: "v.0", init: { kind: "arrayGet", arr: l, index: i, type: elem, loc }, loc },
      { kind: "varDecl", localId: "d.0", init: item, loc },
      { kind: "if", cond: hit, then: [{ kind: "return", value: found, loc }], else_: null, loc },
    ]),
  ];
}

/** May this call carry includes' second argument? Only beside a needle whose
 * type is dynamic; lowerDynNeedleSearch refuses what it then cannot do. */
export function mayTakeFromIndex(L: Lowerer, call: ts.CallExpression, name: string): boolean {
  if (name !== "includes" || call.arguments.length !== 2) return false;
  const t = L.mapTypeOf(L.typeOf(call.arguments[0]!));
  return t?.kind === "dyn" || t?.kind === "jsval";
}

/** The refusal of a fromIndex. */
export function refuseFromIndex(L: Lowerer, call: ts.CallExpression, name: string): never {
  L.noLowering(`.${name} with ${call.arguments.length} arguments`, call, "the fromIndex parameter has no lowering — slice first, or loop");
}

/** The call `receiver.name(needle[, from])` where `needle` is dynamic, or null
 * for the caller to lower as it does any other needle. */
export function lowerDynNeedleSearch(L: Lowerer, call: ts.CallExpression, name: Search, receiver: IrExpr, elem: IrType, needle: IrExpr,
  typed: TypedSearch, loc: SrcLoc): IrExpr | null {
  const x = asDynOperand(needle);
  const fromNode = call.arguments[1];
  let from: IrExpr | null = null;
  if (fromNode !== undefined) {
    from = undefinedAsAbsent(L, L.lowerExpr(fromNode), { kind: "numLit", value: 0, type: F64, loc });
    if (from.type.kind !== "f64") refuseFromIndex(L, call, name);
  }
  const found = x.type.kind === "dyn" ? dynNeedleSearch(L, name, receiver, elem, x, from, typed, call, loc) : null;
  if (found === null && from !== null) refuseFromIndex(L, call, name);
  return found;
}
