/* The checked-dynamic (dyn) boundary and the JSON fences it shares with
 * jsonStringify: undefined-armed unions (optional-flavored slots), JSON-safe
 * types and their recursion budget, the dyn handle kinds, which typed
 * values convert to dyn, which dyn values check back to a type, and
 * function boxing and adaptation across it. */
import { type IrRecordShape, isNodeClassShape } from "./classes.js";
import type { IrUnionDef } from "./module.js";
import type { IrType } from "./types.js";

/** Array.prototype's methods a dynamic array has no implementation of: a
 * call stops the program by name, never with the "is not a function" Node
 * would not throw. */
export const DYN_ARRAY_UNSUPPORTED: ReadonlySet<string> = new Set([
  "copyWithin", "keys", "values", "entries", "toSpliced", "toLocaleString",
]);

/** True when a type is a union with an undefined arm — the optional-flavored
 * slot marker shared by the frontend (record literals may omit such fields)
 * and backends (JSON serializers DROP such fields when they hold undefined,
 * dynCheck builders produce the undefined arm for a MISSING key). Note the
 * question is about the TYPE, not a declaration's `?:` token: without
 * exactOptionalPropertyTypes, `{a?: string}` and `{a: string | undefined}`
 * are the same shape and behave identically — which is exactly Node's rule
 * (JSON.stringify drops ANY undefined-valued field, declared optional or
 * not). */
export function isUndefinedArmedUnion(
  t: IrType,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): boolean {
  if (t.kind !== "union") return false;
  const def = getUnion(t.unionId);
  return !!def && def.arms.some((a) => a.kind === "undefinedT");
}

/** True when a type is JSON-representable — the shared fence for
 * `jsonStringify` (what can be serialized) and `dynCheck` (what a dyn value
 * can be validated against): f64, string, bool, records, arrays, and unions
 * of those, recursively. Closures, class instances, dyn itself, and void are
 * not JSON. Registry lookups are parameters because the frontend holds
 * registries and the validator/backend hold maps. RECURSIVE shapes/unions
 * are handled COINDUCTIVELY (a revisited shape answers true — safety is
 * decided by the rest of the graph): a recursive TYPE is JSON-safe when
 * every reachable constituent is; a cyclic VALUE of such a type throws
 * Node's circular-structure TypeError at runtime instead. */
export function isJsonSafeType(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): boolean {
  return isJsonSafeAt(t, getRecord, getUnion, false, new Set(), 0);
}

/** A type a dynamic value can be checked against: JSON-safe data, whose
 * `void` and `undefined` places may hold what a `() => void` function gave
 * (isVoidValueShape), which no JSON writer writes field by field. */
export function isCheckableType(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
): boolean {
  return isJsonSafeAt(t, getRecord, getUnion, false, new Set(), 0, "kept");
}

/** The recursion behind isJsonSafeType. `inRecordField` is the ONE position
 * where an undefined arm is JSON-representable: an undefined-armed union as
 * a record field (the `a?: T` spelling) serializes by DROPPING the field
 * when it holds undefined and validates a MISSING key as the undefined arm
 * — both exactly Node. Everywhere else (a bare `T | undefined` value,
 * stringified whole or cast to) exactness is unreachable: Node's stringify
 * of bare undefined is not a string at all, and JSON text can never contain
 * a value that matches the arm. */
/** How deep isJsonSafeAt walks a type graph before answering false. */
export const JSON_SAFE_DEPTH_BUDGET = 400;

