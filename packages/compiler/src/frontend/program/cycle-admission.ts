/* Which import cycles are admitted: the engine preflight and the lowering's
 * module order share. */

import * as ts from "../ts7/adapter.js";
import { isCjsJsFile7 } from "./module-forms.js";
import { nsBindingUsesAreBareStatements7 } from "./binding-fences.js";

/* ── benign-cycle admission ──────────────────────────────────────────────
 * Node runs legal ESM cycles all over the ecosystem: the revisited module
 * is a cache hit, and the only hazard is a READ of a binding before its
 * declaration executed (TDZ ReferenceError for let/const/class, a stale
 * `undefined` for var) — runtime evaluation-order semantics the static
 * story does not model, so cycles where such a read is REACHABLE keep the
 * SC1016 fence. A cycle is admitted when partial initialization is
 * provably unobservable — the DECLARATION-ONLY INIT WINDOW rule:
 *
 *  1. Every module of the cycle cluster (the strongly-connected component
 *     — any member may be mid-initialization while another's top level
 *     runs, and every module that can even NAME a cluster binding during
 *     the window is itself in the cluster) is an ES module whose top
 *     level is INERT: declarations and expressions that cannot call into
 *     user code (nonInertTopLevel7).
 *  2. Every use of each binding the cycle-closing statement imports sits
 *     in a DEFERRED position — inside a function body, a parameter
 *     default, or an instance-field initializer (inDeferredPosition7).
 *
 * Together: cluster bindings are read only from function bodies, and no
 * top level in the window can call a function, so the first possible read
 * happens after every member initialized — the guarded %init calls then
 * reproduce Node's cache-hit order exactly, and Node's TDZ/stale-slot
 * outcomes are unreachable. */

/** A module edge, carrying what cycle admission needs when it turns out
 * to close one. `stmt` is the importing/re-exporting statement; absent
 * for require() edges, which are never admitted (their CJS home fails the
 * cluster check anyway). */
export interface CycleEdge {
  dep: ts.SourceFile;
  stmt?: ts.ImportDeclaration | ts.ExportDeclaration;
}

/** True when the reference at `node` can only evaluate AFTER the module
 * graph finished initializing: inside a function-like BODY, inside a
 * parameter (default initializers evaluate at call time), or inside an
 * INSTANCE field initializer (runs at construction, and no admitted top
 * level constructs). Static field initializers, static blocks, heritage
 * clauses, computed names, and decorators all run at the class statement
 * itself — not deferred. */
function inDeferredPosition7(node: ts.Node): boolean {
  let child: ts.Node = node;
  for (let p: ts.Node | undefined = node.parent; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
    if (p.kind === ts.SyntaxKind.Decorator) return false;
    if (ts.isClassStaticBlockDeclaration(p)) return false;
    if (ts.isFunctionLike(p)) {
      if ((p as { body?: ts.Node }).body === child) return true;
      if (ts.isParameter(child)) return true;
    }
    if (
      ts.isPropertyDeclaration(p) &&
      p.initializer === child &&
      (ts.getCombinedModifierFlags(p) & ts.ModifierFlags.Static) === 0
    ) {
      return true;
    }
    child = p;
  }
  return false;
}

/** True for identifiers in pure TYPE positions (annotations, `typeof`
 * queries, interface/alias bodies) — erased at runtime, never a read. A
 * CLASS `extends` heritage expression is the one TypeNode-shaped position
 * that IS a runtime read. */
function inTypePosition7(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
    if (ts.isTypeNode(p)) {
      const heritage = p.parent;
      const isClassExtends =
        p.kind === ts.SyntaxKind.ExpressionWithTypeArguments &&
        heritage !== undefined &&
        ts.isHeritageClause(heritage) &&
        heritage.token === ts.SyntaxKind.ExtendsKeyword &&
        (ts.isClassDeclaration(heritage.parent) || ts.isClassExpression(heritage.parent));
      if (!isClassExtends) return true;
    }
    if (ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)) return true;
  }
  return false;
}

