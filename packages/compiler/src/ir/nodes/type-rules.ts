/* Questions about IR types: supported map keys, set elements, map and
 * index values, func-set union arms, typeKey and typeEquals, the pure
 * arity drop, and which types are reference-counted. */
import { type IrType, isUnitType } from "./types.js";

/** The Map KEY fence (object keys, docs/design/object-keys.md): every
 * value kind a Map key can hold with SameValueZero — numbers, strings and
 * booleans by value, every object kind by identity (records, class
 * instances, arrays, functions, maps, sets, regexes, handles...), unions
 * of those arm by arm, and dynamic values (`any`/`unknown`/`object`)
 * through the dynamic world's own SameValueZero. Out: the kinds that are
 * not values a program can hand a Map (void, the unit kinds alone, a catch
 * binding, generators). Set ELEMENTS use the same fence. The legacy c and
 * llvm emitters handle only the string/number/handle kinds and refuse the
 * rest in their own emitters (ungated, retiring at N4). */
export function isSupportedMapKey(t: IrType): boolean {
  switch (t.kind) {
    case "void":
    case "voidResult":
    case "voidValue":
    case "undefinedT":
    case "nullT":
    case "caught":
    case "generator":
      return false;
    default:
      return true;
  }
}

/** The Set ELEMENT fence — exactly Map's key fence (a set is hashed
 * storage of its elements as a map is of its keys). */
export function isSupportedSetElem(t: IrType): boolean {
  return isSupportedMapKey(t);
}

/** Keys that need no identity-hash slot anywhere: compared by value (a
 * boolean through its own one-instruction helpers) or, for the handle
 * kinds, by reference with
 * the pre-object-keys hashes. A module whose keys are all of these keeps
 * its pre-object-keys layout. */
export function isPrimitiveMapKey(t: IrType): boolean {
  return t.kind === "f64" || t.kind === "string" || t.kind === "bool" || t.kind === "symbol" || t.kind === "netServer" || t.kind === "bigint";
}

/** The Map VALUE fence: scalars plus every refcounted kind EXCEPT
 * func/promise/dyn/jsval (and map itself — no maps of maps).
 * Record/object/union values can point back at the map holding them, which
 * is exactly why ref-valued maps are cycle-capable (see the backend's
 * cycle analysis and docs/memory.md). Shared frontend/validator. */
export function isSupportedMapValue(t: IrType, dynOk = false): boolean {
  switch (t.kind) {
    // The dynamic value (WasmGC lanes, `dynOk`): Map<string, Row> where Row
    // is a record the program shares with dynamic code (a drizzle row with
    // a Date member) — the index-signature overflow's own value kind.
    case "dyn":
      return dynOk;
    case "f64":
    case "string":
    case "bool":
    case "record":
    case "object":
    case "union":
    case "array":
      return true;
    // A spawned child handle (Map<string, ChildProcess> — the mdns
    // publisher registry): an ordinary refcounted pointer value (the
    // scr_child_retain/release adapters), stored and read like any ref.
    // It holds closures only until its terminal event fires (then drops
    // them), so a child in a map cannot cycle through the map; the RC
    // adapters handle its lifetime.
    case "child":
      return true;
    // A SecureContext handle (Map<string, tls.SecureContext> — the SNI
    // callback's per-hostname cache): immutable, holds no references —
    // the same ordinary refcounted pointer story as child, without even
    // the pre-settle closures.
    case "secureCtx":
      return true;
    // A promise (Map<string, Promise<SecureContext>> — the SNI callback's
    // in-flight dedupe map): refcounted, with trace/cycle support already
    // in place (scr_promise_trace_v — the race machinery's refcounting).
    // It holds reaction closures only until it settles (settled promises
    // drop them), so the child rule's temporary-cycle story applies: a
    // pending promise whose callbacks capture the map is a cycle only
    // until settlement, and the collector handles the never-settling case.
    case "promise":
      return true;
    // A class object (Map<string, typeof Shape> — the registry/factory
    // idiom): an immortal static behind no-op RC adapters — it holds no
    // references at all, so no trace, no cycles, ever.
    case "classval":
      return true;
    // A regex (Map<string, RegExp> — the per-EOL pattern table): the
    // array-element story (scr_regex retain/release adapters, no trace —
    // a regex holds no references), map form.
    case "regex":
      return true;
    // Nested containers and functions (object keys unit, wasm lanes):
    // Map<string, Set<number>>, Map<string, (s: string) => void>. The
    // WasmGC collector traces them like any other ref value.
    case "map":
    case "set":
    case "func":
    // BigInt values (Map<string, bigint>): immutable, no references.
    case "bigint":
      return true;
    default:
      return false;
  }
}

