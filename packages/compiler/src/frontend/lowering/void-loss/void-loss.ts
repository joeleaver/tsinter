/* The void check (SEMANTICS.md S172): whether every value a lowered module
 * types void is undefined in Node.
 *
 * The compiler keeps nothing of a void value, and Node keeps whatever is
 * there. Where no value other than undefined ever becomes void, every void
 * is undefined in Node too, and no read of one can be wrong. So this looks
 * for the places where a value becomes void, not for the reads: in the
 * source (source-losses.ts) and in the module (ir-losses.ts). What these two
 * do not know, they call a loss. Known ways past them, which lose a value
 * without closed slots too, are GH #767, #1088 and #1091 (S172). */
import type * as ts from "../../ts7/adapter.js";
import type { IrModule } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import type { SoleMembers } from "../../types/sole-member.js";
import { irLosses } from "./ir-losses.js";
import { timersPassNothing } from "./passes-nothing.js";
import { sourceLosses, type VoidLoss } from "./source-losses.js";
import { voidLiteral, type VoidParameters } from "./void-parameters.js";

export type { VoidLoss } from "./source-losses.js";

/** Every loss the check finds, those of the source first. */
export function voidLosses(files: readonly ts.SourceFile[], checker: ts.TypeChecker, mod: IrModule): VoidLoss[] {
  const source = sourceLosses(files, checker, null);
  return [...source.losses, ...irLosses(mod, source).losses];
}

/** The first place where the program loses a value to a void type, or null.
 * `files` are all of the program's own source files, reached or not;
 * `members`, the interface members whose functions give the arguments of
 * their calls a type of their own (types/sole-member.ts).
 *
 * Null rests on three checks made when the program runs, and turns them on in
 * `mod` (IrModule.checksVoid, exprStmt's `checked`). A dynamic function
 * called through a `=> void` type, and a dynamic value a void function
 * returns, end the program by name unless they give undefined. And a
 * `Promise<void>`'s `resolve` ends it when called, unless the call says that
 * JavaScript passes it nothing (callValue's `complete`; backend/wasm/
 * assembler/promise/void-resolve.ts): whoever drops an argument need not
 * know, so none can be forgotten. */
export function voidLoss(files: readonly ts.SourceFile[], checker: ts.TypeChecker, mod: IrModule, parameters: VoidParameters, members: SoleMembers | null): VoidLoss | null {
  const source = sourceLosses(files, checker, members);
  const { losses, checks } = irLosses(mod, source);
  const loss = parameterLoss((lose) => parameters.losses(files, lose)) ?? source.losses[0] ?? losses[0];
  if (loss !== undefined) return loss;
  mod.checksVoid = true;
  for (const s of checks) s.checked = true;
  timersPassNothing(mod);
  return null;
}

/** The first loss `find` tells of, a void parameter's (V1). */
function parameterLoss(find: (lose: (node: ts.Node, reason: string) => void) => void): VoidLoss | null {
  const losses: VoidLoss[] = [];
  find((node, reason) => losses.push({ rule: "V1", loc: locOf(node), reason }));
  return losses[0] ?? null;
}

/** The function literal with a void parameter that keeps a refused program
 * from being lowered with closed slots at all, or null. */
export const blockedByVoidLiteral = (files: readonly ts.SourceFile[], checker: ts.TypeChecker): VoidLoss | null =>
  parameterLoss((lose) => voidLiteral(files, checker, lose));
