/* The encoding argument of a stream's push, unshift, write, end and
 * setDefaultEncoding, and of a net socket's write: a literal TYPE the
 * lowering is built around, checked against the value the program holds
 * where the text does not prove it (SEMANTICS.md S162 item 8, GH #722). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { encodingSpellings, knownBufEncoding } from "../containers/buf-encoding.js";
import { constantValueOf } from "../exprs/literal-key.js";
import { argGuard, evaluatedArg, evaluatedAround, foldedArgGuard, type ArgGuard } from "../exprs/literal-arg.js";
import { droppableStatic } from "../exprs/operands.js";
import { probeLower } from "../exprs/probes.js";

/** What Node does with the encoding beside this chunk:
 *   - text: decodes the chunk by it;
 *   - bytes: writes the chunk as it is, but only under a name it knows;
 *   - ignored: never looks at it (push and unshift of a Buffer or null). */
export type EncodingUse = "text" | "bytes" | "ignored";

/** Is `value` a name write(string) lowers: a utf8 spelling as Node folds
 * it, or '', which is the stream's default encoding? */
export const isDefaultOrUtf8 = (value: string): boolean => value === "" || knownBufEncoding(value) === "utf8";

/** The guard of the encoding argument `node` at `what` ("writable.write"),
 * whose literal type is `literal`, a value isDefaultOrUtf8 takes; null
 * where the text proves it. '' and undefined are the default encoding. */
export function utf8ArgGuard(L: Lowerer, what: string, node: ts.Expression, literal: string, use: EncodingUse): ArgGuard | null {
  if (use === "ignored") return evaluatedOnly(L, node, literal);
  const names = use === "bytes" ? encodingSpellings() : encodingSpellings("utf8");
  return foldedArgGuard(L, node, literal, ["", ...names], `the encoding of ${what}`, { undefinedOk: true });
}

/** An argument Node evaluates and never looks at: no check, and nothing at
 * all where evaluating it has no effect. */
function evaluatedOnly(L: Lowerer, node: ts.Expression, literal: string): ArgGuard | null {
  if (constantValueOf(L, node) === literal) return null;
  const probed = probeLower(L, node);
  if (probed !== null && droppableStatic(probed)) return null;
  return { ...evaluatedArg(L, node), check: [] };
}

/** A call Node always rejects for its argument `node`, typed `literal`:
 * `operands` evaluated, then the argument, then `after`, then the check that
 * the argument holds that very text, then `thrown`. */
export function rejectedCall(L: Lowerer, what: string, node: ts.Expression, literal: string, operands: readonly IrExpr[],
  thrown: IrExpr, loc: SrcLoc, after: readonly IrExpr[] = []): IrExpr {
  const guard = argGuard(L, node, [literal], what);
  const stmts: IrStmt[] = [...evaluatedAround(L, operands, guard?.bind ?? [], after, loc).stmts, ...(guard?.check ?? [])];
  return stmts.length === 0 ? thrown : { kind: "seqExpr", stmts, result: thrown, type: thrown.type, loc };
}
