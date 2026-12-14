/* translateBody: one function body (or constant expression) to a C
 * function, dispatching each instruction to its group, then dropping
 * unused labels and adding the stack-depth count. */
import { readBlockType, skipImmediates, type Body, type FuncType, type Module } from "../wasm-decode.js";
import { type Ctx, BodyTx, DEPTH_LEAVE } from "./body-state.js";
import { translateControl } from "./control.js";
import { translateReference } from "./gc.js";
import { translateNumeric } from "./numeric.js";
import { REGEX_OPS } from "./regex-subset.js";
import { translateVariablesMemory } from "./variables-memory.js";

/** Translates one function body. `fi` is its function index (-1: a
 * constant expression, translated as a nullary function with `ftOverride`). */
export function translateBody(m: Module, fi: number, body: Body, sigText: string, cx: Ctx, ftOverride?: FuncType): string {
  const tx = new BodyTx(m, fi, body, cx, ftOverride);
  let deadDepth = 0;
  while (tx.r.pos < tx.r.b.length) {
    const op = tx.r.u8();
    const f = tx.top();
    if (f.dead) {
      // Unreachable code: decode (so the structure stays matched) but emit
      // nothing until this frame's else/end.
      if (op === 0x02 || op === 0x03 || op === 0x04) {
        readBlockType(tx.r);
        deadDepth++;
        continue;
      }
      if (op === 0x0b && deadDepth > 0) {
        deadDepth--;
        continue;
      }
      if (op === 0x05 && deadDepth > 0) continue;
      if (op !== 0x0b && op !== 0x05) {
        skipImmediates(op, tx.r, tx.whole);
        continue;
      }
    }
    if (!tx.whole && !REGEX_OPS.has(op)) throw new Error(`wasm2c: instruction 0x${op.toString(16)} is outside the subset (function ${fi})`);
    if (translateControl(tx, op, f) || translateVariablesMemory(tx, op) || translateNumeric(tx, op) || translateReference(tx, op)) continue;
    throw new Error(`wasm2c: instruction 0x${op.toString(16)} is outside the subset (${tx.where})`);
  }
  if (tx.frames.length !== 0) throw new Error(`wasm2c: unbalanced control in function ${fi}`);
  // Drop the labels nothing jumps to.
  const kept = tx.lines.filter((l) => {
    const mm = /^([LE]\d+[ex]?):;$/.exec(l);
    return mm === null || (tx.labelUses.get(mm[1]!) ?? 0) > 0;
  });
  // A value function whose end is unreachable still needs a C ending (the
  // trap never returns).
  if (tx.ft.results.length > 0 && tx.lastDead) kept.push(tx.whole ? `  w_trap(W_TRAP_UNREACHABLE);` : `  ${tx.P}trap();`);
  // The stack-depth limit (whole-program, SEMANTICS.md S117 (b)): a
  // function that calls a translated function counts its frame on entry
  // and leaves the count at every return, so the limit is a number of wasm
  // frames, the same on every machine and C compiler (and no sibling call
  // turns an unbounded recursion into a loop). A leaf adds at most one
  // frame and is not counted.
  const counted = tx.whole && fi >= 0 && tx.calls;
  const lines2 = kept.map((l) => l.replace(DEPTH_LEAVE, counted ? "w_depth--; " : ""));
  if (counted) lines2.unshift(`  if (W_UNLIKELY(++w_depth > W_DEPTH_MAX)) w_trap(W_TRAP_STACK);`);
  return `${sigText} {\n${tx.decls.join("\n")}${tx.decls.length > 0 ? "\n" : ""}${lines2.join("\n")}\n}`;
}
