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
 * all where evaluating it has no effect or no lowering. */
function evaluatedOnly(L: Lowerer, node: ts.Expression, literal: string): ArgGuard | null {
  if (constantValueOf(L, node) === literal) return null;
  const probed = probeLower(L, node);
  if (probed === null || droppableStatic(probed)) return null;
  return { ...evaluatedArg(L, node), check: [] };
}

/** Does `e` read one of Node's own globals off the global object's dynamic
 * value (`new globalThis.ByteLengthQueuingStrategy()`)? Such a read lowers
 * but always stops by name (objmodel/builtin-box.ts): it has no lowering in
 * effect. A name the program put there, and `console`, read as they are. */
function readsNodeGlobal(e: IrExpr): boolean {
  let found = false;
  const scan = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    const r = v as IrExpr;
    if (r.kind === "dynKeyGet" && r.key.kind === "strLit" && r.key.value !== "console" && globalNames(r.value).includes(r.key.value)) found = true;
    else Object.values(v).forEach(scan);
  };
  scan(e);
  return found;
}

/** Node's global names where `e` is the global object's dynamic value. */
function globalNames(e: IrExpr): readonly string[] {
  if (e.kind === "dynFromJsval" || e.kind === "jsMarshal") return globalNames(e.value);
  if (e.kind !== "libCall" || e.fn !== "om.builtinValue") return [];
  const [name, globals] = e.args;
  return name?.kind === "strLit" && name.value === "globalThis" && globals?.kind === "strLit" ? globals.value.split("\n") : [];
}

/** A call Node always rejects for its argument `node`, typed `literal`:
 * the operands `before` it evaluated, then the argument, then those `after`
 * it, then the check that the argument holds that very text, then `thrown`.
 * No operand reaches a call, so one with no lowering is left out and the
 * rest of the program still runs, but for `needed`, which stops by name. */
export function rejectedCall(L: Lowerer, what: string, node: ts.Expression, literal: string, before: readonly ts.Expression[],
  thrown: IrExpr, loc: SrcLoc, after: readonly ts.Expression[] = [], needed?: ts.Expression): IrExpr {
  const lowered = (nodes: readonly ts.Expression[]): IrExpr[] => nodes.flatMap((n) => {
    const e = n === needed ? L.lowerExpr(n) : probeLower(L, n);
    return e === null || readsNodeGlobal(e) ? [] : [e];
  });
  const operands = lowered(before);
  const guard = argGuard(L, node, [literal], what);
  const stmts: IrStmt[] = [...evaluatedAround(L, operands, guard?.bind ?? [], lowered(after), loc).stmts, ...(guard?.check ?? [])];
  return stmts.length === 0 ? thrown : { kind: "seqExpr", stmts, result: thrown, type: thrown.type, loc };
}
