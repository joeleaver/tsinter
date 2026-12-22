/* jsval marshaling into the island: jsvalIn and its boundary fences (one
 * call-time fence stub per function definition, a function value the
 * JS deferral gate fences at call time), and a static RegExp crossing
 * as a fresh engine RegExp. */
import { isVoidHeld } from "../thenables/void-narrow.js";
import { pureReemittable } from "../exprs/operands.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  FN_PROTO_STUB,
  IrExpr,
  JSVAL,
  MAX_ISLAND_CALLBACK_ARITY,
  STRING,
  VOID,
  canMarshalTypedFuncIntoIsland,
  islandPromisePayloadTag,
  isUnitType,
} from "../../../ir/nodes.js";
import { boundaryIntoIslandMsg } from "../surfaces/island.js";
import { liftForwarded } from "../island-views/forwarded.js";
import { symbolsLiftByValue } from "../island-views/view-of.js";
import { classLiftIn, fencedValue, flushUnviewableClasses } from "../class-views.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { boxFactsOf, evaluatedOnce, fnDefinitionOf } from "../fn-box-facts.js";
import { esFuncNameOf } from "../fn-names.js";
import { regexCrossingChecked } from "../regex/crossing.js";
import { crossesGivingThenable } from "../thenables/island.js";
import { unitEffects } from "../unit-values.js";

