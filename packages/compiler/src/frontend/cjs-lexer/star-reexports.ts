/* The CJS lexer port's transpiler star-reexport patterns: the
 * `__export(require('x'))` / `__exportStar(require('x'), exports)` call,
 * and the Babel copy loop (a star-assigned `require` binding linked to
 * an `Object.keys(ID).forEach(function (KEY) {...})` whose body is one
 * of merve's copy shapes). The port's design notes are in lex.ts. */
import ts from "typescript5";
import { getterBodyOf } from "./named-exports.js";
import {
  sourceSpellsIdentifier,
  bareRequireSpecOf,
  leadingRequireOf,
  isExportsIdent,
  isModuleExports,
} from "./tokens.js";

/* ── the transpiler star-reexport patterns ─────────────────────────────── */

/** The star-export call: callee is `__export` or `__exportStar` (bare, or
 * the NAME of any member chain — `tslib_1.__exportStar`, `a.b.__exportStar`)
 * and the first argument leads with `require('spec')`. Byte quirk: the
 * source must read `NAME(require` with no trivia between the name, the
 * `(`, and `require` — one space anywhere in that seam kills the match
 * (probed; spaces INSIDE the require call are fine). */
export function starExportSpecOf(call: ts.CallExpression, sf: ts.SourceFile): string | null {
  if (call.questionDotToken !== undefined) return null;
  const callee = call.expression;
  let nameNode: ts.Identifier | undefined;
  if (ts.isIdentifier(callee)) nameNode = callee;
  else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) nameNode = callee.name;
  if (nameNode === undefined) return null;
  if (nameNode.text !== "__export" && nameNode.text !== "__exportStar") return null;
  if (!sourceSpellsIdentifier(nameNode, sf)) return null;
  const arg0 = call.arguments[0];
  if (arg0 === undefined) return null;
  if (!byteAdjacentParen(sf, nameNode.getEnd(), arg0.getStart(sf))) return null;
  return leadingRequireOf(arg0, sf)?.spec ?? null;
}

/** True when the bytes between a callee name ending at `nameEnd` and its
 * first argument starting at `argStart` are exactly `(` — merve's anchored
 * `NAME(require` seam. */
function byteAdjacentParen(sf: ts.SourceFile, nameEnd: number, argStart: number): boolean {
  return argStart === nameEnd + 1 && sf.text[nameEnd] === "(";
}

/** The Babel star-copy assignment: a variable statement whose FIRST
 * declarator is `ID = require('spec')` or
 * `ID = _interopRequireWildcard(require('spec'))` (the wildcard helper a
 * bare identifier, byte-adjacent to `(require` like the star form —
 * probed: a member-qualified helper or one space after its paren misses).
 * Answers [ID, spec]. */
export function starAssignOf(stmt: ts.VariableStatement, sf: ts.SourceFile): [string, string] | null {
  const decl = stmt.declarationList.declarations[0];
  if (decl === undefined || !ts.isIdentifier(decl.name) || !sourceSpellsIdentifier(decl.name, sf)) return null;
  const init = decl.initializer;
  if (init === undefined) return null;
  const direct = bareRequireSpecOf(init);
  if (direct !== null) return [decl.name.text, direct];
  if (
    ts.isCallExpression(init) &&
    init.questionDotToken === undefined &&
    ts.isIdentifier(init.expression) &&
    init.expression.text === "_interopRequireWildcard" &&
    init.arguments.length >= 1
  ) {
    const arg0 = init.arguments[0]!;
    if (!byteAdjacentParen(sf, init.expression.getEnd(), arg0.getStart(sf))) return null;
    const spec = bareRequireSpecOf(arg0);
    if (spec !== null) return [decl.name.text, spec];
  }
  return null;
}

/** `exports` / `module.exports` — the copy loop accepts either spelling. */
function isExportsTarget(e: ts.Expression): boolean {
  return isExportsIdent(e) || isModuleExports(e);
}

/** `X === 'str'` / `X !== 'str'` with X the loop key identifier. */
function keyStringCompare(e: ts.Expression, key: string, op: ts.SyntaxKind, str: string): boolean {
  return (
    ts.isBinaryExpression(e) &&
    e.operatorToken.kind === op &&
    ts.isIdentifier(e.left) &&
    e.left.text === key &&
    ts.isStringLiteral(e.right) &&
    e.right.text === str
  );
}

/** `Object[.prototype].hasOwnProperty.call(ANY_ID, KEY)` — the guard merve
 * accepts in both loop filter forms. */
