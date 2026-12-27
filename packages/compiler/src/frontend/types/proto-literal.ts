/* Prototype literals: a frozen object of `this`-typed methods that records
 * take as their prototype (SEMANTICS.md S161).
 *
 *   interface M { readonly n: number; twice(): number }
 *   const P = Object.freeze({ twice(this: M): number { return this.n * 2; } });
 *   const brand = (d: { n: number }): M => { Object.setPrototypeOf(d, P); return d as M; };
 *
 * A record cannot hold a method: it is a struct of its data fields. So when
 * the program builds an interface's methods only from one such literal P,
 * the interface I maps to its data record (P's methods are skipped:
 * record-type.ts), the record carries one hidden prototype id (its S156
 * level slot's low bits, backend/wasm/assembler/integrity/typed-integrity.ts),
 * `Object.setPrototypeOf(x, P)` sets it, and `x.m(…)` checks it and calls
 * P's method directly with x as `this` (lowering/proto-literal/). A copy
 * (spread, Object.assign, structuredClone) builds a new struct, so it
 * loses the prototype exactly as Node's copy does.
 *
 * What is recognized, all of it or nothing (anything else keeps today's
 * refusals):
 *   - P is a top-level, unexported `const` in a program source file whose
 *     initializer is an object literal or `Object.freeze(<literal>)`.
 *   - Every member of the literal is a plain method (identifier name, a
 *     body, not async, not a generator, no type parameters) whose first
 *     parameter is `this: I`, the same I for all of them.
 *   - I is a non-generic program interface (not the standard library's,
 *     not an npm package's) with no index signature, whose methods are
 *     exactly P's (one signature each), and whose other members are data
 *     (no function-typed property).
 *   - Every reference to P is the second argument of
 *     `Object.setPrototypeOf(x, P)`. P itself is never observable.
 *   - No program class implements I, no object literal built as an I
 *     declares one of P's methods (a spread copy may), and no other
 *     prototype literal names I.
 *
 * The index is whole-program, built once in the Lowerer's constructor,
 * before anything maps a type. */
import * as ts from "../ts7/adapter.js";
import { objectStaticMember, type StaticAliasIndex } from "./static-alias.js";
import { walkPreorder } from "../ts7/ast.js";

/** One recognized prototype literal. */
export interface ProtoLiteral {
  /** From 1, in source order: the id its records carry. */
  readonly id: number;
  /** `const P = …`'s declaration. */
  readonly decl: ts.VariableDeclaration;
  /** P's symbol. */
  readonly symbol: ts.Symbol;
  /** The interface I its methods take as `this`. */
  readonly iface: ts.Symbol;
  /** P's methods by name, in source order. */
  readonly methods: ReadonlyMap<string, ts.MethodDeclaration>;
  /** I's method signature for each of P's methods. */
  readonly signatures: ReadonlyMap<string, ts.MethodSignature>;
  /** The `Object.setPrototypeOf(x, P)` calls: every reference to P. */
  readonly setSites: ReadonlySet<ts.CallExpression>;
}

/** The module function a method of `lit` lowers to. `%` keeps it apart
 * from every user name. */
export const protoMethodFnName = (lit: ProtoLiteral, method: string): string => `%proto.${lit.id}.${method}`;

/** Matches the names protoMethodFnName makes. */
export const PROTO_METHOD_FN = /^%proto\.\d+\.[^%]/;

/** The whole-program index. */
export interface ProtoLiteralIndex {
  readonly all: readonly ProtoLiteral[];
  ofIface(iface: ts.Symbol): ProtoLiteral | undefined;
  ofSymbol(sym: ts.Symbol): ProtoLiteral | undefined;
  ofDecl(decl: ts.VariableDeclaration): ProtoLiteral | undefined;
  /** The literal a `setPrototypeOf` call belongs to. */
  ofSetSite(call: ts.CallExpression): ProtoLiteral | undefined;
  /** The literal, and method, an I method signature stands for. */
  ofSignature(sig: ts.MethodSignature): { lit: ProtoLiteral; name: string } | undefined;
}

