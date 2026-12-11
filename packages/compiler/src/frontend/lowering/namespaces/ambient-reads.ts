/* Reads Node cannot serve: the roots of chains through a user-file
 * ambient namespace, an initializer-less ambient variable, an undefined
 * ambient function or a trap binding (a declaration whose initializer
 * provably throws), the IR type the throwing read carries at its use
 * site, and the undefRead itself (Node's catchable ReferenceError). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { locOf } from "../../program.js";
import { F64, IrExpr, IrType, STRING } from "../../../ir/nodes.js";
import { ambientGlobalDeclSite, ambientGlobalReadable, guardAmbientThrow } from "../ambient-globals.js";
import { isAmbientModuleDecl } from "./collect.js";

/** The ROOT identifier of a qualifier chain that denotes a user-file
 * AMBIENT namespace (every value declaration an ambient identifier-named
 * ModuleDeclaration outside the stdlib/@types surface), or null. Reads
 * through it compile to Node's ReferenceError naming the root — the
 * ambient namespace object never exists at runtime. */
export function ambientNsRootOf(L: Lowerer, e: ts.Expression): ts.Identifier | null {
  let root: ts.Expression = e;
  while (ts.isPropertyAccessExpression(root) && root.questionDotToken === undefined) {
    root = root.expression;
  }
  if (!ts.isIdentifier(root)) return null;
  let sym = L.checker.getSymbolAtLocation(root);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = L.checker.getAliasedSymbol(sym);
  if (!sym || !(sym.flags & (ts.SymbolFlags.ValueModule | ts.SymbolFlags.NamespaceModule))) return null;
  if (L.isStdlibSymbol(sym)) return null;
  const decls = L.checker.declarationsOf(sym);
  if (decls.length === 0) return null;
  for (const d of decls) {
    // A namespace declaration, or the fundule/clazzdule merge partners
    // (`declare function B(): ...; declare namespace B { ... }`) — every
    // declaration must be AMBIENT in a user program file for the root to
    // be a nothing-defines-it name.
    if (!ts.isModuleDeclaration(d) && !ts.isFunctionDeclaration(d) && !ts.isClassDeclaration(d)) {
      return null;
    }
    if (ts.isModuleDeclaration(d) && !ts.isIdentifier(d.name)) return null;
    if (d.getSourceFile().isDeclarationFile) return null; // lib/@types keep their own fences
    if (ts.isModuleDeclaration(d) ? !isAmbientModuleDecl(d) : !(ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Ambient)) {
      return null;
    }
  }
  return root;
}

/** The ROOT identifier of an expression whose FIRST runtime step is a read
 * Node cannot serve — the `declare const __VERSION__` stance's CHAIN form,
 * widened over every chain shape whose root evaluates first. Three root
 * families qualify:
 *
 *   - an initializer-less AMBIENT variable (`declare const/let/var x: T;`)
 *     in a user program file — Node erases the declaration entirely, so
 *     the root read throws the catchable ReferenceError "<name> is not
 *     defined";
 *   - an ambient `declare function` nothing defines (the same erasure,
 *     ambientUndefinedFnSymbolOf);
 *   - a TRAP BINDING (L.trapBindings) — a binding whose own initializer
 *     provably threw before producing a value, so module init unwound and
 *     no reference to it can ever execute (any lowering is sound there;
 *     the trap keeps the shape honest if reachability analysis is wrong).
 *
 * The walk steps through parens, non-null/as/satisfies assertions,
 * property and element accesses (OPTIONAL chains included — `?.` guards
 * null/undefined AFTER a successful read; it cannot guard the root's own
 * ReferenceError), calls and `new` (the callee evaluates before any
 * argument), instantiation expressions, and tagged templates (the tag
 * evaluates first). Callers lower the WHOLE expression to the root's
 * throw, typed by the use site — and never lower the arguments, exactly
 * the order Node dies in. Null for stdlib/@types roots (their own
 * chokepoints stand) and anything declared with a value. */