function isHasOwnCall(e: ts.Expression, key: string): boolean {
  if (!ts.isCallExpression(e) || e.questionDotToken !== undefined) return false;
  const callee = e.expression;
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.name) || callee.name.text !== "call") return false;
  let cur = callee.expression;
  if (!ts.isPropertyAccessExpression(cur) || !ts.isIdentifier(cur.name) || cur.name.text !== "hasOwnProperty") return false;
  cur = cur.expression;
  if (ts.isPropertyAccessExpression(cur) && ts.isIdentifier(cur.name) && cur.name.text === "prototype") cur = cur.expression;
  if (!ts.isIdentifier(cur) || cur.text !== "Object") return false;
  if (e.arguments.length !== 2) return false;
  const [recv, k] = e.arguments as unknown as [ts.Expression, ts.Expression];
  return ts.isIdentifier(recv) && ts.isIdentifier(k) && k.text === key;
}

/** `ID.hasOwnProperty(KEY)` — form B's alternative hasOwn spelling. */
function isDirectHasOwnCall(e: ts.Expression, key: string): boolean {
  return (
    ts.isCallExpression(e) &&
    e.questionDotToken === undefined &&
    ts.isPropertyAccessExpression(e.expression) &&
    ts.isIdentifier(e.expression.name) &&
    e.expression.name.text === "hasOwnProperty" &&
    ts.isIdentifier(e.expression.expression) &&
    e.arguments.length === 1 &&
    ts.isIdentifier(e.arguments[0]!) &&
    (e.arguments[0] as ts.Identifier).text === key
  );
}

/** The loop-body COPY statement: `EXPORTS[KEY] = ID[KEY];` or the
 * enumerable-getter defineProperty (`Object.defineProperty(EXPORTS, KEY,
 * { enumerable: true, get[: function[name]] () { return ID[KEY]; } })`). */
function isCopyStatement(stmt: ts.Statement, id1: string, key: string): boolean {
  if (!ts.isExpressionStatement(stmt)) return false;
  const e = stmt.expression;
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    return isKeyedAccess(e.left, isExportsTarget, key) && isKeyedAccess(e.right, (x) => ts.isIdentifier(x) && x.text === id1, key);
  }
  if (!ts.isCallExpression(e) || e.questionDotToken !== undefined) return false;
  const callee = e.expression;
  if (
    !ts.isPropertyAccessExpression(callee) ||
    !ts.isIdentifier(callee.expression) ||
    callee.expression.text !== "Object" ||
    !ts.isIdentifier(callee.name) ||
    callee.name.text !== "defineProperty"
  ) {
    return false;
  }
  if (e.arguments.length !== 3) return false;
  const [recv, nameArg, desc] = e.arguments as unknown as [ts.Expression, ts.Expression, ts.Expression];
  if (!isExportsTarget(recv)) return false;
  if (!ts.isIdentifier(nameArg) || nameArg.text !== key) return false;
  if (!ts.isObjectLiteralExpression(desc) || desc.properties.length !== 2) return false;
  const [en, get] = desc.properties as unknown as [ts.ObjectLiteralElementLike, ts.ObjectLiteralElementLike];
  if (!ts.isPropertyAssignment(en) || !ts.isIdentifier(en.name) || en.name.text !== "enumerable") return false;
  if (en.initializer.kind !== ts.SyntaxKind.TrueKeyword) return false;
  const body = getterBodyOf(get);
  if (body === undefined || body.statements.length !== 1) return false;
  const ret = body.statements[0]!;
  if (!ts.isReturnStatement(ret) || ret.expression === undefined) return false;
  return isKeyedAccess(ret.expression, (x) => ts.isIdentifier(x) && x.text === id1, key);
}

/** `RECV[KEY]` where `recvOk` approves the receiver. */
function isKeyedAccess(e: ts.Expression, recvOk: (x: ts.Expression) => boolean, key: string): boolean {
  return (
    ts.isElementAccessExpression(e) &&
    e.questionDotToken === undefined &&
    recvOk(e.expression) &&
    ts.isIdentifier(e.argumentExpression) &&
    e.argumentExpression.text === key
  );
}

/** An UNBRACED bare `return;` — merve reads the literal `return` token
 * right after the filter's `)`; a `{ return; }` block misses (probed). */
function isBareReturn(stmt: ts.Statement): boolean {
  return ts.isReturnStatement(stmt) && stmt.expression === undefined;
}

/** The Babel copy loop `Object.keys(ID1).forEach(function (KEY) {...})` —
 * answers ID1 when the whole shape matches merve's EXPORT_STAR_LIB
 * grammar; the caller links ID1 to a star assignment for the spec. */
