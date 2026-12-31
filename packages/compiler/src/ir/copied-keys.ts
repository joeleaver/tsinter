/* Which field reads in a record literal copy a KEY, and which only a value?
 *
 * `{ b: u.b }` has the key `b` whatever `u` holds; `{ ...u }` has it only if
 * `u` does (SEMANTICS.md S119 (i)). In the IR both are a literal whose field
 * reads `u.b`. A read is a copy unless the program's text wrote the field:
 * the lowering of `b: x` marks its reads `written`, and every other read, of
 * a spread, a rest or a helper, copies. So a helper that marks nothing copies
 * keys as they are. */
import { type IrExpr, type IrType, isUnitType } from "./nodes.js";

/** Can a field of the type leave open whether its key is there? (A union says
 * so by its undefined arm; one without, a dynamic value and a type of one
 * value are not asked.) */
export function isPlainField(t: IrType): boolean {
  return t.kind !== "union" && t.kind !== "dyn" && t.kind !== "jsval" && !isUnitType(t);
}

/** The operands whose value a node hands on as its own. */
const HANDS_ON: ReadonlyMap<string, readonly string[]> = new Map([
  ["ternary", ["then", "else_"]],
  ["logical", ["left", "right"]],
  ["nullish", ["left", "right"]],
  ["seqExpr", ["result"]],
  ["assignExpr", ["value"]],
  ["upcast", ["value"]],
  ["arityWiden", ["value"]],
  ["promiseVoidWiden", ["value"]],
  ["present", ["value"]],
]);

/** Is the operand `key` of a node of `kind` what the node answers? */
export function handsOn(kind: unknown, key: string): boolean {
  return typeof kind === "string" && HANDS_ON.get(kind)?.includes(key) === true;
}

/** The program's text wrote the field this is the value for: its reads give
 * a value, and the key is there. (Not those in a literal inside it, which are
 * that literal's own fields.) */
export function markWritten(value: IrExpr): IrExpr {
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const e = n as IrExpr;
    if (e.kind === "recordLit") return;
    if (e.kind === "recordGet") e.written = true;
    for (const [key, x] of Object.entries(e)) if (key !== "type" && key !== "loc") visit(x);
  };
  visit(value);
  return value;
}

/** The questions about a plain field's key (ir/nodes/lib-fn/date-bytes.ts). */
export type IrKeyQuestion = "undef.fieldAbsent" | "undef.fieldUnlisted" | "undef.fieldMark";

export function isKeyQuestion(fn: string): fn is IrKeyQuestion {
  return fn === "undef.fieldAbsent" || fn === "undef.fieldUnlisted" || fn === "undef.fieldMark";
}
