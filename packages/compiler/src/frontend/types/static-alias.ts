/* Constants that name a function of a library object: `const seal =
 * Object.preventExtensions`, `const { freeze } = Object` (GH #1103).
 *
 * A static like `Object.freeze` lowers at each call from the type of its
 * argument, so no one function value stands for it. A module's `const`
 * bound to one never holds anything else, so a call through the constant IS
 * a call of the static. Every pass that recognizes `Object.<member>(…)` asks
 * `objectStaticMember` here, so none of them can see a direct call and miss
 * the same call through a constant. The constant itself has no storage; any
 * use of it but a call is refused by name (lowering/calls/static-alias.ts).
 *
 * Recognized: a `const` statement at the top level of a module, whose
 * initializer is `Object.<member>` of the library's own `Object` (type
 * annotation and casts allowed), a destructuring of that `Object`, or an
 * earlier such constant; and any import or re-export of it. A constant
 * inside a function, a block or a namespace is not: code that never runs
 * may hold one today without harm, and stays as it is.
 *
 * `MEMBERS` holds the statics whose recognition is only through
 * `objectStaticMember`. The others (`assign`, `defineProperty`, `create`,
 * `values`, …) are also read by analyses of their own, by spelling
 * (fn-box-facts.ts, child-options, narrowing/library-uses.ts, …), and stay
 * refused. Another library object (`Math`) joins with its own row. */
import * as ts from "../ts7/adapter.js";

type IsStdlibFile = (sf: ts.SourceFile) => boolean;

const MEMBERS: Readonly<Record<string, ReadonlySet<string>>> = {
  Object: new Set(["freeze", "seal", "preventExtensions", "isFrozen", "isSealed", "isExtensible", "is", "keys", "hasOwn"]),
};

/** What a constant stands for: `<owner>.<member>`. */
export interface StaticAlias {
  readonly owner: string;
  readonly member: string;
  /** The declaration binding it. */
  readonly decl: ts.VariableDeclaration;
}

/** The program's constants of this kind. */
export interface StaticAliasIndex {
  /** What a called expression stands for, when it names such a constant. */
  ofCallee(callee: ts.Expression): StaticAlias | null;
  ofSymbol(symbol: ts.Symbol): StaticAlias | null;
  /** Whether a declaration binds only such constants (and so nothing at run
   * time). */
  isAliasDecl(decl: ts.VariableDeclaration): boolean;
}

/** `e` without parentheses and type-only wrappers. */
function strip(e: ts.Expression): ts.Expression {
  let n = e;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertion(n)) n = n.expression;
  return n;
}

/** The library object `e` names, when it has a row in MEMBERS. */
function ownerOf(checker: ts.TypeChecker, isStdlib: IsStdlibFile, e: ts.Expression): string | null {
  const id = strip(e);
  if (!ts.isIdentifier(id) || !Object.hasOwn(MEMBERS, id.text)) return null;
  const symbol = checker.getSymbolAtLocation(id);
  const decls = symbol === undefined ? [] : checker.rawDeclarationsOf(symbol);
  return decls.length > 0 && decls.every((d) => isStdlib(d.getSourceFile())) ? id.text : null;
}

/** The names a destructuring of `owner` binds with their members, or null
 * when some element is anything but a recognized member under a plain name. */
function patternMembers(pattern: ts.ObjectBindingPattern, owner: string): { name: ts.Identifier; member: string }[] | null {
  const out: { name: ts.Identifier; member: string }[] = [];
  for (const el of pattern.elements) {
    if (el.dotDotDotToken !== undefined || el.initializer !== undefined || el.name === undefined || !ts.isIdentifier(el.name)) return null;
    const key = el.propertyName ?? el.name;
    if (!ts.isIdentifier(key) || !MEMBERS[owner]!.has(key.text)) return null;
    out.push({ name: el.name, member: key.text });
  }
  return out.length > 0 ? out : null;
}

/** Every name the constants go by in `files`: their own, and those imports
 * and re-exports give them. */
