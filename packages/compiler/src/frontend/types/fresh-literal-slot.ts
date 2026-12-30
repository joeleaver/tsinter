/* The slot a FRESH object or array literal argument of an identity-typed
 * call lowers against.
 *
 * `Object.freeze({ get length() { … }, at })` returned as a `Curve` has no
 * type argument: tsc infers freeze's `T` from the literal itself, so the
 * literal's contextual type is its own shape (an accessor shape here, or
 * `never[]` for `Object.freeze([])`), and the value then needs a width copy
 * into the `Curve` the call's result flows into. A copy is a second object
 * (Node's freeze answers its operand), and some copies cannot be made at
 * all: an accessor shape into a data-member interface, `never[]` into
 * `Hit[]`. A fresh literal is observed by nothing but the call, so it can
 * be BUILT as the result slot's type instead: no copy, no second shape.
 *
 * The rule covers the standard library's integrity calls (`Object.freeze`,
 * `Object.seal`, `Object.preventExtensions`), whose parameter is a bare
 * type parameter `T`, whose result is `T` or `Readonly<T>`, and whose
 * lowering answers the operand itself, the literal's members all being
 * members of the slot (an extra member keeps today's path: the width copy
 * drops it). A program's own generic identity helper is not covered: its
 * instance monomorphizes at the literal's own type, so building the
 * literal at the slot would not match the instance's parameter; such a
 * call keeps the width copy (or its refusal by name). It nests: a
 * literal inside such a literal (`hits: Object.freeze([])`) takes the
 * member's type from the outer slot. A literal that is an argument of an
 * interface member with a closed slot takes the type the member's function
 * gives it, the same way (sole-member.ts; for a generic member only where
 * calls/closed-slot.ts says so). Everywhere else the literal keeps its checker
 * contextual type. */
import * as ts from "../ts7/adapter.js";
import type { SoleMembers } from "./sole-member.js";
import type { StaticAliasIndex } from "./static-alias.js";

/** Skips parentheses upward from `e`. */
function outerOf(e: ts.Node): ts.Node {
  let n = e;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  return n;
}

/** True when `node` is a type reference naming the type parameter `tp`. */
function namesTypeParam(checker: ts.TypeChecker, node: ts.TypeNode | undefined, tp: ts.Symbol): boolean {
  if (node === undefined || !ts.isTypeReferenceNode(node) || node.typeArguments !== undefined) return false;
  return checker.getSymbolAtLocation(node.typeName) === tp;
}

/** The standard library's identity-typed integrity calls. */
const INTEGRITY_CALLS = new Set(["freeze", "seal", "preventExtensions"]);

/** Whether a source file is the standard library's. */
export type IsStdlibFile = (sf: ts.SourceFile) => boolean;

/** Whether argument `index` of `call` is identity-typed: the call is one
 * of the library's integrity calls (directly, or through a constant that
 * may spell its own signature, static-alias.ts), the parameter's declared type is a
 * bare type parameter `T` of the signature, and the signature returns `T`
 * or `Readonly<T>`. */
function identityParam(checker: ts.TypeChecker, isStdlib: IsStdlibFile, aliases: StaticAliasIndex, call: ts.CallExpression, index: number): boolean {
  const sig = checker.getResolvedSignature(call);
  const decl = sig === undefined ? undefined : checker.signatureDeclaration(sig);
  if (decl === undefined || !ts.isFunctionLike(decl)) return false;
  const fn = decl as ts.SignatureDeclaration;
  const alias = aliases.ofCallee(call.expression);
  if (alias !== null) {
    if (alias.owner !== "Object" || !INTEGRITY_CALLS.has(alias.member)) return false;
  } else {
    if (!isStdlib(decl.getSourceFile()) || decl.kind !== ts.SyntaxKind.MethodSignature) return false;
    const name = (decl as ts.MethodSignature).name;
    if (!ts.isIdentifier(name) || !INTEGRITY_CALLS.has(name.text)) return false;
  }
  const param = fn.parameters[index];
  if (param === undefined || param.dotDotDotToken !== undefined || !param.type || !ts.isTypeReferenceNode(param.type)) return false;
  const tp = checker.getSymbolAtLocation(param.type.typeName);
  if (tp === undefined || (tp.flags & ts.SymbolFlags.TypeParameter) === 0) return false;
  if (!(fn.typeParameters ?? []).some((p) => checker.getSymbolAtLocation(p.name) === tp)) return false;
  const ret = fn.type;
  if (namesTypeParam(checker, ret, tp)) return true;
  return (
    ret !== undefined && ts.isTypeReferenceNode(ret) && ts.isIdentifier(ret.typeName) && ret.typeName.text === "Readonly" &&
    ret.typeArguments?.length === 1 && namesTypeParam(checker, ret.typeArguments[0], tp)
  );
}