const aliased = (checker: ts.TypeChecker, s: ts.Symbol | undefined): ts.Symbol | undefined =>
  s !== undefined && (s.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(s) : s;

const strip = (e: ts.Expression): ts.Expression => {
  let n = e;
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
};

/** Is `e` the standard library's global `Object`? */
function isGlobalObject(checker: ts.TypeChecker, isStdlib: (sf: ts.SourceFile) => boolean, e: ts.Expression): boolean {
  if (!ts.isIdentifier(e) || e.text !== "Object") return false;
  const s = aliased(checker, checker.getSymbolAtLocation(e));
  if (s === undefined) return false;
  const decls = checker.rawDeclarationsOf(s);
  return decls.length > 0 && decls.every((d) => isStdlib(d.getSourceFile()));
}

/** `Object.<member>(…)` with the global Object, as a call's callee. */
export function isObjectStatic(checker: ts.TypeChecker, isStdlib: (sf: ts.SourceFile) => boolean, call: ts.CallExpression, member: string): boolean {
  const callee = strip(call.expression);
  return ts.isPropertyAccessExpression(callee) && callee.questionDotToken === undefined && callee.name.text === member &&
    call.questionDotToken === undefined && isGlobalObject(checker, isStdlib, callee.expression);
}

/** A candidate's literal: `{…}` or `Object.freeze({…})` (`freeze` through a
 * constant too, static-alias.ts). */
function literalOf(checker: ts.TypeChecker, isStdlib: (sf: ts.SourceFile) => boolean, aliases: StaticAliasIndex, init: ts.Expression): ts.ObjectLiteralExpression | null {
  const e = strip(init);
  if (ts.isObjectLiteralExpression(e)) return e;
  if (!ts.isCallExpression(e) || e.arguments.length !== 1) return null;
  if (!isObjectStatic(checker, isStdlib, e, "freeze") && objectStaticMember(aliases, e, () => false) !== "freeze") return null;
  const arg = strip(e.arguments[0]!);
  return ts.isObjectLiteralExpression(arg) ? arg : null;
}

const hasModifier = (n: ts.Node, kind: ts.SyntaxKind): boolean =>
  ((n as { modifiers?: readonly ts.Node[] }).modifiers ?? []).some((m) => m.kind === kind);

/** The methods of a literal and the interface their `this` names, or null
 * when any member is not such a method. */
function methodsOf(checker: ts.TypeChecker, lit: ts.ObjectLiteralExpression): { methods: Map<string, ts.MethodDeclaration>; iface: ts.Symbol } | null {
  const methods = new Map<string, ts.MethodDeclaration>();
  let iface: ts.Symbol | undefined;
  for (const p of lit.properties) {
    if (!ts.isMethodDeclaration(p) || !ts.isIdentifier(p.name) || p.body === undefined) return null;
    if (p.asteriskToken !== undefined || p.postfixToken !== undefined || p.typeParameters !== undefined) return null;
    if (((p as { modifiers?: readonly ts.Node[] }).modifiers ?? []).length > 0) return null;
    const first = p.parameters[0];
    if (first === undefined || !ts.isIdentifier(first.name) || first.name.text !== "this") return null;
    const t = first.type;
    if (t === undefined || !ts.isTypeReferenceNode(t) || t.typeArguments !== undefined) return null;
    const s = aliased(checker, checker.getSymbolAtLocation(t.typeName));
    if (s === undefined || (s.flags & ts.SymbolFlags.Interface) === 0) return null;
    if (iface !== undefined && iface !== s) return null;
    iface = s;
    if (methods.has(p.name.text)) return null;
    methods.set(p.name.text, p);
  }
  return iface === undefined ? null : { methods, iface };
}

/** I's method signature per P method, or null when I is not a program
 * interface whose methods are exactly P's and whose other members are
 * data. */
function interfaceSignatures(
  checker: ts.TypeChecker,
  iface: ts.Symbol,
  methods: ReadonlyMap<string, ts.MethodDeclaration>,
  outside: (sf: ts.SourceFile) => boolean,
): Map<string, ts.MethodSignature> | null {
  const decls = checker.rawDeclarationsOf(iface);
  if (decls.length === 0) return null;
  for (const d of decls) {
    if (!ts.isInterfaceDeclaration(d) || d.typeParameters !== undefined || outside(d.getSourceFile())) return null;
    if (d.members.some((m) => m.kind === ts.SyntaxKind.IndexSignature || m.kind === ts.SyntaxKind.CallSignature || m.kind === ts.SyntaxKind.ConstructSignature)) return null;
  }
  const type = checker.getDeclaredTypeOfSymbol(iface);
  const out = new Map<string, ts.MethodSignature>();
  for (const prop of checker.getPropertiesOfType(type)) {
    const pd = checker.rawDeclarationsOf(prop);
    if (pd.some((d) => ts.isMethodSignatureDeclaration(d))) {
      const [sig] = pd;
      if (pd.length !== 1 || sig === undefined || !ts.isMethodSignatureDeclaration(sig) || sig.postfixToken !== undefined) return null;
      if (!methods.has(prop.name) || sig.typeParameters !== undefined) return null;
      out.set(prop.name, sig);
      continue;
    }
    if (methods.has(prop.name)) return null;
    const [d0] = pd;
    if (d0 === undefined) return null;
    const pt = checker.getTypeOfSymbolAtLocation(prop, d0);
    if (checker.getCallSignatures(pt).length > 0 || checker.getCallSignatures(checker.getNonNullableType(pt)).length > 0) return null;
  }
  return out.size === methods.size ? out : null;
}

/** The interfaces `decl` names in its heritage clause `token`. */
function heritage(checker: ts.TypeChecker, decl: ts.ClassLikeDeclaration | ts.InterfaceDeclaration, token: ts.SyntaxKind): ts.Symbol[] {
  const out: ts.Symbol[] = [];
  for (const h of decl.heritageClauses ?? []) {
    if (h.token !== token) continue;
    for (const t of h.types) {
      const s = aliased(checker, checker.getSymbolAtLocation(t.expression));
      if (s !== undefined) out.push(s);
    }
  }
  return out;
}

/** `iface` and every interface it extends, transitively. */
function withBases(checker: ts.TypeChecker, iface: ts.Symbol, out: Set<ts.Symbol>): Set<ts.Symbol> {
  if (out.has(iface) || (iface.flags & ts.SymbolFlags.Interface) === 0) return out;
  out.add(iface);
  for (const d of checker.rawDeclarationsOf(iface)) {
    if (ts.isInterfaceDeclaration(d)) for (const b of heritage(checker, d, ts.SyntaxKind.ExtendsKeyword)) withBases(checker, b, out);
  }
  return out;
}

interface Candidate {
  decl: ts.VariableDeclaration;
  symbol: ts.Symbol;
  iface: ts.Symbol;
  methods: Map<string, ts.MethodDeclaration>;
  signatures: Map<string, ts.MethodSignature>;
  setSites: Set<ts.CallExpression>;
  ok: boolean;
}

/** Builds the index over the program's source files. */
export function buildProtoLiteralIndex(
  checker: ts.TypeChecker,
  isStdlib: (sf: ts.SourceFile) => boolean,
  isNpm: (sf: ts.SourceFile) => boolean,
  aliases: StaticAliasIndex,
  files: readonly ts.SourceFile[],
): ProtoLiteralIndex {
  const sources = files.filter((sf) => !sf.isDeclarationFile && !isNpm(sf) && !isStdlib(sf));
  const candidates: Candidate[] = [];
  const byName = new Map<string, Candidate[]>();
  for (const sf of sources) {
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st) || hasModifier(st, ts.SyntaxKind.ExportKeyword) || hasModifier(st, ts.SyntaxKind.DeclareKeyword)) continue;
      if ((st.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
      for (const decl of st.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.initializer === undefined || decl.type !== undefined) continue;
        const lit = literalOf(checker, isStdlib, aliases, decl.initializer);
        if (lit === null) continue;
        const m = methodsOf(checker, lit);
        if (m === null) continue;
        const signatures = interfaceSignatures(checker, m.iface, m.methods, (f) => isStdlib(f) || isNpm(f));
        const symbol = checker.getSymbolAtLocation(decl.name);
        if (signatures === null || symbol === undefined) continue;
        const c: Candidate = { decl, symbol, iface: m.iface, methods: m.methods, signatures, setSites: new Set(), ok: true };
        candidates.push(c);
        byName.set(decl.name.text, [...(byName.get(decl.name.text) ?? []), c]);
      }
    }
  }
  if (candidates.length > 0) {
    // Two literals for one interface: neither is its prototype.
    const perIface = new Map<ts.Symbol, Candidate[]>();
    for (const c of candidates) perIface.set(c.iface, [...(perIface.get(c.iface) ?? []), c]);
    for (const list of perIface.values()) if (list.length > 1) for (const c of list) c.ok = false;
    const ofIface = (s: ts.Symbol): Candidate[] => perIface.get(s) ?? [];
    for (const sf of files.filter((f) => !f.isDeclarationFile)) {
      walkPreorder(sf, (n) => {
        // Every reference to P is setPrototypeOf's second argument.
        if (ts.isIdentifier(n)) {
          const named = byName.get(n.text);
          if (named === undefined) return;
          // `{ P }` names the property's symbol, and `export { P }` the
          // export's: both still hand P on, so they read as references.
          const parent = n.parent;
          const shorthand = ts.isShorthandPropertyAssignment(parent) && parent.name === n;
          const exported = ts.isExportSpecifier(parent) && ts.isExportDeclaration(parent.parent.parent) && parent.parent.parent.moduleSpecifier === undefined && (parent.propertyName ?? parent.name) === n;
          const sym = shorthand ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(n);
          for (const c of named) {
            if (n === c.decl.name) continue;
            if (exported && n.getSourceFile() === c.decl.getSourceFile()) {
              c.ok = false;
              continue;
            }
            if (sym !== c.symbol) continue;
            const call: ts.Node = n.parent;
            if (ts.isCallExpression(call) && call.arguments.length === 2 && call.arguments[1] === n && isObjectStatic(checker, isStdlib, call, "setPrototypeOf")) {
              c.setSites.add(call);
            } else c.ok = false;
          }
          return;
        }
        // A class implementing I (or an interface extending it) would put
        // a second implementation of its methods into I's slots.
        if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
          for (const i of heritage(checker, n, ts.SyntaxKind.ImplementsKeyword)) {
            for (const b of withBases(checker, i, new Set())) for (const c of ofIface(b)) c.ok = false;
          }
          return;
        }
        // So would an object literal built as an I that declares one of
        // P's methods itself. (A copy, `{ ...x }`, builds I's data alone,
        // as Node's copy does.)
        if (ts.isObjectLiteralExpression(n)) {
          const own = n.properties.flatMap((p) => {
            const name = (p as { name?: ts.Node }).name;
            if (name === undefined) return [];
            return ts.isIdentifier(name) || ts.isStringLiteral(name) ? [name.text] : ["%computed"];
          });
          if (own.length === 0) return;
          const ct = checker.getContextualType(n);
          if (ct === undefined) return;
          for (const part of ct.isUnionType() ? ct.getTypes() : [ct]) {
            const s = part.getSymbol();
            if (s === undefined || (s.flags & ts.SymbolFlags.Interface) === 0) continue;
            for (const b of withBases(checker, s, new Set())) {
              for (const c of ofIface(b)) if (own.some((k) => k === "%computed" || c.methods.has(k))) c.ok = false;
            }
          }
        }
      });
    }
  }
  const all: ProtoLiteral[] = [];
  for (const c of candidates) {
    if (!c.ok) continue;
    all.push({ id: all.length + 1, decl: c.decl, symbol: c.symbol, iface: c.iface, methods: c.methods, signatures: c.signatures, setSites: c.setSites });
  }
  const bySym = new Map(all.map((l) => [l.symbol, l]));
  const byIface = new Map(all.map((l) => [l.iface, l]));
  const byDecl = new Map(all.map((l) => [l.decl, l]));
  const bySite = new Map<ts.CallExpression, ProtoLiteral>();
  for (const l of all) for (const s of l.setSites) bySite.set(s, l);
  const bySig = new Map<ts.MethodSignature, { lit: ProtoLiteral; name: string }>();
  for (const l of all) for (const [name, s] of l.signatures) bySig.set(s, { lit: l, name });
  return {
    all,
    ofIface: (s) => byIface.get(s),
    ofSymbol: (s) => bySym.get(s),
    ofDecl: (d) => byDecl.get(d),
    ofSetSite: (c) => bySite.get(c),
    ofSignature: (s) => bySig.get(s),
  };
}