export function ambientUndefVarRootOf(L: Lowerer, e: ts.Expression): ts.Identifier | null {
  let root: ts.Expression = e;
  for (;;) {
    if (
      ts.isParenthesizedExpression(root) ||
      ts.isNonNullExpression(root) ||
      ts.isAsExpression(root) ||
      ts.isSatisfiesExpression(root) ||
      ts.isTypeAssertion(root)
    ) {
      root = root.expression;
      continue;
    }
    if (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
      root = root.expression;
      continue;
    }
    if (ts.isCallExpression(root) || ts.isNewExpression(root)) {
      root = root.expression;
      continue;
    }
    if (ts.isExpressionWithTypeArguments(root)) {
      root = root.expression;
      continue;
    }
    if (ts.isTaggedTemplateExpression(root)) {
      root = root.tag;
      continue;
    }
    break;
  }
  if (!ts.isIdentifier(root)) return null;
  // PROBE resolution: every caller asks "is this chain ambient-rooted?"
  // and proceeds to its ordinary lowering on a null answer — so the
  // question must not carry resolution's side effects. Bare
  // resolveValueSymbol flushes the root's DEFERRED collection
  // diagnostics onto the build (reached-only-by-the-probe declarations
  // reported eagerly — collectGlobals runs this walk on every
  // initializer) and throws the cross-block merged-namespace fence's
  // PoisonError out of collection entirely. The collect-phase guard
  // suppresses both; the ordinary lowering that follows a null answer
  // re-resolves with full effects at its own site.
  const wasCollecting = L.collecting;
  L.collecting = true;
  try {
    const sym = L.resolveValueSymbol(root);
    if (!sym) return null;
    if (L.trapBindings.has(sym)) return root;
    if (L.isStdlibSymbol(sym)) return null;
    // An ambient global the global object serves (ambient-globals.ts):
    // the read can succeed, so the chain lowers as an ordinary use.
    if (ambientGlobalReadable(L, e)) return null;
    if (ambientUndefinedFnSymbolOf(L, root) !== null) return root;
    const decls = L.checker.declarationsOf(sym);
    if (decls.length === 0) return null;
    for (const d of decls) {
      if (!ts.isVariableDeclaration(d) || d.initializer !== undefined) return null;
      // lib/@types/npm declarations keep their own fences; a program's own
      // .d.ts declares globals like any program file (ambient-globals.ts)
      if (d.getSourceFile().isDeclarationFile && !ambientGlobalDeclSite(L, d)) return null;
      if (!(ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Ambient)) return null;
    }
    return root;
  } finally {
    L.collecting = wasCollecting;
  }
}

/** The declaration-classification form of ambientUndefVarRootOf: the root
 * that makes `decl` a TRAP BINDING — its initializer provably throws the
 * root's ReferenceError, so the binding never holds a value and needs no
 * storage — with the storage question answered honestly: a binding the
 * program WRITES anywhere keeps ordinary storage instead, because the
 * no-storage stance would fence every write site ("assignment to 'x'
 * (not a writable local or module global)") where the ordinary lowering
 * compiles them (`declare const numLiteral: 0; let t1 = numLiteral;
 * t1 = t1 + 42` — the literal-widening corpus shape). The writes still
 * never RUN either way — module init unwinds at the declaration's throw,
 * which the initializer READ lowers to through the ordinary chain walk
 * (exprs/expr-member-fallback.ts) — so runtime semantics are identical; only the binding's
 * storage story changes.
 *
 * The decline is exactly as wide as its rationale: it only buys anything
 * when ordinary storage COMPILES, so a written binding whose declared
 * type has no static mapping keeps the trap claim (registration would
 * only trade the compiling no-storage stance for a guaranteed SC2009 on
 * a value that never exists — `var x = a(); x = y` over the recursive
 * interface pair, recursiveInheritance2). bindingEverWritten itself
 * skips the write forms the no-storage lowering already compiles (a
 * statement-position `x = <ambient-rooted chain>` IS the RHS root's
 * throw — lowerExprStatement never touches the target's storage). */
