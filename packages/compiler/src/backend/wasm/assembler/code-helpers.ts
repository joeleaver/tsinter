/* Small helpers over wasm types and Code: a value type's key, and a
 * BigInt comparison's relation test. */
import { Code } from "../code.js";
import type { ValType } from "../module.js";

export function valKey(t: ValType): string {
  return t.kind === "ref" ? `r${t.nullable ? "?" : ""}${t.typeIndex}` : t.kind;
}

/** The order on the stack (-1 / 0 / 1, or 2 when unordered: a NaN) against
 * a relation: an i32 bool. */
export function emitBigRel(c: Code, r: string): void {
  if (r === "<") {
    c.i32Const(-1);
    c.i32Eq();
  } else if (r === ">") {
    c.i32Const(1);
    c.i32Eq();
  } else if (r === "<=") {
    // -1 or 0
    c.i32Const(1);
    c.i32Add();
    c.i32Const(1);
    c.i32LeU();
  } else if (r === ">=") {
    // 0 or 1
    c.i32Const(1);
    c.i32LeU();
  } else throw new Error(`emitter bug: BigInt relation ${r}`);
}