function namesOf(files: readonly ts.SourceFile[], own: Iterable<string>): Set<string> {
  const names = new Set(own);
  const renames: [string, string][] = [];
  for (const sf of files) {
    for (const st of sf.statements) {
      const clause = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : ts.isExportDeclaration(st) ? st.exportClause : undefined;
      if (clause === undefined || !(ts.isNamedImports(clause) || ts.isNamedExports(clause))) continue;
      for (const s of clause.elements) if (s.propertyName !== undefined) renames.push([s.propertyName.text, s.name.text]);
    }
  }
  for (let size = -1; size !== names.size; ) {
    size = names.size;
    for (const [from, to] of renames) if (names.has(from)) names.add(to);
  }
  return names;
}

/** Scans the top-level constants of the modules that run. */
export function buildStaticAliasIndex(checker: ts.TypeChecker, isStdlib: IsStdlibFile, files: readonly ts.SourceFile[]): StaticAliasIndex {
  const bySymbol = new Map<ts.Symbol, StaticAlias>();
  const decls = new Set<ts.VariableDeclaration>();
  const own = new Set<string>();
  const bind = (name: ts.Identifier, alias: StaticAlias): void => {
    const symbol = checker.getSymbolAtLocation(name);
    if (symbol === undefined) return;
    bySymbol.set(symbol, alias);
    decls.add(alias.decl);
    own.add(name.text);
  };
  const symbolOf = (id: ts.Identifier): ts.Symbol | undefined => {
    const s = checker.getSymbolAtLocation(id);
    return s !== undefined && (s.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(s) : s;
  };
  /** Constants initialized by a bare name: perhaps another constant's. */
  const second: { decl: ts.VariableDeclaration; name: ts.Identifier; from: ts.Identifier }[] = [];
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st) || (st.declarationList.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) continue;
      if ((st.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) continue;
      for (const decl of st.declarationList.declarations) {
        if (decl.initializer === undefined) continue;
        const init = strip(decl.initializer);
        if (ts.isObjectBindingPattern(decl.name)) {
          const owner = ownerOf(checker, isStdlib, init);
          const bound = owner === null ? null : patternMembers(decl.name, owner);
          for (const { name, member } of bound ?? []) bind(name, { owner: owner!, member, decl });
        } else if (ts.isIdentifier(decl.name)) {
          if (ts.isIdentifier(init)) second.push({ decl, name: decl.name, from: init });
          else if (ts.isPropertyAccessExpression(init) && init.questionDotToken === undefined && ts.isIdentifier(init.name)) {
            const owner = ownerOf(checker, isStdlib, init.expression);
            if (owner !== null && MEMBERS[owner]!.has(init.name.text)) bind(decl.name, { owner, member: init.name.text, decl });
          }
        }
      }
    }
  }
  let names = namesOf(bySymbol.size === 0 ? [] : files, own);
  for (let size = -1; bySymbol.size !== size && bySymbol.size > 0; ) {
    size = bySymbol.size;
    for (const { decl, name, from } of second) {
      if (decls.has(decl) || !names.has(from.text)) continue;
      const symbol = symbolOf(from);
      const target = symbol === undefined ? undefined : bySymbol.get(symbol);
      if (target !== undefined) bind(name, { owner: target.owner, member: target.member, decl });
    }
    if (bySymbol.size !== size) names = namesOf(files, own);
  }
  return {
    ofCallee: (callee) => {
      if (names.size === 0) return null;
      const id = strip(callee);
      if (!ts.isIdentifier(id) || !names.has(id.text)) return null;
      const symbol = symbolOf(id);
      return (symbol === undefined ? undefined : bySymbol.get(symbol)) ?? null;
    },
    ofSymbol: (symbol) => bySymbol.get(symbol) ?? null,
    isAliasDecl: (decl) => decls.has(decl),
  };
}

/** The member a call of an `Object` static calls: `Object.<member>(…)`,
 * where `isObject` says what counts as naming `Object` there, or a call
 * through a constant. Null for any other call, optional ones included. */
export function objectStaticMember(index: StaticAliasIndex, call: ts.CallExpression, isObject: (receiver: ts.Expression) => boolean): string | null {
  if (call.questionDotToken !== undefined) return null;
  const callee = call.expression;
  if (ts.isPropertyAccessExpression(callee)) return callee.questionDotToken === undefined && isObject(callee.expression) ? callee.name.text : null;
  const alias = index.ofCallee(callee);
  return alias?.owner === "Object" ? alias.member : null;
}