/** Marshal a static value into the island (--dynamic): primitives by
   * value, JSON-safe composites as a deep copy (the documented aliasing
   * divergence). Values with no island representation — closures, class
   * instances, promises, un-validated 'unknown' — are rejected with the
   * boundary message. */
  /** The call-time deferral of a FUNC-value island crossing in a JS
   * source: captures the just-recorded diagnostic into the runtime-fence
   * ledger and answers a marshaled host closure that THROWS it when
   * invoked — building the value compiles; only a call through the
   * island stops the run. Null (caller rethrows) outside the JS deferral
   * gate: TypeScript sources, probe mode, ICEs. */
  /** One call-time fence stub per function DEFINITION (lazily, a module-
   * level closure): every crossing of that definition's function object,
   * whatever path reached it (a let, a namespace import, the definition in
   * place), shares it, so `===` and properties set through one reference
   * hold as in Node. */
  const stubs = new WeakMap<Lowerer, Map<ts.Node, string>>();

  export function stubByDefinition(L: Lowerer): Map<ts.Node, string> {
    let m = stubs.get(L);
    if (m === undefined) {
      m = new Map();
      stubs.set(L, m);
    }
    return m;
  }

  export function islandFuncValueFence(L: Lowerer, err: unknown, diagsBefore: number, node: ts.Node): IrExpr | null {
    if (
      !(err instanceof PoisonError) ||
      !isJsSourceFile(node.getSourceFile()) ||
      L.diagSink !== null ||
      L.diags.length <= diagsBefore ||
      L.diags.slice(diagsBefore).some((d) => d.code === "SC9001")
    ) {
      return null;
    }
    const captured = L.diags.splice(diagsBefore);
    L.runtimeFences.discardNode(node);
    L.runtimeFences.record("rejected", ...captured);
    const first = captured[0]!;
    const pos = ts.getLineAndCharacterOfPosition(
      L.program.getSourceFile(first.loc.file) ?? node.getSourceFile(),
      first.loc.start,
    );
    const loc = locOf(node);
    // Identity comes from the definition: a value whose definition the
    // lowering cannot name (a property read, a rebound let, a choice made
    // at run time) would cross as a fresh box and compare unequal where
    // Node compares equal, so it stops by name at the crossing instead.
    // A definition evaluated more than once (inside a function body or a
    // loop) is a new object each time in Node: one stub would compare
    // equal and share properties, so it stops by name too.
    const def = fnDefinitionOf(L, node);
    if (def === undefined) {
      return fencedValue(L, { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc } as IrExpr, "SC1090",
        `a function value whose definition this build cannot see crossing into dynamic code (its identity, name and length could not match Node) is not supported yet [SC1090 at ${loc.file}:${ts.getLineAndCharacterOfPosition(node.getSourceFile(), node.getStart()).line + 1}]`, loc);
    }
    if (!evaluatedOnce(def)) {
      return fencedValue(L, { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc } as IrExpr, "SC1090",
        `a function value defined inside a function body or a loop crossing into dynamic code (each evaluation is a new function object in Node; this build's stand-in would be one shared object) is not supported yet [SC1090 at ${loc.file}:${ts.getLineAndCharacterOfPosition(node.getSourceFile(), node.getStart()).line + 1}]`, loc);
    }
    const reused = stubByDefinition(L).get(def);
    const fnName = reused ?? `%fn${L.lambdaCounter++}_islfence`;
    if (reused === undefined) stubByDefinition(L).set(def, fnName);
    if (reused === undefined) L.liftedFns.push({
      name: fnName,
      params: [],
      returnType: VOID,
      locals: [],
      captures: [],
      body: [
        {
          kind: "runtimeFence",
          code: first.code,
          message: `${first.message} [${first.code} at ${first.loc.file}:${pos.line + 1}]`,
          loc,
        },
      ],
      loc,
    });
    // The stub stands for the function `node` names: its box reports that
    // definition's name, length, kind and source (Node's answers); only a
    // call through it stops by name.
    const facts = boxFactsOf(L, node);
    return {
      kind: "jsMarshal",
      value: { kind: "closure", fnName, captures: [], type: { kind: "func", params: [], ret: VOID }, loc },
      ...(facts ?? { fnProto: FN_PROTO_STUB }),
      type: JSVAL,
      loc,
    };
  }

  export function jsvalIn(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
    if (e.type.kind === "jsval") return e;
    // A `() => void` call's value: what it gave, as the dynamic value
    // (thenables/void-narrow.ts).
    if (isVoidHeld(L, e)) return L.coerceToExpected(e, JSVAL);
    const forwarded = liftForwarded(L, e, e.loc);
    if (forwarded !== null) return forwarded;
    // Unit values (`undefined` / `null` in an 'any' slot): the engine's own
    // units, after the value's effects (a comma expression ending in one,
    // `(f(), undefined)`, GH #163); a literal has none.
    if (isUnitType(e.type)) {
      const unit: IrExpr = { kind: "jsOp", op: e.type.kind === "undefinedT" ? "undefLit" : "nullLit", args: [], type: JSVAL, loc: e.loc };
      const effects = unitEffects(e, e.loc);
      return effects.length === 0 ? unit : { kind: "seqExpr", stmts: effects, result: unit, type: JSVAL, loc: e.loc };
    }
    // The one-world lanes without the engine: a function crosses as the
    // checked-dynamic box (named, one box per closure identity — what an
    // `unknown` crossing always built), and a typed value the island
    // cannot view (a class instance, a Map/Set, a record holding one, an
    // accessor record) crosses as the checked-dynamic copy S014 made,
    // which S125 (c) judges like every copy. The \$dyn value IS the
    // island value.
    // A class instance shares as its live view (class-views.ts).
    {
      const lifted = classLiftIn(L, e, e.loc);
      if (lifted) return lifted;
    }
    {
      const boxed = L.oneWorldDynFrom(e, node);
      if (boxed) return boxed;
    }
    if (e.type.kind === "dyn") {
      // A CHECKED-DYNAMIC value entering the island: the dyn tree
      // deep-copies into engine values — exactly coerceToExpected's
      // jsval-IN rule (data kinds only; a dyn carrying a boxed
      // function/handle throws the catchable TypeError at runtime).
      return { kind: "jsMarshal", value: e, type: JSVAL, loc: e.loc };
    }
    // Closures cross INTO the island as host functions — THE package
    // callback pattern (`.action((a, b) => ...)`). Unannotated params stay
    // 'any' (contextual typing against package signatures) and pass through
    // as handles; TYPED params convert at call time through the validated-
    // exit machinery (strict primitives, JSON round-trip composites,
    // `T | undefined` taking the undefined arm for an absent argument), so
    // a conversion failure throws back into the island as a TypeError.
    // Anything outside both shapes gets the specific fix, not the generic
    // boundary recitation.
    if (
      e.type.kind === "func" &&
      !canMarshalTypedFuncIntoIsland(e.type, (id) => L.shapes.get(id), (id) => L.unions.get(id)) &&
      !crossesGivingThenable(L, e.type)
    ) {
      const diagsBefore = L.diags.length;
      try {
        L.unsupported(
          "SC1090",
          node,
          `functions with this signature crossing into dynamically-executed code ` +
            `(a callback passed to a package/'any' API may take 'any' parameters — ` +
            `leave them unannotated so contextual typing keeps them 'any' — or parameters ` +
            `convertible at the boundary (number, string, boolean, JSON-safe ` +
            `records/arrays/unions, 'T | undefined'), and return 'any', void, number, ` +
            `string, boolean, a JSON-safe composite, or a Promise of the primitive kinds${
              e.type.kind === "func" && e.type.params.length > MAX_ISLAND_CALLBACK_ARITY
                ? `; at most ${MAX_ISLAND_CALLBACK_ARITY} parameters`
                : ""
            })`,
        );
      } catch (err) {
        // JS sources defer the crossing like a statement fence, one level
        // deeper: the slot receives a host closure that THROWS the
        // diagnostic when INVOKED (the withPlugins aggregation shape —
        // wrappers built at module init around functions the smoke path
        // never calls). TypeScript and probe mode keep the poison.
        const fence = islandFuncValueFence(L, err, diagsBefore, node);
        if (fence) return fence;
        throw err;
      }
    }
    // A STATIC promise crossing INTO the island: a real engine thenable
    // settled when the scriptc promise settles (the async-callback return
    // bridge, scr_jsval_from_promise) — the loadBuiltinPlugins cache
    // shape and the island Promise.all arm's static entries. Only
    // fulfillments in the bridge's payload domain cross; the rest keep
    // the boundary fence below with the promise type named.
    if (e.type.kind === "promise" && islandPromisePayloadTag(e.type.inner) !== null) {
      return { kind: "jsMarshal", value: e, type: JSVAL, loc: e.loc };
    }
    if (e.type.kind !== "func" && !L.boundarySafe(e.type)) {
      // A RegExp crossing INTO the island (`z.string().regex(/^a+$/)` —
      // the validation-pattern argument): the engine compiles its own
      // from source+flags. A fresh engine RegExp per marshal — identity
      // and lastIndex state do not cross (SEMANTICS.md). Only literal
      // and pure-read spellings lower (the rebuild reads the operand
      // twice); computed regex values keep the boundary fence.
      if (e.type.kind === "regex") {
        if (L.regexSharesIntoDynamic()) return L.jsvalLiftExpr(e, e.loc);
        const re = islandRegexpOf(e, L);
        if (re) return re;
      }
      // jsval-BEARING composites (an `any[]` value, a record holding one)
      // have no JSON marshal but an honest per-field/per-element island
      // construction — the same lift the implicit coercion path uses.
      if (L.jsvalLiftable(e.type)) return L.jsvalLiftExpr(e, e.loc);
      // One world: a typed record or array (functions inside included)
      // shares as its live view, or a fresh literal builds as the dynamic
      // object Node would build (unit H, SEMANTICS.md S115 (a)).
      // A symbol it holds lifts only by value (GH #627): typed storage
      // holding one keeps the refusal below.
      if (L.sharedDynamic && !L.engine && (e.type.kind === "record" || e.type.kind === "array") && symbolsLiftByValue(L, e)) return L.jsvalLiftExpr(e, e.loc);
      flushUnviewableClasses(L, e.type);
      L.unsupported("SC1090", node, boundaryIntoIslandMsg(L.fmt(e.type)));
    }
    // U1a: a marshaled function carries its binding's spelling (S020).
    const fnName = L.sharedDynamic && e.type.kind === "func" ? esFuncNameOf(L, node) : null;
    return { kind: "jsMarshal", value: e, ...(fnName !== null ? { fnName } : {}), type: JSVAL, loc: e.loc };
  }

