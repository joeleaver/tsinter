/* The bundler-emitted CommonJS export shapes the rewrite recognizes. */

import ts from "typescript5";

/** True when `e` is exactly the `exports` identifier. */
export function isExportsIdent(e: ts.Expression): boolean {
  return ts.isIdentifier(e) && e.text === "exports";
}

/** True when `e` is exactly `module.exports`. */
export function isModuleExports(e: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(e) &&
    e.questionDotToken === undefined &&
    ts.isIdentifier(e.expression) &&
    e.expression.text === "module" &&
    ts.isIdentifier(e.name) &&
    e.name.text === "exports"
  );
}

/** The bare `require('spec')` call (identifier callee, one string arg). */
export function bareRequireSpecOf(e: ts.Expression): string | null {
  if (!ts.isCallExpression(e) || e.questionDotToken !== undefined) return null;
  if (!ts.isIdentifier(e.expression) || e.expression.text !== "require") return null;
  if (e.arguments.length !== 1) return null;
  const arg = e.arguments[0]!;
  return ts.isStringLiteral(arg) ? arg.text : null;
}

/** The last NAME of a callee: bare identifier or any member chain's final
 * name (`tslib_1.__exportStar` → "__exportStar"). */
export function calleeNameOf(call: ts.CallExpression): string | null {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) return callee.name.text;
  return null;
}

/** An entry the canonical table can carry. */
export interface EntrySpec {
  /** The export name (may need string-key spelling). */
  name: string;
  /** "ident": VALUE is a plain identifier spelled directly in the table.
   * "hoist": VALUE is an expression text hoisted to a tail const first.
   * "any": the checked-dynamic fallback (`__scriptc_any`). */
  kind: "ident" | "hoist" | "any";
  value?: string;
}

/** A chaseable getter/descriptor VALUE: a plain identifier, an
 * identifier-rooted member/element chain (string keys only), or a scalar
 * literal. Answers the classification or null (not chaseable). */
export function chaseValue(e: ts.Expression): { kind: "ident" | "hoist"; text: string } | null {
  let cur: ts.Expression = e;
  while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
  if (ts.isIdentifier(cur)) return { kind: "ident", text: cur.text };
  if (
    ts.isNumericLiteral(cur) ||
    ts.isStringLiteral(cur) ||
    ts.isNoSubstitutionTemplateLiteral(cur) ||
    cur.kind === ts.SyntaxKind.TrueKeyword ||
    cur.kind === ts.SyntaxKind.FalseKeyword ||
    cur.kind === ts.SyntaxKind.NullKeyword
  ) {
    return { kind: "hoist", text: cur.getText() };
  }
  // ident-rooted member chains: this.x / a.b.c / a["k"].d — side-effect
  // free reads the tail const can evaluate once.
  let walk: ts.Expression = cur;
  while (
    (ts.isPropertyAccessExpression(walk) && walk.questionDotToken === undefined && ts.isIdentifier(walk.name)) ||
    (ts.isElementAccessExpression(walk) && walk.questionDotToken === undefined && ts.isStringLiteral(walk.argumentExpression))
  ) {
    walk = walk.expression;
  }
  if (ts.isIdentifier(walk)) return { kind: "hoist", text: cur.getText() };
  return null;
}

/** The getter body's returned expression for the two descriptor getter
 * spellings (`get() { return X }` / `get: function () { return X }`) and
 * the arrow forms the esbuild table uses (`() => X`, `() => { return X }`). */
function getterReturnOf(fn: ts.Node): ts.Expression | null {
  let body: ts.ConciseBody | undefined;
  if (ts.isArrowFunction(fn) && fn.parameters.length === 0) body = fn.body;
  else if (ts.isFunctionExpression(fn) && fn.parameters.length === 0) body = fn.body;
  else if (ts.isMethodDeclaration(fn) && fn.parameters.length === 0 && fn.body !== undefined) body = fn.body;
  else return null;
  if (body === undefined) return null;
  if (!ts.isBlock(body)) return body; // expression-bodied arrow
  if (body.statements.length !== 1) return null;
  const ret = body.statements[0]!;
  return ts.isReturnStatement(ret) && ret.expression !== undefined ? ret.expression : null;
}

/** The `__export(IDENT, { name: () => value, ... })` call's parts, or null.
 * Every property must be a `name: <function>` assignment (identifier or
 * string-literal name) — anything else is not the esbuild table. */
export function exportCallOf(call: ts.CallExpression): { target: string; entries: [string, ts.Expression | null][] } | null {
  if (calleeNameOf(call) !== "__export") return null;
  if (call.arguments.length !== 2) return null;
  const [target, table] = call.arguments as unknown as [ts.Expression, ts.Expression];
  if (!ts.isIdentifier(target) || !ts.isObjectLiteralExpression(table)) return null;
  const entries: [string, ts.Expression | null][] = [];
  for (const prop of table.properties) {
    if (!ts.isPropertyAssignment(prop)) return null;
    let name: string;
    if (ts.isIdentifier(prop.name)) name = prop.name.text;
    else if (ts.isStringLiteral(prop.name)) name = prop.name.text;
    else return null;
    entries.push([name, getterReturnOf(prop.initializer)]);
  }
  return { target: target.text, entries };
}

/** `Object.defineProperty(exports|module.exports, 'name', {...})` — the
 * name plus the chased descriptor value (getter return or `value:`), or
 * null when the statement is not that shape at all. `value: null` means
 * recognized but unchaseable. */
export function definePropertyExportOf(
  call: ts.CallExpression,
): { name: string; value: ts.Expression | null; esModuleStamp: boolean } | null {
  const callee = call.expression;
  if (
    !ts.isPropertyAccessExpression(callee) ||
    !ts.isIdentifier(callee.expression) ||
    callee.expression.text !== "Object" ||
    !ts.isIdentifier(callee.name) ||
    callee.name.text !== "defineProperty"
  ) {
    return null;
  }
  if (call.arguments.length !== 3) return null;
  const [recv, nameArg, desc] = call.arguments as unknown as [ts.Expression, ts.Expression, ts.Expression];
  if (!isExportsIdent(recv) && !isModuleExports(recv)) return null;
  if (!ts.isStringLiteral(nameArg) || !ts.isObjectLiteralExpression(desc)) return null;
  const name = nameArg.text;
  let value: ts.Expression | null = null;
  for (const p of desc.properties) {
    if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) {
      if (p.name.text === "value") value = p.initializer;
      else if (p.name.text === "get") value = getterReturnOf(p.initializer);
    } else if (ts.isMethodDeclaration(p) && ts.isIdentifier(p.name) && p.name.text === "get") {
      value = getterReturnOf(p);
    }
  }
  const esModuleStamp =
    name === "__esModule" && value !== null && value.kind === ts.SyntaxKind.TrueKeyword;
  return { name, value, esModuleStamp };
}
