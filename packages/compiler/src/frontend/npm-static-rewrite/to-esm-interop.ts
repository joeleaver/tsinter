/* The __toESM interop plan: the spans the rewrite erases. */

import ts from "typescript5";
import { bareRequireSpecOf } from "./cjs-shapes.js";
import { requireTargetEsModuleStamped } from "./require-targets.js";

/* ── the __toESM(require(…)) interop import ──────────────────────────────
 * esbuild's CJS output wraps every import of an EXTERNAL (unbundled)
 * dependency in its __toESM helper: `var import_x = __toESM(require("x"))`
 * (a trailing `, 1` in node mode). The wrapper's runtime semantics are
 * static facts the required target decides: `default` binds the required
 * module.exports itself (node mode, or a target whose __esModule is not
 * truthy — the plain-CJS answer) or passes through to the target's own
 * `default` export (the transpiled-ESM stamps), and every other member is
 * a getter passthrough of the target's export. So the wrapper ERASES: the
 * call pads down to the bare `require("x")` it wraps (a require binding
 * the whole existing machinery models — the edge, the inline %init, the
 * canonical-table member reads), and `.default` accesses on the binding
 * pad down to the binding itself exactly where Node's answer is the
 * module. The helper is recognized BY STRUCTURE (the cjs-lexer precedent:
 * a quirk-faithful recognizer over the vendored text, never a general
 * JS-semantics engine); a file whose interop deviates beyond recognition
 * answers a DEGRADE reason and the package falls back to the island with
 * the note — never a failed build, and never the silent alternative (an
 * unrecognized-but-live helper keeps `var __create = Object.create;`
 * alive, whose value declaration fences AT MODULE LOAD — the package
 * would crash on its first import while the report claimed it static). */

interface ToEsmPlan {
  /** Wrapper/`.default` spans to space-pad (they join `neutralize`, so the
   * helper sweep sees the erased call sites as dead references). */
  pads: { start: number; end: number }[];
  /** Interop bindings whose `.default` IS the module (plain-CJS targets,
   * the node-mode variant): pads erase their source `.default` accesses,
   * and TEXT COPIED off the source (the canonical table's hoisted getter
   * bodies) must drop the member spelling the same way. */
  moduleBindings: Set<string>;
  /** Non-null: the file's interop deviates beyond recognition — the reason
   * the offender note carries (the package degrades to the island). */
  degrade: string | null;
}

/** Structural recognition of esbuild's vendored __toESM helper:
 * `var __toESM = (mod, isNodeMode, target) => (target = …, __copyProps(
 *   isNodeMode || !mod || !mod.__esModule
 *     ? __defProp(target, "default", { value: mod, enumerable: true })
 *     : target,
 *   mod))`
 * — an arrow over (mod, isNodeMode[, target]) whose result is a
 * __copyProps(…, mod) call copying onto a conditional that tests
 * isNodeMode/__esModule and defines "default" with value mod. Comments and
 * formatting are free; the SHAPE is the contract. */
function recognizedToEsmDecl(stmt: ts.Statement): boolean {
  if (!ts.isVariableStatement(stmt)) return false;
  const decls = stmt.declarationList.declarations;
  if (decls.length !== 1) return false;
  const d = decls[0]!;
  if (!ts.isIdentifier(d.name) || d.name.text !== "__toESM" || d.initializer === undefined) return false;
  let init: ts.Expression = d.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  if (!ts.isArrowFunction(init)) return false;
  if (init.parameters.length < 2 || init.parameters.length > 3) return false;
  const p0 = init.parameters[0]!;
  const p1 = init.parameters[1]!;
  if (!ts.isIdentifier(p0.name) || !ts.isIdentifier(p1.name)) return false;
  const mod = p0.name.text;
  const isNodeMode = p1.name.text;
  if (ts.isBlock(init.body)) return false;
  let expr: ts.Expression = init.body;
  while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
  // the rightmost comma operand carries the result
  while (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    expr = expr.right;
  }
  while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
  if (!ts.isCallExpression(expr) || !ts.isIdentifier(expr.expression) || expr.expression.text !== "__copyProps") return false;
  if (expr.arguments.length < 2) return false;
  const from = expr.arguments[1]!;
  if (!ts.isIdentifier(from) || from.text !== mod) return false;
  let to: ts.Expression = expr.arguments[0]!;
  while (ts.isParenthesizedExpression(to)) to = to.expression;
  if (!ts.isConditionalExpression(to)) return false;
  const condText = to.condition.getText();
  if (!condText.includes(isNodeMode) || !condText.includes("__esModule")) return false;
  let stamp: ts.Expression = to.whenTrue;
  while (ts.isParenthesizedExpression(stamp)) stamp = stamp.expression;
  if (!ts.isCallExpression(stamp) || !ts.isIdentifier(stamp.expression) || stamp.expression.text !== "__defProp") return false;
  if (stamp.arguments.length !== 3) return false;
  const nameArg = stamp.arguments[1]!;
  if (!ts.isStringLiteral(nameArg) || nameArg.text !== "default") return false;
  const desc = stamp.arguments[2]!;
  if (!ts.isObjectLiteralExpression(desc)) return false;
  return desc.properties.some(
    (p) =>
      ts.isPropertyAssignment(p) &&
      ts.isIdentifier(p.name) &&
      p.name.text === "value" &&
      ts.isIdentifier(p.initializer) &&
      p.initializer.text === mod,
  );
}

