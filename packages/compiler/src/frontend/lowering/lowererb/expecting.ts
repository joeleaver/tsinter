/* Lowerer part: lowering against an expected type: coerceInto, proven unit arms,
 * lowerExprExpecting, index value slots, undefined arms, return values
 * and statements, adopted promises, unit comparisons, nullish coalescing
 * and optional chains.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import * as ts from "../../ts7/adapter.js";
import { entersAsClassView } from "../dyn-class-exit.js";
import {
  type IrExpr,
  type IrLocal,
  type IrStmt,
  type IrType,
  type SrcLoc,
  canConvertToDyn,
  DYN,
  isUnitType,
  JSVAL,
  typeEquals,
  VOID,
  typeKey,
} from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { isUnitSeq, sinkIntoUnitSeq, unitEffects, unitLitOf } from "../unit-values.js";
import { isUnitOnlyTsType, withUndefinedArm as withUndefinedArmCanonical } from "../../types/type-queries.js";
import {
  exitIsConsumedCopy,
  judgedExit,
  exitIsOwnView,
  isTemplateStrings,
  exitRefusal,
  unviewWhat,
} from "../island-views/exits.js";
import { exitIsFresh } from "../island-views/freshness.js";
import { viewOf } from "../island-views/view-of.js";
import { matchCrossing, mayHoldRow } from "../regex/match-crossing.js";
import { exitFromArm, noteDynArmExit } from "../dyn-arm-exits.js";
import { bindingNeverReassigned } from "../calls/nullish-bindings.js";
import { islandFuncValueFence } from "../island/marshal-in.js";
import { classUnionInto } from "../lower-class-unions.js";
import { captureValue } from "../exprs/assign-capture.js";
import { lowerDynObjectLiteral } from "../exprs/dyn-object-literal.js";
import { emptyLiteralAs } from "../exprs/empty-literal.js";
import { maybeNarrow } from "../exprs/narrowing.js";
import { slotOfAnswer } from "../exprs/phantom-read.js";
import { inSlot } from "../exprs/slot-map.js";
import { intoNullSlot } from "../exprs/non-null.js";
import { lowerUnitComparison } from "../exprs/comparisons.js";
import { lowerNullishCoalesce } from "../exprs/nullish.js";
import { lowerOptionalChain, finishOptionalChain } from "../exprs/optional-chain.js";
import { esFuncNameOf } from "../fn-names.js";
import { proveBufferCrossing } from "../buffer-proof.js";
import { delegateTo, refuseOtherThenable } from "../thenables/settle.js";
import { noteAdoptedVoid } from "../thenables/lost-void.js";
import { ownResult } from "../island-views/forwarded.js";
import { tupleArmsInto } from "../tuple-arms.js";
import { lowerEmptyListMap, returnedEmptyLists } from "../containers/empty-list-map.js";
import { keepDefault } from "../keep-default.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwExpectingPart = {
  coerceInto(this: Lowerer, node: ts.Node, expr: IrExpr, expected: IrType): IrExpr {
    this.closedSlotKeys.conversion(this, node, expr.type, expected, expr.loc);
    const kept = keepDefault(this, node, expr, expected);
    if (kept !== null) return kept;
    const asserted = intoNullSlot(this, expr, expected, (value) => this.coerceInto(node, value, expected));
    if (asserted !== null) return asserted;
    // A match result or matchAll's iterator shared with dynamic code
    // (GH #656, regex/match-crossing.ts): a printed one does not count.
    let e = (expected.kind === "jsval" || expected.kind === "dyn") && ts.isExpression(node)
      ? matchCrossing(this, node, expr, () => this.coerceToExpected(expr, expected))
      : this.coerceToExpected(expr, expected);
    const slot = e === expr && (expected.kind === "jsval" || expected.kind === "dyn") && expr.type.kind !== expected.kind ? slotOfAnswer(expr) : null;
    if (slot !== null) return this.coerceInto(node, slot, expected);
    // Unit H (SEMANTICS.md S115): an island value leaving into typed
    // storage is a COPY — allowed only when the value is FRESH (built right
    // here, held by nothing else); everything else refuses by name.
    // A template literal's strings array crossing into `any`: a FROZEN view.
    if (e !== expr && this.dynamic && e.kind === "jsMarshal" && expr.type.kind === "array" && isTemplateStrings(this, node)) {
      e = viewOf(this, expr, e.loc, true);
    }
    // The checked-dynamic box of a function: named like every boxed
    // closure; its composite parameters and result are S125 (c)'s to judge.
    if (e !== expr && e.kind === "jsMarshal" && e.value.kind === "dynFrom" && expr.type.kind === "func") {
      const fnName = esFuncNameOf(this, node);
      if (fnName !== null) e = { ...e, value: { ...e.value, fnName } };
    } else if (e !== expr && this.dynamic && e.kind === "jsMarshal" && expr.type.kind === "func") {
      if (this.sharedDynamic) {
        const fnName = esFuncNameOf(this, node);
        if (fnName !== null) e = { ...e, fnName };
      }
      this.lastHostShallow = false;
      if (this.checkHostFunctionCopies(node, expr.type)) this.checkedHostMarshals.add(e);
      if (this.lastHostShallow) this.shallowHostMarshals.add(e);
    }
    if (e !== expr && this.dynamic && e.kind === "jsExit" && expr.type.kind === "jsval" && this.copiesOnCrossing(e.type)) {
      if (ts.isExpression(node) && exitIsOwnView(this, node, e.type)) {
        e = { kind: "jsUnview", value: e.value, typeKey: typeKey(e.type), what: unviewWhat(this, e.type), type: e.type, loc: e.loc };
      } else if (ts.isExpression(node) && !(this.sharedDynamic && exitFromArm(this, node)) &&
          (exitIsFresh(this, node, e.type) || exitIsConsumedCopy(this, node, e.type))) e.fresh = true;
      // S115 (d)'s U1a amendment: a local, parameter, return, field or
      // element takes a judged copy (S125 (c) refuses the observable ones;
      // a copy it cannot follow is judged by its type).
      else if (this.sharedDynamic) e = noteDynArmExit(this, judgedExit(e.value, e.type, e.loc), node);
      else this.refuse115(node, exitRefusal(this, e.type));
    }
    // `unknown` crosses exactly like `any` (S115): a typed composite enters
    // as its VIEW (the checked-dynamic value wraps the island value), and
    // leaves only fresh, or unwrapped when it is its own view.
    if (e !== expr && this.dynamic && e.kind === "dynFrom" && this.copiesOnCrossing(expr.type)) {
      e = { kind: "dynFromJsval", value: this.jsvalLiftExpr(expr, expr.loc), type: DYN, loc: expr.loc };
    }
    if (e !== expr && this.dynamic && e.kind === "dynCheck" && expr.type.kind === "dyn" && this.copiesOnCrossing(e.type)) {
      e = this.dynExitGate(node, expr, e);
    }
    // An 'any' value PROVABLY null/undefined (the unit literal itself, or
    // a read of a binding nothing ever assigns a non-unit value) flowing
    // implicitly into a primitive slot: the validated exit refuses units
    // unconditionally, so every run would throw the boundary TypeError
    // where Node proceeds silently. A failure certain at compile time is
    // a fence, not a runtime surprise. Explicit casts keep their runtime
    // checked-cast semantics (the cast lowering builds its own jsExit
    // before this runs, so `e !== expr` skips them), and union/composite
    // targets keep the runtime exit (an undefined-armed union ACCEPTS the
    // engine's undefined; composite validation is dynCheck's business).
    if (
      e !== expr && e.kind === "jsExit" &&
      (e.type.kind === "f64" || e.type.kind === "string" || e.type.kind === "bool")
    ) {
      const unit = this.provenUnitAnyOf(node, e.value);
      if (unit !== null) {
        this.unsupported(
          "SC1090",
          node,
          `an 'any' value that is always ${unit} flowing into a '${this.fmt(expected)}' slot (nothing in the program gives this value another shape, and the island boundary's validated exit refuses ${unit} — every run would throw a TypeError where Node proceeds silently)`,
          `give the binding a value other than ${unit} before this use, or keep the slot's type 'any'`,
        );
      }
    }
    // A closure that just BOXED into dyn takes its best-effort JS name
    // from the source node (identifier reads, named function expressions,
    // NamedEvaluation through a variable initializer) — inspect prints
    // [Function: name] and call errors spell it, like Node.
    if (e.kind === "dynFrom" && e.value.type.kind === "func" && e.fnName === undefined) {
      const name = esFuncNameOf(this, node);
      if (name !== null) e = { ...e, fnName: name };
    }
    // What this crossing's own expression proves (buffer-proof.ts).
    e = proveBufferCrossing(this, node, e);
    // A union the plain re-tag declined (stranded NON-unit arms): when the
    // node's CHECKER type proves those arms away, they trap instead — the
    // sub-union narrowing bridge (narrowedRetagHelper).
    if (e.type.kind === "union" && expected.kind === "union" && !typeEquals(e.type, expected)) {
      const helper = this.narrowedRetagHelper(node, e.type.unionId, expected.unionId, e.loc);
      if (helper) {
        e = { kind: "call", callee: helper, args: [e], type: expected, loc: e.loc };
      }
    }
    // A JS FUNC value outside the island marshal set flowing into a
    // jsval slot (`withPlugins(getSupportInfoWithoutPlugins, 0)` — a
    // wrapper built at module init around a function the run may never
    // call): the crossing defers to a call-time fence closure instead of
    // stopping the statement — jsvalIn's deferral, the implicit-coercion
    // spelling.
    if (expected.kind === "jsval" && e.type.kind === "func" && !typeEquals(e.type, expected)) {
      const diagsBefore = this.diags.length;
      try {
        this.requireExactShape(node, e.type, expected);
      } catch (err) {
        const fence = islandFuncValueFence(this, err, diagsBefore, node);
        if (fence) return fence;
        throw err;
      }
      return e;
    }
    // GH #171: what is left to refuse may be a class union.
    e = classUnionInto(this, node, e, expected) ?? e;
    // #1313: an empty literal is built as its slot's type.
    if (!typeEquals(e.type, expected)) e = emptyLiteralAs(this, node, e, expected) ?? e;
    this.requireExactShape(node, e.type, expected);
    return e;
  },

  /** The unit an 'any' expression PROVABLY holds on every run, or null
   * when no proof exists. Two spellings prove: the lowered value IS the
   * engine unit literal (`null as any`, an any-contextual `undefined`),
   * or the node is an identifier whose every declaration is a plain,
   * non-ambient `var`/`let`/`const` declarator under a variable STATEMENT
   * (catch bindings, for-of/for-in cursors, parameters, and imports all
   * fail this shape test — each receives values from elsewhere), each
   * initializer absent or unit-typed by the checker (a unit TYPE has
   * exactly one value, so syntax doesn't matter), and nothing in the
   * declaring file ever assigns it — bindingNeverReassigned, the same
   * file-scan proof the generic-binding machinery leans on (ESM import
   * bindings are read-only, so cross-file writes don't exist). A hoisted
   * `var` read before its unit-initialized statement holds undefined —
   * also a unit — so the mixed case reports both names. */
  provenUnitAnyOf(node: ts.Node, value: IrExpr): string | null {
    if (value.kind === "jsOp" && value.args.length === 0) {
      if (value.op === "undefLit") return "undefined";
      if (value.op === "nullLit") return "null";
    }
    let n: ts.Node = node;
    while (ts.isParenthesizedExpression(n)) n = n.expression;
    if (!ts.isIdentifier(n)) return null;
    const sym = this.resolveValueSymbol(n);
    if (!sym) return null;
    const decls = this.checker.declarationsOf(sym);
    if (decls.length === 0) return null;
    const units = new Set<string>();
    let allConst = true;
    let firstDecl: ts.VariableDeclaration | null = null;
    for (const d of decls) {
      if (
        !ts.isVariableDeclaration(d) ||
        !ts.isIdentifier(d.name) ||
        !ts.isVariableDeclarationList(d.parent) ||
        !ts.isVariableStatement(d.parent.parent) ||
        d.getSourceFile().isDeclarationFile ||
        (ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Ambient) !== 0
      ) {
        return null;
      }
      firstDecl ??= d;
      if ((ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) === 0) allConst = false;
      if (d.initializer === undefined) {
        units.add("undefined");
      } else {
        const t = this.typeOf(d.initializer);
        if (!isUnitOnlyTsType(t)) return null;
        for (const p of t.isUnionType() ? t.getTypes() : [t]) {
          units.add((p.flags & ts.TypeFlags.Null) !== 0 ? "null" : "undefined");
        }
      }
      // A hoisted `var` with a unit initializer still reads `undefined`
      // between module/function entry and its statement.
      if ((ts.getCombinedNodeFlags(d) & (ts.NodeFlags.Const | ts.NodeFlags.Let)) === 0) {
        units.add("undefined");
      }
    }
    if (!allConst && !bindingNeverReassigned(this, sym, firstDecl!)) return null;
    return [...units].sort().join(" or ");
  },

  /** Lowers an expression that flows into a slot of a known expected type,
   * then applies the coercion path (coerceInto). An EMPTY array literal
   * takes the slot's array type directly — the caller-supplied `expected`
   * lowerArrayLiteral documents, for the positions where tsc's contextual
   * API answers nothing (binding-element defaults: `{ json = [] }`) and
   * the literal's own never[] would build the f64 representation. */
  lowerExprExpecting(node: ts.Expression, expected: IrType | undefined): IrExpr {
    // A member assignment's value in value position (exprs/assign-capture.ts
    // lowerMemberAssignValue): this lowering's value lands in a temp.
    const captured = captureValue(this, node, () => this.lowerExprExpecting(node, expected));
    if (captured !== undefined) return captured;
    if (expected?.kind === "array") {
      let x: ts.Expression = node;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      if (ts.isArrayLiteralExpression(x) && x.elements.length === 0) {
        return this.coerceInto(node, this.lowerArrayLiteral(x, expected), expected);
      }
      const lists = lowerEmptyListMap(this, x, expected);
      if (lists !== null) return this.coerceInto(node, lists, expected);
      const shared = tupleArmsInto(this, x, expected);
      if (shared !== null) return this.coerceInto(node, shared, expected);
    }
    // An OBJECT LITERAL against a checked-dynamic slot in a JS file (the
    // getSupportInfo options argument — a dyn-ABI param): the value's
    // world IS the checked-dynamic tree — build the dyn literal directly, before the
    // island gate could claim the checker's `any` context (an island
    // build could never land in the slot: no engine→dyn crossing).
    if (expected?.kind === "dyn") {
      let x: ts.Expression = node;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      if (ts.isObjectLiteralExpression(x) && isJsSourceFile(x.getSourceFile())) {
        return lowerDynObjectLiteral(this, x);
      }
    }
    // One world in JS sources (U1b): an island slot (an implicit-any JS
    // parameter) IS the checked-dynamic value — the literal builds as the
    // JS lane's dyn literal and crosses by the free retype, so its members
    // keep the dyn tree's crossing rules (a promise member is a boxed
    // value, as on main) instead of a typed record's exact-shape check.
    if (expected?.kind === "jsval" && this.sharedDynamic) {
      let x: ts.Expression = node;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      if (ts.isObjectLiteralExpression(x) && isJsSourceFile(x.getSourceFile()) &&
          x.properties.every((p) => (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name)) || ts.isShorthandPropertyAssignment(p))) {
        const lit = lowerDynObjectLiteral(this, x);
        return lit.type.kind === "dyn" ? { kind: "jsMarshal", value: lit, type: JSVAL, loc: lit.loc } : this.coerceInto(node, lit, expected);
      }
    }
    // An ARRAY LITERAL against a UNION slot whose own type has no static
    // home (the JS dyn fallback — the checker gave no usable context):
    // when the union has exactly ONE array-family arm — an array, or an
    // arity-matching tuple (the option-table `default: [{ value: [] }]`
    // shape) — build AS that arm and wrap; the IR-directed twin of
    // lowerArrayLiteral's contextual-union rule.
    if (expected?.kind === "union") {
      let x: ts.Expression = node;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      if (ts.isArrayLiteralExpression(x)) {
        const own = this.mapTypeOf(this.checker.getContextualType(x) ?? this.typeOf(x));
        // Elements beyond bare null/undefined literals can never live in
        // a unit-only-element array — a checker type that degraded to one
        // (`[]`-flavored inference over a populated literal) carries no
        // element information.
        const nonUnitElems = x.elements.some(
          (el) =>
            !ts.isOmittedExpression(el) &&
            el.kind !== ts.SyntaxKind.NullKeyword &&
            !(ts.isIdentifier(el) && el.text === "undefined"),
        );
        if (
          own === null || own.kind === "dyn" || own.kind === "jsval" ||
          (own.kind === "array" && nonUnitElems && this.unitOnlyElem(own.elem)) ||
          this.widthLiftPlan(own, expected) === null
        ) {
          const def = this.unions.get(expected.unionId);
          const arms = (def?.arms ?? []).filter(
            (a) =>
              (a.kind === "array" && !(nonUnitElems && this.unitOnlyElem(a.elem))) ||
              (a.kind === "record" &&
                !!this.shapes.get(a.shapeId)?.tuple &&
                this.shapes.get(a.shapeId)!.fields.length === x.elements.length &&
                !x.elements.some(ts.isSpreadElement)),
          );
          if (arms.length === 1) {
            const arm = arms[0]!;
            const built = this.lowerArrayLiteral(x, arm as IrType & { kind: "array" } | (IrType & { kind: "record" }));
            return this.coerceInto(node, built, expected);
          }
        }
      }
    }
    const e0 = inSlot(this, node, expected, () => this.lowerExpr(node));
    // S125 A4 extension: a const-bound function literal crossing into a
    // dynamic slot crosses as its own closure (its dynamic-arm parameters).
    const e = (expected?.kind === "dyn" || expected?.kind === "jsval") ? (this.constLambdaClosure(e0, node) ?? e0) : e0;
    return expected ? this.coerceInto(node, e, expected) : e;
  },

  /** A value flowing into an index-signature VALUE slot (an overflow
   * literal entry, a dynamic-keyed record write). dyn slots (`unknown`
   * signatures — ModelPricing's) take a dyn conversion: dyn values pass
   * through, JSON-safe static values convert with dynFrom (a deep copy —
   * the jsMarshal aliasing stance), anything else the one-world island
   * admits enters through jsvalIn, and the rest keeps the dyn-boundary
   * fence. Typed slots ride the ordinary coercion path (union slots wrap
   * arm values, exactness enforced). */
  intoIndexValueSlot(this: Lowerer, value: IrExpr, indexValue: IrType, node: ts.Node): IrExpr {
    if (indexValue.kind !== "dyn") return this.coerceInto(node, value, indexValue);
    if (value.type.kind === "dyn") return value;
    // `undefined`/`null` literals store the dyn unit values (JS keeps the
    // key; JSON.stringify drops an undefined-valued one, like Node); one
    // reached through a comma expression (`(f(), undefined)`, GH #163)
    // stores it after the sequence's statements.
    if (value.kind === "unitLit") {
      return { kind: "dynFrom", value, type: DYN, loc: value.loc };
    }
    if (isUnitSeq(value) && unitLitOf(value) !== null) {
      return sinkIntoUnitSeq(value, (unit) => ({ kind: "dynFrom", value: unit, type: DYN, loc: unit.loc }));
    }
    // An ISLAND ('any') value: the by-reference jsval→dyn wrap — the same
    // edge coerceToExpected converts (dyn slots accept engine values).
    if (value.type.kind === "jsval") {
      return { kind: "dynFromJsval", value, type: DYN, loc: value.loc };
    }
    // GH #656: in matchRows mode a value that may hold a match row (with
    // its named members) or a drain (the iterator) enters as its view
    // (regex/match-crossing.ts); the copy has no named members.
    if (this.matchRows && this.sharedDynamic && this.copiesOnCrossing(value.type) && mayHoldRow(this, value.type, new Set())) {
      return { kind: "dynFromJsval", value: this.jsvalLiftExpr(value, value.loc), type: DYN, loc: value.loc };
    }
    if (this.dynConvertible(value.type)) return { kind: "dynFrom", value, type: DYN, loc: value.loc };
    // One world: a class instance (or a union carrying some) enters as its
    // live view, identity kept — SEMANTICS.md S115's class amendment,
    // which names this store — as in every other `unknown` slot.
    if (!entersAsClassView(this, value.type)) {
      this.unsupported("SC1100", node, `storing '${this.fmt(value.type)}' values under an 'unknown'-valued index signature (only numbers, strings, booleans, JSON-safe records/arrays/unions and class instances convert)`);
    }
    return { kind: "dynFromJsval", value: this.coerceToExpected(value, JSVAL), type: DYN, loc: value.loc };
  },

  /** IR-level `t | undefined` through the shared canonicalizer — the
   * declared result type of an index-signature read under
   * noUncheckedIndexedAccess. Null when the type cannot take the arm. */
  withUndefinedArmOf(t: IrType): IrType | null {
    return withUndefinedArmCanonical(t, this.unions);
  },

  /** True when a static type converts to a dyn value (the dynFrom
   * walker's domain): JSON-safe, bytes<u8> (Uint8Array/Buffer — the checked-dynamic tree's
   * bytes kind, payload copied; stdin chunks into unknown-typed helpers),
   * an undefined-armed union whose other arms are JSON-safe — the
   * undefined arm becomes the undefined dyn singleton — or a BOXABLE
   * function type (the checked-dynamic function boundary: the closure
   * crosses as the checked-dynamic tree's callable kind, identity preserved). */
  dynConvertible(t: IrType): boolean {
    return canConvertToDyn(t, (id) => this.shapes.get(id), (id) => this.unions.get(id), this.sharedDynamic);
  },

  /** The value of a `return` statement. In an async function `return p`
   * where p is a promise flattens (JS: the returned promise's settlement
   * becomes the async function's result) — it is ADOPTED (adoptPromise:
   * the thenable job's hop, then an await that parks the fiber and
   * re-throws rejections, which IS the flattening). Everything else flows into the
   * function's return slot through the usual coercion path. */
  /** The value of `return <expr>` against the context's declared return —
   * or NULL for a bare return: `return undefined`/`return null` in a
   * void-returning function (`{ bar() { return undefined } }`, inferred
   * `() => null` shapes whose return maps to void) hands the caller JS's
   * undefined, which the void slot drops. Units are pure literals, so
   * nothing evaluates; unit-typed non-literals keep the fences. */
  lowerReturnValue(node: ts.Expression): IrExpr | null {
    const expected = this.ctx.returnType;
    const e = ownResult(this, node, returnedEmptyLists(this, node, expected) ?? inSlot(this, node, expected, () => this.lowerExpr(node)), expected);
    if (expected.kind === "void" && e.kind === "unitLit") return null;
    const delegated = this.resolvedByThenable(node, e);
    if (delegated !== null) return delegated;
    if (this.ctx.isAsync && e.type.kind === "promise" && expected.kind !== "promise") {
      return this.coerceInto(node, this.adoptPromise(e), expected);
    }
    return this.coerceInto(node, e, expected);
  },

  /** `return e` in an async function whose `e` is a thenable: the function's
   * promise is resolved with it (thenables/settle.ts). Null for any other
   * value; an object with a `then` of no thenable slot is refused. */
  resolvedByThenable(node: ts.Expression, e: IrExpr): IrExpr | null {
    if (!this.ctx.isAsync) return null;
    const delegated = delegateTo(this, node, e);
    if (delegated === null && e.type.kind !== "promise") refuseOtherThenable(this, node, this.typeOf(node), e.type, "an async function returning");
    if (delegated === null) noteAdoptedVoid(this, node, this.typeOf(node), e, "an async function returning");
    return delegated;
  },

  /** A promise RESOLVING the current async function's own promise (board
   * #170): `return p`, an async concise body `async () => p`, a typed
   * `.then` handler's returned promise. ECMA-262's resolve function adopts
   * a thenable through NewPromiseResolveThenableJob — one job — whose
   * `p.then` then costs what an await costs, so adoption is a HOP and THEN
   * the await: `p` evaluates first, the hop yields one turn, and the
   * subscription to `p` lands inside that turn (Node's registration order
   * on `p`), its settlement resuming one job later. Plain `return await p`
   * stays a single await. An async GENERATOR's `return p` is the spec's
   * single Await (no resolve function is involved), so it keeps the
   * plain await. */
  adoptPromise(p: IrExpr, local?: IrLocal): IrExpr {
    if (p.type.kind !== "promise") throw new Error("adoptPromise of a non-promise");
    const loc = p.loc;
    const inner = p.type.inner;
    if (local === undefined && this.ctx.generator) return { kind: "awaitExpr", value: p, type: inner, loc };
    const tmp = local ?? this.declareHiddenLocal("%adopt", p.type);
    // `p` into the slot, then the hop — the `await <void>` lowering's own
    // seqExpr shape (operand statements, hop as the result), so every
    // lane's suspension handling already knows it — then the await.
    const hop: IrExpr = {
      kind: "seqExpr",
      stmts: [{ kind: "varDecl", localId: tmp.id, init: p, loc }],
      result: { kind: "libCall", fn: "async.hop", args: [], type: VOID, loc },
      type: VOID,
      loc,
    };
    return {
      kind: "seqExpr",
      stmts: [{ kind: "exprStmt", expr: hop, loc }],
      result: { kind: "awaitExpr", value: { kind: "varRef", localId: tmp.id, type: p.type, loc }, type: inner, loc },
      type: inner,
      loc,
    };
  },

  /** `return <expr>` lowered as a STATEMENT against the declared return.
   * Void-returning contexts get the JS drop: a contextually void-typed
   * function may return a value (`fv = function() { return 0; }` into a
   * `() => void` slot) — the expression evaluates for its effects, the
   * caller never sees a value, so the return goes out bare. Async
   * void-inner returns still resolve a returned promise first. */
  lowerReturnStmt(node: ts.Expression, loc: SrcLoc): IrStmt {
    const expected = this.ctx.returnType;
    if (expected.kind === "void") {
      let e = this.lowerExpr(node);
      const delegated = this.resolvedByThenable(node, e);
      if (delegated !== null) return { kind: "return", value: delegated, loc };
      if (this.ctx.isAsync && e.type.kind === "promise") e = this.adoptPromise(e);
      // A unit has no value to drop; one with effects (`return (f(),
      // undefined)`, GH #163) runs them first.
      if (isUnitType(e.type)) {
        const effects = unitEffects(e, loc);
        const bare: IrStmt = { kind: "return", value: null, loc };
        return effects.length === 0 ? bare : { kind: "block", body: [...effects, bare], loc };
      }
      if (e.type.kind === "void") return { kind: "return", value: e, loc };
      return {
        kind: "block",
        body: [
          { kind: "exprStmt", expr: e, gives: true, loc },
          { kind: "return", value: null, loc },
        ],
        loc,
      };
    }
    if (expected.kind === "dyn" && !this.ctx.isAsync && this.typeOf(node).flags & ts.TypeFlags.Void) {
      // `return log(x)` into a dyn slot (a `Generator<any, void>` body's
      // return channel is dyn, genChannels): the call runs for its
      // effects and the slot gets the undefined it answers.
      const e = this.lowerExpr(node);
      if (e.type.kind === "void") {
        return {
          kind: "block",
          body: [
            { kind: "exprStmt", expr: e, gives: true, loc },
            { kind: "return", value: dynUndefinedExpr(loc), loc },
          ],
          loc,
        };
      }
      return { kind: "return", value: this.coerceInto(node, e, expected), loc };
    }
    return { kind: "return", value: this.lowerReturnValue(node), loc };
  },

  maybeNarrow(expr: IrExpr, node: ts.Node): IrExpr {
    return maybeNarrow(this, expr, node);
  },

  lowerUnitComparison(left: IrExpr,
    right: IrExpr,
    negated: boolean,
    loc: SrcLoc,): IrExpr | null {
    return lowerUnitComparison(this, left, right, negated, loc);
  },

  lowerNullishCoalesce(expr: ts.BinaryExpression, loc: SrcLoc): IrExpr {
    return lowerNullishCoalesce(this, expr, loc);
  },

  lowerOptionalChain(expr: ts.CallExpression | ts.PropertyAccessExpression | ts.ElementAccessExpression,): IrExpr {
    return lowerOptionalChain(this, expr);
  },

  finishOptionalChain(expr: ts.Expression,
    id: string,
    receiver: IrExpr,
    body: IrExpr,
    loc: SrcLoc,): IrExpr {
    return finishOptionalChain(this, expr, id, receiver, body, loc);
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    coerceInto: (typeof lwExpectingPart)["coerceInto"];
    provenUnitAnyOf: (typeof lwExpectingPart)["provenUnitAnyOf"];
    lowerExprExpecting: (typeof lwExpectingPart)["lowerExprExpecting"];
    intoIndexValueSlot: (typeof lwExpectingPart)["intoIndexValueSlot"];
    withUndefinedArmOf: (typeof lwExpectingPart)["withUndefinedArmOf"];
    dynConvertible: (typeof lwExpectingPart)["dynConvertible"];
    lowerReturnValue: (typeof lwExpectingPart)["lowerReturnValue"];
    adoptPromise: (typeof lwExpectingPart)["adoptPromise"];
    resolvedByThenable: (typeof lwExpectingPart)["resolvedByThenable"];
    lowerReturnStmt: (typeof lwExpectingPart)["lowerReturnStmt"];
    maybeNarrow: (typeof lwExpectingPart)["maybeNarrow"];
    lowerUnitComparison: (typeof lwExpectingPart)["lowerUnitComparison"];
    lowerNullishCoalesce: (typeof lwExpectingPart)["lowerNullishCoalesce"];
    lowerOptionalChain: (typeof lwExpectingPart)["lowerOptionalChain"];
    finishOptionalChain: (typeof lwExpectingPart)["finishOptionalChain"];
  }
}