function isJsonSafeAt(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
  inRecordField: boolean,
  visiting: Set<string>,
  depth: number,
  /** The leaves a checked cast takes whatever they are, never a JSON
   * writer's question: "kept", what a `() => void` function gave (its slot
   * holds any value, isVoidValueShape); "dyn", those and an `unknown` leaf
   * inside a record, tuple or array (canDynCheckTo's walk). */
  leaves: "none" | "kept" | "dyn" = "none",
): boolean {
  if (leaves === "dyn" && t.kind === "dyn") return true;
  // A type graph nested deeper than the budget (a package's generated
  // types — drizzle's table builders — can chain thousands of distinct
  // records): answered NOT JSON-safe, so the value refuses by name at its
  // use instead of the walk overflowing the stack.
  if (depth > JSON_SAFE_DEPTH_BUDGET) return false;
  switch (t.kind) {
    case "f64":
    case "string":
    case "bool":
      return true;
    // A BigInt is data the dynamic world holds (the BIGINT kind, WasmGC
    // lanes): it converts and validates like the scalars, and the JSON
    // writers throw Node's "Do not know how to serialize a BigInt"
    // TypeError where stringify reaches one.
    case "bigint":
      return true;
    case "array":
      return isJsonSafeAt(t.elem, getRecord, getUnion, false, visiting, depth + 1, leaves);
    case "record": {
      const shape = getRecord(t.shapeId);
      if (!shape) return false;
      if (isNodeClassShape(shape)) return false;
      if (isVoidValueShape(shape)) return leaves !== "none";
      // The recursive knot: answer true and let the rest of the graph
      // decide (any unsafe constituent is found on its own path; a false
      // short-circuits every `every` up the walk).
      if (visiting.has(t.shapeId)) return true;
      visiting.add(t.shapeId);
      // TUPLE positions are array slots, not droppable object keys: an
      // undefined-armed position would stringify as `null` in JS (not
      // drop), so tuples keep the array rule for their fields.
      if (!shape.fields.every((f) => isJsonSafeAt(f.type, getRecord, getUnion, !shape.tuple, visiting, depth + 1, leaves))) {
        return false;
      }
      // Overflow values sit in record-key position too: dyn is JSON-safe
      // HERE (the checked-dynamic tree serializes itself; undefined-valued entries drop
      // like any undefined-valued key), everything else follows the
      // record-field rule.
      if (shape.indexValue && shape.indexValue.kind !== "dyn") {
        return isJsonSafeAt(shape.indexValue, getRecord, getUnion, true, visiting, depth + 1, leaves);
      }
      return true;
    }
    case "union": {
      const def = getUnion(t.unionId);
      if (!def) return false;
      const key = `${t.unionId}:${inRecordField}`;
      if (visiting.has(key)) return true; // the recursive knot, union-flavored
      visiting.add(key);
      return def.arms.every((a) => isJsonSafeAt(a, getRecord, getUnion, inRecordField, visiting, depth + 1, leaves));
    }
    case "func":
    case "object":
    // Class values stringify as "{}" husks in Node (own enumerable statics
    // aside — not representable type-directedly); rejected like Maps.
    case "classval":
    // Maps are not JSON (JSON.stringify(new Map()) is "{}" in Node — an
    // empty-object husk nobody wants; stringify/dynCheck reject instead).
    case "map":
    // Sets stringify as the same "{}" husk — rejected like Maps.
    case "set":
    // Regexes are not JSON (JSON.stringify(/a/) is "{}" in Node — the same
    // empty-object husk as Maps; stringify/dynCheck reject instead).
    case "regex":
    // URLs stringify as "{}" husks in Node too (data properties live on
    // internal slots) — rejected the same way; use url.href instead.
    case "url":
    // URLSearchParams stringifies as the same "{}" husk — rejected; use
    // sp.toString() instead.
    case "searchParams":
    // Symbols are DROPPED by Node's stringify (undefined at the top level,
    // omitted as object values) — silent divergence banned; rejected.
    case "symbol":
    // Typed arrays stringify as index-keyed objects ({"0":1,...}) and
    // Buffers as {type:"Buffer",data:[...]} in Node — neither shape is
    // representable type-directedly; rejected like Maps.
    case "bytes":
    case "arraybuffer":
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
    case "promise":
    case "generator":
    case "void":
    case "voidResult":
      return false;
    case "voidValue":
      return leaves !== "none";
    // Representable exactly as a union arm in record-field position (the
    // optional-field story above); bare undefined-armed unions stay fenced
    // out of both stringify and dynCheck (narrow with '!== undefined'
    // first, or model absence with a null arm).
    case "undefinedT":
      return inRecordField;
    // JSON null ↔ the nullT arm: null-armed unions stringify (`null`) and
    // validate (a JSON null matches exactly the nullT arm).
    case "nullT":
      return true;
    default: {
      const _exhaustive: never = t;
      void _exhaustive;
      throw new Error("unreachable");
    }
  }
}

