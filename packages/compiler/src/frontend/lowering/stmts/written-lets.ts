/* A `let` typed by what the code writes to it: `let x = null`, `let x =
 * undefined` or `let x;`, without a type, in a TypeScript source (GH #1047,
 * SEMANTICS.md S115).
 *
 * Under noImplicitAny tsc declares it `any` and types each read by the writes
 * before it. The declaration's `any` makes the local a dynamic value, though
 * no read is dynamic: `const kept: string[] = x.layers` is then refused, for
 * it would copy what JavaScript shares. This rule gives the local the type an
 * annotation would (`let x: Box | null = null`): the one type written, with
 * null and undefined where they can be in it. Every read is then narrowed
 * from it as from an annotated one.
 *
 * It applies where that type is the binding's whole truth. The `let` is in a
 * function or block, never file scope. Every write is a plain `x = value`, in
 * the same function as the declaration: a closure's write is one the checker's
 * reads do not see. No member is read from such an assignment. The values
 * other than null and undefined have one compiled type, which is not dynamic,
 * and no read is `any`. Any other `let` stays a dynamic value.
 *
 * A program that builds with the dynamic value keeps it, so the rule is only
 * on for a build that was refused (driver/written-types-build.ts). Off, it
 * asks nothing at all: a type mapped here would be the first of its shape, and
 * decide the key order of other values (SEMANTICS.md S041). On, the written
 * types are mapped as guesses (types/shape-guesses.ts) for the same reason. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrType, NULL_T, UNDEFINED_T, isUnitType, typeEquals, typeKey } from "../../../ir/nodes.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { isJsSourceFile } from "../../program.js";
import { irOf, isWriteTarget } from "./evolving-array-flow.js";

/** The function (or class, whose initializers run apart) `n` runs in. */
function runsIn(n: ts.Node): ts.Node {
  let p = n.parent;
  while (!ts.isSourceFile(p) && !ts.isFunctionLike(p) && !ts.isClassDeclaration(p) && !ts.isClassExpression(p)) p = p.parent;
  return p;
}

/** Is `e` what a member is read from? For an assignment to a typed local that
 * has no lowering (`(x = box).layers`), and to a dynamic one it has. */
function isReceiver(e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e.parent) || ts.isNonNullExpression(e.parent)) e = e.parent;
  return (ts.isPropertyAccessExpression(e.parent) || ts.isElementAccessExpression(e.parent)) && e.parent.expression === e;
}

/** What is written to a `let` the rule may take. */
interface Writes {
  /** It starts as null, else as undefined. */
  startsNull: boolean;
  /** The types of the values, in the order written. */
  values: ts.Type[];
}

/** The writes of `decl`, a `let` declaration, or null where the syntax or the
 * checker's types rule it out. */
