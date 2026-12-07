/* The dynamic island (the JS engine): the IrJsOp surface and its
 * result kinds, and which values may cross into and out of the island
 * (callbacks, promises, marshalled values). */
import type { IrRecordShape } from "./classes.js";
import { isJsonSafeType } from "./dyn.js";
import type { IrExpr } from "./expr.js";
import type { IrUnionDef } from "./module.js";
import { type IrType, isUnitType } from "./types.js";

/** The island operation set. Grouped by result type — see the jsOp node
 * doc. A closed union: every member has a lowering rule in the frontend,
 * a validation rule, and a scr_jsval_* implementation in scr_island.c. */
export type IrJsOp =
  | "add" | "sub" | "mul" | "div" | "mod" | "pow"
  | "neg" | "plus"
  | "lt" | "le" | "gt" | "ge" | "eq" | "neq"
  /** `v instanceof C` where BOTH sides are island values (a package-
   * exported class as the RHS): the spec's InstanceofOperator in the
   * engine, Symbol.hasInstance included; a non-object RHS throws the
   * engine's own TypeError, bridged catchably. */
  | "instanceOf"
  | "truthy" | "not" | "typeof" | "toStr"
  | "getProp" | "setProp" | "getIdx" | "setIdx"
  | "callMethod" | "callFn"
  /** Spread application on an island callee — `f(...pre, ...s)`, the
   * rest-forwarding idiom (`(...args) => g(...args)` under --dynamic).
   * Args are exactly (callee, pre, spread): `pre` is the engine array of
   * leading fixed arguments (jsOp arrLit), `spread` the spread source;
   * `name` carries the spread expression's source spelling (V8's nullish
   * spread-call TypeError spells it). The prelude helper uses REAL spread
   * syntax, so iterator protocols are the engine's own, with guards
   * front-running V8's exact spread-call TypeError texts. May throw.
   * The METHOD form (board #243, `o.m(...pre, ...s)` / `o["m"](...)`)
   * takes five args: (receiver, pre, spread, method-name strLit marshal,
   * callee-spelling strLit marshal) — the member is read from the
   * receiver and called with `this` = the receiver; the spelling names
   * a non-callable member in "<x> is not a function". */
  | "callSpread"
  /** `new X(...)` where X is jsval-typed (package-declared classes):
   * JS_CallConstructor — args are the callee then the constructor
   * arguments, mirroring callFn. */
  | "construct"
  /** A member of the engine's global object by name (Math, parseFloat, ...)
   * — the receiver/callee for the island-backed ambient surface. Zero args;
   * `name` carries the global's identifier. May-throw for uniformity with
   * the other engine entries (the emitter's pending check runs after it). */
  | "globalGet"
  /** Island-native literals: an object literal / array literal whose
   * contextual type is `any` builds directly in the engine — objLit args
   * are alternating key/value jsvals (keys are marshaled strings), arrLit
   * args are the elements. Never throw. */
  | "objLit" | "arrLit"
  /** The engine-native TemplateStringsArray for an ISLAND TAG call: args
   * are 2n marshaled strings — n cooked then n raw — building a fresh
   * engine array whose `.raw` carries the raw spellings (tags dispatch on
   * it). Never throws. */
  | "tplStrings"
  /** Spread completion for an island-native object literal: copies
   * args[1]'s own enumerable properties onto args[0] (the spec's
   * CopyDataProperties — the engine's own Object.assign; null/undefined
   * sources spread nothing) and answers args[0] for chaining. May throw
   * (getters run). */
  | "objSpread"
  /** Accessor completion for an island-native object literal: defines a
   * GETTER property on args[0] (the object) — args are (obj, key string
   * marshal, getter function handle) — and answers the same object (the
   * chainable spelling: `defineGetter(objLit(...), k, f)`). The
   * self-referential doc-printer root-indent shape. Never throws. */
  | "defineGetter"
  /** The engine's own undefined / null as island values (zero args, never
   * throw): the unit arms of a union marshaling IN (`string | undefined`
   * into an 'any' slot — the undefined arm IS the engine undefined), and
   * conceptually the unit path of `x?.y` on 'any' (the emitter inlines
   * that one). */
  | "undefLit" | "nullLit"
  /** GetIterator over an island value — the for-of head over 'any' (the
   * engine's own protocol lookup; V8's not-iterable TypeError on refusal).
   * The loop drives next() through callMethod and reads value/done with
   * getProp/truthy. */
  | "iterNew"
  /** `o.name?.(...)` — the optional METHOD call on an island receiver: a
   * nullish member answers the engine's undefined, anything else calls
   * with `this = o` (JS-exact; non-callables throw in the engine). */
  | "optCallMethod";

