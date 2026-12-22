/* Lowerer part: coerceToExpected: a lowered value converted to the type its position
 * expects.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { getterRecordIntoDynamic } from "../lower-dts.js";
import { classFuncBox, classLiftIn, classViewOf, viewableClass } from "../class-views.js";
import { dynExitToClassSlot, entersAsClassView } from "../dyn-class-exit.js";
import { funcUnionExit } from "../unit-arm-exit.js";
import { isUnitSeq, sinkIntoUnitSeq } from "../unit-values.js";
import {
  type IrExpr,
  type IrType,
  canDynCheckTo,
  canAdaptDynFuncTo,
  canConvertToDyn,
  canMarshalTypedFuncIntoIsland,
  DYN,
  F64,
  isUnitType,
  JSVAL,
  pureArityDrop,
  typeEquals,
  UNDEFINED_T,
} from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { soleClassCoerceCheck } from "../sole-class-diags.js";
import { carriesAccessors, symbolsLiftByValue } from "../island-views/view-of.js";
import { liftForwarded } from "../island-views/forwarded.js";
import { thenableExit } from "../thenables/island.js";
import { takesGiven } from "../thenables/given-value.js";
import { noteVoidCoercion } from "../thenables/lost-void.js";
import { coerceVoidResult, isVoidHeld, readVoid } from "../thenables/void-narrow.js";
import { isTypedComposite } from "../island-views/shared.js";
import { dynboxClosure } from "../width-instances.js";
import { islandRegexpOf } from "../island/marshal-in.js";
import { bindOnce } from "../exprs/operands.js";
import { intoNullSlot } from "../exprs/non-null.js";
import { mayHoldRow, noteDynCrossing } from "../regex/match-crossing.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwCoercePart = {
  coerceToExpected(expr0: IrExpr, expected: IrType): IrExpr {
    // GH #163: a unit value with effects (`(log(), undefined)`) converts
    // as its unit literal does, after its statements (unit-values.ts).
    if (isUnitSeq(expr0)) return sinkIntoUnitSeq(expr0, (unit) => this.coerceToExpected(unit, expected));
    // S083: a `() => void` call's value kept as a value (void mode).
    if (expr0.type.kind === "voidResult" || expected.kind === "voidResult") return coerceVoidResult(this, expr0, expected);
    if ((expected.kind === "dyn" || expected.kind === "jsval") && isVoidHeld(this, expr0)) return this.coerceToExpected(readVoid(this, expr0), expected);
    const asserted = intoNullSlot(this, expr0, expected, (value) => this.coerceToExpected(value, expected));
    if (asserted !== null) return asserted;
    // S125 A4: a declared function crossing into a dynamic slot boxes its
    // boxed instance (dynboxClosure).
    const expr = (expected.kind === "dyn" || expected.kind === "jsval") && expr0.kind === "closure" ? dynboxClosure(this, expr0) : expr0;
    // SEMANTICS.md S157: another implementation of a class-represented interface refuses here, by name.
    soleClassCoerceCheck(this, expr.type, expected, expr.loc);
    // GH #656: a typed value entering dynamic code, for a pass that
    // refuses (regex/match-crossing.ts).
    if ((expected.kind === "dyn" || expected.kind === "jsval") && expr.type.kind !== "dyn" && expr.type.kind !== "jsval") noteDynCrossing(this);
    // A literal behind a ternary, `||` or the like enters a dynamic slot as
    // the dynamic object it is there (GH #633).
    if (expected.kind === "jsval" || expected.kind === "dyn") {
      const forwarded = liftForwarded(this, expr, expr.loc);
      if (forwarded !== null) return expected.kind === "jsval" ? forwarded : { kind: "dynFromJsval", value: forwarded, type: DYN, loc: expr.loc };
    }
    // `await Promise.all([p, q])` / `await Promise.allSettled([p, q])` over
    // a uniform literal: the combinator builds a fresh ARRAY of the one
    // element type (lowerPromiseStaticCall), where the checker types the
    // awaited value as the TUPLE of that type. The array is fresh and has
    // exactly the literal's arity, so its positions ARE the tuple: the
    // binding gets a tuple record built from them (no one else holds the
    // array, so the copy is unobservable).
    if (
      expected.kind === "record" &&
      expr.type.kind === "array" &&
      expr.kind === "awaitExpr" &&
      expr.value.kind === "intrinsic" &&
      (expr.value.name === "promise.all" || expr.value.name === "promise.allSettled") &&
      expr.value.args[0]?.kind === "arrayLit"
    ) {
      const shape = this.shapes.get(expected.shapeId);
      const elem = expr.type.elem;
      const n = (expr.value.args[0] as Extract<IrExpr, { kind: "arrayLit" }>).elems.length;
      if (shape?.tuple === true && shape.fields.length === n && shape.fields.every((f) => typeEquals(f.type, elem))) {
        const loc = expr.loc;
        return bindOnce(this, expr, loc, (read) => ({
          kind: "recordLit",
          fields: shape.fields.map((f, i) => ({
            name: f.name,
            value: { kind: "arrayGet", arr: read, index: { kind: "numLit", value: i, type: F64, loc }, type: elem, loc } as IrExpr,
          })),
          type: expected,
          loc,
        }));
      }
    }
    // Island boundary, both directions. IN: any static value flowing into
    // an any-typed slot marshals implicitly (tsc allows the assignment;
    // the marshal is where its semantics live). OUT: an 'any' value
    // flowing into a typed slot compiles to a VALIDATED exit — like every
    // dyn→static edge, trust-but-verify: a lying `any` throws a catchable
    // TypeError instead of corrupting memory (SEMANTICS.md). Unmarshalable
    // and unextractable types fall through to requireExactShape's fences.
    // A symbol into a checked-dynamic slot (an `any[]` element, an `unknown`
    // binding) on the engine-free WasmGC lanes: its DK.SYMBOL box.
    if (expected.kind === "dyn" && expr.type.kind === "symbol" && this.sharedDynamic && !this.engine) {
      return { kind: "dynFrom", value: expr, type: DYN, loc: expr.loc } as IrExpr;
    }
    // A typed RegExp into a checked-dynamic slot (zod's `z.string().regex(re)`
    // argument on its dynamic receiver): the same shared box its crossing
    // into `any` takes (SEMANTICS.md S043's unit F1 amendment) — identity
    // and lastIndex shared from both sides; dyn and jsval are one value on
    // these lanes.
    if (expected.kind === "dyn" && expr.type.kind === "regex" && this.sharedDynamic && !this.engine) {
      return { kind: "dynFromJsval", value: { kind: "jsMarshal", value: expr, type: JSVAL, loc: expr.loc }, type: DYN, loc: expr.loc } as IrExpr;
    }
    // A record of functions and trailing getters (an npm package's JS
    // literal, @clack/prompts' spinner result) into a dynamic slot: the
    // dynamic object Node's literal is, getters live (lower-dts.ts).
    if ((expected.kind === "dyn" || expected.kind === "jsval") && expr.type.kind === "record" && this.sharedDynamic && !this.engine) {
      const live = getterRecordIntoDynamic(this, expr, expected);
      if (live !== null) return live;
    }
    if (expected.kind === "jsval" && expr.type.kind !== "jsval") {
      // Bare unit literals: the engine's own undefined/null (a unit with
      // effects was sunk into its sequence above, so the operand here is
      // the literal and dropping it loses nothing).
      if (isUnitType(expr.type)) {
        return { kind: "jsOp", op: expr.type.kind === "undefinedT" ? "undefLit" : "nullLit", args: [], type: JSVAL, loc: expr.loc };
      }
      // A CHECKED-DYNAMIC (dyn/'unknown') value entering the island (the
      // `isJson ? JSON.parse(text) : islandParser(text)` config ternary):
      // the dyn tree deep-copies into engine values — data kinds only; a
      // dyn carrying a boxed function/handle/promise throws the catchable
      // TypeError at runtime (trust-but-verify, like every boundary).
      if (expr.type.kind === "dyn") {
        return { kind: "jsMarshal", value: expr, type: JSVAL, loc: expr.loc };
      }
      // A symbol (the engine-free WasmGC lanes): its DK.SYMBOL box.
      if (expr.type.kind === "symbol" && this.sharedDynamic && !this.engine) {
        return { kind: "jsMarshal", value: { kind: "dynFrom", value: expr, type: DYN, loc: expr.loc } as IrExpr, type: JSVAL, loc: expr.loc };
      }
      // A class instance shares as its live view (class-views.ts); a
      // function over instances boxes through its class adapter.
      if (this.sharedDynamic && viewableClass(this, expr.type)) return classViewOf(this, expr, expr.loc);
      if (this.sharedDynamic && expr.type.kind === "func") {
        const boxedFn = classFuncBox(this, expr, expr.loc);
        if (boxedFn !== null) return boxedFn;
      }
      // A union carrying class instances (beside units and scalars): each
      // arm lifts as itself, an instance as its view.
      if (expr.type.kind === "union" && entersAsClassView(this, expr.type)) {
        return { kind: "call", callee: this.unionToJsvalHelper(expr.type.unionId, expr.loc), args: [expr], type: JSVAL, loc: expr.loc };
      }
      // The one-world lanes without the engine: jsvalIn's rule — a
      // function crosses as the checked-dynamic box, and a typed value the
      // island cannot view as the checked-dynamic copy (S125 (c) judges it).
      const boxed = this.oneWorldDynFrom(expr, null);
      if (boxed) return boxed;
      if (this.boundarySafe(expr.type)) {
        return { kind: "jsMarshal", value: expr, type: JSVAL, loc: expr.loc };
      }
      // Closures cross as host functions when their signature marshals —
      // the same shapes jsvalIn admits at call arguments (`const f: any =
      // (x: number) => x * 3` is the declaration-slot spelling of the
      // package-callback pattern).
      if (
        expr.type.kind === "func" &&
        canMarshalTypedFuncIntoIsland(expr.type, (id) => this.shapes.get(id), (id) => this.unions.get(id))
      ) {
        return { kind: "jsMarshal", value: expr, type: JSVAL, loc: expr.loc };
      }
      // jsval-BEARING composites (a record holding `any` fields, an array
      // of such records) have no JSON marshal but an honest per-field
      // island construction — see jsvalLiftExpr.
      if (this.jsvalLiftable(expr.type)) {
        return this.jsvalLiftExpr(expr, expr.loc);
      }
      // One world: a typed record or array (functions inside included)
      // shares as its live view, or a fresh literal builds as the dynamic
      // object Node would build (unit H, SEMANTICS.md S115 (a)). A record
      // with accessors or reserved slots (a %call hybrid, %get:/%set:
      // closures, a codec instance's record) has no view and keeps the
      // boundary refusal below; so does a composite with a leaf that has
      // no dynamic form (a Map), or a symbol a view would hold as a slot
      // (a fresh literal's symbols lift by value, GH #627).
      if (this.sharedDynamic && !this.engine && (expr.type.kind === "record" || expr.type.kind === "array" || (expr.type.kind === "union" && isTypedComposite(this, expr.type))) && !carriesAccessors(this, expr.type, new Set()) && this.viewLeavesLiftable(expr.type) && symbolsLiftByValue(this, expr)) {
        return this.jsvalLiftExpr(expr, expr.loc);
      }
      // A RegExp flowing into an 'any' slot: the fresh-engine-RegExp
      // rebuild (see jsvalIn's regex rule); computed regex values fall
      // through to requireExactShape's fence.
      if (expr.type.kind === "regex") {
        if (this.regexSharesIntoDynamic()) return this.jsvalLiftExpr(expr, expr.loc);
        const re = islandRegexpOf(expr, this);
        if (re) return re;
      }
      return expr;
    }
    if (expr.type.kind === "jsval" && expected.kind !== "jsval") {
      // The jsval→dyn crossing (the world unification's engine-handle
      // kind): an 'any'-typed engine value flowing into an 'unknown'/
      // 'object'/JS-residue slot wraps BY REFERENCE as the checked-dynamic tree's island
      // kind — engine scalars normalize to native dyn kinds at wrap time,
      // typeof/truthiness/String()/=== route to the engine, un-armed dyn
      // walks fence loudly, and the value unwraps back identity-preserved
      // (scr_jsval_from_dyn). Monotone under evolution/widening: a value
      // wraps once at its first dyn edge and stays valid through every
      // subsequent dyn slot; narrowing never changes representation.
      // This wrap RETIRES the silent-wrong-answer fence-closure box for
      // jsval members of dyn object literals (lowerDynObjectLiteral's
      // coercion lands here first).
      if (expected.kind === "dyn") {
        return { kind: "dynFromJsval", value: expr, type: DYN, loc: expr.loc };
      }
      // An island value flowing into a PROMISE-typed slot (the inferred
      // `loadPlugins` return — `Promise.all(...)` lowered engine-side
      // against a Promise<any[]> inference): the island→static promise
      // bridge — the engine promise settles a fresh static promise (void
      // fulfillments drop, `any[]`-declared fulfillments exit
      // Array.isArray-gated by reference at the settle, 'any' parks as an
      // island handle). Only inner shapes the bridge can deliver take the
      // arm; the rest keep the exit fence with the type named.
      if (
        expected.kind === "promise" &&
        (expected.inner.kind === "void" ||
          expected.inner.kind === "jsval" ||
          (expected.inner.kind === "array" && expected.inner.elem.kind === "jsval"))
      ) {
        return { kind: "jsBridgePromise", value: expr, type: expected, loc: expr.loc };
      }
      const thenable = thenableExit(this, expr, expected);
      if (thenable !== null) return thenable;
      // The exit set: everything round-trippable, plus bare undefined-armed
      // unions of JSON-safe data arms (the engine's undefined takes the
      // undefined arm before the JSON detour) — canExitIslandToType.
      if (this.boundaryExitSafe(expected)) {
        return { kind: "jsExit", value: expr, type: expected, loc: expr.loc };
      }
      // A class slot takes the instance a view holds (class-views.ts); a
      // union of class, unit and scalar arms tests the value's kind.
      const classExit = dynExitToClassSlot(this, expr, expected, expr.loc);
      if (classExit !== null) return classExit;
      if (this.sharedDynamic && expected.kind === "union") {
        // A function arm beside `undefined`/`null`: the function exit below, per arm.
        const fnExit = funcUnionExit(this, expr, expected.unionId, expr.loc);
        if (fnExit !== null) return fnExit;
      }
      // One world (U1b): an island value leaving into a FUNCTION slot
      // takes the checked-dynamic function boundary's OUT direction (the
      // $dyn value is the island value): check callable, then unwrap an
      // identical boxed signature or adapt per the slot.
      if (this.sharedDynamic && !this.engine && expected.kind === "func" &&
          canAdaptDynFuncTo(expected, (id) => this.shapes.get(id), (id) => this.unions.get(id), this.sharedDynamic)) {
        return { kind: "dynCheck", value: { kind: "dynFromJsval", value: expr, type: DYN, loc: expr.loc }, type: expected, loc: expr.loc };
      }
      // Item 10: an island value leaving into a typed-array slot (a
      // `Float32Array` binding, a `Uint32Array | null` one) takes the same
      // checked exit, BY REFERENCE: the `$bytes` the dynamic typed array
      // holds (SEMANTICS.md S014's bytes amendment).
      if (this.sharedDynamic && !this.engine &&
          (expected.kind === "bytes" ||
            (expected.kind === "union" && (this.unions.get(expected.unionId)?.arms.some((a) => a.kind === "bytes") ?? false))) &&
          canDynCheckTo(expected, (id) => this.shapes.get(id), (id) => this.unions.get(id), true)) {
        return { kind: "dynCheck", value: { kind: "dynFromJsval", value: expr, type: DYN, loc: expr.loc }, type: expected, loc: expr.loc };
      }
      return expr;
    }
    // A TYPED value flowing into an 'unknown' slot (`const u: unknown = 5`,
    // an unknown-typed param/return, a dyn-valued index slot): the
    // static→dyn conversion — dynFrom, a DEEP COPY (the jsMarshal aliasing
    // stance intoIndexValueSlot documents; SEMANTICS.md). Bare
    // undefined/null literals store the dyn unit values. Types outside the
    // dyn's domain (bytes, classes, Maps, ...) fall through to
    // requireExactShape's SC1101 fence.
    // A promise flowing into a VOID-promise slot (an inferred
    // Promise<never> return holding a `return Promise.reject(value)` the
    // dyn arm typed promise<dyn>): awaiting through the slot ignores the
    // fulfillment payload (scr_await_void) and rejections flow untyped,
    // so the value passes through — one C representation, no adapter.
    if (
      expected.kind === "promise" &&
      expected.inner.kind === "void" &&
      expr.type.kind === "promise" &&
      expr.type.inner.kind !== "void"
    ) {
      return { kind: "promiseVoidWiden", value: expr, type: expected, loc: expr.loc };
    }
    // One world (U1a): a promise of the checked-dynamic value and a
    // promise of the island value hold the same $dyn payload (a
    // `Promise<unknown>` stream consumer read into a `Promise<any>`
    // binding) — the same type-only reinterpret.
    if (
      this.sharedDynamic && expected.kind === "promise" && expr.type.kind === "promise" &&
      ((expected.inner.kind === "jsval" && expr.type.inner.kind === "dyn") || (expected.inner.kind === "dyn" && expr.type.inner.kind === "jsval"))
    ) {
      return { kind: "promiseVoidWiden", value: expr, type: expected, loc: expr.loc };
    }
    if (expected.kind === "dyn" && expr.type.kind !== "dyn") {
      // One world (U1a): a function the island marshals enters a
      // checked-dynamic position (a routed method's callback) as that same
      // marshal — one box either way (dynFnBox), whose composite results
      // reach dynamic code as views (S115 (a)).
      if (this.sharedDynamic && this.engine && expr.type.kind === "func" &&
          canMarshalTypedFuncIntoIsland(expr.type, (id) => this.shapes.get(id), (id) => this.unions.get(id))) {
        return { kind: "dynFromJsval", value: { kind: "jsMarshal", value: expr, type: JSVAL, loc: expr.loc }, type: DYN, loc: expr.loc };
      }
      // GH #656: in matchRows mode a value that may hold a match row (with
      // its named members) or a drain (the iterator) enters as its view,
      // as into `any`; the checked-dynamic copy has no named members.
      if (this.matchRows && this.sharedDynamic && this.copiesOnCrossing(expr.type) && mayHoldRow(this, expr.type, new Set())) {
        return { kind: "dynFromJsval", value: this.jsvalLiftExpr(expr, expr.loc), type: DYN, loc: expr.loc };
      }
      if (expr.kind === "unitLit" || this.dynConvertible(expr.type)) {
        return { kind: "dynFrom", value: expr, type: DYN, loc: expr.loc };
      }
      // An error-HIERARCHY object (builtin subclass or user `extends
      // Error` class) upcasts to the %Error root first — the caughtToDyn
      // encoding (scr_dyn_from_error) carries name/message/code and the
      // runtime CACHES the identity edge, so `instanceof TypeError` on
      // the dyn side still answers exactly (dyn.errInstanceof). Only the
      // root spelling was convertible before; the harness passes typed
      // errors into untyped helpers constantly.
      if (expr.type.kind === "object" && this.errorHierarchyClassOf(expr.type.className)) {
        return {
          kind: "dynFrom",
          value: this.upcastTo(expr, "%Error"),
          type: DYN,
          loc: expr.loc,
        };
      }
      // A class instance shares as its live view (class-views.ts); a
      // function over instances boxes through its class adapter.
      {
        const lifted = classLiftIn(this, expr, expr.loc);
        if (lifted !== null) return { kind: "dynFromJsval", value: lifted, type: DYN, loc: expr.loc };
      }
      return expr;
    }
    // A dyn ('unknown') ACTUAL flowing into a typed slot the checker
    // approved (an assertion function's narrowing, the error-any world's
    // forgiven chains): the VALIDATED extraction — dynCheck, the
    // checked-cast machinery, applied automatically. Trust-but-verify,
    // exactly the island exit's stance: a value that doesn't match the
    // slot's type throws a catchable TypeError instead of misreading the
    // payload. Only dynCheck's own domain (JSON-representable types,
    // undefined-armed unions of those, bytes<u8>, the %Error root)
    // converts; everything else keeps requireExactShape's SC1100 fence.
    if (expr.type.kind === "dyn" && expected.kind !== "dyn") {
      const undefArmedOk =
        expected.kind === "union" &&
        (this.unions
          .get(expected.unionId)
          ?.arms.every((a) => a.kind === "undefinedT" || this.checkable(a)) ??
          false);
      // (The one-world lanes: every typed-array kind, by reference.)
      const bytesOk = expected.kind === "bytes" && (expected.elem === "u8" || this.sharedDynamic);
      const errorOk = expected.kind === "object" && expected.className === "%Error";
      // ADAPTABLE function targets (the checked-dynamic function
      // boundary's OUT direction — `const wrapped: F = mustCall(fn)`):
      // check callable-kind, then unwrap an identical boxed signature
      // directly or adapt through a per-target shim that dynChecks
      // arguments/results per F.
      const funcOk =
        expected.kind === "func" &&
        canAdaptDynFuncTo(expected, (id) => this.shapes.get(id), (id) => this.unions.get(id), this.sharedDynamic);
      // Data with `unknown` leaves (a `{ status?: string; extra?: unknown }`
      // record, a `[string, unknown]` entry): checked around its leaves,
      // which stay the dynamic values they are.
      const dynLeafOk = (expected.kind === "record" || expected.kind === "array" || expected.kind === "union") &&
        canDynCheckTo(expected, (id) => this.shapes.get(id), (id) => this.unions.get(id), this.sharedDynamic);
      if (this.checkable(expected) || undefArmedOk || bytesOk || errorOk || funcOk || dynLeafOk) {
        return { kind: "dynCheck", value: expr, type: expected, loc: expr.loc };
      }
      // A class slot takes the instance a view holds (class-views.ts).
      return dynExitToClassSlot(this, expr, expected, expr.loc) ?? expr;
    }
    // A HYBRID (function-with-properties) record flowing into a plain
    // func slot extracts its reserved %call field — the chalk shape's
    // "the value IS callable" half (types.ts's hybrid mapping).
    if (expected.kind === "func" && expr.type.kind === "record") {
      const un = this.hybridCallUnwrap(expr);
      if (un !== expr && typeEquals(un.type, expected)) return un;
    }
    // A zero-param function whose RETURN is a wider record array than the
    // slot's (`getRoutes: () => cachedRoutes` against `() => Narrow[]`):
    // the interned width adapter wraps it — each call maps the result
    // through the per-element record width copy.
    if (
      expected.kind === "func" &&
      expr.type.kind === "func" &&
      !typeEquals(expr.type, expected) &&
      expr.type.params.length === 0 &&
      expected.params.length === 0
    ) {
      const adapter = this.funcReturnWidthAdapter(expr.type, expected, expr.loc);
      if (adapter) {
        return { kind: "call", callee: adapter, args: [expr], type: expected, loc: expr.loc };
      }
    }
    // JS func-into-func mismatches ride the checked-dynamic function
    // boundary: box the value (dynFrom), adapt to the slot (dynCheck) —
    // the thunk delivers JS arity exactly (extras ignored, missing args
    // the undefined dyn value), so `return _return` fits _mustCallInner's
    // inferred (unknown) => unknown slot even though the wrapper declares
    // (). JS files only: TypeScript signatures keep the exact-shape
    // fences (a mismatch there is a compile-time story, not a boundary).
    if (expected.kind === "func" && expr.type.kind === "func" && !typeEquals(expr.type, expected)) {
      const sf = this.program.getSourceFile(expr.loc.file);
      if (
        sf !== undefined && isJsSourceFile(sf) &&
        canConvertToDyn(expr.type, (id) => this.shapes.get(id), (id) => this.unions.get(id)) &&
        canAdaptDynFuncTo(expected, (id) => this.shapes.get(id), (id) => this.unions.get(id), this.sharedDynamic)
      ) {
        return {
          kind: "dynCheck",
          value: { kind: "dynFrom", value: expr, type: DYN, loc: expr.loc },
          type: expected,
          loc: expr.loc,
        };
      }
    }
    // A spawnSync-runner value (`defaultRunner` — its inferred return is
    // the opaque spawnRes) flowing into a slot whose signature returns
    // the structural result record tsc accepted: the interned adapter
    // forwards the call and converts the result field-wise.
    if (expected.kind === "func" && expr.type.kind === "func" && !typeEquals(expr.type, expected)) {
      const adapter = this.spawnResFnAdapter(expr.type, expected, expr.loc);
      if (adapter) {
        return { kind: "call", callee: adapter, args: [expr], type: expected, loc: expr.loc };
      }
    }
    // Board #85: a PURE arity-drop (nothing but trailing params differ —
    // see pureArityDrop's own doc) is an INVOCATION rule in JS, not a
    // value-shape coercion — Node mints no new function object for it, so
    // this must not either. Runs BEFORE funcCoerceAdapter so the identity-
    // preserving path wins whenever it applies; anything needing real
    // param/return conversion still falls through to the wrapper below.
    if (expected.kind === "func" && expr.type.kind === "func" && pureArityDrop(expr.type, expected)) {
      return { kind: "arityWiden", value: expr, type: expected, loc: expr.loc };
    }
    // The GENERAL function-value adapter (funcCoerceAdapter): a function
    // whose signature differs from the slot's only by coercible pieces —
    // fewer parameters (JS ignores extras: `load(function () {})` into an
    // `(x?: string) => void` slot), parameters/results that wrap into
    // union arms, re-tag union-to-union, take a checked narrow, or cross
    // the dyn boundary — wraps in a fresh closure applying exactly those
    // conversions per call. Runs after the specialized adapters above so
    // their pointed shapes keep winning.
    if (expected.kind === "func" && expr.type.kind === "func" && !typeEquals(expr.type, expected)) {
      const adapter = this.funcCoerceAdapter(expr.type, expected, expr.loc);
      if (adapter) {
        return { kind: "call", callee: adapter, args: [expr], type: expected, loc: expr.loc };
      }
    }
    // Derived-into-base widening: a legal implicit upcast (prefix layout —
    // a pointer reinterpret). Exactness stays required in every other
    // direction; there is never an implicit DOWNcast.
    if (
      expected.kind === "object" &&
      expr.type.kind === "object" &&
      expr.type.className !== expected.className &&
      this.isSubclassOf(expr.type.className, expected.className)
    ) {
      return { kind: "upcast", value: expr, type: expected, loc: expr.loc };
    }
    // CLASS-VALUE widening (classval:D into a classval:C slot): the same
    // pointer with only the static type changing — legal exactly when D
    // strictly descends from C AND the two completed constructor ABIs
    // agree, the invariant `newValue` completion against C's one
    // signature rests on. Mismatches fall through to requireExactShape's
    // pointed class-value fences.
    if (
      expected.kind === "classval" &&
      expr.type.kind === "classval" &&
      expr.type.className !== expected.className &&
      this.isSubclassOf(expr.type.className, expected.className)
    ) {
      const sub = this.classes.get(expr.type.className);
      const sup = this.classes.get(expected.className);
      // A generic FAMILY as the destination (`new () => Box<any>` slots):
      // no `%<family>.constructor` exists for the validator's ABI check
      // and no completion target is meaningful — the exact-shape fence
      // downstream names the class-value flow instead.
      if (sub && sup && !sup.generic && this.ctorAbiEquals(sub, sup)) {
        return { kind: "upcast", value: expr, type: expected, loc: expr.loc };
      }
    }
    if (expected.kind !== "union" || typeEquals(expr.type, expected)) {
      // A UNION value flowing into one of its own ARMS: the checker
      // proved the narrowing (control flow through a destructured
      // binding, `d ?? (d = ...)`, a predicate call — tsc typed the SITE
      // as the arm; the IR value still carries the declaration's union)
      // — the CHECKED extraction, exactly `x!`'s machinery: the proven
      // arm's payload comes out, every other arm throws the catchable
      // TypeError (divergence 38's lying-assertion stance — sound
      // narrowing never reaches them).
      if (
        expr.type.kind === "union" &&
        !isUnitType(expected) &&
        expected.kind !== "void" &&
        this.armTag(expr.type.unionId, expected) >= 0
      ) {
        const helper = this.narrowedArmHelper(expr.type.unionId, expected, expr.loc);
        if (helper) {
          return { kind: "call", callee: helper, args: [expr], type: expected, loc: expr.loc };
        }
      }
      if (!typeEquals(expr.type, expected)) {
        const w = this.widthCoerce(expr, expected);
        if (w) return w;
        // A UNIT (null/undefined) flowing into a plain non-nullable slot
        // the checker approved (`null!` casts, non-strict assignments):
        // the stranded-source stance (divergence 38) without a union in
        // sight — the flow compiles to the catchable TypeError, where
        // Node lets the impossible value ride until (unless) it is used.
        const trap = this.strandedUnitTrap(expr, expected, expr.loc);
        if (trap) return trap;
      }
      return expr;
    }
    if (expr.type.kind === "union") {
      // (Into or out of the place a promise adopts a void result from.)
      noteVoidCoercion(this, expr, expected);
      // A DIFFERENT union flowing into this slot: re-tag at runtime when
      // every arm maps (unionRetagHelper); anything unmappable falls
      // through to requireExactShape's SC2003.
      const helper = this.unionRetagHelper(expr.type.unionId, expected.unionId, expr.loc);
      if (helper) {
        return { kind: "call", callee: helper, args: [expr], type: expected, loc: expr.loc };
      }
      return expr;
    }
    if (expr.type.kind === "void") {
      // A void CALL RESULT flowing into a union with an undefined arm
      // (`var r = foo({})` where foo returns void — tsc's void slots map
      // to undefined-armed unions): JS's void value IS undefined, so the
      // wrap takes the undefined arm. The backends evaluate the void
      // operand for its effects and produce the interned unit instance
      // (the unionWrap void-payload rule).
      const undefTag = this.armTag(expected.unionId, UNDEFINED_T);
      if (undefTag >= 0) {
        return { kind: "unionWrap", unionId: expected.unionId, tag: undefTag, value: expr, ...(takesGiven(this, expected) ? { given: true as const } : {}), type: expected, loc: expr.loc };
      }
      return expr;
    }
    const tag = this.armTag(expected.unionId, expr.type);
    if (tag < 0) {
      // A derived class flowing into a union with a base-class arm widens
      // first (nearest ancestor arm wins), then wraps like any arm value.
      if (expr.type.kind === "object") {
        for (let c = this.classes.get(expr.type.className)?.base ?? null; c; c = c.base) {
          const baseTag = this.armTag(expected.unionId, { kind: "object", className: c.def.name });
          if (baseTag >= 0) {
            const widened = this.upcastTo(expr, c.def.name);
            return { kind: "unionWrap", unionId: expected.unionId, tag: baseTag, value: widened, type: expected, loc: expr.loc };
          }
        }
      }
      // A derived CLASS VALUE against a union with a base classval arm
      // (`typeof Base | undefined` slots receiving D): the same nearest-
      // ancestor widening, gated by the constructor-ABI rule; a mismatch
      // falls through to the union fence.
      if (expr.type.kind === "classval") {
        const sub = this.classes.get(expr.type.className);
        for (let c = sub?.base ?? null; c; c = c.base) {
          const baseTag = this.armTag(expected.unionId, { kind: "classval", className: c.def.name });
          if (baseTag >= 0) {
            if (!sub || !this.ctorAbiEquals(sub, c)) break;
            const widened: IrExpr = { kind: "upcast", value: expr, type: { kind: "classval", className: c.def.name }, loc: expr.loc };
            return { kind: "unionWrap", unionId: expected.unionId, tag: baseTag, value: widened, type: expected, loc: expr.loc };
          }
        }
      }
      // A width-coercible value against a union: coerce into the SINGLE
      // width-liftable arm, then wrap like any arm value (widthLiftPlan's
      // liftWrap — several candidate arms are ambiguous and decline).
      const lift = this.widthLiftPlan(expr.type, expected);
      if (lift) return this.applyWidthLift(lift, expr, expected, expr.loc);
      // Arms OUTSIDE widthLiftPlan's domain keep the historic per-arm
      // widthCoerce probe (first match): index-signature record arms (the
      // overflow CAPTURE helper owns their reshapes) and `any[]` arms
      // (the island-boundary per-element lift). Bounded to those arm
      // shapes so the plan's ambiguity rule for record/array lifts is
      // never undone by a first-match fallback.
      {
        const def = this.unions.get(expected.unionId);
        if (def) {
          for (let i = 0; i < def.arms.length; i++) {
            const arm = def.arms[i]!;
            const boundaryArm =
              (arm.kind === "record" && this.shapes.get(arm.shapeId)?.indexValue !== undefined) ||
              (arm.kind === "array" && arm.elem.kind === "jsval");
            if (!boundaryArm) continue;
            const w = this.widthCoerce(expr, arm);
            if (w) {
              return { kind: "unionWrap", unionId: expected.unionId, tag: i, value: w, type: expected, loc: expr.loc };
            }
          }
        }
      }
      // A checker-approved value the union CANNOT represent: a unit
      // (`getV(): Foo | Bar { return null! }`, `null as any as T`), or a
      // record/array with NO width-lift candidate at all (`{} as
      // InstanceOne | InstanceTwo`). Every one is a LYING assertion —
      // tsc accepted the flow only through a cast/assertion our arm list
      // proves impossible — so it compiles to the stranded-arm TRAP
      // (divergence 38's stance: the catchable TypeError at the flow,
      // where Node lets the impossible value ride). AMBIGUOUS width
      // candidates stay compile fences: honest code lands there.
      {
        const trap = this.strandedCoercionTrap(expr, expected, expr.loc);
        if (trap) return trap;
      }
      return expr;
    }
    return { kind: "unionWrap", unionId: expected.unionId, tag, value: expr, type: expected, loc: expr.loc };
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    coerceToExpected: (typeof lwCoercePart)["coerceToExpected"];
  }
}