/** The first top-level construct of `sf` that could execute USER code
 * during a cycle's init window, or null when the module's top level is
 * declaration-only ("inert"). The expression whitelist is deliberately
 * conservative — anything that could CALL user code (directly, through a
 * callback-invoking builtin, a getter, an iterator, or an implicit
 * coercion of a user object) disqualifies the module's cycles. */
/** The inert-expression predicates nonInertTopLevel7 judges a module body
 * with, shared with the module-TDZ analysis (module-tdz.ts): `inert(e)`
 * holds when evaluating `e` can run no user code; `inertClass(c)` names
 * the first class element whose definition-time evaluation could. */
export function makeInertPredicates7(program: ts.Program): {
  inert: (e: ts.Expression) => boolean;
  inertClass: (c: ts.ClassLikeDeclaration) => ts.Node | null;
} {
  const checker = program.getTypeChecker();
  const PRIM =
    ts.TypeFlags.StringLike |
    ts.TypeFlags.NumberLike |
    ts.TypeFlags.BooleanLike |
    ts.TypeFlags.BigIntLike |
    ts.TypeFlags.ESSymbolLike |
    ts.TypeFlags.EnumLike |
    ts.TypeFlags.Undefined |
    ts.TypeFlags.Null |
    ts.TypeFlags.Void |
    ts.TypeFlags.Never;
  /** Coercion-safe: the expression's type is primitive in every arm, so
   * ToString/ToNumber/ToPrimitive can never reach a user valueOf. */
  const primitiveTyped = (e: ts.Expression): boolean => {
    const t = checker.getTypeAtLocation(e);
    const parts = t.isUnionType() ? t.getTypes() : [t];
    return parts.every((p) => (p.flags & PRIM) !== 0);
  };
  /** The identifier's symbol lives entirely in declaration files — a
   * global builtin (process, WeakSet, Object, …) whose property reads and
   * calls are runtime-implemented, never user code. */
  const dtsRooted = (e: ts.Expression): boolean => {
    let root: ts.Expression = e;
    while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) root = root.expression;
    if (ts.isMetaProperty(root)) return true; // import.meta
    if (!ts.isIdentifier(root)) return false;
    let sym = checker.getSymbolAtLocation(root);
    if (sym === undefined) return false;
    if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    const decls = checker.declarationsOf(sym);
    return decls.length > 0 && decls.every((d) => d.getSourceFile().isDeclarationFile);
  };
  const hasDecorator = (n: ts.Node): boolean =>
    ((n as { modifiers?: readonly ts.Node[] }).modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.Decorator);
  /** No function-like node anywhere in the subtree — arguments to builtin
   * calls must not smuggle a callback the builtin could invoke. */
  const containsFunctionLike = (n: ts.Node): boolean => {
    let found = false;
    ts.walkPreorder(n, (c) => {
      if (ts.isFunctionLike(c) || ts.isClassExpression(c) || ts.isClassDeclaration(c)) {
        found = true;
        return "stop";
      }
      return undefined;
    });
    return found;
  };
  const inertClass = (c: ts.ClassLikeDeclaration): ts.Node | null => {
    if (hasDecorator(c)) return c;
    for (const h of c.heritageClauses ?? []) {
      if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      for (const t of h.types) if (!inert(t.expression)) return t.expression;
    }
    for (const m of c.members) {
      if (ts.isClassStaticBlockDeclaration(m)) return m;
      if (hasDecorator(m)) return m;
      const memberName = (m as { name?: ts.PropertyName }).name;
      if (memberName !== undefined && ts.isComputedPropertyName(memberName)) {
        if (!inert(memberName.expression) || !primitiveTyped(memberName.expression)) return memberName;
      }
      if (
        ts.isPropertyDeclaration(m) &&
        (ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Static) !== 0 &&
        m.initializer !== undefined &&
        !inert(m.initializer)
      ) {
        return m.initializer;
      }
    }
    return null;
  };
  const COERCING_FREE = new Set<number>([
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken,
    ts.SyntaxKind.CommaToken,
    // NOT instanceof: `x instanceof K` calls K's static
    // [Symbol.hasInstance] when it has one — user code.
  ]);
  const inert = (e: ts.Expression): boolean => {
    if (
      ts.isStringLiteral(e) ||
      ts.isNumericLiteral(e) ||
      ts.isBigIntLiteral(e) ||
      ts.isRegularExpressionLiteral(e) ||
      ts.isNoSubstitutionTemplateLiteral(e) ||
      e.kind === ts.SyntaxKind.TrueKeyword ||
      e.kind === ts.SyntaxKind.FalseKeyword ||
      e.kind === ts.SyntaxKind.NullKeyword ||
      ts.isIdentifier(e) ||
      ts.isMetaProperty(e) ||
      ts.isArrowFunction(e) ||
      ts.isFunctionExpression(e)
    ) {
      return true;
    }
    if (ts.isClassExpression(e)) return inertClass(e) === null;
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) {
      return inert(e.expression);
    }
    if (ts.isPropertyAccessExpression(e)) return dtsRooted(e);
    if (ts.isElementAccessExpression(e)) {
      return dtsRooted(e) && inert(e.argumentExpression) && primitiveTyped(e.argumentExpression);
    }
    if (ts.isTemplateExpression(e)) {
      return e.templateSpans.every((s) => inert(s.expression) && primitiveTyped(s.expression));
    }
    if (ts.isVoidExpression(e) || ts.isTypeOfExpression(e)) return inert(e.expression);
    if (ts.isPrefixUnaryExpression(e)) {
      if (e.operator === ts.SyntaxKind.ExclamationToken) return inert(e.operand);
      if (
        e.operator === ts.SyntaxKind.PlusToken ||
        e.operator === ts.SyntaxKind.MinusToken ||
        e.operator === ts.SyntaxKind.TildeToken
      ) {
        return inert(e.operand) && primitiveTyped(e.operand);
      }
      return false;
    }
    if (ts.isBinaryExpression(e)) {
      if (!inert(e.left) || !inert(e.right)) return false;
      if (COERCING_FREE.has(e.operatorToken.kind)) return true;
      return primitiveTyped(e.left) && primitiveTyped(e.right);
    }
    if (ts.isConditionalExpression(e)) return inert(e.condition) && inert(e.whenTrue) && inert(e.whenFalse);
    if (ts.isArrayLiteralExpression(e)) return e.elements.every((el) => !ts.isSpreadElement(el) && inert(el));
    if (ts.isObjectLiteralExpression(e)) {
      return e.properties.every((p) => {
        if (ts.isShorthandPropertyAssignment(p)) return true;
        if (!ts.isPropertyAssignment(p) || ts.isComputedPropertyName(p.name)) return false;
        return inert(p.initializer);
      });
    }
    if (ts.isCallExpression(e) || ts.isNewExpression(e)) {
      if (!dtsRooted(e.expression) || !ts.isIdentifier(chainRoot7(e.expression))) return false;
      const args = e.arguments ?? [];
      // A CALLABLE argument is admissible when it is itself dts-rooted:
      // a builtin-owned function value (the `promisify(fs.readFile)`
      // at every cycle member's top level) is runtime-implemented — even
      // if the builtin callee invokes it, no user code runs and no
      // cluster binding is observable. Function literals and user
      // callables keep the refusal.
      return args.every(
        (a) =>
          inert(a) &&
          !containsFunctionLike(a) &&
          // A user CLASS argument is user code too: `String(K)` runs K's
          // static toString / [Symbol.toPrimitive].
          ((checker.getCallSignatures(checker.getTypeAtLocation(a)).length === 0 &&
            checker.getConstructSignatures(checker.getTypeAtLocation(a)).length === 0) ||
            dtsRooted(a)),
      );
    }
    return false;
  };
  return { inert, inertClass };
}