/** Result-type rule for each island op (the validator enforces it; the
 * frontend constructs nodes with exactly these). */
/** GH #133: the receiver of a KEYED READ an element call (`o[k](...)`,
 * `recvThis`) binds `this` to — a jsOp getIdx, a plain (non-optional)
 * dynKeyGet, or the one-world TypeScript read through the interned
 * `%idx.inherited.<n>(o, k)` helper (S015's U1a fence) — or null for any
 * other callee. */
export function keyedReadRecv(e: IrExpr): IrExpr | null {
  if (e.kind === "jsOp" && e.op === "getIdx" && e.args.length === 2) return e.args[0]!;
  if (e.kind === "dynKeyGet" && e.optional !== true) return e.value;
  if (e.kind === "call" && /^%idx\.inherited\.\d+$/.test(e.callee) && e.args.length === 2) return e.args[0]!;
  return null;
}

export function jsOpResultKind(op: IrJsOp): "jsval" | "bool" | "string" | "void" {
  switch (op) {
    case "add": case "sub": case "mul": case "div": case "mod": case "pow":
    case "neg": case "plus":
    case "getProp": case "getIdx": case "callMethod": case "callFn":
    case "callSpread":
    case "construct":
    case "globalGet":
    case "objLit": case "arrLit": case "defineGetter": case "tplStrings": case "objSpread":
    case "undefLit": case "nullLit":
    case "iterNew": case "optCallMethod":
      return "jsval";
    case "lt": case "le": case "gt": case "ge": case "eq": case "neq":
    case "instanceOf":
    case "truthy": case "not":
      return "bool";
    case "typeof": case "toStr":
      return "string";
    case "setProp": case "setIdx":
      return "void";
    default: {
      const _exhaustive: never = op;
      void _exhaustive;
      throw new Error("unreachable");
    }
  }
}

/** THE island boundary predicate: true when a static type can cross into
 * the island (jsMarshal — primitives by value, composites as deep JSON
 * copies) and back out (jsExit — strict primitive extraction, composites
 * through the dynCheck walker). Primitives are JSON-safe, so the rule
 * coincides with isJsonSafeType; it has its own name because the boundary
 * is its own concept — the frontend's implicit coercions, the explicit-cast
 * lowering, and the validator's jsMarshal/jsExit rules all ask this ONE
 * question, and the boundary rejection messages describe exactly this set. */
export function canCrossIslandBoundary(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): boolean {
  return isJsonSafeType(t, getRecord, getUnion);
}

/** True for a closure type that can cross INTO the island as a host
 * function: every parameter jsval (the engine's arguments pass through as
 * handles — no per-type extraction exists inside a host call) and the
 * result jsval, void, or a primitive (which marshals back by value —
 * `(x) => x * 2` on an 'any' x infers a number return). Contextual typing
 * produces exactly this shape for callbacks passed to package APIs
 * (`.action((a, b) => ...)` against `(...args: any[]) => void`). Arity is
 * capped by the runtime's host-call argument buffer (scr_island.c). */
export const MAX_ISLAND_CALLBACK_ARITY = 16;

