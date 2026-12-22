/* Lowerer part: type queries: typeOf and mapTypeAt (a node's IR type), the program's
 * built class names, mixed JS unions, boundary safety, logical-left and
 * chain positions, island expressions, and dynamic assignment targets.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import * as ts from "../../ts7/adapter.js";
import { isDtsMirrorPath, npmStaticPackageOfPath } from "../../npm-static.js";
import { thisAsTypeOf } from "../this-uses.js";
import { builtinBoxPosition } from "../objmodel/builtin-box.js";
import { es5TypeOf } from "../objmodel/es5-types.js";
import { memberClassType } from "../narrowing-checked.js";
import {
  type IrType,
  canCrossIslandBoundary,
  canExitIslandToType,
  isCheckableType,
  isJsonSafeType,
  isUndefinedArmedUnion,
  typeEquals,
} from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { formatIrType } from "../../types/format.js";
import { evolvedArrayRead } from "../stmts/evolving-array.js";
import { mapType, MAP_TYPE_STEP_BUDGET, MapTypeBudgetError } from "../../types/map-type.js";
import type { TypeMapperCtx } from "../../types/mapper-ctx.js";
import { bigWidenTypeOf } from "../big-widen.js";
import { dynArmTypeOf } from "../dyn-arm-rooted.js";
import { isIslandExpr } from "../island/detect.js";
import { mappingSiteName } from "../lower-errors.js";
import { neverDeclaredRead, jsMixedObjectUnion } from "../binding-types.js";
import { primProtoRead } from "../objmodel/statics.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwTypeQueriesPart = {
  typeOf(node: ts.Node): ts.Type {
    if (this.thisAs !== null) {
      const t = thisAsTypeOf(this.thisAs, node);
      if (t !== null) return t;
    }
    if (ts.isIdentifier(node)) {
      const evolved = evolvedArrayRead(this, node);
      if (evolved !== null) return evolved;
    }
    // The checked residual (unit N2, narrowing-checked.ts): a member use of
    // a checked class narrowing is the class the member needs.
    if (this.narrowingAssert !== null) {
      const need = memberClassType(this, this.narrowingAssert, node);
      if (need !== null) return need;
    }
    // Units U3 + U4: Error / Object / globalThis taken as values are
    // dynamic values.
    if (ts.isIdentifier(node) && (node.text === "Error" || node.text === "Object" || node.text === "globalThis" || node.text === "global" || this.stdlibGlobalAliases.size > 0) && builtinBoxPosition(this, node) !== null) {
      return this.checker.getAnyType();
    }
    // Symbol keys (objmodel/statics.ts): `Object.getOwnPropertySymbols(o)`
    // answers a dynamic array of symbols (dyn.ownSymbols) — its reads take
    // the dynamic paths, whatever `symbol[]` the checker spelled.
    if (this.sharedDynamic && !this.engine) {
      // S128 (zod's `export declare const NEVER: never`): a read of a binding
      // the declarations type `never` is the implementation's dynamic value.
      if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
        const t0 = this.checker.getTypeAtLocation(node);
        if ((t0.flags & ts.TypeFlags.Never) !== 0 && neverDeclaredRead(this, node, t0)) return this.checker.getAnyType();
      }
      const ownSymbolsCall = (n: ts.Node | undefined): boolean =>
        n !== undefined && ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === "getOwnPropertySymbols" && ts.isIdentifier(n.expression.expression) &&
        this.isStdlibGlobal(n.expression.expression, "Object");
      if (ownSymbolsCall(node)) return this.checker.getAnyType();
      // ... and a binding it initializes (`const syms = Object.getOwnPropertySymbols(o)`)
      if (ts.isIdentifier(node) && node.text !== "Object" && this.fileMentionsOwnSymbols(node.getSourceFile())) {
        const s = this.checker.getSymbolAtLocation(node);
        const d = s !== undefined ? this.checker.valueDeclarationOf(s) : undefined;
        if (d !== undefined && ts.isVariableDeclaration(d) && ownSymbolsCall(d.initializer)) return this.checker.getAnyType();
      }
      // GH #238: `Error.prototype` is the Error kind's prototype object, a
      // dynamic value (not an Error, whatever the lib's `prototype: Error`
      // says) — and so is a binding it initializes.
      // (review: the literal-key bracket spelling `Error["prototype"]` too)
      const errProtoRead = (n: ts.Node | undefined): boolean =>
        n !== undefined &&
        ((ts.isPropertyAccessExpression(n) && n.name.text === "prototype") ||
          (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && n.argumentExpression.text === "prototype")) &&
        ts.isIdentifier(n.expression) && this.isStdlibGlobal(n.expression, n.expression.text) &&
        // GH #647: String.prototype and its siblings as values (a member
        // read off one keeps its own lowering)
        (n.expression.text === "Error" || primProtoRead(n) !== null);
      if (errProtoRead(node)) return this.checker.getAnyType();
      if (ts.isIdentifier(node) && this.fileMentionsErrProto(node.getSourceFile())) {
        const s = this.checker.getSymbolAtLocation(node);
        const d = s !== undefined ? this.checker.valueDeclarationOf(s) : undefined;
        if (d !== undefined && ts.isVariableDeclaration(d) && errProtoRead(d.initializer)) return this.checker.getAnyType();
      }
    }
    if (this.es5 !== null) {
      const t = es5TypeOf(this, this.es5, node);
      if (t !== null) return t;
    }
    if (this.dynJsonImportSyms.size > 0 && this.dynJsonRooted(node)) return this.checker.getAnyType();
    // Unit U2a (dyn-arm.ts): an expression rooted at a dynamic-arm value
    // is that dynamic value, whatever type the checker spelled — `any`.
    if (this.dynArmActive) {
      const arm = dynArmTypeOf(this, node);
      if (arm !== null) return arm;
    }
    // Inside an optional-chain body the guarded receiver is typed by its
    // NON-NULLISH type (the chain's tag test proved it), so every
    // receiver-kind check downstream sees the narrowed arm.
    const narrowed = this.chainNarrowedType.get(node);
    if (narrowed) return narrowed;
    // Board #205: `Object.assign(target, ...)` RETURNS its target, but
    // its declared type is `T & U`, which tsc collapses to the sources'
    // type when T is `unknown` (JSON.parse's type in a JavaScript file) —
    // mapping that would project the target into a fresh source-shaped
    // record. A call over an any/unknown target, and a const binding it
    // initializes, answer the target's own type instead.
    const assignTarget = this.dynAssignTargetOf(node);
    if (assignTarget !== null) return assignTarget === "any" ? this.checker.getAnyType() : this.typeOf(assignTarget);
    const t = this.checker.getTypeAtLocation(node);
    // ALIASED-TYPEOF narrowing: inside a branch a `type === 'string'`
    // test proves (type = typeof val, both never reassigned), references
    // to the tested operand answer the proven arm — the var/let alias
    // form the checker only narrows for consts. Checked before the
    // implicit-param hook: a branch narrow is strictly more specific
    // than a call-site binding.
    if (this.aliasNarrowTypes.size > 0 && ts.isIdentifier(node)) {
      const sym = this.checker.getSymbolAtLocation(node);
      const arm = sym !== undefined ? this.aliasNarrowTypes.get(sym) : undefined;
      if (arm !== undefined) return arm;
    }
    // IMPLICIT-ANY instance bodies: an identifier reference to a BOUND
    // param answers the call site's concrete type wherever the checker
    // still says `any` (there is no `T` for mapType to substitute — the
    // binding rides here instead). Where tsc's own flow analysis DID
    // narrow the `any` (typeof/instanceof guards), a narrow CONSISTENT
    // with the binding wins — it IS the binding, an arm of it, or a
    // subclass; a CONTRADICTING narrow is the statically-dead branch of a
    // typeof dispatch this instantiation cannot take, and answering the
    // bound type there keeps dead branches on honest fences instead of
    // lowering the live value under a lying type.
    if (this.implicitParamTypes !== null && ts.isIdentifier(node)) {
      const sym = this.checker.getSymbolAtLocation(node);
      const bound = sym !== undefined ? this.implicitParamTypes.get(sym) : undefined;
      if (bound !== undefined && bound !== t) {
        if (t.flags & ts.TypeFlags.Any) return bound;
        // GH #109: a record-typed parameter bound to the caller's class
        // or wider record type IS that object in this instance.
        if (this.widthBoundParams.has(sym!)) return bound;
        const narrowedIr = this.mapTypeOf(t);
        const boundIr = this.mapTypeOf(bound);
        if (narrowedIr === null || boundIr === null) return bound;
        if (typeEquals(narrowedIr, boundIr)) return t;
        // A union binding narrowed to one of its arms (typeof/equality
        // guards over string|number bindings) — the narrow is truth.
        if (boundIr.kind === "union") {
          const arms = this.unions.get(boundIr.unionId)?.arms ?? [];
          const nArms =
            narrowedIr.kind === "union" ? (this.unions.get(narrowedIr.unionId)?.arms ?? [narrowedIr]) : [narrowedIr];
          if (nArms.every((n) => arms.some((a) => typeEquals(a, n)))) return t;
          return bound;
        }
        // An instanceof narrow to a SUBCLASS of the bound class — truth.
        if (
          boundIr.kind === "object" && narrowedIr.kind === "object" &&
          this.isSubclassOf(narrowedIr.className, boundIr.className)
        ) {
          return t;
        }
        return bound;
      }
    }
    if (this.bigWiden) {
      const wide = bigWidenTypeOf(this, node, t);
      if (wide !== null) return wide;
    }
    // S014's U1b amendment (the JSDoc-union rule): in a JavaScript source,
    // a value whose type maps to a union mixing a program-class or Promise
    // arm with other arms is the checked-dynamic value — `any` to every
    // lowering keyed on the checker type, as a dynamic-arm value is.
    if (this.sharedDynamic && !this.engine && isJsSourceFile(node.getSourceFile())) {
      if (this.isJsMixedUnionType(t, node)) return this.checker.getAnyType();
      // A reference to a binding — or a property read of a field — whose
      // DECLARED type is such a union holds the checked-dynamic value, so a
      // flow narrowing (`promise?.then && promise.then(...)`, `h.p =
      // Promise.resolve(9); h.p.then(...)` narrow to Promise) does not
      // re-type it.
      if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
        const sym = this.checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
        if (sym !== undefined) {
          let declared: ts.Type | undefined;
          try {
            declared = this.checker.getTypeOfSymbol(sym);
          } catch {
            declared = undefined;
          }
          if (declared !== undefined && declared !== t && this.isJsMixedUnionType(declared, node)) return this.checker.getAnyType();
        }
      }
      // A member read or call off a receiver the rule made dynamic (where
      // the checker typed it otherwise) reads the dynamic value too:
      // `h.p.then(f).finally(g)` — the checker types `h.p.then(f)` as a
      // Promise, but its receiver is the dynamic `h.p`.
      const recv = ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
        ? node.expression
        : ts.isCallExpression(node) && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression))
          ? node.expression.expression
          : null;
      if (recv !== null && (t.flags & ts.TypeFlags.Any) === 0) {
        let dynRecv = this.ruleDynRecv.get(recv);
        if (dynRecv === undefined) {
          const recvChecker = this.checker.getTypeAtLocation(recv);
          dynRecv = (recvChecker.flags & ts.TypeFlags.Any) === 0 && (this.typeOf(recv).flags & ts.TypeFlags.Any) !== 0;
          this.ruleDynRecv.set(recv, dynRecv);
        }
        if (dynRecv) return this.checker.getAnyType();
      }
    }
    return t;
  },

  /** SEMANTICS.md S133 (l): the names of the package classes the program's
   * own sources (outside node_modules) construct (`new C`), extend or
   * implement — those keep their S115 views. By name, because the
   * declarations' redirect answers a package class's implementation for its
   * symbol (a same-named class of another package keeps its view too: the
   * conservative side). One walk, memoized. */
  programBuiltClassNames(): ReadonlySet<string> {
    if (this.programBuiltClassSet !== null) return this.programBuiltClassSet;
    const out = new Set<string>();
    this.programBuiltClassSet = out;
    const checker = this.checker;
    const note = (e: ts.Expression): void => {
      let x = e;
      while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x)) x = x.expression;
      const id = ts.isPropertyAccessExpression(x) ? x.name : x;
      if (!ts.isIdentifier(id)) return;
      let sym: ts.Symbol | undefined;
      try {
        sym = checker.getSymbolAtLocation(id);
        if (sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0) sym = checker.getAliasedSymbol(sym);
      } catch {
        sym = undefined;
      }
      if (sym === undefined) return;
      const decls = [...checker.rawDeclarationsOf(sym), ...checker.declarationsOf(sym)];
      if (decls.some((d) => d.getSourceFile().fileName.includes("/node_modules/") || isDtsMirrorPath(d.getSourceFile().fileName))) {
        out.add(sym.name);
        for (const d of decls) {
          const n = (d as { name?: ts.Node }).name;
          if (n !== undefined && ts.isIdentifier(n)) out.add(n.text);
        }
      }
    };
    const visit = (n: ts.Node): void => {
      if (ts.isNewExpression(n)) note(n.expression);
      else if (ts.isHeritageClause(n)) for (const t of n.types) note(t.expression);
      ts.forEachChild(n, visit);
    };
    const files = this.moduleOrder.length > 0 ? this.moduleOrder : [this.entry];
    for (const sf of files) {
      // (A compiled package's own JavaScript constructs its classes: that is
      // the implementation, not the program.)
      if (!sf.isDeclarationFile && !sf.fileName.includes("/node_modules/") && npmStaticPackageOfPath(sf.fileName) === null) visit(sf);
    }
    return out;
  },

  /** Does the checker type map to a JSDoc-rule union (S014's U1b amendment)? */
  isJsMixedUnionType(t: ts.Type, node: ts.Node): boolean {
    // Unions and arrays only: a FUNCTION type answering `any` would turn a
    // method reference (`p.name(...)`'s callee) into a bound-method value;
    // function-typed bindings take the rule at their storage instead.
    if ((t.flags & ts.TypeFlags.Union) === 0 && !this.checker.isArrayType(t)) return false;
    let mixed = this.jsMixedUnionTypes.get(t);
    if (mixed === undefined) {
      let m: IrType | null = null;
      try {
        m = this.mapTypeOf(t);
      } catch {
        m = null;
      }
      mixed = jsMixedObjectUnion(this, node, m);
      this.jsMixedUnionTypes.set(t, mixed);
    }
    return mixed;
  },

  /** mapType with this Lowerer's registries and (while a generic instance
   * body lowers) type-parameter bindings threaded through. */
  mapTypeOf(t: ts.Type): IrType | null {
    return this.mapTypeAt(t, null);
  },

  /** mapType, with a mapping that exceeds MAP_TYPE_STEP_BUDGET (rea step
   * 11: a large recursive type graph re-expanding per path) refused by
   * name: at `site` when the caller has the node it maps for (irTypeOf),
   * else at the declaration of the type itself (a bare-type request — its
   * caller's node is not known here, and naming an unrelated binding
   * would mislead). */
  mapTypeAt(this: Lowerer, t: ts.Type, site: ts.Node | null, ctx: TypeMapperCtx = this.typeCtx): IrType | null {
    try {
      return mapType(t, ctx);
    } catch (e) {
      if (!(e instanceof MapTypeBudgetError)) throw e;
      let at: ts.Node | null = site;
      let where: string;
      if (site !== null) {
        where = mappingSiteName(site);
      } else {
        const sym = t.getSymbol();
        const decl = sym === undefined ? undefined : this.checker.declarationsOf(sym)[0];
        at = decl ?? null;
        where = `the type ${sym === undefined || sym.name.startsWith("__") ? this.checker.typeToString(t).slice(0, 80) : `'${sym.name}'`}`;
      }
      at ??= this.program.getSourceFiles().find((sf) => !sf.isDeclarationFile) ?? null;
      const feature =
        `a type whose static mapping expands past ${MAP_TYPE_STEP_BUDGET} steps (${where}: ${e.path}) — ` +
        `the mapping re-expands record types once per path through them (a large recursive type graph, such as an AST's node interfaces)`;
      if (at === null) throw new Error(`tsinter: unsupported: ${feature}`);
      this.unsupported("SC1090", at, feature);
    }
  },

  /** The one position where a contextual UNION must not be adopted over the
   * expression's own: the LEFT operand of `&&`, `||`, or `??`. Adopting a
   * contextual union is normally safe because tsc proved the value
   * assignable to the slot; that proof does not exist here, because tsc
   * builds a logical operator's result by DROPPING the left's falsy (or
   * nullish) arms. `const s: string | null = (c ? env : undefined) || null`
   * contextually types the ternary `string | null` while its value is
   * `string | undefined` — adopting that strands the very arm the operator
   * exists to answer, throwing where Node yields the default. Such operands
   * represent by their own union; the operator's own lowering re-tags on
   * the branch where the dropped arms are gone. Narrow by design: only the
   * union choice is unsound here. A contextual ARRAY still types the
   * element, and an unmappable own type still falls back to the context. */
  inLogicalLeftPosition(node: ts.Expression): boolean {
    let n: ts.Node = node;
    while (n.parent && ts.isParenthesizedExpression(n.parent)) n = n.parent;
    const p = n.parent;
    if (!p || !ts.isBinaryExpression(p) || p.left !== n) return false;
    const k = p.operatorToken.kind;
    return (
      k === ts.SyntaxKind.AmpersandAmpersandToken ||
      k === ts.SyntaxKind.BarBarToken ||
      k === ts.SyntaxKind.QuestionQuestionToken
    );
  },

  /** True when a ?. token blocks this lowering — i.e. it is NOT the one an
   * active optional-chain lowering is currently handling. Every receiver-
   * typed lowering that supports chained receivers guards with this
   * instead of a raw questionDotToken check. */
  chainBlocked(
    ...nodes: (ts.CallExpression | ts.PropertyAccessExpression | ts.ElementAccessExpression)[]
  ): boolean {
    return nodes.some((n) => n.questionDotToken !== undefined && !this.chainHandled.has(n));
  },

  /** formatIrType with this Lowerer's registries (records and unions expand
   * to their structure in diagnostics). */
  fmt(t: IrType): string {
    return formatIrType(t, this.shapes, this.unions);
  },

  /** isJsonSafeType with this Lowerer's registries: what JSON.stringify
   * accepts. */
  jsonSafe(t: IrType): boolean {
    return isJsonSafeType(
      t,
      (id) => this.shapes.get(id),
      (id) => this.unions.get(id),
    );
  },

  /** isCheckableType with this Lowerer's registries: what a checked cast of
   * a dynamic value can validate. */
  checkable(t: IrType): boolean {
    return isCheckableType(
      t,
      (id) => this.shapes.get(id),
      (id) => this.unions.get(id),
    );
  },

  /** True when a type is a BARE undefined-armed union — the one JSON-unsafe
   * shape whose rejections deserve their own wording: Node's stringify of
   * bare undefined is not a string at all and JSON text never matches the
   * arm, so exactness is unreachable and the fixes (narrow first / null arm
   * / make it an optional record FIELD, where drop-and-absent semantics ARE
   * Node's) are specific. Record fields don't count: an undefined-armed
   * union in field position is JSON-safe (isJsonSafeType), so a record that
   * still fails the fence does so for some other reason. */
  bareUndefinedArmedUnion(t: IrType): boolean {
    return isUndefinedArmedUnion(t, (id) => this.unions.get(id));
  },

  /** canCrossIslandBoundary with this Lowerer's registries — THE test
   * behind every marshal/exit decision (the implicit coercions, jsvalIn,
   * the checked island-exit cast). Rejections that follow a false answer
   * speak through boundaryIntoIslandMsg / boundaryOutOfIslandMsg. */
  boundarySafe(t: IrType): boolean {
    return canCrossIslandBoundary(
      t,
      (id) => this.shapes.get(id),
      (id) => this.unions.get(id),
    );
  },

  /** canExitIslandToType with this Lowerer's registries — the EXIT
   * direction's slightly wider test (bare undefined-armed unions of
   * JSON-safe data arms exit; the engine's undefined takes the undefined
   * arm before the JSON round trip). */
  boundaryExitSafe(t: IrType): boolean {
    return canExitIslandToType(
      t,
      (id) => this.shapes.get(id),
      (id) => this.unions.get(id),
    );
  },

  isIslandExpr(node: ts.Expression): boolean {
    return isIslandExpr(this, node);
  },

  /** True when this node's CHECKER type is `any[]`/`unknown[]` — the type
   * tsc's Array.isArray predicate narrows readonly arrays to (its `arg is
   * any[]` quirk), and what a union collapses to when such an arm absorbs
   * its siblings. The VALUE behind it can still be a real static array
   * (maybeNarrow's isArray bridge extracts the union's array arm), so
   * receiver-typed dispatch falls back to the LOWERED type under this
   * test. */
  checkerAnyArray(node: ts.Expression): boolean {
    const t = this.typeOf(node);
    return (
      this.checker.isArrayType(t) &&
      ((this.checker.getTypeArguments(t as ts.TypeReference)[0]?.flags ?? 0) &
        (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0
    );
  },

  /** Board #205: the target argument of the `Object.assign(target, ...)`
   * call `node` is (or the const binding `node` names, or whose
   * declaration `node` is, is initialized by), when that target's type is
   * any or unknown; else null. Board #203: "any" for a call with a SPREAD
   * source whose checker type (the tuple overload's `T & U`) maps to
   * anything but a plain record — that call lowers to the dyn copy
   * (dyn.assignAll), and an own-property copy is never an instance of a
   * source's class. */
  dynAssignTargetOf(node: ts.Node): ts.Expression | "any" | null {
    let hit = this.dynAssignTargets.get(node);
    if (hit === undefined) {
      hit = this.computeDynAssignTarget(node);
      this.dynAssignTargets.set(node, hit);
    }
    return hit;
  },

  computeDynAssignTarget(node: ts.Node): ts.Expression | "any" | null {
    let call: ts.Node | undefined = node;
    if (ts.isIdentifier(node) || ts.isVariableDeclaration(node)) {
      const sym = ts.isVariableDeclaration(node) ? undefined : this.checker.getSymbolAtLocation(node);
      const decl = ts.isVariableDeclaration(node)
        ? node
        : sym !== undefined ? this.checker.valueDeclarationOf(sym) : undefined;
      if (
        decl === undefined || !ts.isVariableDeclaration(decl) || decl.type !== undefined ||
        !ts.isIdentifier(decl.name) ||
        !ts.isVariableDeclarationList(decl.parent) || (decl.parent.flags & ts.NodeFlags.Const) === 0
      ) {
        return null;
      }
      call = decl.initializer;
    }
    while (call !== undefined && ts.isParenthesizedExpression(call)) call = call.expression;
    if (
      call === undefined || !ts.isCallExpression(call) || call.arguments.length < 1 ||
      ts.isSpreadElement(call.arguments[0]!) ||
      !ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "assign" ||
      !this.isStdlibGlobal(call.expression.expression, "Object")
    ) {
      return null;
    }
    const target = call.arguments[0]!;
    const tt = this.checker.getTypeAtLocation(target);
    if ((tt.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return target;
    if (call.arguments.slice(1).some((a) => ts.isSpreadElement(a))) {
      const mapped = this.mapTypeOf(this.checker.getTypeAtLocation(call));
      if (mapped === null || (mapped.kind !== "record" && mapped.kind !== "dyn")) return "any";
    }
    return null;
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    typeOf: (typeof lwTypeQueriesPart)["typeOf"];
    programBuiltClassNames: (typeof lwTypeQueriesPart)["programBuiltClassNames"];
    isJsMixedUnionType: (typeof lwTypeQueriesPart)["isJsMixedUnionType"];
    mapTypeOf: (typeof lwTypeQueriesPart)["mapTypeOf"];
    mapTypeAt: (typeof lwTypeQueriesPart)["mapTypeAt"];
    inLogicalLeftPosition: (typeof lwTypeQueriesPart)["inLogicalLeftPosition"];
    chainBlocked: (typeof lwTypeQueriesPart)["chainBlocked"];
    fmt: (typeof lwTypeQueriesPart)["fmt"];
    jsonSafe: (typeof lwTypeQueriesPart)["jsonSafe"];
    checkable: (typeof lwTypeQueriesPart)["checkable"];
    bareUndefinedArmedUnion: (typeof lwTypeQueriesPart)["bareUndefinedArmedUnion"];
    boundarySafe: (typeof lwTypeQueriesPart)["boundarySafe"];
    boundaryExitSafe: (typeof lwTypeQueriesPart)["boundaryExitSafe"];
    isIslandExpr: (typeof lwTypeQueriesPart)["isIslandExpr"];
    checkerAnyArray: (typeof lwTypeQueriesPart)["checkerAnyArray"];
    dynAssignTargetOf: (typeof lwTypeQueriesPart)["dynAssignTargetOf"];
    computeDynAssignTarget: (typeof lwTypeQueriesPart)["computeDynAssignTarget"];
  }
}