export function nonInertTopLevel7(program: ts.Program, sf: ts.SourceFile): ts.Node | null {
  const { inert, inertClass } = makeInertPredicates7(program);
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) ||
      ts.isExportDeclaration(stmt) ||
      ts.isImportEqualsDeclaration(stmt) ||
      ts.isFunctionDeclaration(stmt) ||
      ts.isInterfaceDeclaration(stmt) ||
      ts.isTypeAliasDeclaration(stmt) ||
      ts.isEmptyStatement(stmt) ||
      (ts.getCombinedModifierFlags(stmt as unknown as ts.Declaration) & ts.ModifierFlags.Ambient) !== 0
    ) {
      continue;
    }
    if (ts.isEnumDeclaration(stmt)) {
      const bad = stmt.members.find((m) => m.initializer !== undefined && !inert(m.initializer));
      if (bad !== undefined) return bad;
      continue;
    }
    if (ts.isClassDeclaration(stmt)) {
      const bad = inertClass(stmt);
      if (bad !== null) return bad;
      continue;
    }
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) return d.name; // patterns can invoke getters/iterators
        if (d.initializer !== undefined && !inert(d.initializer)) return d.initializer;
      }
      continue;
    }
    if (ts.isExpressionStatement(stmt)) {
      if (!inert(stmt.expression)) return stmt;
      continue;
    }
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      if (!inert(stmt.expression)) return stmt;
      continue;
    }
    return stmt;
  }
  return null;
}