export function canMarshalFuncIntoIsland(t: IrType): boolean {
  return (
    t.kind === "func" &&
    t.rest !== true &&
    t.params.length <= MAX_ISLAND_CALLBACK_ARITY &&
    t.params.every((p) => p.kind === "jsval") &&
    (t.ret.kind === "jsval" || t.ret.kind === "void" ||
      t.ret.kind === "f64" || t.ret.kind === "bool" || t.ret.kind === "string")
  );
}

/** Parameter types a TYPED closure may declare when it crosses INTO the
 * island as a host function: jsval params take the engine argument as a
 * handle (the all-'any' shape above); every other admitted type converts
 * AT CALL TIME through the validated-exit machinery — strict primitives,
 * JSON round-trip composites (the dynCheck walker: width-tolerant records,
 * path-annotated failures). On top of the jsExit set, a bare `T | undefined`
 * union is admitted here — an absent or undefined engine argument takes the
 * undefined arm, exactly the missing-optional-field rule (and exactly the
 * commander case: `.action((text: string | undefined, opts) => ...)` sees
 * undefined when the command argument is omitted). */
export function isIslandCallbackParamType(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): boolean {
  if (t.kind === "jsval") return true;
  if (isJsonSafeType(t, getRecord, getUnion)) return true;
  if (t.kind === "union") {
    // A bare undefined-armed union: every non-undefined arm must be
    // JSON-safe (arms never nest unions, so plain isJsonSafeType applies).
    const def = getUnion(t.unionId);
    return !!def && def.arms.every((a) => a.kind === "undefinedT" || isJsonSafeType(a, getRecord, getUnion));
  }
  return false;
}

/** Classify a typed island callback's RETURN for adapter synthesis: sync
 * kinds marshal back by value ('void'|'jsval'|'f64'|'bool'|'string' — the
 * canMarshalFuncIntoIsland set), 'json' marshals a JSON-safe composite
 * through the type-directed serializer + engine parse (the jsMarshal
 * composite path — commander's option-argument collectors return arrays
 * this way), and a Promise of the by-value kinds wraps as an engine
 * promise settled when the scriptc promise settles (async callbacks —
 * the `.action(async ...)` case). Null for anything else (Promise of
 * composites: still fenced). */
export function islandCallbackRet(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): { async: boolean; tag: "void" | "jsval" | "f64" | "bool" | "string" | "json" | "dyn" } | null {
  const tagOf = (r: IrType) =>
    r.kind === "void" || r.kind === "jsval" || r.kind === "f64" || r.kind === "bool" || r.kind === "string"
      ? r.kind
      : null;
  if (t.kind === "promise") {
    const tag = tagOf(t.inner);
    return tag ? { async: true, tag } : null;
  }
  const tag = tagOf(t);
  if (tag) return { async: false, tag };
  // A CHECKED-DYNAMIC result (a JS getter/callback whose inferred return
  // degraded — the doc-printer root-indent getter): the dyn value deep-
  // copies into the engine on return, exactly the jsMarshal dyn rule
  // (data kinds only; boxed functions/handles throw the catchable
  // TypeError). Sync only — no engine-promise tag exists for dyn values.
  if (t.kind === "dyn") return { async: false, tag: "dyn" };
  return isJsonSafeType(t, getRecord, getUnion) ? { async: false, tag: "json" } : null;
}

/** The TYPED extension of canMarshalFuncIntoIsland (a strict superset):
 * closures whose params are per-argument-convertible at call time
 * (isIslandCallbackParamType) and whose return classifies
 * (islandCallbackRet). Same arity cap — the runtime's host-call argument
 * buffer. Closures taking closures and 'unknown'-typed params stay fenced
 * (no per-type extraction exists for them inside a host call). */
