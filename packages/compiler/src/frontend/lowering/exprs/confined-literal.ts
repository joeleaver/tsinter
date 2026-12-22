/* A generic member an object literal leaves out where nothing can tell
 * (GH #870). A literal in a typed slot stores no generic function: calls of
 * the member resolve against the literal (types/record-type.ts
 * isGenericCallableMemberType). Copied, printed, listed, or read as `any`,
 * the object lacks it, silently, and a lowering that keeps generic functions
 * must not build such a program (calls/generic-lowering.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";

/** Can nothing tell that `literal` leaves a generic member out? So where a
 * library call reads it at a type that says enough (JSON.stringify), and
 * where it never leaves the variable it initializes. */
export function isUnseenLoss(L: Lowerer, literal: ts.ObjectLiteralExpression): boolean {
  if (L.unseenSlotLiterals.has(literal)) return true;
  let known = L.confinedLiterals.get(literal);
  if (known === undefined) L.confinedLiterals.set(literal, known = isConfined(L, literal));
  return known;
}

/** Does every mention of the variable `literal` initializes name one member
 * the literal writes, and every `this` in the literal likewise? The object
 * itself then goes nowhere, and a generic member it names is the function
 * the literal writes, or is refused. */
function isConfined(L: Lowerer, literal: ts.ObjectLiteralExpression): boolean {
  let holder: ts.Node = literal;
  while (ts.isParenthesizedExpression(holder.parent)) holder = holder.parent;
  const decl = holder.parent;
  if (!ts.isVariableDeclaration(decl) || decl.initializer !== holder || !ts.isIdentifier(decl.name)) return false;
  const members = new Set<string>();
  for (const p of literal.properties) {
    if (ts.isSpreadAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return false;
    if (p.name.text === "__proto__") return false;
    members.add(p.name.text);
  }
  /** Is `ref`, which is the object, only asked for one of its members? */
  const asksMember = (ref: ts.Node): boolean => {
    let e = ref;
    while (ts.isParenthesizedExpression(e.parent) || ts.isNonNullExpression(e.parent)) e = e.parent;
    const access = e.parent;
    return ts.isPropertyAccessExpression(access) && access.expression === e && members.has(access.name.text);
  };
  const name = decl.name.text;
  const symbol = L.checker.getSymbolAtLocation(decl.name);
  const own = decl.getSourceFile();
  let exported = isExported(decl);
  const inOwnFile = (n: ts.Node): boolean => {
    if (n.kind === ts.SyntaxKind.ThisKeyword && within(n, literal)) return asksMember(n);
    if (ts.isIdentifier(n) && n.text === name && n !== decl.name) {
      if (ts.isExportSpecifier(n.parent)) return n.parent.propertyName === undefined && (exported = true);
      if (ts.isShorthandPropertyAssignment(n.parent)) return false;
      if (L.checker.getSymbolAtLocation(n) === symbol && !ts.isTypeQueryNode(n.parent)) return asksMember(n);
    }
    return everyChild(n, inOwnFile);
  };
  if (!inOwnFile(own)) return false;
  if (!exported) return true;
  // Another module's mention is judged by the name alone. A dynamic import
  // or a require hands the whole module on.
  const elsewhere = (n: ts.Node): boolean => {
    if (ts.isIdentifier(n) && n.text === name) {
      const p = n.parent;
      if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return p.propertyName === undefined;
      if (ts.isPropertyAccessExpression(p) && p.name === n) return asksMember(p);
      return ts.isTypeQueryNode(p) || asksMember(n);
    }
    return everyChild(n, elsewhere);
  };
  return L.moduleOrder.every((sf) => !handsModulesOn(sf) && (sf === own || !sf.text.includes(name) || elsewhere(sf)));
}

function isExported(decl: ts.VariableDeclaration): boolean {
  const statement = decl.parent.parent;
  return ts.isVariableStatement(statement) && (statement.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

function handsModulesOn(sf: ts.SourceFile): boolean {
  return /\b(?:import|require)\s*\(/.test(sf.text);
}

function within(n: ts.Node, outer: ts.Node): boolean {
  for (let p: ts.Node | undefined = n; p !== undefined; p = p.parent) if (p === outer) return true;
  return false;
}

function everyChild(n: ts.Node, test: (c: ts.Node) => boolean): boolean {
  let ok = true;
  n.forEachChild((c) => { ok &&= test(c); });
  return ok;
}
