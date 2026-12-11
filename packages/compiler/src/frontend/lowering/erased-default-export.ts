/* `export default <name>` where type stripping leaves the name unbound in
 * the module (program/strip-model.ts).
 *
 * The statement always survives stripping: Node binds the module record's
 * `default` and, when the module runs, evaluates the expression as an
 * ordinary read. A name with no surviving declaration (`declare function
 * f`, `declare const k`, an interface, a type alias, a type-only
 * namespace or import) resolves past the module to the global object: what
 * the program put there is the default (snapshotted at the statement, as
 * every expression default is), and a name nothing put there throws Node's
 * `ReferenceError: <name> is not defined` at the statement.
 *
 * Collection (modules/globals-exports.ts collectDefaultExportGlobal)
 * therefore registers the default's own snapshot storage for such a
 * default instead of the alias
 * plumbing an entity-name default of a real binding gets, and the
 * statement assigns it (lowerDefaultExport):
 *
 *   - a VALUE target (`declare function f`, `declare const k`, a member of
 *     a `declare namespace`) lowers as any other read of it does
 *     (ambient-globals.ts): the global object's live value, crossed into
 *     the declared type;
 *   - a TYPE-only target (`interface I {} export default I`) has no
 *     declared value type; the default holds the global object's value
 *     dynamically (an importer can name it only as a type), and the read
 *     throws when nothing defined it. That lowering needs the global
 *     object: a lane without it refuses by name. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { locOf } from "../program.js";
import { JSVAL, type IrExpr } from "../../ir/nodes.js";
import { declLeavesBinding } from "../program/strip-model.js";
import { globalRead, refuseProtoName } from "./ambient-globals.js";
import { omActive } from "./objmodel/shared.js";

function strip(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** The root identifier of an entity-name expression (`k`, `pw.a.b`), or
 * null for any other expression. */
function entityRoot(e: ts.Expression): ts.Identifier | null {
  const x = strip(e);
  if (ts.isIdentifier(x)) return x;
  if (ts.isPropertyAccessExpression(x) && x.questionDotToken === undefined && ts.isIdentifier(x.name)) return entityRoot(x.expression);
  return null;
}

/** Does type stripping leave `ident` unbound in its module? True when its
 * own symbol (an import binding unresolved) has declarations, all where
 * the program owns them (not the standard library, not an npm package's
 * declarations), and none survives stripping. */
function unboundAfterStripping(L: Lowerer, ident: ts.Identifier): boolean {
  const sym = L.checker.getSymbolAtLocation(ident);
  if (sym === undefined || L.isStdlibSymbol(sym)) return false;
  const decls = L.checker.rawDeclarationsOf(sym);
  if (decls.length === 0) return false;
  for (const d of decls) {
    const sf = d.getSourceFile();
    if (L.isStdlibFile(sf) || L.isNpmFile(sf) || declLeavesBinding(d)) return false;
  }
  return true;
}

/** How `export default <stmt.expression>` reads a name type stripping
 * leaves unbound: "value" when the default names a value (its ordinary
 * read lowers it), "type" when it names only a type, null when the
 * expression is no entity name over an unbound root (an ordinary default).
 * `target` is the default alias's resolved symbol. */
export function erasedDefaultKind(L: Lowerer, stmt: ts.ExportAssignment, target: ts.Symbol): "value" | "type" | null {
  const root = entityRoot(stmt.expression);
  if (root === null || !unboundAfterStripping(L, root)) return null;
  return target.flags & ts.SymbolFlags.Value ? "value" : "type";
}

/** The value of a type-only erased default (`export default I`, `export
 * default N.T`): the global object's property read chain, throwing Node's
 * ReferenceError when nothing defined the root. */
export function lowerErasedTypeDefault(L: Lowerer, stmt: ts.ExportAssignment): IrExpr {
  const root = entityRoot(stmt.expression)!;
  if (!omActive(L)) {
    L.unsupported("SC1090", root, `the default export of '${root.text}', which type stripping leaves unbound (Node reads the global object, which this lane does not model)`);
  }
  refuseProtoName(L, root.text, root);
  const read = (e: ts.Expression): IrExpr => {
    const x = strip(e);
    if (ts.isIdentifier(x)) return globalRead(x.text, locOf(x));
    const pa = x as ts.PropertyAccessExpression;
    return { kind: "jsOp", op: "getProp", name: (pa.name as ts.Identifier).text, args: [read(pa.expression)], type: JSVAL, loc: locOf(pa) };
  };
  return read(stmt.expression);
}
