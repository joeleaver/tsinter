/* The module-scope temporal dead zone, the other way round: at which reads
 * has a module's `const` or `let` surely run its initializer? Asked where a
 * read without a value would otherwise be tested (exprs/surely-there.ts).
 * module-tdz.ts' header describes the analysis this answers from. */
import * as ts from "../ts7/adapter.js";
import { isJsSourceFile } from "../program.js";
import type { SrcLoc } from "../../ir/nodes.js";
import { ModuleTdz, isAmbient, isStaticMember, isUnit } from "./module-tdz.js";

/** Does the read `node` of the module global `id`, lowered at `loc`, surely
 * come after its declaration ran, or throw Node's ReferenceError? A binding
 * the analysis does not list (a namespace's member, a `var`, an import's
 * snapshot) has no such proof. */
export function initializedAt(tdz: ModuleTdz, id: string, node: ts.Identifier, loc: SrcLoc): boolean {
  const home = tdz.declared.get(id);
  if (home === undefined) return false;
  // Tested right there (module-tdz-guards.ts asks the same).
  if (tdz.guardedAccess(id, loc) !== null) return true;
  const sf = node.getSourceFile();
  if (isJsSourceFile(sf) || isJsSourceFile(home.sf)) return false;
  // Another file's code runs once that module is through, unless an import
  // cycle runs some of it before (its accesses are the guarded ones).
  if (sf !== home.sf) return tdz.settled.has(sf.fileName);
  const unit = runsIn(node);
  // The top level runs down the page, once.
  if (unit === null) return node.getStart(sf) >= home.declNode.end;
  // A function first reached after the declaration (or never by the top
  // level: whoever calls it then has waited for the module).
  if (!tdz.settled.has(sf.fileName) || escapes(tdz, sf)) return false;
  const at = tdz.addedAt.get(unit);
  return at === undefined || at > home.index;
}

/** The function-like unit whose run evaluates `node`, null for the top level.
 * A member's computed name and the decorators on it and on its parameters
 * are inside the member, but run with the class around it. */
function runsIn(node: ts.Node): ts.Node | null {
  let outside: ts.Node | null = null;
  for (let at = node; at.parent !== undefined; at = at.parent) {
    const p = at.parent;
    if (ts.isDecorator(at)) outside = ts.isParameter(p) ? p.parent : p;
    else if (ts.isComputedPropertyName(at) && (p as { name?: ts.Node }).name === at) outside = p;
    if (p !== outside && isUnit(p)) return p;
  }
  return null;
}

/** May a function of `sf` be reached without the analysis seeing it? It
 * follows names; these hand a function or class on without one:
 *   - an import of the module by itself (`self["f"]`);
 *   - a namespace used as a value (`N["f"]`, `const { f } = N`);
 *   - a decorator, which is given the class;
 *   - `super` in a static element, whose method's `this` is the class;
 *   - `f<string>` as a value, which the analysis takes for a type. */
function escapes(tdz: ModuleTdz, sf: ts.SourceFile): boolean {
  let answer = tdz.escaping.get(sf.fileName);
  if (answer === undefined) tdz.escaping.set(sf.fileName, (answer = tdz.selfImporting.has(sf.fileName) || handsOnUnnamed(sf)));
  return answer;
}

function handsOnUnnamed(sf: ts.SourceFile): boolean {
  // By their text: a shadowed name only makes for more doubt.
  const spaces = new Set<string>();
  ts.walkPreorder(sf, (n) => {
    if ((ts.isModuleDeclaration(n) || ts.isImportEqualsDeclaration(n)) && !isAmbient(n) && ts.isIdentifier(n.name)) spaces.add(n.name.text);
    return undefined;
  });
  let found = false;
  ts.walkPreorder(sf, (n) => {
    if (ts.isExpressionWithTypeArguments(n)) found = !ts.isHeritageClause(n.parent);
    else if (ts.isTypeNode(n)) return "skip";
    else if (ts.isDecorator(n)) found = true;
    else if (n.kind === ts.SyntaxKind.SuperKeyword) found = inStaticElement(n);
    else if (ts.isIdentifier(n) && spaces.has(n.text)) found = !onlyNames(n);
    return found ? "stop" : undefined;
  });
  return found;
}

/** Is the namespace's name `n` its declaration's, an export's, or only the
 * way to a member (`N.f`)? */
function onlyNames(n: ts.Identifier): boolean {
  let whole: ts.Node = n;
  while (ts.isPropertyAccessExpression(whole.parent) && whole.parent.name === whole) whole = whole.parent;
  const p = whole.parent;
  return (
    (ts.isPropertyAccessExpression(p) && p.expression === whole) ||
    ts.isModuleDeclaration(p) || ts.isImportEqualsDeclaration(p) || ts.isQualifiedName(p) || ts.isExportSpecifier(p)
  );
}

function inStaticElement(n: ts.Node): boolean {
  for (let at = n; at.parent !== undefined; at = at.parent) {
    if (ts.isClassStaticBlockDeclaration(at) || ((ts.isClassDeclaration(at.parent) || ts.isClassExpression(at.parent)) && isStaticMember(at))) return true;
  }
  return false;
}
