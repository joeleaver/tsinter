/* Lowerer part: statements: statement lists and blocks, unresolved and blocked
 * bindings, labels and jumps, variable declarations and destructuring
 * patterns, switch, try, loops and conditions.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import * as ts from "../../ts7/adapter.js";
import { blockedBindingUseDiag } from "../../../diagnostics/registry/type-rules.js";
import {
  type IrExpr,
  type IrStmt,
  type IrType,
  type SrcLoc,
  BOOL,
  canExitIslandToType,
  DYN,
  JSVAL,
  STRING,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { dynArmDecl, dynArmLet } from "../dyn-arm.js";
import { armInitDecl, armPatternSyms } from "../dyn-arm-rooted.js";
import { createRequireBindingDecl, createRequireNamespaceDecl } from "../builtins/create-require.js";
import { isPromisifyCall } from "../builtins/exec-file.js";
import { markStubDiag } from "../stub-builtins.js";
import { checkBindingElement } from "../stmts/destructure-common.js";
import { lowerStmts, lowerScopedBlock, lowerStmt } from "../stmts/dispatch.js";
import { noteBlockedBindings, isBlockedBinding } from "../stmts/hoisting.js";
import { rejectJumpCrossingFinally, lowerTry, lowerForStatement } from "../stmts/control-flow.js";
import { lowerVarStatement, lowerVarDeclList } from "../stmts/var-statement.js";
import { lowerDestructuringDecl } from "../stmts/destructuring-decl.js";
import { lowerDestructuringAssignParts } from "../stmts/destructuring-assign.js";
import { lowerBindingPattern } from "../stmts/binding-pattern.js";
import { lowerAnyPatternElements } from "../stmts/any-patterns.js";
import { lowerJsvalBindingPattern, bindPatternTarget } from "../stmts/jsval-patterns.js";
import { lowerVarDecl } from "../stmts/var-decl.js";
import { testedInitializer } from "../isarray-static-read.js";
import { isProtoLiteralDecl } from "../proto-literal/methods.js";
import { lowerSwitch } from "../stmts/switch.js";
import { lowerExprStatement } from "../stmts/expr-statement.js";
import { lowerForOf } from "../stmts/for-of.js";
import { asDynOperand } from "../exprs/unary.js";
import { lowerCondition, ensureBool, requireTruthyUnion, eqComparableUnion } from "../exprs/conditional.js";
import { PoisonError, tagLowererBug } from "../lower-errors.js";
import { isProducerInit, dynArmPattern } from "../binding-types.js";
import { dynamicWalkMayClose } from "../class-view-iter.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwStatementsPart = {
  /* ── statements ───────────────────────────────────────────────────── */

  lowerStmts(stmts: readonly ts.Statement[]): IrStmt[] {
    return lowerStmts(this, stmts);
  },

  noteBlockedBindings(stmt: ts.Statement): void {
    return noteBlockedBindings(this, stmt);
  },

  isBlockedBinding(symbol: ts.Symbol | null): boolean {
    return isBlockedBinding(this, symbol);
  },

  /** The cascade rejection: an honest "inherits its declaration's blocker"
   * diagnostic (SC2004) when the symbol is a known-blocked binding, the
   * caller's own fallback otherwise. */
  rejectUnresolved(this: Lowerer, ident: ts.Identifier, fallback: string): never {
    this.rejectUnresolvedSymbol(this.resolveValueSymbol(ident), ident.text, ident, fallback);
  },

  rejectUnresolvedSymbol(
    this: Lowerer, symbol: ts.Symbol | null,
    name: string,
    node: ts.Node,
    fallback: string,
  ): never {
    if (this.isBlockedBinding(symbol)) {
      const d = blockedBindingUseDiag(name, locOf(node));
      // R2 (S129): the binding's declaration is a stub fence — the use
      // cannot run before it (the fence ends the program), so it defers
      // with it.
      this.pushDiag(symbol !== null && this.stubBlocked.has(symbol) ? markStubDiag(this, d) : d);
      throw new PoisonError();
    }
    // A binding whose TYPE keeps a generic call signature and whose
    // declaration carries no initializer (`declare const o4: undefined |
    // (<T>(f: (a: T) => T) => T)` — the optional-chained ambient shape):
    // there is no function body to monomorphize, so no use can ever pin a
    // concrete signature — name the shape instead of the generic
    // binding-form text.
    if (symbol) {
      const d = this.checker.valueDeclarationOf(symbol);
      if (d && ts.isVariableDeclaration(d) && d.initializer === undefined) {
        const t = this.checker.getTypeOfSymbol(symbol);
        const parts = t.isUnionType() ? t.getTypes() : [t];
        if (parts.some((p) => this.checker.getCallSignatures(p).some((s) => (s.typeParameters?.length ?? 0) > 0))) {
          this.unsupported(
            "SC1030",
            node,
            `the generic-signature binding '${name}' (its type keeps type parameters and the declaration has no initializer — no function body exists to monomorphize, so nothing can pin a concrete signature)`,
          );
        }
      }
    }
    // An unresolved reference to a LATER `var` whose predeclare was
    // refused: the reads Node would serve before the declaration's
    // assignment are `undefined`, and this binding's type has no slot for
    // that value — name the shape instead of the generic no-lowering text.
    if (symbol) {
      const d = this.checker.valueDeclarationOf(symbol);
      if (d && ts.isVariableDeclaration(d) && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.BlockScoped) === 0) {
        this.unsupported(
          "SC1030",
          node,
          `the reference to '${name}' above its 'var' declaration (a read there would be 'undefined', which the binding's type cannot hold — annotate it '| undefined' or move the declaration up)`,
        );
      }
    }
    this.unsupported("SC1090", node, fallback);
  },

  lowerScopedBlock(stmt: ts.Statement): IrStmt[] {
    return lowerScopedBlock(this, stmt);
  },

  /** Lowers inside a control-construct marker (loop/switch/labeled block/
   * try-with-finally/finally block) so the jump fences below know what a
   * break/continue/return crosses. `labels` carries the construct's JS
   * label names when the source statement was labeled — labeled jumps
   * resolve against them. */
  inCtl<T>(kind: "loop" | "switch" | "block" | "tryFinally" | "finallyBlock", fn: () => T, labels?: string[]): T {
    this.ctx.ctl.push(labels !== undefined && labels.length > 0 ? { kind, labels } : { kind });
    try {
      return fn();
    } finally {
      this.ctx.ctl.pop();
    }
  },

  takeLabels(): string[] | undefined {
    const labels = this.pendingLabels;
    this.pendingLabels = null;
    return labels ?? undefined;
  },

  rejectJumpCrossingFinally(kw: "break" | "continue" | "return", stmt: ts.Statement, label?: string): void {
    return rejectJumpCrossingFinally(this, kw, stmt, label);
  },

  lowerStmt(stmt: ts.Statement): IrStmt | IrStmt[] | null {
    try {
      return lowerStmt(this, stmt);
    } catch (err) {
      throw tagLowererBug(err, stmt);
    }
  },

  lowerVarStatement(stmt: ts.VariableStatement): IrStmt[] {
    return lowerVarStatement(this, stmt);
  },

  lowerDestructuringDecl(decl: ts.VariableDeclaration, isLet: boolean): IrStmt[] {
    return lowerDestructuringDecl(this, decl, isLet);
  },

  lowerDestructuringAssignParts(target: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression, rhs: ts.Expression, loc: SrcLoc): { stmts: IrStmt[]; value: IrExpr } {
    return lowerDestructuringAssignParts(this, target, rhs, loc);
  },

  lowerBindingPattern(this: Lowerer, pattern: ts.ArrayBindingPattern | ts.ObjectBindingPattern,
    srcRef: () => IrExpr,
    srcType: IrType,
    isLet: boolean,
    out: IrStmt[],
    dynSpell?: string,): void {
    // An ISLAND source (`const { readFileSync } = await import("fs")` —
    // a namespace handle, or any 'any'-typed object): each bound name is
    // an engine property read, mirroring the island property-read rule —
    // a member the .d.ts declares as a primitive exits eagerly to the
    // static type; everything else (including members whose declared
    // types have no static mapping, like @types/node's function types)
    // stays a HANDLE, and its use sites dispatch to engine ops. Patterns
    // the element-wise walk cannot spell — ARRAY patterns (the iterator
    // protocol), empty patterns (the coercion checks), holes, rest,
    // defaults — run the REAL pattern in a synthesized engine function
    // instead (lowerJsvalBindingPattern).
    // The one-world lanes without the engine: the island source is the
    // same $dyn value, and the checked-dynamic pattern arm — the one the
    // default build ran these patterns through, with V8's source-spelled
    // TypeErrors (dynSpell) — destructures it. Bound names typed 'any'
    // take the value back as the island value (erasure). Where the source may
    // be an instance of an iterable class, that arm takes every array
    // pattern: it steps the iterator position by position (GH #655).
    if (this.sharedDynamic && srcType.kind === "jsval" && ts.isArrayBindingPattern(pattern) && (dynArmPattern(pattern) || dynamicWalkMayClose(this))) {
      const src0 = srcRef;
      srcRef = () => asDynOperand(src0());
      srcType = DYN;
    }
    const elementWise =
      srcType.kind === "jsval" &&
      ts.isObjectBindingPattern(pattern) &&
      pattern.elements.length > 0 &&
      pattern.elements.every(
        (el) =>
          !el.dotDotDotToken &&
          !el.initializer &&
          el.name !== undefined &&
          ts.isIdentifier(el.propertyName ?? el.name),
      );
    if (srcType.kind === "jsval" && !elementWise) {
      if (lowerAnyPatternElements(this, pattern, srcRef, isLet, out, dynSpell)) return;
      // The one-world lanes: the synthesized pattern steps only arrays and
      // strings (dyn.iterN), and its own not-iterable text cannot spell
      // the source — V8's text (dynSpell) is thrown first, as the
      // checked-dynamic arm did.
      if (this.sharedDynamic && ts.isArrayBindingPattern(pattern) && dynSpell !== undefined) {
        const loc = locOf(pattern);
        const d = asDynOperand(srcRef());
        const iterable: IrExpr = {
          kind: "logical", op: "||",
          left: { kind: "dynTest", test: "array", value: d, type: BOOL, loc },
          right: { kind: "dynTest", test: "string", value: asDynOperand(srcRef()), type: BOOL, loc },
          type: BOOL, loc,
        };
        out.push({
          kind: "if",
          cond: { kind: "unary", op: "!", operand: iterable, type: BOOL, loc },
          then: [{
            kind: "throw",
            value: { kind: "libCall", fn: "error.new", args: [{ kind: "strLit", value: dynSpell, type: STRING, loc }], type: { kind: "object", className: "%TypeError" }, loc },
            loc,
          }],
          else_: null,
          loc,
        });
      }
      if (lowerJsvalBindingPattern(this, pattern, srcRef, isLet, out)) return;
      // No engine form (computed keys, untransportable defaults): fall
      // through to the static fences below.
    }
    if (srcType.kind === "jsval" && ts.isObjectBindingPattern(pattern)) {
      for (const el of pattern.elements) {
        this.checkBindingElement(el);
        // 7's BindingElement declares name optional (array elisions are
        // nameless there); object-pattern elements always carry one.
        if (el.name === undefined) continue;
        const prop = el.propertyName ?? el.name;
        if (!ts.isIdentifier(prop)) {
          this.unsupported("SC1031", el, "destructuring with computed or non-identifier keys");
        }
        const loc = locOf(el);
        const read: IrExpr = {
          kind: "jsOp", op: "getProp", name: prop.text, args: [srcRef()], type: JSVAL, loc,
        };
        if (!ts.isIdentifier(el.name)) {
          // A nested pattern reads through its own handle temp.
          const tmp = this.declareHiddenLocal("%destr", JSVAL);
          out.push({ kind: "varDecl", localId: tmp.id, init: read, loc });
          this.lowerBindingPattern(
            el.name,
            () => ({ kind: "varRef", localId: tmp.id, type: JSVAL, loc }),
            JSVAL, isLet, out,
          );
          continue;
        }
        const declared = this.mapTypeOf(this.typeOf(el.name));
        const primitive =
          declared &&
          (declared.kind === "f64" || declared.kind === "bool" || declared.kind === "string");
        const value: IrExpr = primitive
          ? { kind: "jsExit", value: read, type: declared, loc }
          : read;
        const symbol = this.checker.getSymbolAtLocation(el.name);
        const g = symbol ? this.globalsBySymbol.get(symbol) : undefined;
        if (g) {
          out.push({ kind: "assign", localId: g.id, value: this.coerceInto(el.name, value, g.type), loc });
          continue;
        }
        const local = this.declareLocal(el.name, el.name.text, value.type, isLet);
        out.push({ kind: "varDecl", localId: local.id, init: value, loc });
      }
      return;
    }
    return lowerBindingPattern(this, pattern, srcRef, srcType, isLet, out, dynSpell);
  },

  checkBindingElement(el: ts.BindingElement, allowDefault = false): void {
    return checkBindingElement(this, el, allowDefault);
  },

  bindPatternTarget(name: ts.BindingName,
    value: IrExpr,
    isLet: boolean,
    out: IrStmt[],): void {
    return bindPatternTarget(this, name, value, isLet, out);
  },

  lowerVarDeclList(list: ts.VariableDeclarationList): IrStmt | null {
    return lowerVarDeclList(this, list);
  },

  lowerVarDecl(this: Lowerer, decl: ts.VariableDeclaration, isLet: boolean): IrStmt | null {
    // SEMANTICS.md S161: a prototype literal lowers to nothing, on any arm.
    if (isProtoLiteralDecl(this, decl)) return null;
    // Unit U2a (dyn-arm.ts): a binding on the dynamic arm holds the
    // dynamic value itself (a jsval local), shared as in Node.
    // A local initialized from a value already on the arm joins it, for as
    // long as its statement list lowers (armInitDecl).
    {
      const list = this.activeStmtLists[this.activeStmtLists.length - 1];
      if (list !== undefined) {
        for (const symbol of armPatternSyms(this, decl)) {
          if (this.globalsBySymbol.has(symbol) || this.dynArmSyms.has(symbol)) continue;
          this.dynArmSyms.add(symbol);
          this.armTransient.set(symbol, list.stmts);
        }
      }
    }
    if (!dynArmDecl(this, decl) && armInitDecl(this, decl)) {
      const symbol = this.checker.getSymbolAtLocation(decl.name);
      const list = this.activeStmtLists[this.activeStmtLists.length - 1];
      if (symbol !== undefined && list !== undefined && !this.globalsBySymbol.has(symbol) && !this.dynArmSyms.has(symbol)) {
        this.dynArmSyms.add(symbol);
        this.armTransient.set(symbol, list.stmts);
      }
    }
    if (dynArmDecl(this, decl) || (this.armTransient.size > 0 && this.armTransient.has(this.checker.getSymbolAtLocation(decl.name)!))) {
      const symbol = this.checker.getSymbolAtLocation(decl.name);
      if (symbol !== undefined && !this.globalsBySymbol.has(symbol) && this.dynArmSyms.has(symbol)) {
        // (K) A deferred `let` (dyn-arm.ts deferredLetBinding) holds the
        // dynamic value from its declaration on: no initializer is
        // undefined, any other value crosses as itself (a typed one as its
        // live view, S115's unit H).
        if (dynArmLet(this, decl)) {
          const id = decl.name as ts.Identifier;
          const js = isJsSourceFile(decl.getSourceFile());
          const loc = locOf(decl);
          const init: IrExpr = decl.initializer === undefined
            ? { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }
            : this.coerceInto(decl.initializer, this.lowerExpr(decl.initializer), JSVAL);
          const local = this.declareLocal(id, id.text, js ? DYN : JSVAL, isLet);
          return { kind: "varDecl", localId: local.id, init: js ? asDynOperand(init) : init, loc };
        }
        const init0 = this.lowerExpr(decl.initializer!);
        // A JavaScript source keeps its dynamic bindings in checked-dynamic
        // storage (S014's U1b amendment): the same \$dyn value, whose uses
        // take the JS-exact arms (a method's `this`).
        if (isJsSourceFile(decl.getSourceFile()) && (init0.type.kind === "jsval" || init0.type.kind === "dyn")) {
          const local = this.declareLocal(decl.name as ts.Identifier, (decl.name as ts.Identifier).text, DYN, isLet);
          return { kind: "varDecl", localId: local.id, init: asDynOperand(init0), loc: locOf(decl) };
        }
        const init: IrExpr = init0.type.kind === "dyn" ? { kind: "jsMarshal", value: init0, type: JSVAL, loc: init0.loc } : init0;
        if (init.type.kind === "jsval") {
          const local = this.declareLocal(decl.name as ts.Identifier, (decl.name as ts.Identifier).text, JSVAL, isLet);
          return { kind: "varDecl", localId: local.id, init, loc: locOf(decl) };
        }
      }
    }
    // ISLAND-HANDLE rescue (--dynamic): `const factory = (await
    // import("./x.mjs")).default` / `const buf = islandReadFileSync(p)` —
    // a binding whose DECLARED type either has no static mapping or has
    // one no island value can EXIT to (bytes, functions, promises), but
    // whose initializer is an island value. The declared type is a .d.ts
    // surface over an engine value; the binding stays a HANDLE (jsval
    // local) and typed use sites go through engine ops and validated
    // exits like any island value. Exit-CAPABLE declared types (numbers,
    // strings, JSON-safe composites, their undefined-armed unions) keep
    // the standard path and its validated-exit machinery; so does
    // everything non-island — including badType here when the
    // initializer turns out not to be island-typed, which is exactly
    // what the standard path would have reported.
    // Only reference-shaped initializers are candidates (awaits, calls,
    // member reads, identifiers, casts/parens over those): they are the
    // island producers, and re-lowering one on the fall-through emits
    // nothing twice — a lambda or literal initializer would (each
    // lowering mints a fresh %fn), and is never an island value anyway.
    const islandCandidate = (e: ts.Expression): boolean => {
      let cur = e;
      while (
        ts.isParenthesizedExpression(cur) ||
        ts.isAsExpression(cur) ||
        ts.isTypeAssertion(cur) ||
        ts.isNonNullExpression(cur)
      ) {
        cur = cur.expression;
      }
      if (
        !ts.isAwaitExpression(cur) &&
        !ts.isCallExpression(cur) &&
        !ts.isPropertyAccessExpression(cur) &&
        !ts.isElementAccessExpression(cur) &&
        !ts.isIdentifier(cur)
      ) {
        return false;
      }
      // A lambda ANYWHERE inside (a call argument) would emit its %fn
      // twice across the fall-through's re-lowering — skip those.
      let lambda = false;
      const scan = (n: ts.Node): void => {
        if (lambda) return;
        if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
          lambda = true;
          return;
        }
        ts.forEachChild(n, scan);
      };
      scan(cur);
      return !lambda;
    };
    if (
      (this.engine ||
        (this.dynamic && !isJsSourceFile(decl.getSourceFile()) &&
          // One world without the engine (U1b): a handle candidate is an
          // initializer the checker types as an island value ('any'/
          // 'unknown'/'object'), or a producer (an await or a call — the
          // host-fetch slice's `await res.arrayBuffer()` handle). A bare
          // name or member — a generic function's alias, a stdlib
          // global's snapshot (`const perf = performance`) — keeps the
          // standard path's own rules, as when `any` had no mapping.
          decl.initializer !== undefined &&
          (this.mapTypeOf(this.typeOf(decl.initializer))?.kind === "jsval" || isProducerInit(decl.initializer) ||
            // (an alias of a rescued handle: `const ab2 = ab`)
            (ts.isIdentifier(decl.initializer) && this.peekLocal(decl.initializer)?.type.kind === "jsval")))) &&
      ts.isIdentifier(decl.name) &&
      decl.initializer !== undefined &&
      // `var` stays out: the rescue's block-positioned jsval local can't
      // model the function-scoped hoisted binding (a redeclaration or an
      // out-of-block read would split the variable in two) — vars take the
      // standard path and its own fences.
      (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.BlockScoped) !== 0 &&
      islandCandidate(decl.initializer) &&
      // createRequire's plumbing decls are COMPILE-TIME erasures (the
      // require binding and its builtin-namespace bindings) — never
      // island values; the standard path's skips own them.
      !createRequireBindingDecl(this, decl.name, decl.initializer) &&
      !createRequireNamespaceDecl(this, decl.name, decl.initializer) &&
      // Nor is `const run = promisify(execFile)`: the one lowered
      // util.promisify shape registers and emits nothing (its value
      // never exists); the standard path's promisify hook owns it.
      isPromisifyCall(this, decl.initializer) === null
    ) {
      const mapped = this.mapTypeOf(this.typeOf(decl.name));
      const handleOnly =
        mapped === null ||
        (mapped.kind !== "jsval" &&
          mapped.kind !== "void" &&
          !canExitIslandToType(
            mapped,
            (id) => this.shapes.get(id),
            (id) => this.unions.get(id),
          ));
      const symbol = this.checker.getSymbolAtLocation(decl.name);
      if (handleOnly && (!symbol || !this.globalsBySymbol.has(symbol))) {
        // An element of a tested list that is read typed was never dynamic, so
        // there is no handle to rescue. Asked first: the dynamic read below
        // keeps the binding dynamic, or is refused where the list cannot be
        // shown to dynamic code.
        const tested = testedInitializer(this, decl);
        if (tested !== null) return lowerVarDecl(this, decl, isLet, tested);
        const init = this.lowerExpr(decl.initializer);
        if (init.type.kind === "jsval") {
          const local = this.declareLocal(decl.name, decl.name.text, JSVAL, isLet);
          return { kind: "varDecl", localId: local.id, init, loc: locOf(decl) };
        }
        // The CHECKED-DYNAMIC twin of the handle rescue (the runtime-world
        // local rule): an unmappable declared type over a dyn initializer
        // (`const first = plugins[0]` — the checker spells 'string |
        // object' while the read is a dyn keyed read) keeps the binding
        // dyn; typed use sites ride validated extractions and the routed
        // engine ops, exactly the JSON.parse-binding story.
        if (mapped === null && init.type.kind === "dyn") {
          const local = this.declareLocal(decl.name, decl.name.text, DYN, isLet);
          return { kind: "varDecl", localId: local.id, init, loc: locOf(decl) };
        }
        if (mapped === null) this.badType(decl.name, this.typeOf(decl.name));
        // A mappable declared type with a non-island initializer: the
        // standard path owns it (the initializer lowered clean; re-running
        // it re-produces the same IR with no duplicate diagnostics).
      }
    }
    return lowerVarDecl(this, decl, isLet);
  },

  lowerSwitch(stmt: ts.SwitchStatement): IrStmt {
    return lowerSwitch(this, stmt);
  },

  lowerTry(stmt: ts.TryStatement): IrStmt {
    return lowerTry(this, stmt);
  },

  lowerExprStatement(expr: ts.Expression): IrStmt {
    return lowerExprStatement(this, expr);
  },

  lowerForOf(stmt: ts.ForOfStatement): IrStmt {
    return lowerForOf(this, stmt);
  },

  lowerForStatement(stmt: ts.ForStatement): IrStmt {
    return lowerForStatement(this, stmt);
  },

  lowerCondition(expr: ts.Expression): IrExpr {
    return lowerCondition(this, expr);
  },

  ensureBool(e: IrExpr, node: ts.Expression): IrExpr {
    return ensureBool(this, e, node);
  },

  requireTruthyUnion(unionId: string, node: ts.Expression): void {
    return requireTruthyUnion(this, unionId, node);
  },

  eqComparableUnion(unionId: string): boolean {
    return eqComparableUnion(this, unionId);
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    lowerStmts: (typeof lwStatementsPart)["lowerStmts"];
    noteBlockedBindings: (typeof lwStatementsPart)["noteBlockedBindings"];
    isBlockedBinding: (typeof lwStatementsPart)["isBlockedBinding"];
    rejectUnresolved: (typeof lwStatementsPart)["rejectUnresolved"];
    rejectUnresolvedSymbol: (typeof lwStatementsPart)["rejectUnresolvedSymbol"];
    lowerScopedBlock: (typeof lwStatementsPart)["lowerScopedBlock"];
    inCtl: (typeof lwStatementsPart)["inCtl"];
    takeLabels: (typeof lwStatementsPart)["takeLabels"];
    rejectJumpCrossingFinally: (typeof lwStatementsPart)["rejectJumpCrossingFinally"];
    lowerStmt: (typeof lwStatementsPart)["lowerStmt"];
    lowerVarStatement: (typeof lwStatementsPart)["lowerVarStatement"];
    lowerDestructuringDecl: (typeof lwStatementsPart)["lowerDestructuringDecl"];
    lowerDestructuringAssignParts: (typeof lwStatementsPart)["lowerDestructuringAssignParts"];
    lowerBindingPattern: (typeof lwStatementsPart)["lowerBindingPattern"];
    checkBindingElement: (typeof lwStatementsPart)["checkBindingElement"];
    bindPatternTarget: (typeof lwStatementsPart)["bindPatternTarget"];
    lowerVarDeclList: (typeof lwStatementsPart)["lowerVarDeclList"];
    lowerVarDecl: (typeof lwStatementsPart)["lowerVarDecl"];
    lowerSwitch: (typeof lwStatementsPart)["lowerSwitch"];
    lowerTry: (typeof lwStatementsPart)["lowerTry"];
    lowerExprStatement: (typeof lwStatementsPart)["lowerExprStatement"];
    lowerForOf: (typeof lwStatementsPart)["lowerForOf"];
    lowerForStatement: (typeof lwStatementsPart)["lowerForStatement"];
    lowerCondition: (typeof lwStatementsPart)["lowerCondition"];
    ensureBool: (typeof lwStatementsPart)["ensureBool"];
    requireTruthyUnion: (typeof lwStatementsPart)["requireTruthyUnion"];
    eqComparableUnion: (typeof lwStatementsPart)["eqComparableUnion"];
  }
}