/** The INDEX-SIGNATURE value fence (`{ [k: string]: V }` shapes): the map
 * VALUE kinds — the overflow portion IS a string-keyed map — plus dyn
 * (`unknown`, an unknown-valued pricing-table shape: overflow reads surface ordinary
 * dyn values validated by the usual checked casts) and three kinds the
 * overflow store carries that user Maps don't admit yet:
 *   func — `Record<string, () => void>`, the command-registry pattern
 *          (scr_closure adapters; closures are cycle-headered and traced,
 *          so a handler capturing its own registry collects)
 *   map/set — `Record<string, Map<K, V>>`/`Record<string, Set<T>>`
 *          nested-container tables (scr_map adapters; a map value's own
 *          cycle capability propagates through the trace fixpoint)
 * Nested index-signature RECORDS ride the record kind like any other.
 * Shared frontend (mapType) / validator. */
export function isSupportedIndexValue(t: IrType): boolean {
  return (
    t.kind === "dyn" ||
    t.kind === "func" ||
    t.kind === "map" ||
    t.kind === "set" ||
    isSupportedMapValue(t)
  );
}

/** The union FUNC/SET-arm sibling rule, shared by the frontend's union
 * builders and the validator: FUNC arms are valid beside ANY sibling —
 * `typeof x === "function"` narrows against data arms, unit tag tests
 * cover the nullable-callback shape, and between func arms closures
 * compare by pointer identity per tag (unionEq), so `x === String` is the
 * narrowing (the primitive-constructor tables' `StringConstructor |
 * NumberConstructor` field, and LinkOptions' `false | ((s: string) =>
 * string)`). A SET arm keeps the unit-only rule (no narrowing test
 * against data arms). */
export function unionFuncSetArmsOk(arms: IrType[]): boolean {
  return arms.every(
    (a, i) => (a.kind !== "set" && a.kind !== "map") || arms.every((b, j) => j === i || isUnitType(b)),
  );
}

/** Canonical, injective text form of an IrType — the building block of
 * shape/union identity keys, generic-function instantiation keys, and the
 * backend's per-type helper interning (jsonStringify/dynCheck walkers).
 * Nested records/unions are represented by their (already interned, already
 * canonical) shapeId/unionId, so keys stay finite and comparable. Lives in
 * the IR (not the frontend) because both ends need it. */
export function typeKey(t: IrType): string {
  switch (t.kind) {
    case "f64":
    case "string":
    case "bool":
    case "regex":
    case "url":
    case "searchParams":
    case "symbol":
    case "bigint":
    case "stats":
    case "spawnRes":
    case "child":
    case "netServer":
    case "netSocket":
    case "http2Session":
    case "http2Stream":
    case "dgramSocket":
    case "testCtx":
    case "httpReq":
    case "httpRes":
    case "httpClientReq":
    case "secureCtx":
    case "fsWatcher":
    case "fileHandle":
    case "childStream":
    case "procStream":
    case "dyn":
    case "jsval":
    case "caught":
    case "void":
    case "voidResult":
    case "voidValue":
      return t.kind;
    case "undefinedT":
      return "undefined";
    case "nullT":
      return "null";
    case "array":
      return `array<${typeKey(t.elem)}>`;
    case "bytes":
      return `bytes<${t.elem}>`;
    case "arraybuffer":
      return "arraybuffer";
    case "map":
      return `${t.weak === true ? "weak" : ""}map<${typeKey(t.key)},${typeKey(t.value)}>`;
    case "set":
      return `${t.weak === true ? "weak" : ""}set<${typeKey(t.elem)}>`;
    case "func":
      return `func(${[
        ...t.params.map((p, i) => (t.restAbi === "array" && i === t.params.length - 1 ? `...${typeKey(p)}` : typeKey(p))),
        ...(t.rest && t.restAbi !== "array" ? [t.restAbi === "jsval" ? "...jsval[]" : "...dyn[]"] : []),
      ].join(",")})=>${typeKey(t.ret)}`;
    case "object":
      return `object:${t.className}`;
    case "classval":
      return `classval:${t.className}`;
    case "record":
      return `record:${t.shapeId}`;
    case "union":
      return `union:${t.unionId}`;
    case "promise":
      return `promise<${typeKey(t.inner)}>`;
    case "generator":
      return `generator<${typeKey(t.yieldT)},${typeKey(t.retT)},${typeKey(t.nextT)}>`;
    default: {
      const _exhaustive: never = t;
      void _exhaustive;
      throw new Error("unreachable");
    }
  }
}

