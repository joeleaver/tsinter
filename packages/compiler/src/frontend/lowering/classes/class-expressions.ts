/* Class expressions: NamedEvaluation's `.name`, collection on first
 * encounter, the expression's value, and the class a property-assignment
 * binding (`exports.I = class {…}`) pins. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { F64, IrExpr } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { nsUndefRead } from "../namespaces/ambient-reads.js";
import type { ClassInfo } from "./class-info.js";
import { refuseLegacyDecorators, decoratorNodesOf, guaranteedDecorationThrow } from "./decorators.js";
import { mayDeclareStaticName } from "./shape.js";
import { classValueRef, memberNameGuards } from "./statics.js";

/** NamedEvaluation's answer for a class expression's `.name`: its own
   * declared name, else the name of what it is the direct value of — a
   * variable, a parameter's or pattern's default, an assignment (`=`, `??=`,
   * `||=`, `&&=`) to an identifier, a property of an object literal or a
   * class field. "" everywhere else (array elements, call arguments,
   * `o.x = class {}`). "" for a computed property name too, which is what
   * V8's messages have there; the `.name` Node answers is the key (GH
   * #1349). Types and parentheses around it do not count. Verified against
   * Node for each shape. */
  function namedEvaluationName(expr: ts.ClassExpression): string {
    if (expr.name) return expr.name.text;
    let p: ts.Node = expr.parent;
    while (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertion(p) || ts.isNonNullExpression(p)) p = p.parent;
    if (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) return p.name !== undefined && ts.isIdentifier(p.name) ? p.name.text : "";
    if (ts.isBinaryExpression(p) && NAMING_ASSIGNMENTS.has(p.operatorToken.kind) && ts.isIdentifier(p.left)) return p.left.text;
    if (ts.isShorthandPropertyAssignment(p)) return writtenName(p.name);
    if (ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) {
      const text = writtenName(p.name);
      // `{ __proto__: class {} }` sets the prototype
      return text === "__proto__" && ts.isPropertyAssignment(p) ? "" : text;
    }
    // `export default (class {})`: NamedEvaluation names it "default"
    if (ts.isExportAssignment(p) && p.isExportEquals !== true) return "default";
    return "";
  }

/** What `.name` answers for a class expression whose own static `name` it
   * does not read (statics.ts reads a static field through the class's own
   * name only; a getter has no lowering). In Node that static decides, never
   * the class's place, so this stays the narrow rule it always was: the
   * name of a variable, a parameter, an `=` or an identifier key, else "". */
  export function nameBesideStatic(expr: ts.ClassExpression): string {
    let p: ts.Node = expr.parent;
    while (ts.isParenthesizedExpression(p)) p = p.parent;
    const plain = ts.isPropertyAssignment(p) ? ts.isIdentifier(p.name)
      : ts.isBinaryExpression(p) ? p.operatorToken.kind === ts.SyntaxKind.EqualsToken
      : ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isExportAssignment(p);
    return expr.name !== undefined || plain ? namedEvaluationName(expr) : "";
  }

const NAMING_ASSIGNMENTS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken,
]);

/** A property name as the property is called, "" for a computed one. */
function writtenName(name: ts.PropertyName): string {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return ts.isNumericLiteral(name) ? String(Number(name.text.replaceAll("_", ""))) : "";
}

