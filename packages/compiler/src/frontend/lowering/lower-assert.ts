/* The node:assert lowering (a spoke module like lower-dgram.ts): the
 * callable module form (`assert(x)` through a default import or a CJS
 * require binding), ok, the strict/deep equality quartet, fail, throws,
 * and match/doesNotMatch — for BOTH the "assert" and "assert/strict"
 * modules ("assert/strict" additionally binds the loose NAMES to the
 * strict comparisons: equal IS strictEqual, exactly Node's aliasing).
 *
 * Failures throw Node's AssertionError (a runtime %Error whose name is
 * "AssertionError" and whose code slot is "ERR_ASSERTION"), so the
 * catch-side reads (`instanceof Error`, `.name`, `.message`, `.code`)
 * answer exactly like Node's. Generated messages are Node-exact for the
 * scalar comparisons (the runtime reproduces assertion_error.js's scalar
 * forms; the deleted C runtime's assert design note listed the
 * divergences); assert.ok's source-text message bakes at compile time —
 * the frontend HAS the source where Node re-reads the file at runtime.
 *
 * Deep equality is honest, never approximate: deepStrictEqual over
 * composite values synthesizes a per-type structural comparison (Node's
 * strict rules — Object.is for numbers, per-element arrays, per-field
 * records, SameValueZero-keyed Maps/Sets with deep values), and any type
 * it cannot compare faithfully (class instances, typed arrays, index-
 * signature records, dyn/unknown) fences at the call site instead of
 * miscomparing.
 *
 * This file is the spoke's entry: the module-function dispatch, the
 * callable module form, and ok, fail and match. The larger members
 * live in assert/: the equality quartet (assert/equal.ts), throws and
 * rejects (assert/throws.ts, with their expected-argument
 * classification in assert/throws-expected.ts), ifError
 * (assert/if-error.ts), and the helpers they share (assert/common.ts). */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { own } from "./own.js";
import { BOOL, IrExpr, STRING, SrcLoc, VOID } from "../../ir/nodes.js";
import { requireStatementPosition, lowerMessageArg } from "./assert/common.js";
import { lowerAssertEqual } from "./assert/equal.js";
import { lowerAssertIfError } from "./assert/if-error.js";
import { lowerAssertThrows, lowerAssertRejects } from "./assert/throws.js";

/** node:assert/strict binds the loose NAMES to the strict comparisons —
 * Node's own aliasing (`strict.equal === assert.strictEqual`). */
const STRICT_ALIASES: Record<string, string | undefined> = {
  equal: "strictEqual",
  notEqual: "notStrictEqual",
  deepEqual: "deepStrictEqual",
  notDeepEqual: "notDeepStrictEqual",
};

/** The canonical member the two modules share ("assert/strict".equal →
 * strictEqual); "assert" members pass through unchanged. */
function canonicalAssertMember(module: string, member: string): string {
  if (module === "assert/strict") return own(STRICT_ALIASES, member) ?? member;
  return member;
}

/** The module-function dispatch — the spoke's entry, called from both the
 * named-import and namespace/default-import call paths. Null for other
 * modules and for members with no lowering (the module tables' fence
 * takes over, module-qualified with the surfaces/fence-hints.ts hints). */