/* ── the checked-dynamic FUNCTION boundary ──────────────────────────────
 * The STATIC twin of the island's typed-function marshaling
 * (canMarshalTypedFuncIntoIsland): closures cross the dyn boundary as a
 * callable dyn kind carrying the closure + a compiled per-signature call
 * thunk. Two directions, two predicates, mutually recursive with the
 * conversion domains (function types cannot ride records/unions — jsonSafe
 * excludes them — so the recursion terminates):
 *
 * IN (canBoxFuncIntoDyn, the dynFrom domain's function arm): calling the
 * box happens with DYN arguments, so every declared param must be
 * dynCheckABLE (the thunk validates each argument into it) and the result
 * must convert BACK to dyn (dynFrom's domain, functions included — a
 * wrapper returning a wrapper boxes recursively).
 *
 * OUT (canAdaptDynFuncTo, the dynCheck domain's function arm): a dyn
 * function landing in a typed func slot either unwraps directly (the boxed
 * signature key equals the target's — same type, same ABI) or wraps in a
 * per-target ADAPTER closure that converts each typed argument INTO dyn
 * (so params must be dyn-convertible) and validates the dyn result into
 * the target's return type (so the return must be dynCheckable).
 *
 * Deliberately fenced OUT of both directions: generic signatures (no
 * concrete IR type exists), this-parameters, construct signatures (`new`
 * through a dyn value), properties ON function values, and params/results
 * outside the conversion domains (Maps, class instances, ...). Promises
 * CONVERT in (canConvertToDyn's promise arm — an async dyn-boxed closure's
 * return) but do not check OUT (`u as Promise<T>` stays fenced).
 */

/** The runtime HANDLE kinds that cross the checked-dynamic boundary as
 * the checked-dynamic tree's HANDLE kind (SCR_DYN_HANDLE): boxed by REFERENCE (identity —
 * stateful I/O objects never copy), unboxed by tag check, members
 * dispatched at runtime onto the same entry points the static lowerings
 * use. The set is deliberately the handles whose member surfaces have
 * complete static lowerings (the http/net receiver surface —
 * `server.on('request', mustCall((req, res) => ...))` is the canonical
 * crossing); other handle kinds keep the honest cannot-box fence. Each
 * entry carries the runtime tag spelling and the class display name
 * (dynCheck's "expected IncomingMessage ..." texts). */
export const DYN_HANDLE_KINDS: ReadonlyMap<string, { tag: string; cls: string }> = new Map([
  ["httpReq", { tag: "SCR_DYNH_HTTP_REQ", cls: "IncomingMessage" }],
  ["httpRes", { tag: "SCR_DYNH_HTTP_RES", cls: "ServerResponse" }],
  ["netSocket", { tag: "SCR_DYNH_NET_SOCKET", cls: "Socket" }],
  ["netServer", { tag: "SCR_DYNH_NET_SERVER", cls: "Server" }],
  ["http2Session", { tag: "SCR_DYNH_H2_SESSION", cls: "Http2Session" }],
  ["http2Stream", { tag: "SCR_DYNH_H2_STREAM", cls: "Http2Stream" }],
  ["httpClientReq", { tag: "SCR_DYNH_HTTP_CLIENT", cls: "ClientRequest" }],
]);

/** A static type that CONVERTS into a dyn value — the dynFrom domain:
 * JSON-safe data, bytes<u8> (payload copied), undefined-armed unions of
 * JSON-safe arms, boxable function types, and the runtime HANDLE kinds
 * (boxed by reference — DYN_HANDLE_KINDS). */
