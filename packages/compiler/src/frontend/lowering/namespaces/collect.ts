/* Namespace lowering (`namespace N { ... }` / legacy `module N { ... }`).
 *
 * A namespace is a STATIC shape: its members are compile-time-known
 * declarations, so the lowering flattens each instantiated namespace body
 * into the enclosing file's parts — functions and classes hoist into the
 * ordinary collection lists under NAMESPACE-QUALIFIED names, and every
 * other statement (member variables, side-effecting statements, nested
 * blocks' statements) stays in the file's init body AT ITS SOURCE
 * POSITION, so declaration-time side effects run exactly when Node runs
 * them. Qualified references (`N.x`, `A.B.f()`, `new N.C()`) resolve
 * through the checker's member symbols to the same registries bare
 * identifiers use; the namespace OBJECT itself has no runtime value and
 * every first-class use of it fences by name.
 *
 * Zero-runtime namespaces stay zero-runtime: ambient declarations
 * (`declare namespace`/`declare module`, `declare global`, string-named
 * modules) and non-instantiated bodies (only interfaces/type aliases/
 * import= aliases inside) lower to NOTHING — reads of ambient namespace
 * members compile to Node's exact catchable ReferenceError at the access
 * (the namespace object never exists at runtime, same stance as ambient
 * `declare const` reads).
 *
 * Honesty guards (Node evaluates namespace bodies in source order, and a
 * namespace member does not exist before its declaration statement ran):
 * - a qualified reference in INIT-EXECUTING position (top level, not
 *   inside a function body) textually above the member's declaration
 *   fences — Node would observe an uninitialized binding where the static
 *   resolution would read the final one;
 * - `import x = N.y` aliases are pure plumbing for IMMUTABLE targets
 *   (namespaces, functions, classes, consts); a mutable (`let`) target
 *   would need snapshot-at-alias semantics and fences;
 * - alias segments in init-position reference chains carry the same
 *   source-order guards (the alias captures its target at the alias
 *   statement).
 * References from FUNCTION BODIES take the module-globals stance the rest
 * of the compiler already takes (a body running before the declaring
 * statement is not modeled — same as top-level const reads through early
 * calls).
 *
 * This module classifies namespace declarations (zero-runtime or
 * flattened), flattens instantiated bodies into the file's parts and
 * names their members (nsPathPrefix). Qualified references and
 * `import x = N.y` live in references.ts, the ReferenceError reads of
 * ambient roots in ambient-reads.ts, and the source-order fences in
 * order-fences.ts (the fence on a mutable `import x = N.y` target
 * stays with lowerImportEquals in references.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { FileParts } from "../modules/files.js";

/** True when this module declaration produces NO runtime construct at all:
 * ambient (`declare namespace/module`, `declare global`, string-named
 * modules — .d.ts surface or user-file declares) or a non-instantiated
 * body (only type-world statements inside). */
export function nsZeroRuntime(decl: ts.ModuleDeclaration): boolean {
  if (isAmbientModuleDecl(decl)) return true;
  if (!ts.isIdentifier(decl.name)) return true; // string-named: ambient by grammar
  return nsTypeOnlyBody(decl);
}

/** Ambient module declaration: carries `declare` itself, sits in an
 * ambient ancestor, or is the `declare global` augmentation. */
export function isAmbientModuleDecl(decl: ts.ModuleDeclaration): boolean {
  if (decl.flags & ts.NodeFlags.Ambient) return true;
  for (let p: ts.Node | undefined = decl; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
    if (ts.isModuleDeclaration(p)) {
      if (ts.getCombinedModifierFlags(p) & ts.ModifierFlags.Ambient) return true;
      if (ts.isStringLiteral(p.name)) return true;
      if (ts.isIdentifier(p.name) && p.name.text === "global") return true;
    }
  }
  return false;
}