/** The one object-typed constituent of `t` (nullish arms dropped), or
 * undefined when there is none or several. */
function soleObjectPart(t: ts.Type): ts.Type | undefined {
  if (!t.isUnionType()) return (t.flags & ts.TypeFlags.Object) !== 0 || t.isIntersectionType() ? t : undefined;
  const parts = t.getTypes().filter((p) => (p.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) === 0);
  return parts.length === 1 ? soleObjectPart(parts[0]!) : undefined;
}

/** Whether every member the literal spells is a member of `slot` (an
 * array literal: the slot is an array or tuple type). */
function literalFits(checker: ts.TypeChecker, lit: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression, slot: ts.Type): boolean {
  if (ts.isArrayLiteralExpression(lit)) return checker.isArrayType(slot) || checker.isTupleType(slot);
  if (checker.isArrayType(slot) || checker.isTupleType(slot) || checker.getIndexInfosOfType(slot).length > 0) return false;
  for (const p of lit.properties) {
    if (ts.isSpreadAssignment(p) || p.name === undefined) return false;
    const name = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name) ? p.name.text : null;
    if (name === null || checker.getPropertyOfType(slot, name) === undefined) return false;
  }
  return true;
}

/** The type of the slot `e` (a fresh literal or an identity-typed call)
 * flows into when the identity rule applies somewhere on its way out,
 * else undefined (the caller keeps its own contextual lookup). */
function identitySlot(checker: ts.TypeChecker, isStdlib: IsStdlibFile, aliases: StaticAliasIndex, e: ts.Expression, depth: number, own: SoleMembers | undefined): ts.Type | undefined {
  if (depth > 8) return undefined;
  const outer = outerOf(e);
  const parent = outer.parent;
  if (parent !== undefined && ts.isCallExpression(parent) && parent.expression !== outer) {
    const index = parent.arguments.indexOf(outer as ts.Expression);
    if (index < 0) return undefined;
    if (!identityParam(checker, isStdlib, aliases, parent, index)) {
      const given = own?.argumentType(outer);
      return given === undefined ? undefined : soleObjectPart(given);
    }
    const callSlot = identitySlot(checker, isStdlib, aliases, parent, depth + 1, own) ?? checker.getContextualType(parent);
    return callSlot === undefined ? undefined : soleObjectPart(callSlot);
  }
  if (parent !== undefined && ts.isPropertyAssignment(parent) && parent.initializer === outer && ts.isObjectLiteralExpression(parent.parent)) {
    const lit = parent.parent;
    const litSlot = identitySlot(checker, isStdlib, aliases, lit, depth + 1, own);
    if (litSlot === undefined || !literalFits(checker, lit, litSlot)) return undefined;
    const name = ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name) || ts.isNumericLiteral(parent.name) ? parent.name.text : null;
    const member = name === null ? undefined : checker.getPropertyOfType(litSlot, name);
    return member === undefined ? undefined : soleObjectPart(checker.getTypeOfSymbol(member));
  }
  return undefined;
}

/** The slot type a fresh object or array literal lowers against under the
 * identity rule (see the file comment), or undefined. */
export function freshLiteralSlotType(
  checker: ts.TypeChecker,
  isStdlib: IsStdlibFile,
  aliases: StaticAliasIndex,
  lit: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression,
  own?: SoleMembers,
): ts.Type | undefined {
  const slot = identitySlot(checker, isStdlib, aliases, lit, 0, own);
  return slot !== undefined && literalFits(checker, lit, slot) ? slot : undefined;
}