export function canConvertToDyn(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
  // The one-world WasmGC lanes: a Uint32Array, Int32Array, Float32Array or
  // Float64Array crosses too, BY REFERENCE (SEMANTICS.md S014's bytes amendment),
  // anywhere a bytes<u8> can: bare, as a union arm, as a record field.
  // Off by default: the legacy lanes' dyn code has no non-u8 bytes kind.
  oneWorld = false,
): boolean {
  if (isJsonSafeType(t, getRecord, getUnion)) return true;
  // bytes<u8> is a dyn kind the walker boxes ANYWHERE (payload copied),
  // including nested in records/arrays/unions — the tls/https options
  // record's cert/key/ca Buffers. isJsonSafeType rejects nested bytes
  // (no JSON-exact round trip), but dynFrom needs only that the walker
  // can build the dyn value, which it can — so canConvertToDyn folds the
  // bytes-bearing composites in beyond the JSON-safe core.
  if (canBoxBytesComposite(t, getRecord, getUnion, oneWorld)) return true;
  if (t.kind === "bytes" && (t.elem === "u8" || oneWorld)) return true;
  // %Error converts as the checked-dynamic tree's error encoding ({%error, name, message,
  // code?} — the caughtToDyn shape, scr_dyn_from_error): the dyn 'error'
  // listener boundary (a mustCall-wrapped handler receiving the payload).
  if (t.kind === "object" && t.className === "%Error") return true;
  if (t.kind === "func") return canBoxFuncIntoDyn(t, getRecord, getUnion, oneWorld);
  if (DYN_HANDLE_KINDS.has(t.kind)) return true;
  // process.stdout/stderr box as a dynamic HANDLE named by its fd (the
  // WasmGC lanes; backend/wasm emitter.ts PS_TAG_*).
  if (t.kind === "procStream") return true;
  // Promises box by REFERENCE (SCR_DYN_PROMISE): promise<dyn> carries its
  // ScrPromise directly (the payload is already a dyn value), any other
  // convertible-or-void inner boxes an ADAPTER promise whose emitted
  // settle callback converts the payload (rejections copy raw — reasons
  // are dynamically tagged). The dc tracePromise boundary and dyn-boxed
  // async closures are the crossings.
  if (t.kind === "promise") {
    return (
      t.inner.kind === "dyn" ||
      // (A jsval payload exists only on the one-world WasmGC lanes, where
      // it IS the dyn value — the async JS closure `async (x) => x`.)
      t.inner.kind === "jsval" ||
      t.inner.kind === "void" ||
      canConvertToDyn(t.inner, getRecord, getUnion, oneWorld)
    );
  }
  if (t.kind === "union") {
    const def = getUnion(t.unionId);
    // JSON-safe arms box as before; BOXABLE FUNCTION arms join them (the
    // invalid-input probes iterate `[1, null, () => {}, true]` — the
    // union's func arm crosses through the checked-dynamic function
    // boundary exactly like a bare func dynFrom).
    return !!def && def.arms.every((a) =>
      a.kind === "undefinedT" || isJsonSafeType(a, getRecord, getUnion) || a.kind === "procStream" ||
      (a.kind === "func" && canBoxFuncIntoDyn(a, getRecord, getUnion, oneWorld)),
    );
  }
  return false;
}

/** Whether `shape` is the record a `() => void` function's kept value is in
 * (frontend/lowering/thenables/void-kept.ts): it crosses into dynamic code
 * as its `%value`, the dynamic value itself. */
export function isVoidValueShape(shape: IrRecordShape): boolean {
  return shape.fields.length === 3 && ["%given", "%kind", "%value"].every((name) => shape.fields.some((f) => f.name === name));
}

/** The bytes-bearing extension of the dynFrom domain: JSON-safe scalars
 * plus bytes<u8> anywhere, recursing through records (fields + index
 * value), arrays, and unit-armed unions — exactly the sc_td_* walker's
 * capability for the tls/https options-record shapes. Returns false for
 * a composite carrying any kind the walker cannot box (funcs, Maps,
 * handles nested in a record); those still fence. */
function canBoxBytesComposite(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
  oneWorld: boolean,
  visiting: Set<string> = new Set(),
): boolean {
  switch (t.kind) {
    case "f64":
    case "string":
    case "bool":
    case "dyn":
    case "undefinedT":
    case "nullT":
    // A BigInt boxes as the dynamic world's BIGINT kind (WasmGC lanes).
    case "bigint":
    // What a `() => void` function gave crosses as the value it is.
    case "voidValue":
      return true;
    case "bytes":
      return t.elem === "u8" || oneWorld;
    case "array":
      return canBoxBytesComposite(t.elem, getRecord, getUnion, oneWorld, visiting);
    case "record": {
      const shape = getRecord(t.shapeId);
      if (!shape || isNodeClassShape(shape)) return false;
      if (isVoidValueShape(shape)) return true;
      // Recursive shapes answer coinductively, like isJsonSafeType.
      if (visiting.has(t.shapeId)) return true;
      visiting.add(t.shapeId);
      if (!shape.fields.every((f) => canBoxBytesComposite(f.type, getRecord, getUnion, oneWorld, visiting))) return false;
      return !shape.indexValue || canBoxBytesComposite(shape.indexValue, getRecord, getUnion, oneWorld, visiting);
    }
    case "union": {
      const def = getUnion(t.unionId);
      if (!def) return false;
      if (visiting.has(t.unionId)) return true;
      visiting.add(t.unionId);
      return def.arms.every((a) => canBoxBytesComposite(a, getRecord, getUnion, oneWorld, visiting));
    }
    default:
      return false;
  }
}