/** Non-instantiated body: only interfaces, type aliases, and recursively
 * non-instantiated namespaces. Such a namespace is pure type world — no
 * emit of Node's transform materializes it. import= aliases COUNT as
 * instantiating (tsc's isInstantiatedModule rule, and Node's transform
 * emits their `var x = ...` unconditionally). */
function nsTypeOnlyBody(decl: ts.ModuleDeclaration): boolean {
  let body = decl.body;
  while (body !== undefined && ts.isModuleDeclaration(body)) body = body.body;
  if (body === undefined) return true;
  if (!ts.isModuleBlock(body)) return true;
  return body.statements.every(
    (s) =>
      ts.isInterfaceDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      (ts.isModuleDeclaration(s) && nsTypeOnlyBody(s)),
  );
}

/** A namespace SYMBOL's runtime state: "instantiated" when any merged
 * declaration's block flattened (the object exists once a block ran;
 * merged ambient declarations don't subtract), "typeOnly"/"ambient" when
 * none did. Null for non-namespace symbols. */
export function nsSymbolRuntimeKind(L: Lowerer, sym: ts.Symbol): "instantiated" | "typeOnly" | "ambient" | null {
  if (!(sym.flags & (ts.SymbolFlags.ValueModule | ts.SymbolFlags.NamespaceModule))) return null;
  let sawTypeOnly = false;
  let sawNamespace = false;
  for (const d of L.checker.declarationsOf(sym)) {
    if (!ts.isModuleDeclaration(d)) continue;
    sawNamespace = true;
    let body = d.body;
    while (body !== undefined && ts.isModuleDeclaration(body)) body = body.body;
    const kind = body !== undefined ? L.nsBlocks.get(body) : undefined;
    if (kind === "flattened") return "instantiated";
    if (kind === "typeOnly") sawTypeOnly = true;
  }
  if (!sawNamespace) return null;
  return sawTypeOnly ? "typeOnly" : "ambient";
}

/** splitFiles' namespace hook: classify one top-level (or nested)
 * ModuleDeclaration and either skip it (zero runtime — its blocks register
 * as "typeOnly" so import= alias members still resolve statically) or
 * FLATTEN its body into the file's parts: functions/classes hoist into the
 * collection lists, everything else joins the init body in source order.
 * Nested namespaces recurse; dotted declarations (`namespace A.B.C`)
 * descend to the innermost block. */
export function collectNamespaceStmt(L: Lowerer, decl: ts.ModuleDeclaration, fp: FileParts): void {
  if (nsZeroRuntime(decl)) {
    if (!isAmbientModuleDecl(decl)) registerTypeOnlyBlocks(L, decl);
    return;
  }
  let body = decl.body;
  while (body !== undefined && ts.isModuleDeclaration(body)) body = body.body;
  if (body === undefined || !ts.isModuleBlock(body)) return; // bodyless non-ambient: tsc-rejected
  L.nsBlocks.set(body, "flattened");
  for (const s of body.statements) {
    if (ts.isFunctionDeclaration(s)) { if (L.checker.liveFunctionDeclarationFor(s) === null) fp.fnDecls.push(s); }
    else if (ts.isClassDeclaration(s)) fp.classDecls.push(s);
    else if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue;
    else if (ts.isModuleDeclaration(s)) collectNamespaceStmt(L, s, fp);
    // Everything else — member variables, side-effecting statements,
    // import= aliases (lowerStmt handles them), enums (their own fence) —
    // runs in the init body at its source position.
    else fp.topStmts.push(s);
  }
}

function registerTypeOnlyBlocks(L: Lowerer, decl: ts.ModuleDeclaration): void {
  let body = decl.body;
  while (body !== undefined && ts.isModuleDeclaration(body)) body = body.body;
  if (body === undefined || !ts.isModuleBlock(body)) return;
  L.nsBlocks.set(body, "typeOnly");
  for (const s of body.statements) {
    if (ts.isModuleDeclaration(s)) registerTypeOnlyBlocks(L, s);
  }
}