/** The head of a property/element-access chain. */
function chainRoot7(e: ts.Expression): ts.Expression {
  let root: ts.Expression = e;
  while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) root = root.expression;
  return root;
}

/** The first use of a binding this cycle-closing import introduces that
 * sits OUTSIDE a deferred position (a read there can observe the
 * partially-initialized exporter), or null when every use defers.
 * Re-export statements bind nothing locally — always null: the alias is
 * link-time plumbing, never an evaluation-time read. Export specifiers
 * of an imported binding are the same alias story, not reads. */
function backEdgeUseOffence7(
  program: ts.Program,
  sf: ts.SourceFile,
  stmt: ts.ImportDeclaration | ts.ExportDeclaration,
): { name: string; node: ts.Node } | null {
  if (!ts.isImportDeclaration(stmt) || stmt.importClause === undefined) return null;
  const checker = program.getTypeChecker();
  const clause = stmt.importClause;
  const bindingNames: ts.Identifier[] = [];
  if (clause.name !== undefined) bindingNames.push(clause.name);
  if (clause.namedBindings !== undefined) {
    if (ts.isNamespaceImport(clause.namedBindings)) bindingNames.push(clause.namedBindings.name);
    else for (const el of clause.namedBindings.elements) if (!el.isTypeOnly) bindingNames.push(el.name);
  }
  for (const bindingName of bindingNames) {
    const sym = checker.getSymbolAtLocation(bindingName);
    if (sym === undefined) continue;
    let offence: { name: string; node: ts.Node } | null = null;
    // Iterative (walkPreorder): a thousands-deep expression must not
    // overflow the JS stack.
    ts.walkPreorder(sf, (node) => {
      if (ts.isImportDeclaration(node)) return "skip";
      if (
        ts.isIdentifier(node) &&
        node.text === bindingName.text &&
        !(node.parent !== undefined && ts.isExportSpecifier(node.parent)) &&
        checker.getSymbolAtLocation(node) === sym &&
        !inTypePosition7(node) &&
        !inDeferredPosition7(node)
      ) {
        offence = { name: bindingName.text, node };
        return "stop";
      }
      return undefined;
    });
    if (offence !== null) return offence;
  }
  return null;
}