/** A type a dyn value can be VALIDATED into — the dynCheck domain:
 * JSON-safe data, bytes<u8> (a fresh copy out), the %Error extraction,
 * undefined-armed unions of JSON-safe arms, adaptable function types,
 * and the runtime HANDLE kinds (a tag-checked reference unwrap —
 * DYN_HANDLE_KINDS). */
export function canDynCheckTo(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
  // The one-world WasmGC lanes: every typed-array kind exits BY REFERENCE
  // (the same `$bytes` the dynamic value holds, SEMANTICS.md S014's bytes
  // amendment), bare or as a union arm (`Float32Array | null`).
  oneWorld = false,
): boolean {
  if (isCheckableType(t, getRecord, getUnion)) return true;
  if (t.kind === "bytes" && (t.elem === "u8" || oneWorld)) return true;
  if (t.kind === "object" && t.className === "%Error") return true;
  if (t.kind === "func") return canAdaptDynFuncTo(t, getRecord, getUnion, oneWorld);
  if (DYN_HANDLE_KINDS.has(t.kind)) return true;
  if (t.kind === "union") {
    const def = getUnion(t.unionId);
    return !!def && def.arms.every((a) =>
      a.kind === "undefinedT" || (oneWorld && a.kind === "bytes") || isJsonSafeAt(a, getRecord, getUnion, false, new Set(), 0, "dyn"));
  }
  // Data holding `unknown` leaves (`[string, unknown]` entry tuples, a
  // `{ status?: string; extra?: unknown }` record): the leaves pass
  // through the check as the dynamic values they are.
  if (t.kind === "record" || t.kind === "array") return isJsonSafeAt(t, getRecord, getUnion, false, new Set(), 0, "dyn");
  return false;
}

/** A closure type that can BOX into the checked-dynamic tree's function kind (dynFrom):
 * every param dyn or dynCheckable (the thunk validates dyn arguments into
 * them), return void, dyn, or dyn-convertible (the thunk converts it
 * back). */
export function canBoxFuncIntoDyn(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
  // The one-world WasmGC lanes (canConvertToDyn's flag): typed-array
  // params validate, and typed-array results box, by reference.
  oneWorld = false,
): boolean {
  return (
    t.kind === "func" &&
    // A jsval (island) param converts through scr_jsval_from_dyn in the
    // thunk (wrapped cells unwrap by reference, dyn data deep-copies) —
    // the checker-'any' callback params of the routed-dispatch lane
    // (`bag.list.map((x) => ...)` with x typed any).
    t.params.every((p) => p.kind === "dyn" || p.kind === "jsval" || canDynCheckTo(p, getRecord, getUnion, oneWorld)) &&
    // A jsval return converts through the by-reference wrap
    // (dynFromJsval — the thunk's result conversion), so engine-returning
    // callbacks box too: the routed-dispatch lane's flatMap shape.
    (t.ret.kind === "void" || t.ret.kind === "dyn" || t.ret.kind === "jsval" || canConvertToDyn(t.ret, getRecord, getUnion, oneWorld))
  );
}

/** A closure type a dyn function value can ADAPT to (dynCheck): every
 * param dyn or dyn-convertible (the adapter converts typed arguments into
 * dyn), return void, dyn, or dynCheckable (the adapter validates the dyn
 * result). */
export function canAdaptDynFuncTo(
  t: IrType,
  getRecord: (shapeId: string) => IrRecordShape | undefined,
  getUnion: (unionId: string) => IrUnionDef | undefined,
  // The one-world WasmGC lanes (jsval ≡ dyn there): an island-typed
  // parameter or result passes through the adapter as the $dyn value
  // itself (U1b). Off by default: other backends do not share the kinds.
  jsvalOk = false,
): boolean {
  return (
    t.kind === "func" &&
    // A variadic (rest-marked) target would need the trailing rest-array
    // param synthesized by the adapter — no adapter models that; variadic
    // values live boxed and are called through their own thunks.
    t.rest !== true &&
    // (The same lanes cross typed arrays by reference: canConvertToDyn's
    // and canDynCheckTo's oneWorld.)
    t.params.every((p) => p.kind === "dyn" || (jsvalOk && p.kind === "jsval") || canConvertToDyn(p, getRecord, getUnion, jsvalOk)) &&
    (t.ret.kind === "void" || t.ret.kind === "dyn" || (jsvalOk && t.ret.kind === "jsval") || canDynCheckTo(t.ret, getRecord, getUnion, jsvalOk))
  );
}
