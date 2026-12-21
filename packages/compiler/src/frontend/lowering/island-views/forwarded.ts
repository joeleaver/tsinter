/* A fresh literal that reaches a dynamic slot through an expression that
 * only hands values on (GH #633).
 *
 * `{ w: on ? { ...rec } : null }` with `w: any`: Node's `w` is the object
 * the literal builds, whichever expression stands between the two. So the
 * crossing is not of the whole expression's typed value (a union, whose
 * record could only be seen through its fixed-shape view): it moves inward,
 * to where each value is made, and a literal found there is built as the
 * dynamic object of its slot (view-of.ts). One rule, at the one place every
 * crossing passes, so the answer does not depend on the slot (a property, an
 * element, an argument, a return, a default), on how many literals enclose
 * the expression, or on the type an enclosing literal was lowered at. */
import type { Lowerer } from "../lowerer.js";
import { JSVAL, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";
import { orderNotedValue } from "../fresh-literal-keys.js";
import { isTypedComposite } from "./shared.js";
import { isIslandLit } from "../width-copy-tables.js";

/** The dynamic literal an exit was about to check into typed storage, or
 * null: entering the dynamic world again, the value is that literal (or the
 * expression that hands one on). */
function exitedLiteral(e: IrExpr): IrExpr | null {
  if (e.kind !== "jsExit" && e.kind !== "dynCheck") return null;
  const v = e.value.kind === "dynFromJsval" ? e.value.value : e.value;
  return v.type.kind === "jsval" && (isIslandLit(v) || handsOnLiteral(v)) ? v : null;
}

/** Is `e` a literal, typed or dynamic, whose dynamic object differs from
 * the whole value's view? A typed array literal counts only while one of
 * its elements does: an array of plain values crosses as its view, as it
 * did before GH #633, which a call through an ambient global takes back by
 * reference (GH #713, corpus 3268's `(b ? keep : [1])`). */
function isLiteral(e: IrExpr): boolean {
  if (e.kind === "arrayLit") return e.elems.some((x) => isLiteral(x) || exitedLiteral(x) !== null || handsOnLiteral(x));
  return e.kind === "recordLit" || isIslandLit(e) || orderNotedValue(e)?.kind === "recordLit";
}

/** The helpers that fit a value to a typed slot: a union's arms renamed to
 * another union's, a record or array copied to a narrower or wider type. A
 * dynamic slot has no type to fit, so a literal enters it as it was built,
 * with every key it spells. */
const FITTED = /^%(union\.(retag|narrow|strand)|nullish\.retag|(rec|obj|arr)\.width|tup\.arr|arr\.empty)\.\d+$/;

/** The operands whose value `e` may hand on as its own, or null when `e` is
 * no such expression. */
function handedOn(e: IrExpr): IrExpr[] | null {
  switch (e.kind) {
    case "ternary":
      return [e.then, e.else_];
    case "logical":
    case "nullish":
    case "orDefault":
      return [e.left, e.right];
    case "unionWrap":
      return [e.value];
    case "seqExpr":
      return [e.result];
    case "call":
      return FITTED.test(e.callee) && e.args.length === 1 ? [e.args[0]!] : null;
    default:
      return null;
  }
}

function handsOnLiteral(e: IrExpr): boolean {
  return handedOn(e)?.some((x) => isLiteral(x) || exitedLiteral(x) !== null || handsOnLiteral(x)) === true;
}

/** An operand as its own crossing: a union's arm known here as that arm, a
 * typed composite as its view. */
function operandInto(L: Lowerer, x: IrExpr, loc: SrcLoc): IrExpr {
  const own = x.kind === "unionWrap" ? x.value : x;
  const v = L.coerceToExpected(own, JSVAL);
  return v.kind === "jsMarshal" && isTypedComposite(L, v.value.type) ? L.jsvalLiftExpr(v.value, loc) : v;
}

/** `e`, typed, as it enters a dynamic slot, when it hands on a fresh
 * literal: the same expression over dynamic values, each operand crossing on
 * its own. Null for any other expression, and where an operand has no
 * dynamic form (the whole value's own crossing then says so). */
export function liftForwarded(L: Lowerer, e: IrExpr, loc: SrcLoc): IrExpr | null {
  if (!L.sharedDynamic || L.engine || e.type.kind === "jsval" || e.type.kind === "dyn" || e.type.kind === "void") return null;
  const exited = exitedLiteral(e);
  if (exited !== null) return exited;
  if (!handsOnLiteral(e)) return null;
  const into = (x: IrExpr): IrExpr => operandInto(L, x, loc);
  const ok = (...xs: IrExpr[]): boolean => xs.every((x) => x.type.kind === "jsval");
  switch (e.kind) {
    case "ternary": {
      const then = into(e.then);
      const else_ = into(e.else_);
      return ok(then, else_) ? { ...e, then, else_, type: JSVAL, loc } : null;
    }
    case "logical":
    case "orDefault": {
      const left = into(e.left);
      const right = into(e.right);
      return ok(left, right) ? { kind: "logical", op: e.kind === "logical" ? e.op : "||", left, right, type: JSVAL, loc } : null;
    }
    case "nullish": {
      const left = into(e.left);
      const right = into(e.right);
      return ok(left, right) ? { kind: "nullish", left, right, type: JSVAL, loc } : null;
    }
    case "unionWrap": {
      const value = into(e.value);
      return ok(value) ? value : null;
    }
    case "seqExpr": {
      const result = into(e.result);
      return ok(result) ? { ...e, result, type: JSVAL, loc } : null;
    }
    case "call": {
      const value = into(e.args[0]!);
      return ok(value) ? value : null;
    }
    default:
      return null;
  }
}