export function canMarshalTypedFuncIntoIsland(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): boolean {
  if (t.kind !== "func") return false;
  // The ISLAND-REST form (`async (...args) =>` in JS under --dynamic —
  // the withPlugins wrapper): the trailing ABI param is the ENGINE array
  // of the call's surplus arguments; leading params convert per argument
  // like any typed callback. Plain rest signatures (dynRest, typed
  // rests) stay out — no completed-ABI spelling exists for them here.
  if (t.rest === true) {
    return (
      t.restAbi === "jsval" &&
      t.params.length >= 1 &&
      t.params.length <= MAX_ISLAND_CALLBACK_ARITY &&
      t.params[t.params.length - 1]!.kind === "jsval" &&
      t.params.slice(0, -1).every((p) => isIslandCallbackParamType(p, getRecord, getUnion)) &&
      islandCallbackRet(t.ret, getRecord, getUnion) !== null
    );
  }
  return (
    t.params.length <= MAX_ISLAND_CALLBACK_ARITY &&
    t.params.every((p) => isIslandCallbackParamType(p, getRecord, getUnion)) &&
    islandCallbackRet(t.ret, getRecord, getUnion) !== null
  );
}

/** The MARSHAL-direction boundary (jsMarshal): everything that can cross
 * out and back (canCrossIslandBoundary) plus qualifying closures — those
 * enter as host functions but never EXIT (jsExit keeps the narrower
 * predicate). */
export function canMarshalIntoIsland(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): boolean {
  return isJsonSafeType(t, getRecord, getUnion) || canMarshalFuncIntoIsland(t);
}

/** The EXIT-direction boundary (jsExit): everything round-trippable
 * (canCrossIslandBoundary) plus BARE undefined/null-armed unions whose
 * data arms are all JSON-safe — the engine's undefined takes the
 * undefined arm before the JSON detour (JSON cannot spell undefined, and
 * bare undefined-armed unions are JSON-unsafe for exactly that reason),
 * null and data ride the round trip into the union's dynCheck. The
 * package-API shape `result.headers` : `Record<string, string> |
 * undefined` is the motivating case. */
/** The static-promise→engine bridge's payload domain: the fulfillment
 * types a scriptc promise may deliver INTO the island as a real engine
 * thenable (scr_jsval_from_promise — the async-callback return bridge,
 * reused by promise VALUES crossing at jsvalIn edges and the island
 * Promise.all arm). Null = outside the domain (the boundary fence). */
export function islandPromisePayloadTag(
  inner: IrType,
): "void" | "f64" | "bool" | "string" | "jsval" | "jsvalArr" | null {
  switch (inner.kind) {
    case "void": return "void";
    case "f64": return "f64";
    case "bool": return "bool";
    case "string": return "string";
    case "jsval": return "jsval";
    case "array": return inner.elem.kind === "jsval" ? "jsvalArr" : null;
    default: return null;
  }
}

export function canExitIslandToType(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): boolean {
  if (canCrossIslandBoundary(t, getRecord, getUnion)) return true;
  // Uint8Array exits with a validated kind check + copy (engine Buffers
  // pass — they ARE Uint8Arrays); other element widths stay out.
  if (t.kind === "bytes" && t.elem === "u8") return true;
  // `any[]`-declared slots (the jsval-element-array spelling): the engine
  // array exits Array.isArray-gated, elements BY REFERENCE (identity
  // crosses; the withPlugins `loadPlugins(plugins)` boundary).
  if (t.kind === "array" && t.elem.kind === "jsval") return true;
  if (t.kind === "union") {
    const def = getUnion(t.unionId);
    if (!def || !def.arms.some((a) => a.kind === "undefinedT")) return false;
    if (def.arms.every((a) => isUnitType(a) || isJsonSafeType(a, getRecord, getUnion))) return true;
    // `any[] | undefined` (the defaulted-parameter spelling): exactly one
    // jsval-element-array data arm beside units — the engine's undefined
    // takes the undefined arm, everything else the array exit.
    const dataArms = def.arms.filter((a) => !isUnitType(a));
    return dataArms.length === 1 && dataArms[0]!.kind === "array" && dataArms[0]!.elem.kind === "jsval";
  }
  return false;
}
