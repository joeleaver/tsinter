/* Declaration provenance: whether a type's declarations are ambient (in an
 * ambient module or namespace, an ambient class), program source, a CJS
 * export literal, or a declared-dynamic symbol; and the island-backed
 * ambient type names of the fetch slice. */
import * as ts from "../ts7/adapter.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";

/** The island-backed ambient TYPE names of the fetch slice: standard-
 * library interfaces whose VALUES live in the embedded engine (the
 * engine's fetch mints the Response; AbortSignal.timeout mints the
 * signal), so under --dynamic they map to island handles (jsval) exactly
 * like npm-declared types. Checked with declaration provenance in mapType;
 * consumed by the lowerer's badType for the static-build wording. */
export const ISLAND_AMBIENT_TYPES = ["Response", "RequestInit", "AbortSignal", "Headers"] as const;

export function isDeclaredInAmbientModule(d: ts.Declaration, name: string): boolean {
  let node: ts.Node | undefined = d.parent;
  while (node) {
    if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      const spec = node.name.text;
      return spec === name || spec === `node:${name}`;
    }
    node = node.parent;
  }
  return false;
}

/** True when the declaration's nearest enclosing namespace is `name`
 * (`declare global { namespace NodeJS { ... } }` — the NodeJS-global
 * interfaces @types/node declares outside any ambient module). */
export function isDeclaredInAmbientNamespace(d: ts.Declaration, name: string): boolean {
  let node: ts.Node | undefined = d.parent;
  while (node) {
    if (ts.isModuleDeclaration(node) && ts.isIdentifier(node.name)) {
      return node.name.text === name;
    }
    node = node.parent;
  }
  return false;
}

/** A declaration in the program's own sources: not the TypeScript lib or
 * a builtin's declarations, not an npm package's (`node_modules`, which
 * S133 governs). */
function programSourceDecl(d: ts.Node, ctx: TypeMapperCtx): boolean {
  const sf = d.getSourceFile();
  return !ctx.isStdlibFile(sf) && !sf.fileName.includes("/node_modules/");
}

function ambientClassDecl(d: ts.Node): boolean {
  if (!ts.isClassDeclaration(d)) return false;
  if (d.getSourceFile().isDeclarationFile) return true;
  for (let n: ts.Node | undefined = d; n !== undefined; n = n.parent) {
    const mods = (n as { modifiers?: readonly ts.Node[] }).modifiers;
    if (mods?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return true;
  }
  return false;
}

/** docs/design/vue-object-model.md (A): a class symbol every declaration of
 * which is ambient (a `declare class`, or an interface merged with one) in
 * the program's own sources, with no class body anywhere -- or (D1) a
 * program-declared interface with a call signature and members of its own,
 * merged with no class. Its values are the dynamic value. */
export function declaredDynamicSymbol(sym: ts.Symbol, type: ts.Type, checker: ts.TypeChecker, ctx: TypeMapperCtx): boolean {
  const decls = checker.declarationsOf(sym);
  if (decls.length === 0 || !decls.every((d) => programSourceDecl(d, ctx))) return false;
  if ((sym.flags & ts.SymbolFlags.Class) !== 0) {
    return decls.some(ambientClassDecl) &&
      decls.every((d) => ambientClassDecl(d) || ts.isInterfaceDeclaration(d));
  }
  if ((sym.flags & ts.SymbolFlags.Interface) !== 0 && decls.every((d) => ts.isInterfaceDeclaration(d))) {
    // D1, narrow: only an interface the program CASTS a value to (Vue's
    // `Vue as unknown as GlobalAPI`); a const annotated with it over a
    // function literal keeps the static expando path (corpus 2072).
    if (ctx.castCallableIfaces?.has(sym) !== true) return false;
    if (checker.getCallSignatures(type).length === 0) return false;
    return decls.some((d) => (d as ts.InterfaceDeclaration).members.some((m) => !ts.isCallSignatureDeclaration(m)));
  }
  return false;
}

/** True when a class expression can NEVER register a lowering: one
 * enclosed by a function-like body or a class static block mints a
 * DISTINCT class per evaluation, which lowerClassExpressionInfo always
 * fences. Its instance/static types must stay UNMAPPED — an object type
 * naming a struct that will never be emitted is the invalid-C escape
 * family (every SITE using the value already carries its own fence). */
export function classExprNeverRegisters(decl: ts.ClassLikeDeclaration): boolean {
  if (!ts.isClassExpression(decl)) return false;
  for (let p: ts.Node = decl.parent; !ts.isSourceFile(p); p = p.parent) {
    if (ts.isFunctionLike(p) || ts.isClassStaticBlockDeclaration(p)) return true;
  }
  return false;
}

/** IR-level `t | undefined`, canonicalized and fenced exactly like the
 * ts-union branch of mapType (typeKey-sorted arms, deduplicated; map/
 * regex/dyn/void arms unrepresentable; a func arm IS representable — the
 * result is exactly the nullable-callback shape mapType's union branch
 * admits, `(() => void) | undefined`) so the interned union is IDENTICAL
 * to what mapping the checker's own `T | undefined` produces. */
/** Units U3 + U4: a CommonJS export table literal (`module.exports = {…}`,
 * `exports.k = {…}`) keeps its record: the module machinery owns it. */
export function isCjsExportLiteral(d: ts.Node): boolean {
  if (!ts.isObjectLiteralExpression(d)) return false;
  let p = d.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) p = p.parent;
  if (p === undefined || !ts.isBinaryExpression(p) || p.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
  const t = p.left.getText();
  return t === "module.exports" || t.startsWith("exports.") || t.startsWith("module.exports.");
}

/** The type Readable.from answers over strings (the shipped fallback
 * declarations): its read() is `any`. */
export const READABLE_OF_STRINGS = "ReadableOfStrings";