export function lowerAssertModuleCall(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr | null {
  if (bi.module !== "assert" && bi.module !== "assert/strict") return null;
  switch (canonicalAssertMember(bi.module, bi.member)) {
    case "ok":
      return lowerAssertOk(L, expr, loc);
    case "strictEqual":
      return lowerAssertEqual(L, expr, loc, false, false);
    case "notStrictEqual":
      return lowerAssertEqual(L, expr, loc, true, false);
    case "deepStrictEqual":
      return lowerAssertEqual(L, expr, loc, false, true);
    case "notDeepStrictEqual":
      return lowerAssertEqual(L, expr, loc, true, true);
    case "fail":
      return lowerAssertFail(L, expr, loc);
    case "match":
      return lowerAssertMatch(L, expr, loc, false);
    case "doesNotMatch":
      return lowerAssertMatch(L, expr, loc, true);
    case "throws":
      return lowerAssertThrows(L, expr, loc);
    case "rejects":
      return lowerAssertRejects(L, expr, loc, false);
    case "doesNotReject":
      return lowerAssertRejects(L, expr, loc, true);
    case "ifError":
      return lowerAssertIfError(L, expr, loc);
    default:
      return null;
  }
}

/** The callable-module form: `assert(x)` where the callee identifier IS
 * the assert module binding — a default import (`import assert from
 * "node:assert"`) or the CJS `const assert = require("assert")`. Node's
 * module object is assert.ok itself. A NAMESPACE import binding is not
 * callable in Node (ES namespace objects throw TypeError), so that form
 * fences instead of compiling a crash. Null for non-assert callees. */
export function lowerAssertDirectCall(
  L: Lowerer,
  expr: ts.CallExpression,
  loc: SrcLoc,
): IrExpr | null {
  const callee = expr.expression;
  if (!ts.isIdentifier(callee)) return null;
  const module = L.builtinNamespaceModuleOf(callee);
  if (module !== "assert" && module !== "assert/strict") return null;
  const calleeSym = L.checker.getSymbolAtLocation(callee);
  const decl = calleeSym ? L.checker.declarationsOf(calleeSym)[0] : undefined;
  if (decl && ts.isNamespaceImport(decl)) {
    L.unsupported(
      "SC1013",
      expr,
      "calling a module namespace object (Node throws TypeError there — " +
        'use the default import: import assert from "node:assert")',
    );
  }
  return lowerAssertOk(L, expr, loc);
}

/** assert(value[, message]) / assert.ok(value[, message]): the truthiness
 * test over any condition-testable type; the generated message carries the
 * call's SOURCE TEXT (Node re-reads the file at runtime — the frontend has
 * the same bytes at compile time). */
function lowerAssertOk(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  requireStatementPosition(L, expr, expr.expression.getText());
  if (expr.arguments.length < 1 || expr.arguments.length > 2) {
    L.noLowering(
      `${expr.expression.getText()} with ${expr.arguments.length} arguments`,
      expr,
      "the supported forms are assert(value) and assert(value, message)",
    );
  }
  const valueNode = expr.arguments[0]!;
  const pass = L.ensureBool(L.lowerExpr(valueNode), valueNode);
  const msgNode = expr.arguments[1];
  if (!msgNode || (ts.isIdentifier(msgNode) && msgNode.text === "undefined")) {
    // Node reads the CALLSITE LINE and slices the expression out of it
    // (internal/errors/error_source.js) — a call spanning lines truncates
    // at the first newline, so the compile-time text does too.
    const source = expr.getText().split("\n", 1)[0]!;
    const generated = `The expression evaluated to a falsy value:\n\n  ${source}\n`;
    const msg: IrExpr = { kind: "strLit", value: generated, type: STRING, loc };
    return { kind: "libCall", fn: "assert.ok", args: [pass, msg], type: VOID, loc };
  }
  const { msg } = lowerMessageArg(L, msgNode, loc);
  return { kind: "libCall", fn: "assert.ok", args: [pass, msg], type: VOID, loc };
}

/** assert.fail([message]): an unconditional AssertionError — "Failed"
 * when the message is omitted (Node's internal default). Lowers as
 * assert.ok over a false literal. */
function lowerAssertFail(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  requireStatementPosition(L, expr, "assert.fail");
  if (expr.arguments.length > 1) {
    L.noLowering(
      `assert.fail with ${expr.arguments.length} arguments`,
      expr,
      "the supported form is fail(message?) — the deprecated fail(actual, expected, ...) has no lowering",
    );
  }
  let msg: IrExpr;
  const msgNode = expr.arguments[0];
  if (!msgNode || (ts.isIdentifier(msgNode) && msgNode.text === "undefined")) {
    msg = { kind: "strLit", value: "Failed", type: STRING, loc };
  } else {
    msg = lowerMessageArg(L, msgNode, loc).msg;
  }
  const falseLit: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
  return { kind: "libCall", fn: "assert.ok", args: [falseLit, msg], type: VOID, loc };
}

/** assert.match / assert.doesNotMatch: the regex test with Node's
 * generated message (regex source + getter-ordered flags, the inspected
 * input). */
function lowerAssertMatch(
  L: Lowerer,
  expr: ts.CallExpression,
  loc: SrcLoc,
  negated: boolean,
): IrExpr {
  const surface = negated ? "assert.doesNotMatch" : "assert.match";
  requireStatementPosition(L, expr, surface);
  if (expr.arguments.length < 2 || expr.arguments.length > 3) {
    L.noLowering(`${surface} with ${expr.arguments.length} arguments`, expr);
  }
  const s = L.lowerExprExpecting(expr.arguments[0]!, STRING);
  const re = L.lowerExpr(expr.arguments[1]!);
  if (re.type.kind !== "regex") {
    L.noLowering(
      `${surface} with a non-regex pattern`,
      expr.arguments[1]!,
      "the second argument must be a regular expression",
    );
  }
  const { msg, hasMsg } = lowerMessageArg(L, expr.arguments[2], loc);
  const neg: IrExpr = { kind: "boolLit", value: negated, type: BOOL, loc };
  return { kind: "libCall", fn: "assert.match", args: [s, re, neg, msg, hasMsg], type: VOID, loc };
}
