/* What a stream constructor reads of the options a `const` holds, and how
 * the state constructors convert it: the value option-capture.ts kept
 * where the literal evaluated it, or the expression again, where that
 * gives the same value or no slot serves. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, DYN, F64, STRING, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";
import { bindOnce } from "../exprs/operands.js";
import { probeLower } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { keptOption, mayBeWritten, settled } from "./option-capture.js";
import { boolLit, f64Lit } from "./shared.js";

/** The member `name` of the object `holder` names, or null where its type
 * has none. */
function memberOf(L: Lowerer, holder: ts.Expression, name: string, loc: SrcLoc): IrExpr | null {
  const obj = probeLower(L, holder);
  if (obj === null) return null;
  if (obj.type.kind === "record") {
    const { shapeId } = obj.type;
    const shape = L.shapes.get(shapeId);
    const field = shape?.fields.find((f) => f.name === name);
    if (field !== undefined) return { kind: "recordGet", obj, shapeId, field: name, type: field.type, loc };
    // `{ [k: string]: unknown }`: the member sits under the index signature.
    if (!shape?.indexValue) return null;
    return { kind: "recordKeyGet", obj, shapeId, key: { kind: "strLit", value: name, type: STRING, loc }, overflowOnly: true, type: shape.indexValue, loc };
  }
  const dyn = asDynOperand(obj);
  if (dyn.type.kind !== "dyn") return null;
  return { kind: "dynKeyGet", key: { kind: "strLit", value: name, type: STRING, loc }, value: dyn, type: DYN, loc };
}

/** A kept highWaterMark as the runtime takes it: undefined and null are
 * Node's default (-1), any other value that is no number throws at its
 * check, as it does written in place. */
function numberOf(kept: IrExpr, L: Lowerer): IrExpr {
  const { loc } = kept;
  return bindOnce(L, kept, loc, (d) => ({
    kind: "ternary",
    cond: { kind: "dynTest", test: "nullish", value: d, type: BOOL, loc },
    then: f64Lit(-1, loc),
    else_: { kind: "dynCheck", value: d, type: F64, loc },
    type: F64,
    loc,
  }));
}

/** The highWaterMark `value` writes: the one kept, else its evaluation. */
export function heldNumber(L: Lowerer, value: ts.Expression): IrExpr {
  const kept = keptOption(L, value);
  return kept === null ? L.lowerExprExpecting(value, F64) : numberOf(kept, L);
}

/** autoDestroy, emitClose or allowHalfOpen: Node turns each off for
 * `false` itself, and for no other value. */
export function heldSwitch(L: Lowerer, value: ts.Expression): IrExpr {
  const kept = keptOption(L, value);
  if (kept === null) return L.lowerExprExpecting(value, BOOL);
  const { loc } = kept;
  return { kind: "dynScalarEq", negated: true, left: kept, right: boolLit(false, loc), type: BOOL, loc };
}

/** The encoding option `name` whose expression is `value`, for its guard
 * (literal-arg.ts); `holders` are the bindings followed, the construction's
 * own argument first. A place no slot serves reads an option that may have
 * changed off the binding, as Node does; an `encoding` too where other code
 * may write the object, and it stops by name where the binding cannot be
 * read. (A `defaultEncoding` is evaluated again there: nothing read a held
 * one before S162, so no program is refused for it.) */
export function heldEncoding(L: Lowerer, holders: readonly ts.Expression[], name: string, value: ts.Expression): IrExpr {
  const kept = keptOption(L, value);
  if (kept !== null) return kept;
  if (settled(L, value) && (name !== "encoding" || !mayBeWritten(L, value))) return L.lowerExpr(value);
  for (const holder of holders) {
    const member = memberOf(L, holder, name, locOf(value));
    if (member !== null) return member;
  }
  if (name !== "encoding") return L.lowerExpr(value);
  L.noLowering(`an options binding whose '${name}' the program text does not prove`, value, "write the option in the options literal at the construction");
}