/** A static RegExp value as a fresh ENGINE RegExp — `new RegExp(source,
   * flags)` in the island, the pattern TEXT crossing (both worlds compile
   * the ES-spec grammar). Literals rebuild from their own pattern/flags;
   * pure reads (a regex-typed binding) read the source/flags intrinsics —
   * the rebuild emits the operand twice, so effectful producers return
   * null into the caller's boundary fence. */
  export function islandRegexpOf(e: IrExpr, L: Lowerer): IrExpr | null {
    if (e.type.kind !== "regex") return null;
    const loc = e.loc;
    let src: IrExpr;
    let flags: IrExpr;
    if (e.kind === "regexLit") {
      src = { kind: "strLit", value: e.pattern, type: STRING, loc };
      flags = { kind: "strLit", value: e.flags, type: STRING, loc };
    } else if (pureReemittable(e)) {
      // Board #301: lastIndex cannot be shared across the rebuild — a
      // global/sticky value (or a nonzero lastIndex) throws by name.
      src = { kind: "regexIntrinsic", method: "source", receiver: regexCrossingChecked(L, e), args: [], type: STRING, loc };
      flags = { kind: "regexIntrinsic", method: "flags", receiver: e, args: [], type: STRING, loc };
    } else {
      return null;
    }
    const ctor: IrExpr = { kind: "jsOp", op: "globalGet", name: "RegExp", args: [], type: JSVAL, loc };
    return {
      kind: "jsOp",
      op: "construct",
      args: [
        ctor,
        { kind: "jsMarshal", value: src, type: JSVAL, loc },
        { kind: "jsMarshal", value: flags, type: JSVAL, loc },
      ],
      type: JSVAL,
      loc,
    };
  }
