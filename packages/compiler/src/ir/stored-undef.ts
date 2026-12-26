/* What a plain record field takes note of (SEMANTICS.md S119 (i)): in a module
 * where a value can lack a key, storing a value that may be undefined in a
 * field whose type has no place for undefined checks the value and notes an
 * explicit undefined. The emitter does it (assembler/undef/slot-undef.ts
 * emitNoteExplicitUndef); the lowering asks which modules can come to it
 * (record-order/absent-marks.ts). */
import { isUnitType, type IrExpr, type IrType } from "./nodes.js";

/** Can a field of this type hold undefined only as its slot's undefined? */
export const isPlainField = (t: IrType): boolean =>
  !(t.kind === "union" || t.kind === "dyn" || t.kind === "jsval" || t.kind === "void" || t.kind === "caught" || isUnitType(t));

/** Is the stored value surely nothing to note? `known`: the locals that never
 * hold undefined. */
export function notesNoUndef(v: { kind: string }, known: (localId: string) => boolean = () => false): boolean {
  const e = v as IrExpr;
  switch (e.kind) {
    case "numLit": case "strLit": case "boolLit": case "bin": case "unary": case "strConcat": case "toString":
    case "toBool": case "strEq": case "strCmp": case "unionIsTag": case "isUndef": case "arrayLit": case "recordLit":
    case "closure": case "new": case "regexLit": case "classRef":
      return true;
    // a copy carries keys, not values: a missing key stays missing
    case "recordGet":
      return e.spreadCopy === true;
    case "ternary":
      return notesNoUndef(e.then, known) && notesNoUndef(e.else_, known);
    case "varRef":
      return known(e.localId);
    default:
      return false;
  }
}