/** The benign-cycle admission engine over one import graph, shared by
 * preflight's static-module walk and the --dynamic subgraph walk
 * (appendDynamicImportModules). Given a BACK edge (importer → e.dep with
 * e.dep already mid-initialization in a depth-first walk), answers null
 * to ADMIT the cycle — the guarded %init calls reproduce Node's cache-hit
 * order and nothing can observe the partial initialization — or the
 * human-readable reason it keeps the SC1016 fence. Two admission chances:
 *  - the CHEAP PER-EDGE rule: the closing statement binds nothing (a
 *    side-effect import) or binds only namespace objects whose every use
 *    is a bare expression statement — no read crosses the edge at all;
 *  - the DECLARATION-ONLY INIT WINDOW rule (the admission block above):
 *    every cluster member is an ES module with an inert top level, and
 *    the closing edge's bindings are used only in deferred positions.
 * Tarjan SCCs (lazy, rooted at each queried importer) and cluster
 * verdicts are memoized across calls, so `edgesOf` must answer the same
 * edges for the same file every time. */
export function makeCycleAdmission(
  program: ts.Program,
  edgesOf: (sf: ts.SourceFile) => readonly CycleEdge[],
  /** Keep the DECLARATION-ONLY bar for every cluster (the --dynamic
   * import() subgraph: a cycle evaluating on an import()'s microtask is
   * modeled only when nothing can observe its partial initialization). */
  declarationOnly = false,
): (importer: ts.SourceFile, e: CycleEdge) => string | null {
  // Tarjan over the same edges the order walk uses (self-edges skipped —
  // Node's self-reference rule makes those benign before admission is
  // ever asked). State persists across lazily-added roots: a later
  // strongconnect over an unvisited root composes with earlier runs
  // exactly like the classic all-roots loop.
  const sccOf = new Map<ts.SourceFile, ts.SourceFile[]>();
  const index = new Map<ts.SourceFile, number>();
  const low = new Map<ts.SourceFile, number>();
  const onStack = new Set<ts.SourceFile>();
  const tstack: ts.SourceFile[] = [];
  let next = 0;
  const strongconnect = (v: ts.SourceFile): void => {
    index.set(v, next);
    low.set(v, next);
    next++;
    tstack.push(v);
    onStack.add(v);
    for (const e of edgesOf(v)) {
      const w = e.dep;
      if (w === v) continue;
      if (!index.has(w)) {
        strongconnect(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: ts.SourceFile[] = [];
      for (;;) {
        const w = tstack.pop()!;
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      for (const w of comp) sccOf.set(w, comp);
    }
  };
  const lineOf = (node: ts.Node): string => {
    const nsf = node.getSourceFile();
    return `${nsf.fileName}:${ts.getLineAndCharacterOfPosition(nsf, node.getStart(nsf)).line + 1}`;
  };
  // Cluster verdict memo (keyed by the component array identity): the
  // reason the cluster's cycles stay fenced, or null when its every
  // member passes the inert-top-level bar.
  const sccVerdict = new Map<ts.SourceFile[], string | null>();
  // The first top-level await the static ES-module graph below `roots`
  // reaches (the roots themselves included): a module that awaits, or
  // imports one that does, evaluates asynchronously.
  const awaitReach = (roots: readonly ts.SourceFile[]): ts.Node | null => {
    const seen = new Set<ts.SourceFile>(roots);
    const work = [...roots];
    while (work.length > 0) {
      const sf = work.pop()!;
      const found = topLevelAwaitOf7(sf);
      if (found !== null) return found;
      for (const e of edgesOf(sf)) {
        if (e.stmt === undefined || isCjsJsFile7(e.dep) || seen.has(e.dep)) continue;
        seen.add(e.dep);
        work.push(e.dep);
      }
    }
    return null;
  };
  return (importer: ts.SourceFile, e: CycleEdge): string | null => {
    if (e.stmt === undefined) return "the cycle closes through a require() edge";
    // Cheap per-edge admission: nothing readable binds through the edge.
    if (ts.isImportDeclaration(e.stmt)) {
      const clause = e.stmt.importClause;
      if (
        clause === undefined ||
        (clause.name === undefined &&
          (clause.namedBindings === undefined ||
            (ts.isNamespaceImport(clause.namedBindings) &&
              nsBindingUsesAreBareStatements7(program, importer, clause.namedBindings.name))))
      ) {
        return null;
      }
    }
    if (!index.has(importer)) strongconnect(importer);
    const comp = sccOf.get(e.dep);
    if (comp === undefined || comp.length < 2 || !comp.includes(importer)) {
      return "the cycle's module cluster could not be analyzed";
    }
    if (!sccVerdict.has(comp)) {
      let reason: string | null = null;
      for (const m of comp) {
        if (isCjsJsFile7(m)) {
          reason = `${m.fileName} is a CommonJS module — admission covers ES-module cycles only`;
          break;
        }
      }
      // An ES-module cycle is admitted whatever its top levels run: the
      // guarded %init calls reproduce Node's evaluation order, imported
      // bindings are live (they read the exporter's own storage), and the
      // module-TDZ analysis' cycle mode (module-tdz.ts) guards every read
      // that can run before its binding initialized — Node's exact TDZ
      // ReferenceError, or a named fence for the var-like bindings Node
      // reads as undefined (SEMANTICS.md S124). The one residual is
      // TOP-LEVEL AWAIT: an async cycle's evaluation order is modeled only
      // for declaration-only clusters, so a cycle with an awaiting member
      // keeps the declaration-only bar.
      if (reason === null) {
        // A member that awaits at top level, or imports (transitively)
        // a module that does: Node evaluates it asynchronously.
        const tla = awaitReach(comp);
        if (declarationOnly) {
          for (const m of comp) {
            const off = nonInertTopLevel7(program, m);
            if (off !== null) {
              reason = `top-level code at ${lineOf(off)} can run user code during the cycle's init window — a cycle evaluated by import() is admitted only when its module bodies are declaration-only`;
              break;
            }
          }
          if (reason === null) reason = "%TLA%";
        } else if (tla !== null) {
          // (Name another offender than the await's own statement when
          // there is one.)
          const offs = comp.map((m) => nonInertTopLevel7(program, m)).filter((n): n is ts.Node => n !== null);
          const off = offs.find((n) => !(n.pos <= tla.pos && tla.end <= n.end && n.getSourceFile() === tla.getSourceFile())) ?? offs[0];
          reason =
            off !== undefined
              ? `an async cycle (its evaluation awaits the top-level await at ${lineOf(tla)}) whose top-level code at ${lineOf(off)} can run user code during the cycle's init window — an async cycle is admitted only when its module bodies are declaration-only`
              : "%TLA%";
        }
      }
      sccVerdict.set(comp, reason);
    }
    const clusterReason = sccVerdict.get(comp)!;
    if (clusterReason === null) return null;
    if (clusterReason !== "%TLA%") return clusterReason;
    const use = backEdgeUseOffence7(program, importer, e.stmt);
    if (use !== null) {
      return `the cycle-crossing binding '${use.name}' is read at ${lineOf(use.node)}, outside any function body, in a cycle ${declarationOnly ? "evaluated by import()" : "with top-level await"} — such a cycle is admitted only when its cycle-crossing bindings are read inside function bodies`;
    }
    return null;
  };
}

/** The first top-level `await` / `for await` of a module (outside every
 * function-like boundary), or null — the lowering's asyncInitFiles test. */
function topLevelAwaitOf7(sf: ts.SourceFile): ts.Node | null {
  let found: ts.Node | null = null;
  ts.walkPreorder(sf, (node) => {
    if (node !== sf && ts.isFunctionLike(node)) return "skip";
    if (ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier !== undefined)) {
      found = node;
      return "stop";
    }
    return undefined;
  });
  return found;
}
