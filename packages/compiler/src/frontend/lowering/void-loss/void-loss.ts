/* The void check (SEMANTICS.md S172): whether every value a lowered module
 * types void is undefined in Node.
 *
 * The compiler keeps nothing of a void value, and Node keeps whatever is
 * there. Where no value other than undefined ever becomes void, every void
 * is undefined in Node too, and no read of one can be wrong. So this looks
 * for the places where a value becomes void, not for the reads: in the
 * source (source-losses.ts) and in the module (ir-losses.ts). What it does
 * not know, it calls a loss. */
import type * as ts from "../../ts7/adapter.js";
import type { IrModule } from "../../../ir/nodes.js";
import { checkResolves } from "./given-check.js";
import { irLosses } from "./ir-losses.js";
import { sourceLosses, type VoidLoss } from "./source-losses.js";

export type { VoidLoss } from "./source-losses.js";

/** Every loss the check finds, those of the source first. */
export function voidLosses(files: readonly ts.SourceFile[], checker: ts.TypeChecker, mod: IrModule): VoidLoss[] {
  const source = sourceLosses(files, checker);
  return [...source.losses, ...irLosses(mod, source).losses];
}

/** The first place where the program loses a value to a void type, or null.
 * `files` are all of the program's own source files, reached or not.
 *
 * Null rests on three checks made when the program runs, and turns them on in
 * `mod` (IrModule.checksVoid, exprStmt's `checked`, given-check.ts): a
 * dynamic function called through a `=> void` type, and a dynamic value a
 * void function returns, end the program by name unless they give undefined,
 * and so does a `Promise<void>`'s `resolve` called with an argument. */
export function voidLoss(files: readonly ts.SourceFile[], checker: ts.TypeChecker, mod: IrModule): VoidLoss | null {
  const source = sourceLosses(files, checker);
  const { losses, checks, given } = irLosses(mod, source);
  const loss = source.losses[0] ?? losses[0];
  if (loss !== undefined) return loss;
  mod.checksVoid = true;
  for (const s of checks) s.checked = true;
  checkResolves(mod, given);
  return null;
}
