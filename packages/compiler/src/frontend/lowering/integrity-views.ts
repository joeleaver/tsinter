/* SEMANTICS.md S156/S080: integrity questions asked of a frozen array's
 * live VIEW (island-views.ts viewFactory) in dynamic code.
 *
 * `Object.isFrozen`, `isSealed` and `isExtensible` of a dynamic value
 * lower to `om.isIntegrity` (lower-objmodel.ts), which knows nothing of a
 * typed array's level: a view would answer as an extensible array. So the
 * view of every array type something freezes (a tagged template's strings
 * array is created frozen; any other frozen array refuses its crossing,
 * integrity-writes.ts checkCrossing) carries a fifth accessor,
 * `integ(q)`, that answers query q (0 isExtensible, 1 isSealed, 2
 * isFrozen — om.isIntegrity's own numbering) from the array's level and
 * its presence, by lower-integrity.ts compositeQuery's formulas, as 1 or
 * 0. `om.isIntegrity` (backend/wasm/om/integrity.ts) calls it when the
 * view has one.
 *
 * Added only where the program asks a dynamic value's integrity (an
 * `om.isIntegrity` call), so every other module is unchanged. */
import { BOOL, F64, JSVAL, typeKey, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { levelOf } from "./integrity-helpers.js";
import { arrayPresenceHelper } from "./integrity-arrays.js";
import type { Lowerer } from "./lowerer.js";

type ArrT = IrType & { kind: "array" };

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
const cmp = (op: "===" | ">=" | "<", left: IrExpr, n: number, loc: SrcLoc): IrExpr => ({ kind: "bin", op, left, right: num(n, loc), type: BOOL, loc });
const and = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
const or = (...parts: IrExpr[]): IrExpr => parts.reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc: left.loc }));
/** 1 when `cond` holds, else 0. */
const asNum = (cond: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "ternary", cond, then: num(1, loc), else_: num(0, loc), type: F64, loc });

/** Does any function ask a dynamic value's integrity? */
function asksDynIntegrity(functions: IrFunction[]): boolean {
  let found = false;
  const visit = (n: unknown): void => {
    if (found || n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) visit(x);
      return;
    }
    const r = n as Record<string, unknown>;
    if (r["kind"] === "libCall" && r["fn"] === "om.isIntegrity") {
      found = true;
      return;
    }
    for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") visit(r[k]);
  };
  for (const f of functions) visit(f.body);
  return found;
}

/** The view factory `name`'s jsView node (its last statement's value). */
function jsViewOf(fn: IrFunction): (IrExpr & { kind: "jsView" }) | null {
  const last = fn.body[fn.body.length - 1];
  if (last?.kind !== "return" || last.value === null || last.value.kind !== "jsView") return null;
  return last.value;
}

/** The body of a level-carrying view's `integ(q)`: compositeQuery's
 * formulas over the captured array `x`, the presence helper run only
 * where the level alone does not answer. */
function integBody(L: Lowerer, t: ArrT, loc: SrcLoc): IrStmt[] {
  const x = ref("x.0", t, loc);
  const q = ref("q.0", F64, loc);
  const lv = ref("lv.0", F64, loc);
  const p = (): IrExpr => ({ kind: "call", callee: arrayPresenceHelper(L, t, loc), args: [x], type: F64, loc });
  const sealed = or(cmp(">=", lv, 2, loc), and(cmp("===", lv, 1, loc), cmp("===", p(), 0, loc), loc));
  const frozen = or(cmp("===", lv, 3, loc), and(cmp("===", lv, 2, loc), cmp("<", p(), 2, loc), loc), and(cmp("===", lv, 1, loc), cmp("===", p(), 0, loc), loc));
  return [
    { kind: "varDecl", localId: "lv.0", init: levelOf(x, loc), loc },
    { kind: "if", cond: cmp("===", q, 0, loc), then: [{ kind: "return", value: asNum(cmp("===", lv, 0, loc), loc), loc }], else_: null, loc },
    { kind: "if", cond: cmp("===", q, 1, loc), then: [{ kind: "return", value: asNum(sealed, loc), loc }], else_: null, loc },
    { kind: "return", value: asNum(frozen, loc), loc },
  ];
}

/** Gives the view factories of every array type in `frozenArrays` (by
 * typeKey) their `integ` accessor. A FROZEN view (`viewfrozen:`, the
 * strings array's own, whose writes all throw) answers frozen outright.
 * The accessors land in `L.liftedFns`. */
export function addIntegrityViews(L: Lowerer, functions: IrFunction[], frozenArrays: ReadonlySet<string>): void {
  if (frozenArrays.size === 0 || !asksDynIntegrity(functions)) return;
  const byName = new Map(functions.map((f) => [f.name, f]));
  for (const [key, name] of L.jsinHelpers) {
    const frozenView = key.startsWith("viewfrozen:");
    if (!frozenView && !key.startsWith("view:")) continue;
    const fn = byName.get(name);
    const t = fn?.params[0]?.type;
    if (fn === undefined || t?.kind !== "array" || !frozenArrays.has(typeKey(t))) continue;
    const view = jsViewOf(fn);
    if (view === null || view.fns.length !== 4) continue;
    const loc = fn.loc;
    const fnName = `${name}.integ`;
    L.liftedFns.push({
      name: fnName,
      params: [{ localId: "q.0", name: "q", type: F64 }],
      returnType: F64,
      captures: [{ localId: "x.0", name: "x", type: t }],
      locals: [
        { id: "x.0", name: "x", type: t, mutable: false, boxed: true },
        { id: "q.0", name: "q", type: F64, mutable: true },
        { id: "lv.0", name: "lv", type: F64, mutable: true },
      ],
      body: frozenView
        ? [{ kind: "return", value: asNum({ kind: "bin", op: "!==", left: ref("q.0", F64, loc), right: num(0, loc), type: BOOL, loc }, loc), loc }]
        : integBody(L, t, loc),
      loc,
    });
    const fnT: IrType = { kind: "func", params: [F64], ret: F64 };
    view.fns.push({ kind: "jsMarshal", value: { kind: "closure", fnName, captures: ["x.0"], type: fnT, loc }, type: JSVAL, loc });
  }
}
