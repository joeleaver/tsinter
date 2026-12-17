/* The text of a byte view under a dynamic ToString (SEMANTICS.md S089 (b)).
 *
 * A Buffer and a Uint8Array are one IR type, bytes<u8>, whose ToStrings
 * differ: a Buffer's is a UTF-8 decode, a Uint8Array's a comma join of
 * its element values. A dynamic value knows which one it holds only by
 * the BYTES payload's Buffer flag (or, on the one-world lanes, the mark
 * the value carries), and a static u8 view crosses into a dynamic value
 * with that flag only where its own expression provably makes a Buffer
 * (GH #138's provablyBuffer). Every front-end route that hands a
 * statically typed value to a dynamic ToString asks this module first,
 * so a view whose kind is not known stops by name instead of printing a
 * Uint8Array's text where Node prints a Buffer's.
 *
 * Two strengths, by what the route did before GH #600 / #616:
 *   - "strict": the routes whose conversion (dyn.toStringCoerce) used to
 *     stop every array and byte view at a fence (URL input and base,
 *     URLSearchParams, fs.realpathSync, an Error message, a RegExp
 *     source). Any argument that is or holds a u8 view by its checker or
 *     IR type must be known, whatever its expression.
 *   - "composite": String(), template literals and string `+`, which
 *     always converted a dynamic value. Only an expression that itself
 *     builds the dynamic value out of static views (an array literal, a
 *     conditional, a logical or comma operator) is checked: a plain read
 *     of a dynamic value converts as its payload says (a stream chunk
 *     carries its own flag), and a Buffer that crossed unflagged earlier
 *     is S037's. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import type { IrType } from "../../ir/nodes.js";

/** Does a value of IR type `t` render a u8 view's text when ToString
 * converts it? The view itself, an array's or a tuple's elements (join),
 * or a union's arms. Other containers never print their contents (a
 * record or a Map is "[object ...]", a function its source). */
export function holdsU8View(L: Lowerer, t: IrType, depth: number): boolean {
  // Too deep to tell: answer yes, so the caller stops by name.
  if (depth > 8) return true;
  if (t.kind === "bytes") return t.elem === "u8";
  if (t.kind === "array") return holdsU8View(L, t.elem, depth + 1);
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => holdsU8View(L, a, depth + 1));
  if (t.kind === "record") {
    const shape = L.shapes.get(t.shapeId);
    return shape?.tuple === true && shape.fields.some((f) => holdsU8View(L, f.type, depth + 1));
  }
  return false;
}

/** holdsU8View over the checker's type: a type that maps to a u8 view,
 * or an array's, a tuple's or a union's member that does. The checker's
 * type still shows what a JavaScript file's array literal holds after it
 * lowers to a dynamic value (a JSDoc tuple, `[b]` with a `let` Buffer). */
export function checkerHoldsU8View(L: Lowerer, t: ts.Type, depth: number): boolean {
  if (depth > 8) return true;
  const m = L.mapTypeOf(t);
  if (m?.kind === "bytes") return m.elem === "u8";
  if (t.isUnionType()) return t.getTypes().some((a) => checkerHoldsU8View(L, a, depth + 1));
  if (L.checker.isArrayType(t) || L.checker.isTupleType(t)) {
    return L.checker.getTypeArguments(t as ts.TypeReference).some((a) => checkerHoldsU8View(L, a, depth + 1));
  }
  return false;
}

function stripParens(node: ts.Expression): ts.Expression {
  let n = node;
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
}

/** Does `node` provably make a plain Uint8Array (never a Buffer)? `new
 * Uint8Array(...)`, `Uint8Array.from` / `of` of the global, or a `const`
 * initialized with one. Such a view crosses unflagged, as it is. */
function provablyPlainU8(L: Lowerer, node: ts.Expression, depth: number): boolean {
  if (depth > 8) return false;
  const n = stripParens(node);
  if (ts.isNewExpression(n)) return L.isStdlibGlobal(n.expression, "Uint8Array");
  if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
    const m = n.expression.name.text;
    return (m === "from" || m === "of") && L.isStdlibGlobal(n.expression.expression, "Uint8Array");
  }
  if (ts.isIdentifier(n)) {
    const sym = L.resolveValueSymbol(n);
    const d = sym !== null ? L.checker.valueDeclarationOf(sym) : undefined;
    if (
      d !== undefined && ts.isVariableDeclaration(d) && d.initializer !== undefined && ts.isIdentifier(d.name) &&
      (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0
    ) {
      return provablyPlainU8(L, d.initializer, depth + 1);
    }
  }
  return false;
}

/** The expressions that build a dynamic value out of their operands. */
function isComposite(n: ts.Expression): boolean {
  if (ts.isArrayLiteralExpression(n) || ts.isConditionalExpression(n)) return true;
  if (!ts.isBinaryExpression(n)) return false;
  const op = n.operatorToken.kind;
  return op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken ||
    op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.CommaToken;
}

/** Is the kind of every u8 view ToString of `node`'s value would render
 * known, so the dynamic conversion prints Node's text? A value holding
 * none; a provable Buffer (it crosses with the Buffer flag); a provable
 * plain Uint8Array; an array literal whose every element is known (its
 * elements cross through the same proof, dyn-array-make.ts and the
 * island literal). A conditional or logical operand that holds a view is
 * not: its branches cross without the proof. */
function u8TextKnown(L: Lowerer, node: ts.Expression, depth: number): boolean {
  if (depth > 8) return false;
  const n = stripParens(node);
  if (!checkerHoldsU8View(L, L.typeOf(n), 0)) return true;
  if (L.provablyBuffer(n, 0) || provablyPlainU8(L, n, 0)) return true;
  if (ts.isArrayLiteralExpression(n)) {
    return n.elements.every((el) => ts.isOmittedExpression(el) || (!ts.isSpreadElement(el) && u8TextKnown(L, el, depth + 1)));
  }
  return false;
}

/** Stop by name (SC2020; in a JavaScript file at run time, when reached)
 * when ToString of `node`'s value, converted dynamically, could render a
 * u8 view whose kind this tier does not know (module header). `rawType`,
 * the lowered value's IR type, is asked beside the checker's on the
 * strict routes. `what` names the route ("URL input", "String()"). */
export function fenceUnknownU8Text(
  L: Lowerer,
  node: ts.Node,
  what: string,
  strength: "strict" | "composite",
  rawType?: IrType,
): void {
  if (!ts.isExpression(node)) return;
  const n = stripParens(node);
  if (strength === "composite" && !isComposite(n)) return;
  const holdsChecker = checkerHoldsU8View(L, L.typeOf(n), 0);
  const holdsIr = strength === "strict" && rawType !== undefined && holdsU8View(L, rawType, 0);
  if (!holdsChecker && !holdsIr) return;
  // A static array or union holding a view crosses by its IR type, the
  // view inside unflagged: never known. A view the checker's type does
  // not show is not known either.
  const staticHolder = rawType !== undefined && rawType.kind !== "bytes" && rawType.kind !== "dyn" && holdsU8View(L, rawType, 0);
  if (holdsChecker && !staticHolder && u8TextKnown(L, n, 0)) return;
  L.noLowering(
    `${what} with a '${L.checker.typeToString(L.typeOf(n))}' argument that is not provably a Buffer`,
    n,
    "pass `buf.toString()` (a Buffer's text) or `Array.from(view).join()` (a plain view's), so the conversion is explicit",
  );
}
