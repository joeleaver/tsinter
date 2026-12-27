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
 * The rule: a spelling is recognized only if, without this, the build is
 * refused whatever the program does with the constant. So no program that
 * builds without it can change. Whoever adds a spelling measures that first
 * (unused, `typeof`, printed, passed on, called, after an exit, imported).
 *
 * Recognized: a `const` statement at the top level of a module, whose
 * initializer is `Object.<member>` of the library's own `Object` (type
 * annotation and casts of the member allowed), a destructuring of that
 * `Object` without an annotation, or an earlier such constant; and any
 * import or re-export of it, as a default export too. `Object` itself must
 * stand without a cast: `(Object as any).freeze` is a dynamic value that can
 * be printed, compared and replaced, and `Object as { freeze?: unknown }`
 * is one too. A constant inside a function, a block or a namespace
 * is not, and none that a JavaScript module declares: JavaScript that holds
 * one builds, and stops by name only where the constant's line is reached.
 * Recognizing it would let a call that never runs (the program exits first)
 * count as a freeze in the whole-program scans, and refuse the build.
 *
 * `MEMBERS` holds the statics whose recognition is only through
 * `objectStaticMember`. The others (`assign`, `defineProperty`, `create`,
 * `values`, …) are also read by analyses of their own, by spelling
 * (fn-box-facts.ts, child-options, narrowing/library-uses.ts, …), and stay
 * refused. Another library object (`Math`) joins with its own row. */
import * as ts from "../ts7/adapter.js";
import { isJsSourceFile } from "../program.js";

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

/** The program's constants of this kind. A use is recognized by the symbol
 * it resolves to, never by its spelling: an import may give the constant any
 * name (`import anyName from` a default export included), and a parameter or
 * another module's constant may have the same one. */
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

/** The library object `e` names, when it has a row in MEMBERS. Only
 * parentheses may stand around it: a cast can make its members dynamic
 * values (see above). */
function ownerOf(checker: ts.TypeChecker, isStdlib: IsStdlibFile, e: ts.Expression): string | null {
  let id = e;
  while (ts.isParenthesizedExpression(id)) id = id.expression;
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

/** Scans the top-level constants of the TypeScript modules that run. */
export function buildStaticAliasIndex(checker: ts.TypeChecker, isStdlib: IsStdlibFile, files: readonly ts.SourceFile[]): StaticAliasIndex {
  const bySymbol = new Map<ts.Symbol, StaticAlias>();
  const decls = new Set<ts.VariableDeclaration>();
  const bind = (name: ts.Identifier, alias: StaticAlias): void => {
    const symbol = checker.getSymbolAtLocation(name);
    if (symbol === undefined) return;
    bySymbol.set(symbol, alias);
    decls.add(alias.decl);
  };
  const symbolOf = (id: ts.Identifier): ts.Symbol | undefined => {
    const s = checker.getSymbolAtLocation(id);
    return s !== undefined && (s.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(s) : s;
  };
  /** Constants initialized by a bare name: perhaps another constant's. */
  const second: { decl: ts.VariableDeclaration; name: ts.Identifier; from: ts.Identifier }[] = [];
  for (const sf of files) {
    if (sf.isDeclarationFile || isJsSourceFile(sf)) continue;
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st) || (st.declarationList.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) continue;
      if ((st.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) continue;
      for (const decl of st.declarationList.declarations) {
        if (decl.initializer === undefined) continue;
        const init = strip(decl.initializer);
        if (ts.isObjectBindingPattern(decl.name)) {
          const owner = decl.type === undefined ? ownerOf(checker, isStdlib, decl.initializer) : null;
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
  for (let size = -1; bySymbol.size !== size && bySymbol.size > 0; ) {
    size = bySymbol.size;
    for (const { decl, name, from } of second) {
      if (decls.has(decl)) continue;
      const symbol = symbolOf(from);
      const target = symbol === undefined ? undefined : bySymbol.get(symbol);
      if (target !== undefined) bind(name, { owner: target.owner, member: target.member, decl });
    }
  }
  return {
    ofCallee: (callee) => {
      if (bySymbol.size === 0) return null;
      const id = strip(callee);
      if (!ts.isIdentifier(id)) return null;
      const symbol = symbolOf(id);
      return (symbol === undefined ? undefined : bySymbol.get(symbol)) ?? null;
    },
    ofSymbol: (symbol) => bySymbol.get(symbol) ?? null,
    isAliasDecl: (decl) => decls.has(decl),
  };
}

/** The member a call of an `Object` static calls: `Object.<member>(…)`,
 * where `isObject` says what counts as naming `Object` there, or a call
 * through a constant. Null for any other call. `Object.<member>?.(…)` and
 * `Object?.<member>(…)` count (a caller that must not take them asks first);
 * an optional call through a constant does not, it is refused. */
export function objectStaticMember(index: StaticAliasIndex, call: ts.CallExpression, isObject: (receiver: ts.Expression) => boolean): string | null {
  const callee = call.expression;
  if (ts.isPropertyAccessExpression(callee)) return isObject(callee.expression) ? callee.name.text : null;
  const alias = call.questionDotToken === undefined ? index.ofCallee(callee) : null;
  return alias?.owner === "Object" ? alias.member : null;
}