/** A class EXPRESSION's ClassInfo: collection on first encounter (the
   * declaration path over the shared ClassLikeDeclaration machinery, with
   * NamedEvaluation supplying the runtime .name), idempotent per node —
   * probeLower's speculative visits and the heritage recursion reuse the
   * first collection. The honest v1 boundary is TOP-LEVEL evaluation
   * positions only: each evaluation of a class expression in JS mints a
   * DISTINCT class (fresh identity, fresh statics), and one immortal
   * class object is exact only for expressions that evaluate exactly
   * once. Statics-bearing expressions additionally restrict to positions
   * where "immediately before the enclosing statement" IS the evaluation
   * point (lowerFileInit drains pendingClassExprInits there). */
  export function lowerClassExpressionInfo(L: Lowerer, expr: ts.ClassExpression): ClassInfo {
    const cached = L.exprClassInfoByNode.get(expr);
    if (cached) return cached;
    // Reentrancy guard: heritage resolution can DEMAND another class
    // expression's collection (extends through property assignments —
    // propertyAssignedClassInfoOf), so a cyclic base chain would re-enter
    // its own collection here. The tsc gate rejects every such cycle it
    // can see (TS2506/TS2303 — direct, indirect, and cross-file require
    // cycles all probed); this fence is the backstop that turns anything
    // it misses into a diagnostic instead of a stack overflow.
    if (L.collectingExprClasses.has(expr)) {
      L.unsupported(
        "SC1090",
        expr,
        "class expressions whose extends chain re-enters their own collection (a cyclic base through property assignments)",
      );
    }
    if (L.instantiationContext) {
      L.unsupported(
        "SC1090",
        expr,
        "class expressions inside generic functions (each instantiation would need its own class)",
      );
    }
    for (let p: ts.Node = expr.parent; !ts.isSourceFile(p); p = p.parent) {
      if (ts.isFunctionLike(p) || ts.isClassStaticBlockDeclaration(p)) {
        L.unsupported(
          "SC1090",
          expr,
          "class expressions inside functions (each evaluation creates a DISTINCT class in JS — fresh identity, fresh statics; declare the class at top level)",
        );
      }
    }
    const placeName = namedEvaluationName(expr);
    const jsName = mayDeclareStaticName(expr) ? nameBesideStatic(expr) : placeName;
    L.collectingExprClasses.add(expr);
    try {
      L.collectClassShapeInner(expr, jsName);
    } finally {
      L.collectingExprClasses.delete(expr);
    }
    const info = L.classes.get(L.classNamer(expr));
    if (!info) throw new PoisonError(); // collection poisoned and reported
    if (placeName !== jsName) info.def.placeName = placeName;
    L.exprClassInfoByNode.set(expr, info);
    L.exprClasses.push(info);
    L.onExprClassCollected?.(info);
    // Static field initializers and static blocks run when the class
    // expression EVALUATES. The supported positions evaluate exactly once,
    // at the top-level statement containing the expression — the pending
    // buffer lands them immediately before that statement (lowerFileInit
    // drains it), which is JS's order for whole-initializer positions.
    // Anything subtler (multi-declarator statements, arguments evaluated
    // after other side effects) is a named fence, never a reordering.
    if (hasStatics(info)) {
      if (!inWholeInitializer(expr)) {
        L.unsupported(
          "SC1090",
          expr,
          "class expressions with static initializers or static blocks outside a whole-initializer position (their declaration-time code must run exactly where the expression evaluates — bind the class in its own top-level `const C = class …` statement)",
        );
      }
      L.pendingClassExprInits.push(...L.lowerStaticFieldInits(info));
    } else if (inWholeInitializer(expr)) {
      L.pendingClassExprInits.push(...memberNameGuards(L, info)); // elsewhere lowerClassExpression evaluates them in place
    }
    return info;
  }

const hasStatics = (info: ClassInfo): boolean => info.staticFields.length > 0 || (info.staticBlocks?.length ?? 0) > 0;

/** Is the expression a whole top-level initializer, assignment or
   * statement (through parentheses and an enclosing class's `extends`)?
   * There, evaluating it right before its statement is JS's order. */
  function inWholeInitializer(expr: ts.ClassExpression): boolean {
    let holder: ts.Node = expr.parent;
    while (
      ts.isParenthesizedExpression(holder) || ts.isClassExpression(holder) ||
      ts.isHeritageClause(holder) || ts.isExpressionWithTypeArguments(holder)
    ) {
      holder = holder.parent;
    }
    return (
      (ts.isVariableDeclaration(holder) &&
        holder.initializer !== undefined &&
        ts.isVariableDeclarationList(holder.parent) &&
        holder.parent.declarations.length === 1 &&
        ts.isVariableStatement(holder.parent.parent) &&
        ts.isSourceFile(holder.parent.parent.parent)) ||
      (ts.isBinaryExpression(holder) &&
        holder.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isExpressionStatement(holder.parent) &&
        ts.isSourceFile(holder.parent.parent)) ||
      (ts.isExpressionStatement(holder) && ts.isSourceFile(holder.parent))
    );
  }

/** `class {…}` in expression position: a class definition bound to no
   * statement — once the static side is a value, the expression IS the
   * definition plus a classRef over it. A DECORATED class expression
   * whose decoration provably throws (the ambient-decorator shape) never
   * mints a class at all: evaluating the expression IS the
   * ReferenceError, so it lowers to exactly that read — every evaluation
   * throws identically, which is why the once-evaluated restriction and
   * the member fences don't apply. */
  export function lowerClassExpression(L: Lowerer, expr: ts.ClassExpression): IrExpr {
    refuseLegacyDecorators(L, expr);
    if (
      decoratorNodesOf(expr).length > 0 ||
      expr.members.some((m) => decoratorNodesOf(m).length > 0)
    ) {
      if (!isJsSourceFile(expr.getSourceFile()) && expr.typeParameters === undefined) {
        const thrown = guaranteedDecorationThrow(L, expr);
        if (thrown) {
          // The expression's static type never materializes — the read
          // throws — so the nominal IR type only has to satisfy the
          // consumer. F64 is the ambient-undefRead convention.
          return nsUndefRead(L, thrown.name, expr, F64);
        }
      }
    }
    const info = lowerClassExpressionInfo(L, expr);
    const value = classValueRef(L, info, expr);
    const guards = hasStatics(info) || inWholeInitializer(expr) ? [] : memberNameGuards(L, info);
    return guards.length === 0 ? value : { kind: "seqExpr", stmts: guards, result: value, type: value.type, loc: value.loc };
  }