const TO_ESM_SHAPE_DEGRADE =
  "its shipped JS calls the __toESM bundler-interop helper but spells it in a shape the " +
  "recognizer cannot verify — the package serves from the island instead";
const TO_ESM_ESCAPE_DEGRADE =
  "a __toESM(require(…)) bundler-interop object escapes into a use the static rewrite cannot " +
  "follow (only module-scope bindings and direct member reads compile) — the package serves " +
  "from the island instead";
const TO_ESM_ARG_DEGRADE =
  "it calls the __toESM bundler-interop helper on something other than require(…) of a string " +
  "literal — the package serves from the island instead";
export const TO_ESM_MIXED_DEGRADE =
  "its bundler-emitted export surface cannot be respelled around its __toESM interop imports " +
  "— the package serves from the island instead";

/** The interop-erasure plan for one CJS file (see the section header). */
export function planToEsmInterop(sf: ts.SourceFile): ToEsmPlan {
  const pads: { start: number; end: number }[] = [];
  const moduleBindings = new Set<string>();
  const plan: ToEsmPlan = { pads, moduleBindings, degrade: null };
  const fail = (reason: string): ToEsmPlan => ({ pads: [], moduleBindings: new Set(), degrade: reason });

  const declStmts = sf.statements.filter(
    (s) =>
      ts.isVariableStatement(s) &&
      s.declarationList.declarations.some(
        (d) => ts.isIdentifier(d.name) && d.name.text === "__toESM",
      ),
  );
  const refs: ts.Identifier[] = [];
  const calls: ts.CallExpression[] = [];
  const collect = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && n.text === "__toESM") refs.push(n);
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "__toESM") calls.push(n);
    ts.forEachChild(n, collect);
  };
  collect(sf);
  if (calls.length === 0 && refs.length === 0) return plan;
  // Every reference must be the declarator's own name or a call's callee —
  // a helper that escapes as a VALUE is outside the recognized shape.
  const callees = new Set<ts.Node>(calls.map((c) => c.expression));
  const declNames = new Set<ts.Node>();
  for (const s of declStmts) {
    for (const d of (s as ts.VariableStatement).declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.name.text === "__toESM") declNames.add(d.name);
    }
  }
  if (refs.some((r) => !callees.has(r) && !declNames.has(r))) return fail(TO_ESM_ESCAPE_DEGRADE);
  if (calls.length === 0) return plan; // declared but never called — dead helper
  if (declStmts.length !== 1 || !recognizedToEsmDecl(declStmts[0]!)) return fail(TO_ESM_SHAPE_DEGRADE);

  /** Module-scope interop bindings: name → whether `.default` IS the
   * module (pad the access) rather than a member read of its `default`. */
  const bindings = new Map<string, boolean>();
  for (const call of calls) {
    const arg0 = call.arguments[0];
    const spec = arg0 !== undefined ? bareRequireSpecOf(arg0) : null;
    if (spec === null || call.arguments.length > 2) return fail(TO_ESM_ARG_DEGRADE);
    let isNodeMode = false;
    if (call.arguments.length === 2) {
      const modeArg = call.arguments[1]!;
      if (ts.isNumericLiteral(modeArg)) isNodeMode = Number(modeArg.text) !== 0;
      else if (modeArg.kind === ts.SyntaxKind.TrueKeyword) isNodeMode = true;
      else if (modeArg.kind === ts.SyntaxKind.FalseKeyword) isNodeMode = false;
      else return fail(TO_ESM_ARG_DEGRADE);
    }
    const defaultIsModule = isNodeMode || !requireTargetEsModuleStamped(sf.fileName, spec);
    // classify the call's use: a variable binding, or an immediate member
    // read; anything else escapes.
    let child: ts.Expression = call;
    let parent: ts.Node = call.parent;
    while (ts.isParenthesizedExpression(parent)) {
      child = parent;
      parent = parent.parent;
    }
    if (ts.isVariableDeclaration(parent) && parent.initializer === child && ts.isIdentifier(parent.name)) {
      if (bindings.has(parent.name.text)) return fail(TO_ESM_ESCAPE_DEGRADE);
      bindings.set(parent.name.text, defaultIsModule);
      if (defaultIsModule) moduleBindings.add(parent.name.text);
    } else if (ts.isPropertyAccessExpression(parent) && parent.expression === child && ts.isIdentifier(parent.name)) {
      if (parent.name.text === "default" && defaultIsModule) {
        if (!readOnlyAccess(parent)) return fail(TO_ESM_ESCAPE_DEGRADE);
        pads.push({ start: child.getEnd(), end: parent.getEnd() });
      }
    } else {
      return fail(TO_ESM_ESCAPE_DEGRADE);
    }
    // the wrapper itself: callee + '(' down, and everything after the
    // require argument (`, 1` included) — the bare require survives at its
    // original offsets.
    pads.push({ start: call.getStart(sf), end: arg0!.getStart(sf) });
    pads.push({ start: arg0!.getEnd(), end: call.getEnd() });
  }

  if (bindings.size > 0) {
    // Binding safety: the erased binding must be declared exactly once and
    // never written — the `.default` mapping below matches receivers by
    // NAME (syntactic, like the rest of this file), so a shadow or a
    // reassignment would silently change what a padded access reads.
    const declCount = new Map<string, number>();
    const bump = (name: string): void => {
      if (bindings.has(name)) declCount.set(name, (declCount.get(name) ?? 0) + 1);
    };
    let violated = false;
    const scan = (n: ts.Node): void => {
      if (violated) return;
      if (
        (ts.isVariableDeclaration(n) || ts.isBindingElement(n) || ts.isParameter(n)) &&
        ts.isIdentifier(n.name)
      ) {
        bump(n.name.text);
      } else if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name !== undefined) {
        bump(n.name.text);
      } else if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
        ts.isIdentifier(n.left) &&
        bindings.has(n.left.text)
      ) {
        violated = true;
      } else if (
        (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) &&
        ts.isIdentifier(n.operand) &&
        bindings.has(n.operand.text)
      ) {
        violated = true;
      }
      ts.forEachChild(n, scan);
    };
    scan(sf);
    if (violated || [...bindings.keys()].some((name) => (declCount.get(name) ?? 0) !== 1)) {
      return fail(TO_ESM_ESCAPE_DEGRADE);
    }
    // `.default` reads on a module-valued binding pad down to the binding.
    const padDefaults = (n: ts.Node): void => {
      if (
        ts.isPropertyAccessExpression(n) &&
        ts.isIdentifier(n.expression) &&
        bindings.get(n.expression.text) === true &&
        ts.isIdentifier(n.name) &&
        n.name.text === "default"
      ) {
        if (!readOnlyAccess(n)) {
          violated = true;
          return;
        }
        pads.push({ start: n.expression.getEnd(), end: n.getEnd() });
      }
      ts.forEachChild(n, padDefaults);
    };
    padDefaults(sf);
    if (violated) return fail(TO_ESM_ESCAPE_DEGRADE);
  }
  return plan;
}

/** True when a padded-away `.default` access is a plain READ — an
 * assignment target or delete operand cannot lose its member spelling. */
function readOnlyAccess(access: ts.PropertyAccessExpression): boolean {
  const p = access.parent;
  if (p !== undefined && ts.isDeleteExpression(p)) return false;
  if (
    p !== undefined &&
    ts.isBinaryExpression(p) &&
    p.left === access &&
    p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    p.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  ) {
    return false;
  }
  if (
    p !== undefined &&
    (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
    (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)
  ) {
    return false;
  }
  return true;
}