export function trapDeclRootOf(L: Lowerer, decl: ts.VariableDeclaration): ts.Identifier | null {
  if (decl.initializer === undefined) return null;
  const root = ambientUndefVarRootOf(L, decl.initializer);
  if (root === null) return null;
  for (const nameNode of boundIdentifiersOf(decl.name)) {
    const sym = L.checker.getSymbolAtLocation(nameNode);
    if (sym && bindingEverWritten(L, sym, decl.getSourceFile())) {
      const mapped = L.mapTypeOf(L.checker.getTypeOfSymbol(sym));
      if (mapped !== null && mapped.kind !== "void") return null;
    }
  }
  return root;
}

/** True when any identifier resolving to `sym` sits in a WRITE position in
 * `sf` (module-scope bindings cannot be written from other modules — ESM
 * imported bindings are read-only): an assignment LHS (compound forms
 * included), a destructuring-assignment element, ++/--, or a bare
 * for-in/of cursor. Resolution is plain getSymbolAtLocation — a probe
 * must not flush deferred diagnostics or fence.
 *
 * One write form does NOT count: a statement-position plain `=` whose
 * RHS chain roots at an ambient-undefined name. That statement lowers to
 * the RHS root's throw before any target resolution (lowerExprStatement's
 * first claim — Node evaluates the RHS first and dies there), so it never
 * needs the binding's storage and cannot justify declining the trap claim
 * (`export let c = obj["prop"]<T>\`…\`; c = obj.prop<T>\`…\`` — the
 * taggedTemplatesWithTypeArguments1 shape, where the decline pushed the
 * initializer into an ordinary lowering that fences). ambientUndefVarRootOf
 * carries its own collect-guard, so the extra question stays a probe. */
function bindingEverWritten(L: Lowerer, sym: ts.Symbol, sf: ts.SourceFile): boolean {
  const symText = sym.name;
  const namesSym = (e: ts.Node): boolean =>
    ts.isIdentifier(e) && e.text === symText && L.checker.getSymbolAtLocation(e) === sym;
  const patternWrites = (target: ts.Node): boolean => {
    if (namesSym(target)) return true;
    let hit = false;
    const walk = (m: ts.Node): void => {
      if (hit) return;
      if (namesSym(m)) hit = true;
      else m.forEachChild(walk);
    };
    target.forEachChild(walk);
    return hit;
  };
  let written = false;
  const visit = (n: ts.Node): void => {
    if (written) return;
    if (ts.isBinaryExpression(n)) {
      const k = n.operatorToken.kind;
      if (k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment) {
        let lhs: ts.Expression = n.left;
        while (ts.isParenthesizedExpression(lhs)) lhs = lhs.expression;
        const throwsBeforeTheWrite = (): boolean => {
          if (k !== ts.SyntaxKind.EqualsToken || !ts.isIdentifier(lhs)) return false;
          let p: ts.Node = n.parent;
          while (ts.isParenthesizedExpression(p)) p = p.parent;
          if (!ts.isExpressionStatement(p)) return false;
          return ambientUndefVarRootOf(L, n.right) !== null;
        };
        if (namesSym(lhs)) {
          if (!throwsBeforeTheWrite()) written = true;
        } else if (ts.isArrayLiteralExpression(lhs) || ts.isObjectLiteralExpression(lhs)) {
          if (patternWrites(lhs)) written = true;
        }
      }
    } else if (
      (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
      (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      let op: ts.Expression = n.operand as ts.Expression;
      while (ts.isParenthesizedExpression(op)) op = op.expression;
      if (namesSym(op)) written = true;
    } else if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) {
      let t: ts.Node = n.initializer;
      while (ts.isParenthesizedExpression(t as ts.Expression)) t = (t as ts.ParenthesizedExpression).expression;
      if (namesSym(t) || ((ts.isArrayLiteralExpression(t) || ts.isObjectLiteralExpression(t)) && patternWrites(t))) {
        written = true;
      }
    }
    n.forEachChild(visit);
  };
  sf.forEachChild(visit);
  return written;
}

/** ambientUndefReadType's CONTEXTUAL fallback: when the use site's own
 * type has no mapping (an `any`-typed member off a narrowed ambient), the
 * type the value flows INTO types the throw instead — sound because the
 * read never returns, so the typed dummy is never observed. */
export function contextualUndefReadType(L: Lowerer, node: ts.Expression): IrType | null {
  const ctx = L.checker.getContextualType(node);
  const mapped = ctx ? L.mapTypeOf(ctx) : null;
  if (mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped)) return mapped;
  return null;
}