/** The class a PROPERTY-ASSIGNMENT binding pins — the salsa/CJS
   * declaration forms of a class expression: `Common.I = class {…}`
   * (expando members of a plain object), `exports.I = class {…}` /
   * `module.exports.I = class {…}` (CJS member exports), and
   * `module.exports = class {…}` (the whole-export replacement, whose
   * export symbol requirer bindings alias to). The symbol arrives in two
   * shapes — an ALIAS resolving to the class expression's own symbol
   * (valueDeclaration IS the ts.ClassExpression), or the expando property
   * symbol whose declarations are the assignment BinaryExpressions — and
   * both pin the class exactly when ONE top-level assignment declares it:
   * a reassigned property is a dynamic binding (the runtime class is
   * whichever assignment ran last), so it answers null and the caller's
   * fence names it. Collection is on demand and idempotent
   * (lowerClassExpressionInfo), so resolution order between files and
   * passes never matters. */
  export function propertyAssignedClassInfoOf(
    L: Lowerer,
    symbol: ts.Symbol | null | undefined,
  ): ClassInfo | null {
    if (!symbol) return null;
    const resolved =
      symbol.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(symbol) : symbol;
    const registered = L.classBySymbol.get(resolved);
    if (registered) return registered;
    const decls = L.checker.declarationsOf(resolved);
    // The class expression's OWN symbol (tsgo's answer through CJS export
    // aliases): the declaration is the expression itself. Its top-level
    // assignment statement must be the binding's ONLY producer. The
    // resolved symbol registers in classBySymbol so every downstream
    // path — static reads, the `.name` fold, instanceof — answers like a
    // declaration from then on.
    if (decls.length === 1 && decls[0] !== undefined && ts.isClassExpression(decls[0])) {
      const assign = enclosingTopLevelClassAssignment(decls[0]);
      if (!assign || countAssignmentsTo(assign) !== 1) return null;
      const info = L.lowerClassExpressionInfo(decls[0]);
      L.classBySymbol.set(resolved, info);
      return info;
    }
    // The expando property symbol: every top-level `X.N = …` assignment is
    // one of its declarations — exactly one, binding a class expression,
    // pins the class.
    const assigns = decls.filter(
      (d): d is ts.BinaryExpression =>
        ts.isBinaryExpression(d) && d.operatorToken.kind === ts.SyntaxKind.EqualsToken,
    );
    if (assigns.length !== 1 || assigns.length !== decls.length) return null;
    const a = assigns[0]!;
    if (!ts.isExpressionStatement(a.parent) || !ts.isSourceFile(a.parent.parent)) return null;
    let rhs: ts.Expression = a.right;
    while (ts.isParenthesizedExpression(rhs)) rhs = rhs.expression;
    if (!ts.isClassExpression(rhs)) return null;
    const info = L.lowerClassExpressionInfo(rhs);
    L.classBySymbol.set(resolved, info);
    return info;
  }

/** The top-level `… = <this class expression>` assignment a class
   * expression is the (paren-unwrapped) RHS of, or null. */
  function enclosingTopLevelClassAssignment(expr: ts.ClassExpression): ts.BinaryExpression | null {
    let value: ts.Expression = expr;
    while (ts.isParenthesizedExpression(value.parent)) value = value.parent;
    const p = value.parent;
    if (
      !ts.isBinaryExpression(p) || p.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
      p.right !== value || !ts.isExpressionStatement(p.parent) || !ts.isSourceFile(p.parent.parent)
    ) {
      return null;
    }
    return p;
  }

/** How many top-level statements of the file assign the same target as
   * `assign` (textual LHS match — `module.exports`, `exports.I`,
   * `Common.I`): a second assignment makes the binding dynamic, so
   * callers refuse to pin the first one's class. */
  function countAssignmentsTo(assign: ts.BinaryExpression): number {
    const sf = assign.getSourceFile();
    // `exports.I` and `module.exports.I` are the SAME binding in Node
    // (exports aliases module.exports until a table replaces it) — fold
    // the member spellings together before comparing.
    const canon = (lhs: ts.Expression): string => {
      const text = lhs.getText().replace(/\s+/g, "");
      return text.startsWith("module.exports.") ? text.slice("module.".length) : text;
    };
    const target = canon(assign.left);
    let n = 0;
    for (const stmt of sf.statements) {
      if (!ts.isExpressionStatement(stmt)) continue;
      const e = stmt.expression;
      if (
        ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        canon(e.left) === target
      ) {
        n++;
      }
    }
    return n;
  }
