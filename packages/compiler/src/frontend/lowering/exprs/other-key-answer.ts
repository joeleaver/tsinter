/* The answers of a read by a key that is not the one its type named
 * (other-key.ts), converted to the type the read was compiled for.
 *
 * `%rec.other.<n>` answers whatever the key really names: another field's
 * value, an index-signature entry, a missing key's undefined. Each answer
 * becomes a value of exactly the read's type, by a conversion that cannot
 * fail or change the value (a union wrap, the entrance into a dynamic
 * type, a plain slot's undefined), or the answer has no place there and
 * the read stops by name (SEMANTICS.md S162). An entrance into a dynamic
 * type that copies the value is no such conversion either. A checked extraction (`dyn`
 * into `number`) is no such conversion: it would throw where Node answers.
 * `fitsAnswer` is the check every answer passes before the helper returns
 * it, so a value the IR cannot hold at that type never reaches the
 * validator. */
import type { Lowerer } from "../lowerer.js";
import { literalKeyFence } from "./literal-key.js";
import { refsIn } from "../width-uses.js";
import { DYN, type IrExpr, type IrStmt, type IrType, JSVAL, type SrcLoc, isUnitType, typeEquals } from "../../../ir/nodes.js";

const unit = (t: IrType, loc: SrcLoc): IrExpr =>
  ({ kind: "unitLit", unit: t.kind === "nullT" ? "null" : "undefined", type: t, loc });

/** JavaScript's undefined (or null) at type `t`, or null where `t` has no
 * place for it. */
export function unitIn(L: Lowerer, u: IrType, t: IrType, loc: SrcLoc): IrExpr | null {
  if (t.kind === "dyn") return { kind: "dynFrom", value: unit(u, loc), type: DYN, loc };
  if (t.kind === "jsval") return { kind: "jsOp", op: u.kind === "nullT" ? "nullLit" : "undefLit", args: [], type: JSVAL, loc };
  if (t.kind === "union") {
    const tag = L.armTag(t.unionId, u);
    if (tag >= 0) return { kind: "unionWrap", unionId: t.unionId, tag, value: unit(u, loc), type: t, loc };
  }
  // A plain slot's undefined (S119); null has no such slot.
  if (u.kind === "undefinedT" && plainUndefSlot(t)) return { kind: "slotUndef", type: t, loc };
  return null;
}

/** Does a slot of type `t` hold undefined without a union arm (S119)? */
const plainUndefSlot = (t: IrType): boolean =>
  !isUnitType(t) && t.kind !== "void" && t.kind !== "dyn" && t.kind !== "jsval" && t.kind !== "caught";

/** `e` (a non-union value) at type `t` by a conversion that keeps the
 * value, or null. */
export function convertAnswer(L: Lowerer, e: IrExpr, t: IrType, loc: SrcLoc): IrExpr | null {
  if (typeEquals(e.type, t)) return e.kind === "unitLit" ? null : e;
  if (isUnitType(e.type)) return unitIn(L, e.type, t, loc);
  if (t.kind === "union") {
    const tag = L.armTag(t.unionId, e.type);
    return tag < 0 ? null : { kind: "unionWrap", unionId: t.unionId, tag, value: e, type: t, loc };
  }
  if (t.kind !== "dyn" && t.kind !== "jsval") return null;
  // Into a dynamic type: the entrance every other position takes (the
  // same value: a view, a box, the scalar itself). A function's entrance
  // is judged at the source position it crosses at (its name, the copies
  // of its composite parameters), which this helper does not have; a
  // value the entrance copies would answer another object than Node's.
  if (e.type.kind === "func" || e.type.kind === "void" || e.type.kind === "caught") return null;
  // A value the entrance copies (a record, a tuple, an array: S125) would
  // be another object than Node's, and the copy would be judged with the
  // program's own crossings, refusing a program whose key never changes:
  // that answer stops by name instead, and no copy is made.
  const { refs, fns } = refsIn(L, e.type);
  if (refs.length > 0 || fns.length > 0) return null;
  if (L.oneWorldDynBox(e.type) && e.type.kind !== "symbol" && e.type.kind !== "promise") return null;
  const c = L.coerceToExpected(e, t);
  return c !== e && fitsAnswer(c, t) ? c : null;
}

/** May a helper of result type `t` return `v`? Exactly that type, and a
 * value the IR holds on its own there. */
export function fitsAnswer(v: IrExpr, t: IrType): boolean {
  if (!typeEquals(v.type, t)) return false;
  if (v.kind === "unitLit") return false;
  if (v.kind === "slotUndef") return plainUndefSlot(v.type);
  if (v.kind === "jsMarshal") return !isUnitType(v.value.type) && v.value.type.kind !== "void";
  if (v.kind === "dynFrom") return v.value.kind === "unitLit" || !isUnitType(v.value.type);
  return true;
}

/** Every value the helper returns is of its result type and one the IR
 * holds there (fitsAnswer); one that is not (a conversion this file has
 * not met) stops by name at the read instead of reaching the validator. */
export function checkAnswers(body: IrStmt[], type: IrType, loc: SrcLoc, line: IrExpr, what: string): void {
  body.forEach((s, i) => {
    if (s.kind === "return" && s.value !== null && !fitsAnswer(s.value, type)) {
      body[i] = literalKeyFence(`${what} a key whose answer has no conversion to the type of the read`, loc, line);
    } else if (s.kind === "if") {
      checkAnswers(s.then, type, loc, line, what);
      if (s.else_ !== null) checkAnswers(s.else_, type, loc, line, what);
    } else if (s.kind === "block") checkAnswers(s.body, type, loc, line, what);
  });
}