/** The IR type an ambient-namespace undefRead carries at `node`: the use
 * site's mapped type when it has one, the F64 dummy when the value is
 * DISCARDED anyway (expression-statement position — the bare `Foo.a;`
 * reads conformance tests are full of), null otherwise (the callers fall
 * through to their ordinary fences). The read always throws, so the typed
 * dummy is never observed. */
export function ambientUndefReadType(L: Lowerer, node: ts.Node): IrType | null {
  const declared = L.mapTypeOf(L.typeOf(node));
  // A type naming an UNREGISTERED class (an ambient class's instance —
  // nothing collected a shape) would make the emitter name a struct that
  // does not exist; the F64 dummy serves discarded positions instead.
  if (declared && declared.kind !== "void" && !L.typeNamesUnregisteredClass(declared)) {
    return declared;
  }
  const p = node.parent;
  if (p !== undefined && ts.isExpressionStatement(p)) return F64;
  return null;
}

/** The symbol behind `ident` when it names an ambient `declare function`
 * NOTHING defines: every function declaration on the symbol is body-less
 * and ambient in a USER program file (merge partners — the fundule's
 * ambient namespace, an ambient class — may ride along; type-world
 * declarations don't count). Node erases the declaration entirely, so a
 * reference throws the catchable ReferenceError "<name> is not defined"
 * at the use site — the `declare const` / ambient-namespace undefRead
 * stance. Null for stdlib/@types surfaces (their own chokepoints stand),
 * for overload signatures (an implementation exists), and for anything
 * declared in an npm package's .d.ts (a program's own .d.ts declares
 * globals like any program file — ambient-globals.ts). */
export function ambientUndefinedFnSymbolOf(L: Lowerer, ident: ts.Identifier): ts.Symbol | null {
  const sym = L.resolveValueSymbol(ident);
  if (!sym || !(sym.flags & ts.SymbolFlags.Function)) return null;
  if (L.isStdlibSymbol(sym)) return null;
  let sawFn = false;
  for (const d of L.checker.declarationsOf(sym)) {
    if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) continue; // type-world merge partners
    if (ts.isFunctionDeclaration(d)) {
      if (d.body) return null; // an implementation exists — not ambient-undefined
      sawFn = true;
    } else if (!ts.isModuleDeclaration(d) && !ts.isClassDeclaration(d)) {
      return null;
    }
    if (d.getSourceFile().isDeclarationFile && !ambientGlobalDeclSite(L, d)) return null;
    if (!(ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Ambient)) return null;
  }
  return sawFn ? sym : null;
}

/** Node's ReferenceError at an ambient namespace access — the undefRead
 * libCall the ambient `declare const` path already uses, typed by the use
 * site (it always throws; the typed dummy is abandoned by the unwind). */
export function nsUndefRead(L: Lowerer, rootName: string, node: ts.Node, type: IrType): IrExpr {
  const loc = locOf(node);
  const read: IrExpr = {
    kind: "libCall",
    fn: "global.undefRead",
    args: [{ kind: "strLit", value: rootName, type: STRING, loc }],
    type,
    loc,
  };
  // the global object may define the name at run time: stop by name there
  return guardAmbientThrow(L, rootName, node, read);
}