/** A rest-marked func type whose rest container is its LAST DECLARED
 * parameter (restAbi "jsval" or "array", types.ts): a call through the
 * value packs the surplus arguments into that slot. */
export function spellsRest(t: IrType & { kind: "func" }): boolean {
  return t.rest === true && t.restAbi !== undefined;
}

/** The dyn-rest form: a rest-marked func type whose trailing dyn-array
 * slot is HIDDEN (not in `params`) and filled only by the boxed call
 * thunk. */
export function hidesRest(t: IrType & { kind: "func" }): boolean {
  return t.rest === true && t.restAbi === undefined;
}

export function typeEquals(a: IrType, b: IrType): boolean {
  if (a.kind === "array") return b.kind === "array" && typeEquals(a.elem, b.elem);
  if (a.kind === "bytes") return b.kind === "bytes" && a.elem === b.elem;
  if (a.kind === "map") {
    return b.kind === "map" && (a.weak === true) === (b.weak === true) && typeEquals(a.key, b.key) && typeEquals(a.value, b.value);
  }
  if (a.kind === "set") return b.kind === "set" && (a.weak === true) === (b.weak === true) && typeEquals(a.elem, b.elem);
  if (a.kind === "func") {
    return (
      b.kind === "func" &&
      a.params.length === b.params.length &&
      (a.rest === true) === (b.rest === true) &&
      a.restAbi === b.restAbi &&
      a.params.every((p, i) => typeEquals(p, b.params[i]!)) &&
      typeEquals(a.ret, b.ret)
    );
  }
  if (a.kind === "object") return b.kind === "object" && a.className === b.className;
  if (a.kind === "classval") return b.kind === "classval" && a.className === b.className;
  // The frontend deduplicates shapes structurally (one shapeId per canonical
  // field list), so id equality IS structural equality.
  if (a.kind === "record") return b.kind === "record" && a.shapeId === b.shapeId;
  // Unions are interned like shapes: one unionId per canonical arm list.
  if (a.kind === "union") return b.kind === "union" && a.unionId === b.unionId;
  if (a.kind === "promise") return b.kind === "promise" && typeEquals(a.inner, b.inner);
  if (a.kind === "generator") {
    return (
      b.kind === "generator" &&
      typeEquals(a.yieldT, b.yieldT) &&
      typeEquals(a.retT, b.retT) &&
      typeEquals(a.nextT, b.nextT)
    );
  }
  return a.kind === b.kind;
}

/** Board #85's scope predicate: true exactly when widening a `src`
 * function type into a `dst` slot is a PURE arity-drop — `dst` has
 * STRICTLY MORE params than `src`, every param `src` DOES declare is
 * typeEquals-IDENTICAL to `dst`'s same-position param (not merely
 * coercible — no wrap, no narrow, no dyn crossing), and the return
 * types are typeEquals-IDENTICAL (or both void). No rest on either
 * side (packs don't line up mechanically — the existing funcCoerceAdapter
 * fence). This is deliberately NARROWER than cleanFuncAdaptable/
 * coercibleValue: those admit real value-shape coercion on shared
 * params/results (union wraps, dyn boundary crossings, checked narrows)
 * and the "stranded" trap-only dispositions bivariant checker slack
 * admits — none of which correspond to any real JS runtime behavior, so
 * a wrapper still gets minted for them (board #89 tracks their identity
 * residual). ONLY the shape covered here — where NOTHING besides the
 * trailing param count differs — is the invocation-arity fact Node's own
 * "extra arguments ignored" rule already covers with zero JS-level value
 * conversion, which is why it alone gets the identity-preserving
 * `arityWiden` node instead of a funcCoerceAdapter wrapper. Single
 * source of truth for both producers (lowerer.ts's coerceToExpected and
 * widthLiftPlan) and the validator (validate.ts) — never reimplement
 * this check inline. */