/** The namespace-path prefix of a declaration's emitted name ("A%B." for
 * an exported member of namespace A.B; "" at real top level). Segments
 * join with '%' — a character no user identifier can contain, so a
 * namespaced name can never collide with a plain top-level one after
 * mangling. NON-exported members (and non-exported nested namespace
 * segments) append the declaring block's source position: they are
 * block-local bindings — two blocks of the same namespace may each declare
 * one under the same spelling, and the position keeps their storage
 * distinct (resolution is by symbol; names only need uniqueness and
 * determinism). `modifierDecl` carries the declaration whose modifiers
 * decide exportedness (the first declarator of a variable statement). */
export function nsPathPrefix(node: ts.Node, modifierDecl?: ts.Node): string {
  const parent = node.parent;
  if (parent === undefined || !ts.isModuleBlock(parent)) return "";
  const flagsHost = modifierDecl ?? node;
  const exported =
    (ts.getCombinedModifierFlags(flagsHost as ts.Declaration) & ts.ModifierFlags.Export) !== 0;
  const segs: string[] = [];
  for (let p: ts.Node | undefined = parent; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
    if (ts.isModuleDeclaration(p) && ts.isIdentifier(p.name)) {
      // A nested namespace STATEMENT without `export` is block-local;
      // dotted continuations (parent is a ModuleDeclaration) and top-level
      // declarations merge by name and take the plain segment.
      const nested = p.parent !== undefined && ts.isModuleBlock(p.parent);
      const nonExported =
        nested && (ts.getCombinedModifierFlags(p) & ts.ModifierFlags.Export) === 0;
      segs.unshift(p.name.text + (nonExported ? `%${p.getStart()}` : ""));
    }
  }
  return `${segs.join("%")}${exported ? "" : `%${parent.getStart()}`}.`;
}

/** Is `decl` an exported variable of a namespace? Node's transform makes it a
 * property of the namespace object: it has no dead zone, and one declared
 * without a value emits nothing, so a value written before that line stays. */
export function isExportedNsVariable(decl: ts.VariableDeclaration): boolean {
  const stmt = decl.parent.parent;
  return ts.isVariableStatement(stmt) && ts.isModuleBlock(stmt.parent) &&
    (ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Export) !== 0;
}

/** The registered namespace-block kind a symbol's declaration sits in
 * ("flattened" — a lowered value namespace; "typeOnly" — a skipped
 * non-instantiated one, whose only value members are import= aliases), or
 * null. The walk stops at class/function boundaries: a static member of a
 * class INSIDE a namespace is the class's business, not the namespace's. */
export function nsBlockKindOfSymbol(L: Lowerer, sym: ts.Symbol): "flattened" | "typeOnly" | null {
  for (const d of L.checker.declarationsOf(sym)) {
    // TYPE declarations don't make a member a namespace VALUE: a class
    // static `C.B` whose name also carries `namespace C { export
    // interface B }` is the static's business — value references consult
    // value declarations only. AMBIENT member declarations inside a real
    // block (`export declare const x` — nothing defines the property, so
    // Node reads undefined off the live object) stay unclaimed too: the
    // receiver-path fences own them, never a wrong static read.
    if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) continue;
    if (ts.getCombinedModifierFlags(d as ts.Declaration) & ts.ModifierFlags.Ambient) continue;
    let blocked = false;
    for (let p: ts.Node | undefined = d.parent; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
      const kind = L.nsBlocks.get(p);
      if (kind !== undefined) {
        if (!blocked) return kind;
        break;
      }
      if (
        ts.isClassDeclaration(p) || ts.isClassExpression(p) || ts.isFunctionLike(p) ||
        ts.isInterfaceDeclaration(p) || ts.isObjectLiteralExpression(p) || ts.isEnumDeclaration(p)
      ) {
        blocked = true; // the member belongs to that construct, not the namespace
      }
    }
  }
  return null;
}