export function starLoopIdOf(call: ts.CallExpression, sf: ts.SourceFile): string | null {
  if (call.questionDotToken !== undefined) return null;
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.questionDotToken !== undefined) return null;
  if (!ts.isIdentifier(callee.name) || callee.name.text !== "forEach") return null;
  const keysCall = callee.expression;
  if (!ts.isCallExpression(keysCall) || keysCall.questionDotToken !== undefined) return null;
  const keysCallee = keysCall.expression;
  if (
    !ts.isPropertyAccessExpression(keysCallee) ||
    !ts.isIdentifier(keysCallee.expression) ||
    keysCallee.expression.text !== "Object" ||
    !ts.isIdentifier(keysCallee.name) ||
    keysCallee.name.text !== "keys"
  ) {
    return null;
  }
  if (keysCall.arguments.length !== 1) return null;
  const id1Node = keysCall.arguments[0]!;
  if (!ts.isIdentifier(id1Node) || !sourceSpellsIdentifier(id1Node, sf)) return null;
  const id1 = id1Node.text;
  const fn = call.arguments[0];
  if (fn === undefined || !ts.isFunctionExpression(fn)) return null; // arrows never match (probed)
  if (fn.name !== undefined) return null; // a NAMED callback misses (probed)
  if (fn.asteriskToken !== undefined || (ts.getModifiers(fn) ?? []).length > 0) return null;
  if (fn.parameters.length !== 1) return null;
  const keyParam = fn.parameters[0]!;
  if (!ts.isIdentifier(keyParam.name) || keyParam.initializer !== undefined || keyParam.dotDotDotToken !== undefined) return null;
  const key = keyParam.name.text;
  const stmts = fn.body.statements;

  // Form B: the single `if (KEY !== 'default' [&& !hasOwn]) COPY` statement.
  if (stmts.length === 1 && ts.isIfStatement(stmts[0]!) && stmts[0]!.elseStatement === undefined) {
    const ifStmt = stmts[0]!;
    let cond = ifStmt.expression;
    if (ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const right = cond.right;
      if (
        !ts.isPrefixUnaryExpression(right) ||
        right.operator !== ts.SyntaxKind.ExclamationToken ||
        !(isHasOwnCall(right.operand, key) || isDirectHasOwnCall(right.operand, key))
      ) {
        return null;
      }
      cond = cond.left;
    }
    if (!keyStringCompare(cond, key, ts.SyntaxKind.ExclamationEqualsEqualsToken, "default")) return null;
    return isCopyStatement(ifStmt.thenStatement, id1, key) ? id1 : null;
  }

  // Form A: `if (KEY === 'default' || KEY === '__esModule') return;` (exact
  // order), then optional hasOwn / in-exports guards, then the copy.
  if (stmts.length < 2 || stmts.length > 4) return null;
  const head = stmts[0]!;
  if (!ts.isIfStatement(head) || head.elseStatement !== undefined || !isBareReturn(head.thenStatement)) return null;
  const headCond = head.expression;
  if (
    !ts.isBinaryExpression(headCond) ||
    headCond.operatorToken.kind !== ts.SyntaxKind.BarBarToken ||
    !keyStringCompare(headCond.left, key, ts.SyntaxKind.EqualsEqualsEqualsToken, "default") ||
    !keyStringCompare(headCond.right, key, ts.SyntaxKind.EqualsEqualsEqualsToken, "__esModule")
  ) {
    return null;
  }
  let i = 1;
  if (i < stmts.length - 1) {
    const s = stmts[i]!;
    if (ts.isIfStatement(s) && s.elseStatement === undefined && isBareReturn(s.thenStatement) && isHasOwnCall(s.expression, key)) i++;
  }
  if (i < stmts.length - 1) {
    // `if (KEY in EXPORTS && EXPORTS[KEY] === ID1[KEY]) return;`
    const s = stmts[i]!;
    if (ts.isIfStatement(s) && s.elseStatement === undefined && isBareReturn(s.thenStatement)) {
      const c = s.expression;
      const inOk =
        ts.isBinaryExpression(c) &&
        c.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
        ts.isBinaryExpression(c.left) &&
        c.left.operatorToken.kind === ts.SyntaxKind.InKeyword &&
        ts.isIdentifier(c.left.left) &&
        c.left.left.text === key &&
        isExportsTarget(c.left.right) &&
        ts.isBinaryExpression(c.right) &&
        c.right.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        isKeyedAccess(c.right.left, isExportsTarget, key) &&
        isKeyedAccess(c.right.right, (x) => ts.isIdentifier(x) && x.text === id1, key);
      if (inOk) i++;
    }
  }
  if (i !== stmts.length - 1) return null;
  return isCopyStatement(stmts[i]!, id1, key) ? id1 : null;
}
