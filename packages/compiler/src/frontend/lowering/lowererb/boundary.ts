/* Lowerer part: the island boundary: unmapped and jsval-nesting types, exact shapes,
 * hybrid call unwraps, arm tags, the one-world dynamic box and entry, and
 * the host-function copy checks (copies on crossing, fresh returns,
 * island array callbacks, provable Buffers).
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { noteOpening } from "../opened-types.js";
import * as ts from "../../ts7/adapter.js";
import { flushUnviewableClasses } from "../class-views.js";
import { recordShapeMismatchDiag, unionMismatchDiag } from "../../../diagnostics/registry/type-rules.js";
import {
  type IrExpr,
  type IrType,
  canMarshalTypedFuncIntoIsland,
  DYN,
  islandPromisePayloadTag,
  isUnitType,
  JSVAL,
  typeEquals,
  typeKey,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { containsRecord, containsUnion } from "../../types/type-queries.js";
import { armFailureNote } from "../arm-failures.js";
import { soleClassShapeCheck } from "../sole-class-diags.js";
import { noteIndexTargets } from "../index-targets.js";
import { fnReturnsFresh, fnReturnsFreshArray } from "../island-views/freshness.js";
import { isTypedComposite } from "../island-views/shared.js";
import { dynArmKey } from "../dyn-arm.js";
import { armRooted } from "../dyn-arm-rooted.js";
import { boundaryIntoIslandMsg, boundaryOutOfIslandMsg } from "../surfaces/island.js";
import { PoisonError } from "../lower-errors.js";
import { neverTaintedJsType, neverResidueTsBinding, jsMixedObjectUnion, dynFallbackType } from "../binding-types.js";
import { esFuncNameOf } from "../fn-names.js";
import { notItsFunction } from "../calls/not-its-function.js";
import { omittablePackedParam } from "../rest-pack-adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwBoundaryPart = {
  /** A JavaScript declaration's type the JS lane treats as UNMAPPED: no
   * mapping, or — on the one-world lanes without the engine (U1b) — one
   * that maps only because `any` maps now (the island type itself, or a
   * composite with an island piece). Those keep the JS lane's
   * checked-dynamic storage rules. */
  jsUnmapped(t: ts.Type): boolean {
    const m = this.mapTypeOf(t);
    if (!m) return true;
    // Under --dynamic an `any` mapped to the island before U1a too (the
    // engine's handle type): only what maps because `unknown`/`object` do
    // now is unmapped there.
    // (An `any[]` maps to the island through its `any` element, as before
    // U1a: only an `unknown`/`object` root, element or union arm counts.)
    if (this.engine) return m.kind === "jsval" && this.mentionsUnknownOrObject(t);
    return this.sharedDynamic && (m.kind === "jsval" || this.nestsJsval(m));
  },

  /** Does a checker type name `unknown` or the non-primitive `object` at
   * its root, as an array/tuple element or as a union arm? */
  mentionsUnknownOrObject(t: ts.Type, depth = 0): boolean {
    if (depth > 6) return false;
    if ((t.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) !== 0) return true;
    if ((t.flags & ts.TypeFlags.Any) !== 0) return false;
    if (t.isUnionType()) return t.getTypes().some((x) => this.mentionsUnknownOrObject(x, depth + 1));
    if (this.checker.isArrayType(t) || this.checker.isTupleType(t)) {
      return this.checker.getTypeArguments(t as ts.TypeReference).some((x) => this.mentionsUnknownOrObject(x, depth + 1));
    }
    return false;
  },

  /** Does a mapped type hold an island-typed piece below its root (a
   * record field, an index value, a union arm, a container element)?
   * Function signatures are not walked (their island params are the same
   * $dyn value the JS lane's dyn params were). */
  nestsJsval(t: IrType, seen: Set<string> = new Set<string>()): boolean {
    const k = typeKey(t);
    if (seen.has(k)) return false;
    seen.add(k);
    switch (t.kind) {
      case "jsval":
        return true;
      case "record": {
        const s = this.shapes.get(t.shapeId);
        return (s?.fields.some((f) => this.nestsJsval(f.type, seen)) ?? false) || (s?.indexValue !== undefined && this.nestsJsval(s.indexValue, seen));
      }
      case "union":
        return this.unions.get(t.unionId)?.arms.some((a) => this.nestsJsval(a, seen)) ?? false;
      case "map":
        return this.nestsJsval(t.key, seen) || this.nestsJsval(t.value, seen);
      case "set":
        return this.nestsJsval(t.elem, seen);
      default:
        return false;
    }
  },

  irTypeOf(this: Lowerer, node: ts.Node): IrType {
    const t = this.typeOf(node);
    if (neverResidueTsBinding(this, node, t)) return JSVAL;
    // A never-tainted JS type (neverTaintedJsType) maps — never rides as
    // f64 — but must not: pre-empt the mapping so the JS fallback below
    // answers instead.
    let mapped = neverTaintedJsType(this, node, t) ? null : this.mapTypeAt(t, node);
    // One world in JavaScript sources (U1b): a composite whose pieces map
    // only because `any` maps now (a JSDoc type with an island-typed
    // member) keeps the JS lane's checked-dynamic storage — the value is
    // the same object either way; the dynamic storage keeps every use on
    // the JS-exact dynamic arms instead of the static ones.
    if (mapped && mapped.kind !== "jsval" && this.sharedDynamic && !this.engine && isJsSourceFile(node.getSourceFile()) && this.nestsJsval(mapped)) {
      mapped = null;
    }
    // (DYN itself: the JS fallback below would keep an array's array-ness.)
    if (jsMixedObjectUnion(this, node, mapped)) return DYN;
    if (!mapped) {
      // The checked-dynamic declaration fallback (dynFallbackType): a
      // JAVASCRIPT binding of any inference residue, or a TypeScript
      // binding of genuine checker-`any`, becomes the checked-dynamic
      // kind instead of a compile fence — 'unknown' with the boundary
      // checks coerceToExpected already applies (dynFrom into the slot,
      // validated dynCheck out) and per-site fences for operations dyn
      // cannot carry. JS arrays keep their array-ness (any[]/never[]
      // evolving arrays become unknown[]), so length/push/index still
      // lower.
      const dyn = dynFallbackType(this, node, t);
      if (dyn) return dyn;
      this.badType(node, t);
    }
    return mapped;
  },

  /** Exact-shape enforcement (SC2002). Records are monomorphic structs, so
   * everywhere a value flows into a typed slot (call arg, initializer,
   * assignment, field, return) the shapes must MATCH — or width-coerce:
   * coerceToExpected already ran widthCoerce (the copy-reshape family),
   * so what reaches here is the RESIDUE its rules decline, and the
   * diagnostic names the first blocking rule (describeRecordWidthBlocker).
   * Non-record mismatches are not reachable through tsc-clean programs; the
   * validator ICEs on them as the usual backstop. */
  requireExactShape(this: Lowerer, node: ts.Node, actual: IrType, expected: IrType): void {
    if (typeEquals(actual, expected)) return;
    // (A class instance at a structure: a call that passes one may build in a
    // later round, GH #1137.)
    const structural = actual.kind === "object" && expected.kind === "record" && this.refusalLifts.takes("class instance as its structure");
    soleClassShapeCheck(this, node, actual, expected);
    noteIndexTargets(this, actual, expected);
    noteOpening(this, actual, expected, locOf(node));
    // dyn mismatches first. A dyn ('unknown') value flowing into a typed
    // slot needs a CHECKED cast — the hint points at `as <type>`; tsc
    // usually rejects this before we do, so the fence is mostly defensive.
    // The reverse — a TYPED value flowing into an 'unknown' slot
    // (`const u: unknown = 5`, an unknown-typed param/return) — IS tsc-clean
    // and rejected here: a typed value has no dynamic representation
    // (constructing a dyn from static values is deliberately out this
    // round; only JSON.parse results are dyn).
    if (actual.kind === "dyn") {
      this.unsupported(
        "SC1100",
        node,
        `passing 'unknown' values where '${this.fmt(expected)}' is expected`,
      );
    }
    if (expected.kind === "dyn") {
      // Function values BOX into dyn when their signature crosses
      // (canBoxFuncIntoDyn — coerceToExpected already converted those), so
      // reaching here with a func means a param/result type outside the
      // conversion domains, a generic signature's residue, or an overload
      // set — name the shape instead of the generic typed-to-unknown
      // wording.
      if (actual.kind === "func") {
        this.unsupported(
          "SC1101",
          node,
          `passing '${this.fmt(actual)}' function values into 'unknown' slots (a parameter or result type has no dynamic representation — only JSON-safe data, Uint8Array, undefined-armed unions of those, 'unknown', and functions over the same set cross)`,
        );
      }
      this.unsupported("SC1101", node);
    }
    // jsval mismatches surviving coerceToExpected involve a type with no
    // island representation (in) or no validated exit (out).
    if (actual.kind === "jsval") {
      this.unsupported("SC1090", node, boundaryOutOfIslandMsg(this.fmt(expected)));
    }
    if (expected.kind === "jsval") {
      flushUnviewableClasses(this, actual);
      this.unsupported("SC1090", node, boundaryIntoIslandMsg(this.fmt(actual)));
    }
    // A typed rest into a slot whose packed parameter a caller may omit
    // (GH #725): the pointed story before the union one.
    if (actual.kind === "func" && expected.kind === "func") {
      const omittable = omittablePackedParam(this, actual, expected);
      if (omittable !== null) {
        this.unsupported(
          "SC1090",
          node,
          `a '${this.fmt(actual)}' function in a '${this.fmt(expected)}' slot whose parameter ${omittable + 1} may be omitted (its rest array would gather that argument, and an omitted argument reaches the function as 'undefined', where Node's rest array leaves it out — declare the slot's parameter required, or call the function directly)`,
        );
      }
    }
    // Class-value mismatches: the pointed stories — a widening whose
    // constructor ABIs differ (construction through the slot would
    // dispatch a mismatched signature), or a structural flow between
    // unrelated classes (nominal identity is the IR's only class
    // subtyping, instances and values alike).
    if (actual.kind === "classval" && expected.kind === "classval") {
      const sub = this.classes.get(actual.className);
      const sup = this.classes.get(expected.className);
      if (sub && sup && this.isSubclassOf(actual.className, expected.className)) {
        this.unsupported(
          "SC1090",
          node,
          `class values whose constructor signatures differ ('${this.fmt(actual)}' into a '${this.fmt(expected)}' slot: construction through the slot completes against the base signature, which '${sub.def.jsName ?? actual.className}' does not share — declare matching constructor parameters)`,
        );
      }
      this.unsupported(
        "SC1090",
        node,
        `structurally-typed class-value flows ('${this.fmt(actual)}' into a '${this.fmt(expected)}' slot: only a class and its subclasses share a slot — extend the base class)`,
      );
    }
    // An overloaded function's closed slot reads like any function type of the
    // same signature.
    const other = notItsFunction(this, actual, expected);
    if (other !== null) this.unsupported("SC1090", node, other);
    // Union-involving mismatches first: a union flowing into a different
    // union's slot (even a superset) would need a runtime re-tag — its own
    // diagnostic, not the record one. Arm-into-union coercions were already
    // wrapped by coerceToExpected before this check runs.
    if (containsUnion(actual) || containsUnion(expected)) {
      this.pushDiag(unionMismatchDiag(this.fmt(expected), this.fmt(actual), locOf(node)));
      throw new PoisonError();
    }
    if (containsRecord(actual) || containsRecord(expected)) {
      // A record→record pair gets the pointed story: WHICH width rule
      // declined (a field that doesn't lift, a required field with no
      // source, an index signature that could hold the completed key).
      const detail =
        actual.kind === "record" && expected.kind === "record"
          ? (this.describeRecordWidthBlocker(actual.shapeId, expected.shapeId) ?? undefined)
          : structural
            ? armFailureNote(this, locOf(node)).trim() || undefined
            : undefined;
      this.pushDiag(recordShapeMismatchDiag(this.fmt(expected), this.fmt(actual), locOf(node), detail));
      throw new PoisonError();
    }
    // Everything else — a plain-kind mismatch like a string flowing into a
    // class-instance slot — is tsc-rejected in the lowering world and only
    // reaches here through preflight's project-world second chance (e.g. a
    // Promise reject called with a non-Error reason, clean under the lib's
    // `reason?: any`). The honest fence; silence would hand the emitter a
    // reinterpret and the validator an ICE.
    this.unsupported(
      "SC1090",
      node,
      `'${this.fmt(actual)}' values where '${this.fmt(expected)}' is expected`,
    );
  },

  /** Unwraps a HYBRID (function-with-properties) record to its callable:
   * a record whose shape carries the reserved `%call` func field reads
   * that field; anything else returns unchanged. The consumer half of
   * types.ts's chalk-shape mapping — call paths and func-slot coercions
   * share it. */
  hybridCallUnwrap(expr: IrExpr): IrExpr {
    if (expr.type.kind !== "record") return expr;
    const shape = this.shapes.get(expr.type.shapeId);
    const call = shape?.fields.find((f) => f.name === "%call" && f.internal === true);
    if (!call || call.type.kind !== "func") return expr;
    return { kind: "recordGet", obj: expr, shapeId: expr.type.shapeId, field: "%call", type: call.type, loc: expr.loc };
  },

  /** The tag of the union arm equal to `arm`, or -1 (unknown union / no
   * such arm). Arm lists are canonical (typeKey-sorted) and interned, so
   * this is THE tag for that (union, arm) pair program-wide — every wrap,
   * narrow, and tag test agrees by construction. */
  armTag(unionId: string, arm: IrType): number {
    const def = this.unions.get(unionId);
    return def ? def.arms.findIndex((a) => typeEquals(a, arm)) : -1;
  },

  /** Implicit union construction. Wherever a value flows into a typed slot
   * (initializer, assignment, call argument, return, field write, record
   * literal field, ternary arm) whose expected type is a union and the
   * value's type is one of its arms, wrap it in a `unionWrap` carrying the
   * arm's canonical tag. Same-union values pass through untouched; anything
   * else (including a DIFFERENT union) is left for requireExactShape, which
   * rejects union mismatches with SC2003. */
  /** The one-world lanes without the engine: does a typed value of type
   * `t` enter the island as the checked-dynamic box/copy (dynFrom) rather
   * than the island's own marshal or view? Functions (the named box, one
   * per closure identity) and the values the island cannot view (class
   * instances, Map/Set, records holding them, accessor records). */
  oneWorldDynBox(t: IrType): boolean {
    if (!this.sharedDynamic || t.kind === "dyn" || t.kind === "jsval") return false;
    // A promise boxes itself whatever its payload (the emitter's promise
    // arm: a dyn/jsval payload rides the same slot, any other converts at
    // the first dynamic read, PROM_CONV).
    // (A payload the box cannot convert at all — a class instance — keeps
    // the boundary's named refusal: the validator admits only these.)
    if (t.kind === "promise") return t.inner.kind === "jsval" || t.inner.kind === "dyn" || this.dynConvertible(t);
    // A symbol boxes by reference (DK.SYMBOL) on the engine-free lanes.
    if (t.kind === "symbol") return !this.engine;
    if (!this.dynConvertible(t)) return false;
    // Under --dynamic a function the island marshals takes that entrance
    // (main's: its composite results reach dynamic code as views, S115
    // (a)); otherwise — and for one it cannot marshal — the checked-dynamic
    // box, whose composite arguments and results S125 (c) judges (the
    // world `unknown` always had).
    if (t.kind === "func") return !this.engine || !canMarshalTypedFuncIntoIsland(t, (id) => this.shapes.get(id), (id) => this.unions.get(id));
    return !this.boundarySafe(t) && !this.jsvalLiftable(t) && t.kind !== "regex";
  },

  /** Can a typed value of type `t` enter the island at all (jsvalIn's
   * domain, without its refusals)? */
  canEnterIsland(t: IrType): boolean {
    if (t.kind === "jsval" || t.kind === "dyn" || isUnitType(t)) return true;
    if (this.oneWorldDynBox(t) || this.boundarySafe(t) || this.jsvalLiftable(t)) return true;
    if (this.sharedDynamic && t.kind === "object" && this.errorHierarchyClassOf(t.className)) return true;
    if (t.kind === "func") return canMarshalTypedFuncIntoIsland(t, (id) => this.shapes.get(id), (id) => this.unions.get(id));
    if (t.kind === "promise") return islandPromisePayloadTag(t.inner) !== null;
    return t.kind === "regex";
  },

  /** The one-world entrance by the checked-dynamic box/copy (oneWorldDynBox)
   * as an island value, or null when the type takes another entrance. An
   * Error-hierarchy object crosses through the error encoding's identity
   * cache (S021), upcast to the %Error root first. */
  oneWorldDynFrom(expr: IrExpr, node: ts.Node | null): IrExpr | null {
    if (!this.sharedDynamic) return null;
    const loc = expr.loc;
    // A `void` value (an awaited Promise<void>, a void call as an
    // argument): its effects, then JS's undefined.
    if (expr.type.kind === "void") {
      return {
        kind: "seqExpr",
        stmts: [{ kind: "exprStmt", expr, loc }],
        result: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc },
        type: JSVAL,
        loc,
      };
    }
    if (expr.type.kind === "object" && this.errorHierarchyClassOf(expr.type.className)) {
      return { kind: "jsMarshal", value: { kind: "dynFrom", value: this.upcastTo(expr, "%Error"), type: DYN, loc }, type: JSVAL, loc };
    }
    if (!this.oneWorldDynBox(expr.type)) return null;
    const fnName = expr.type.kind === "func" && node !== null ? esFuncNameOf(this, node) : null;
    return {
      kind: "jsMarshal",
      value: { kind: "dynFrom", value: expr, ...(fnName !== null ? { fnName } : {}), type: DYN, loc },
      type: JSVAL,
      loc,
    };
  },

  /** True when a value of type `t` is typed storage — an array, a tuple
   * or record, or a union carrying one — which crosses into the island as
   * a VIEW and out of it only fresh (SEMANTICS.md S115). `any[]` and the
   * composites holding `any` never answer true: they ARE island values. */
  copiesOnCrossing(t: IrType): boolean {
    return isTypedComposite(this, t);
  },

  /** A compiled function crossing INTO the island as a host function
   * (unit H, SEMANTICS.md S115): a typed-composite PARAMETER would receive
   * a copy of the island argument at every call — refused by name (leave
   * it unannotated / `any` to share); a typed-composite RESULT crosses
   * back as a copy too, allowed only where every return builds a fresh
   * value. */
  checkHostFunctionCopies(this: Lowerer, node: ts.Node, t: IrType & { kind: "func" }): boolean {
    let fn: ts.Node | undefined = ts.isExpression(node) ? node : undefined;
    while (fn && (ts.isParenthesizedExpression(fn) || ts.isAsExpression(fn))) fn = fn.expression;
    if (fn && ts.isIdentifier(fn)) {
      const s = this.resolveValueSymbol(fn);
      const d = s ? this.checker.valueDeclarationOf(s) : undefined;
      fn = d && ts.isVariableDeclaration(d) && d.initializer ? d.initializer : d;
    }
    const lit = fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) ? fn : null;
    t.params.forEach((p, i) => {
      // GH #725: a TYPED rest's array is built fresh by every call — as
      // Node's rest array, nothing else holds it — so only its elements
      // can be copies of the caller's objects.
      if (t.restAbi === "array" && i === t.params.length - 1) {
        const elems = p.kind === "array" ? [p.elem] : p.kind === "record" ? (this.shapes.get(p.shapeId)?.fields.map((f) => f.type) ?? [p]) : [p];
        const composite = elems.find((e) => isTypedComposite(this, e));
        if (composite === undefined) return;
        const rn = lit?.parameters[i];
        this.refuse115(
          rn ?? node,
          `a function called from dynamic code with a rest parameter${rn && ts.isIdentifier(rn.name) ? ` '${rn.name.text}'` : ""} of typed '${this.fmt(composite)}' elements: ` +
            `each call would COPY the dynamic arguments into typed storage, where the caller's objects could change under them or carry more than the type declares (SEMANTICS.md S115) — ` +
            `type the elements 'any' or 'unknown' so they share the caller's values`,
        );
        return;
      }
      if (!isTypedComposite(this, p)) return;
      const pn = lit?.parameters[i];
      // Unit U2a (dyn-arm.ts): the next pass gives the parameter the
      // dynamic arm (it holds the caller's value itself).
      if (this.sharedDynamic && pn !== undefined && ts.isIdentifier(pn.name) && !pn.dotDotDotToken && !pn.initializer) {
        this.dynArmRetry.add(`param:${dynArmKey(pn)}`);
      }
      this.refuse115(
        pn ?? node,
        `a function called from dynamic code with a typed '${this.fmt(p)}' parameter${pn && ts.isIdentifier(pn.name) ? ` '${pn.name.text}'` : ""}: ` +
          `each call would COPY the dynamic argument into typed storage, where the caller's object could change under it or carry more than the type declares (SEMANTICS.md S115) — ` +
          `type the parameter 'any' so it shares the caller's value, or copy explicitly inside the function with [...x] / { ...x }`,
      );
    });
    // A typed-composite result: a fresh one crosses as the adapter's copy
    // (nothing else holds it); any other answers its VIEW — false here
    // leaves the marshal to the view pass's wrapper.
    if (isTypedComposite(this, t.ret)) {
      if (lit !== null && this.returnsFreshFor(lit, t.ret)) return true;
      // A fresh array of shared elements: a fresh island array of views.
      this.lastHostShallow = lit !== null && t.ret.kind === "array" && fnReturnsFreshArray(lit, this);
      return false;
    }
    return true;
  },

  /** Every return of `fn` builds a fresh value — parts included: a
   * literal holding a shared typed value, or an Array-building call over
   * shared elements, is NOT fresh (its result crosses as a view). */
  returnsFreshFor(fn: ts.Node, t: IrType): boolean {
    return fnReturnsFresh(this, fn, t);
  },

  /** An ENGINE method call on an island ARRAY whose checker type spells
   * array elements (an evolving-`any` array tsc retyped by its pushes —
   * `const fns = []; fns.push(() => 1); fns.map(fn => fn())` — is the
   * island array itself, SEMANTICS.md S014's unit-H amendment): the
   * elements the engine hands a callback are engine values whatever the
   * checker spelled, so each unannotated callback parameter binds the
   * engine value as it is (paramShape's island-handle early-out — the
   * then-handler rule), never a typed slot the host function would have
   * to exit into. Receivers the checker types `any` are untouched (their
   * callback params are `any` already). */
  markIslandArrayCallbackParams(call: ts.CallExpression, receiverNode: ts.Expression): void {
    const rt = this.typeOf(receiverNode);
    // Unit U2a: a receiver on the dynamic arm hands its callbacks whatever
    // it holds, whatever its declared element type said.
    const arm = this.dynArmActive && armRooted(this, receiverNode);
    if (!arm && !this.checker.isArrayType(rt) && !this.checker.isTupleType(rt)) return;
    for (const a of call.arguments) {
      if (!ts.isArrowFunction(a) && !ts.isFunctionExpression(a)) continue;
      for (const p of a.parameters) {
        if (!ts.isIdentifier(p.name) || p.type || p.initializer || p.dotDotDotToken) continue;
        this.jsvalParamOverrides.add(p);
      }
    }
  },

  /** THE coercion path for values flowing into a typed slot: union arms
   * wrap implicitly (coerceToExpected), then the exact-type fence runs
   * (SC2002 for record shapes, SC2003 for unions). Every slot-directed
   * lowering goes through here (via lowerExprExpecting) or calls this
   * directly when the expression was already lowered. */
  /** GH #138: does `node` evaluate to a Buffer whatever flows through the
   * program? A call of the global Buffer's factories (`Buffer.from`,
   * `alloc`, `allocUnsafe`, `allocUnsafeSlow`, `concat`, `copyBytesFrom`),
   * a `subarray` / `slice` of a provable Buffer, or a `const` whose
   * initializer is one. Static types never count: `b: Buffer` can hold a
   * Uint8Array that arrived through `any` or a cast. */
  provablyBuffer(node: ts.Expression, depth: number): boolean {
    if (depth > 8) return false;
    let n: ts.Expression = node;
    while (ts.isParenthesizedExpression(n)) n = n.expression;
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const callee = n.expression;
      const m = callee.name.text;
      if (["from", "alloc", "allocUnsafe", "allocUnsafeSlow", "concat", "copyBytesFrom"].includes(m) && this.isStdlibGlobal(callee.expression, "Buffer")) return true;
      if ((m === "subarray" || m === "slice") && this.provablyBuffer(callee.expression, depth + 1)) return true;
      return false;
    }
    if (ts.isIdentifier(n)) {
      const sym = this.resolveValueSymbol(n);
      const d = sym !== null ? this.checker.valueDeclarationOf(sym) : undefined;
      if (
        d !== undefined && ts.isVariableDeclaration(d) && d.initializer !== undefined && ts.isIdentifier(d.name) &&
        (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0
      ) {
        return this.provablyBuffer(d.initializer, depth + 1);
      }
    }
    return false;
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    jsUnmapped: (typeof lwBoundaryPart)["jsUnmapped"];
    mentionsUnknownOrObject: (typeof lwBoundaryPart)["mentionsUnknownOrObject"];
    nestsJsval: (typeof lwBoundaryPart)["nestsJsval"];
    irTypeOf: (typeof lwBoundaryPart)["irTypeOf"];
    requireExactShape: (typeof lwBoundaryPart)["requireExactShape"];
    hybridCallUnwrap: (typeof lwBoundaryPart)["hybridCallUnwrap"];
    armTag: (typeof lwBoundaryPart)["armTag"];
    oneWorldDynBox: (typeof lwBoundaryPart)["oneWorldDynBox"];
    canEnterIsland: (typeof lwBoundaryPart)["canEnterIsland"];
    oneWorldDynFrom: (typeof lwBoundaryPart)["oneWorldDynFrom"];
    copiesOnCrossing: (typeof lwBoundaryPart)["copiesOnCrossing"];
    checkHostFunctionCopies: (typeof lwBoundaryPart)["checkHostFunctionCopies"];
    returnsFreshFor: (typeof lwBoundaryPart)["returnsFreshFor"];
    markIslandArrayCallbackParams: (typeof lwBoundaryPart)["markIslandArrayCallbackParams"];
    provablyBuffer: (typeof lwBoundaryPart)["provablyBuffer"];
  }
}