export function pureArityDrop(src: IrType, dst: IrType): boolean {
  return (
    src.kind === "func" &&
    dst.kind === "func" &&
    src.rest !== true &&
    dst.rest !== true &&
    src.params.length < dst.params.length &&
    src.params.every((p, i) => typeEquals(p, dst.params[i]!)) &&
    typeEquals(src.ret, dst.ret)
  );
}

/** True for types whose values are heap-allocated and reference-counted.
 * The single dispatch point for the backend's RC machinery: retains,
 * releases, frame/scope tracking, and NULL-initialized locals all key off
 * this — adding a refcounted kind must not grow new per-kind checks outside
 * the type-directed helpers. */
export function isRefCounted(t: IrType): boolean {
  return (
    t.kind === "string" ||
    t.kind === "array" ||
    t.kind === "map" ||
    t.kind === "set" ||
    // Every regex value is an immortal interned literal today, so its
    // retains/releases are no-ops — riding the uniform machinery anyway
    // means dynamic construction can arrive without a redesign.
    t.kind === "regex" ||
    // URL, Stats, and spawnSync-result instances are ordinary refcounted
    // heap values (immutable, no cycles — strings/scalars inside only).
    t.kind === "url" ||
    // URLSearchParams lists are ordinary refcounted heap values (strings
    // plus at most the owning-URL edge — no cycles).
    t.kind === "searchParams" ||
    // Symbols are the same story: immutable identity values holding at
    // most two strings.
    t.kind === "symbol" ||
    // BigInts are immutable heap values (wasm lanes only).
    t.kind === "bigint" ||
    t.kind === "stats" ||
    t.kind === "spawnRes" ||
    t.kind === "child" ||
    // net handles are refcounted like child (listeners drop at settle,
    // so lean allocation — see the IrType comment).
    t.kind === "netServer" ||
    t.kind === "netSocket" ||
    // h2 sessions/streams are refcounted like the net pair (listeners
    // drop at settlement; the session→stream↔session cycle breaks there).
    t.kind === "http2Session" ||
    t.kind === "http2Stream" ||
    t.kind === "dgramSocket" ||
    // TestContext handles are refcounted like dgramSocket (the runner
    // tree owns children; no cycles through the handle).
    t.kind === "testCtx" ||
    t.kind === "httpReq" ||
    t.kind === "httpRes" ||
    t.kind === "httpClientReq" ||
    // SecureContext handles are refcounted like url/stats (immutable, no
    // cycles — parsed cert/key material inside only).
    t.kind === "secureCtx" ||
    // FSWatcher handles are refcounted like child (listeners drop at
    // close, so lean allocation — see the IrType comment).
    t.kind === "fsWatcher" ||
    t.kind === "fileHandle" ||
    // Child-output streams are refcounted like child (listeners drop at
    // EOF — see the IrType comment).
    t.kind === "childStream" ||
    // Typed arrays / Buffers are ordinary refcounted heap values (mutable,
    // no cycles — raw bytes inside only).
    t.kind === "bytes" ||
    t.kind === "func" ||
    t.kind === "object" ||
    // Every class object is an immortal emitted static, so its
    // retains/releases are no-ops — riding the uniform machinery (the
    // regex-literal stance) keeps every container and box path unchanged.
    t.kind === "classval" ||
    t.kind === "record" ||
    // The union CONTAINER is heap/refcounted regardless of which arm it
    // holds (uniform representation keeps the RC discipline simple).
    t.kind === "union" ||
    t.kind === "promise" ||
    // A generator object is a refcounted handle over its paused fiber and
    // typed channel slots (ScrGen — lean allocation, no cycle header).
    t.kind === "generator" ||
    // A dyn value is a refcounted JSON dyn tree (ScrDyn).
    t.kind === "dyn" ||
    // An island value is a refcounted cell owning one engine value.
    t.kind === "jsval" ||
    // A catch binding is a refcounted snapshot box (ScrCaught).
    t.kind === "caught"
  );
}