function writesOf(checker: ts.TypeChecker, decl: ts.VariableDeclaration): Writes | null {
  if (!ts.isIdentifier(decl.name) || decl.type !== undefined || !ts.isVariableDeclarationList(decl.parent)) return null;
  if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Let) === 0 || isJsSourceFile(decl.getSourceFile())) return null;
  let init = decl.initializer;
  while (init !== undefined && ts.isParenthesizedExpression(init)) init = init.expression;
  const startsNull = init !== undefined && init.kind === ts.SyntaxKind.NullKeyword;
  if (init !== undefined && !startsNull && !(ts.isIdentifier(init) && init.text === "undefined")) return null;
  // The scope: the block, or the `for` statement, that declares it.
  let scope: ts.Node = ts.isVariableStatement(decl.parent.parent) ? decl.parent.parent.parent : decl.parent.parent;
  // The clauses of a `switch` are one scope.
  if (ts.isCaseClause(scope) || ts.isDefaultClause(scope)) scope = scope.parent;
  if (ts.isSourceFile(scope) || ts.isModuleBlock(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) return null;
  if ((checker.getTypeAtLocation(decl.name).flags & ts.TypeFlags.Any) === 0) return null;
  const sym = checker.getSymbolAtLocation(decl.name);
  if (sym === undefined) return null;
  const { text } = decl.name;
  const home = runsIn(decl);
  const values: ts.Type[] = [];

  const visit = (n: ts.Node): boolean => {
    if (!ts.isIdentifier(n) || n === decl.name || n.text !== text) return n.forEachChild((c) => !visit(c) || undefined) !== true;
    // `{ x }` names a property at this node: as a pattern it may write `x`.
    if (ts.isShorthandPropertyAssignment(n.parent)) {
      return !isWriteTarget(n.parent.parent as ts.Expression) && (checker.getTypeAtLocation(n).flags & ts.TypeFlags.Any) === 0;
    }
    if (checker.getSymbolAtLocation(n) !== sym) return true;
    let e: ts.Expression = n;
    while (ts.isParenthesizedExpression(e.parent)) e = e.parent;
    const p = e.parent;
    if (ts.isBinaryExpression(p) && p.left === e && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      // (`[x = 1] = xs` writes something else too)
      if (isWriteTarget(p) || isReceiver(p) || runsIn(n) !== home) return false;
      const value = checker.getTypeAtLocation(p.right);
      values.push(value);
      return (value.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0;
    }
    return !isWriteTarget(n) && (checker.getTypeAtLocation(n).flags & ts.TypeFlags.Any) === 0;
  };
  return visit(scope) && values.length > 0 ? { startsNull, values } : null;
}

/** May the rule give some `let` of the program a type? For a build that ran
 * without it, once its lowering is over: the checker is asked for types, which
 * must not come before what the lowering asks it. */
export function mayTypeLets(program: ts.Program): boolean {
  const checker = program.getTypeChecker();
  const found = (n: ts.Node): boolean =>
    (ts.isVariableDeclaration(n) && writesOf(checker, n) !== null) || n.forEachChild((c) => found(c) || undefined) === true;
  try {
    return program.getSourceFiles().some((sf) => !sf.isDeclarationFile && !isJsSourceFile(sf) && found(sf));
  } catch {
    // The checker died of a question the lowering never asked. The build it
    // follows has its answer, which this must not take from it.
    return true;
  }
}

/** The type of the slot for `decl`, a `let` declaration, or null where the
 * rule does not apply or is off (LowererMode.writtenLets). */
export function writtenLetType(L: Lowerer, decl: ts.VariableDeclaration): IrType | null {
  if (!L.writtenLets) return null;
  const writes = writesOf(L.checker, decl);
  return writes === null ? null : L.shapes.guesses.guess(() => slotOf(L, writes));
}

/** The refusal where such a type set another type's key order
 * (ShapeGuesses.contradicted). Only the build with the rule on has it, and
 * the diagnostics of the one before are what is shown. */
export function orderByWrittenLet(entry: ts.SourceFile): ScrDiagnostic {
  const at = { file: entry.fileName, start: 0, end: 0 };
  return unsupportedDiag("SC1090", at, "a variable typed by its writes, whose type decides the key order of another type's records,");
}

function slotOf(L: Lowerer, { startsNull, values }: Writes): IrType | null {
  const { Null, Undefined } = ts.TypeFlags;
  const units = new Map<string, IrType>();
  const unit = (t: IrType): unknown => units.set(typeKey(t), t);
  unit(startsNull ? NULL_T : UNDEFINED_T);
  let written: IrType | null = null;
  for (const t of values) {
    const parts: readonly ts.Type[] = t.isUnionType() ? t.getTypes() : [t];
    if (parts.some((a) => (a.flags & Null) !== 0)) unit(NULL_T);
    if (parts.some((a) => (a.flags & Undefined) !== 0)) unit(UNDEFINED_T);
    const missing = parts.filter((a) => (a.flags & (Null | Undefined)) !== 0).length;
    if (missing === parts.length) continue;
    const value = missing === 0 ? t : L.checker.getNonNullableType(t);
    const ir = irOf(L, L.checker.getBaseTypeOfLiteralType(value));
    if (ir === null || ir.kind === "dyn" || ir.kind === "jsval" || ir.kind === "void" || isUnitType(ir)) return null;
    if (written !== null && !typeEquals(written, ir)) return null;
    written = ir;
  }
  if (written === null) return null;
  const own = written.kind === "union" ? L.unions.get(written.unionId)?.arms : [written];
  if (own === undefined) return null;
  const arms = [...own, ...[...units.values()].filter((u) => !own.some((a) => typeEquals(a, u)))];
  arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
  return { kind: "union", unionId: L.unions.intern(arms) };
}
