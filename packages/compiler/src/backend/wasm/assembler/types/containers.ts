/* Assembler part: the interned container types. Vector info by element
 * key, a map's key representation, the dyn vector and its buffer, and
 * the events registry's and stream state's struct indices.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, typeKey, RUNTIME_ERROR_CLASSES } from "../../../../ir/nodes.js";
import type { VecInfo } from "../../arrays.js";
import type { MapKeyFns, MapKeyKind } from "../../maps.js";
import { F64, I32, type ValType } from "../../module.js";
import { valKey } from "../code-helpers.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const typesContainersPart = {
  /** The ARR payload's vector info — the SAME interning a static
   * `dyn[]` would get (`vecKeyFor` answers "dyn" for a dyn element), so
   * the two can never become distinct types by accident. */
  dynVecInfo(): VecInfo {
    const elem = this.dyn.dynRef();
    return this.vecs.info("dyn", elem, elem, "ref");
  },

  /** The registry struct's own type index (events.ts's `$eeReg`) —
   * `refNull` needs the raw index, not the `ValType` `regRef()` answers. */
  eventsRegType(): number {
    const ref = this.events.regRef();
    if (ref.kind !== "ref") throw new Error("wasm emitter bug: eeReg is not a ref type");
    return ref.typeIndex;
  },

  /** The stream state struct's own type index (streamb/types.ts's `$rState`) —
   * `refNull` needs the raw index, the eventsRegType twin. */
  streamStateType(): number {
    const ref = this.stream.stateRef();
    if (ref.kind !== "ref") throw new Error("wasm emitter bug: rState is not a ref type");
    return ref.typeIndex;
  },

  /** The number[] vector info — the SAME interning a static `number[]`
   * gets (vecKeyFor's default arm answers "f64" for an f64 element), so
   * bytesNew's array-literal source and toArray never build a second,
   * incompatible vec(f64) type. */
  f64VecInfo(): VecInfo {
    return this.vecs.info("vec(f64)", F64, F64, "f64");
  },

  /** The `Buffer[]` / `Uint8Array[]` vector info — the SAME interning a
   * static `array<bytes<u8>>` gets via vecInfoFor (vecKeyFor's "bytes"
   * arm answers `bytes:u8`, wrapped as `vec(bytes:u8)`), so concat's list
   * argument and any other u8-bytes array never build a second,
   * incompatible vector type. */
  bytesVecInfo(): VecInfo {
    const elemVal = this.bytesB.bytesRef();
    return this.vecs.info("vec(bytes:u8)", elemVal, elemVal, "ref");
  },

  /** The vector types for an IR array type; null (with the honest type
   * refusal already recorded) when the ELEMENT representation is out of
   * tier. The recursive key mirrors nesting: vec(vec(f64)) etc. */
  vecInfoFor(t: IrType & { kind: "array" }, loc: SrcLoc | undefined): VecInfo | null {
    const elemVal = this.mapType(t.elem, loc);
    if (elemVal === null) return null;
    const kind =
      t.elem.kind === "f64" ? "f64"
      : t.elem.kind === "bool" ? "bool"
      : t.elem.kind === "string" ? "string"
      : "ref";
    const storage = t.elem.kind === "bool" ? "i8" : elemVal;
    return this.vecs.info(this.vecKeyFor(t), elemVal, storage, kind);
  },

  /** A DISTINCT key per element representation — `func` keys by the
   * signature's closure type index and `record` by shape id, or two
   * different func-element arrays would intern one (wrong) vector type.
   * `union` and `promise` deliberately stay ONE key each (the default
   * arm): every union value is a ref to the one shared base and every
   * promise is the one runtime struct, so one vector type and one ref.eq
   * helper family serve every such array — the C lane's pointer-identity
   * stance for union elements, shared. */
  vecKeyFor(t: IrType): string {
    switch (t.kind) {
      case "array":
        return `vec(${this.vecKeyFor(t.elem)})`;
      case "string":
        return "str";
      case "record":
        return `rec:${t.shapeId}`;
      case "func": {
        const soft = this.mapTypeSoft(t);
        return `fn:${valKey(soft)}`;
      }
      case "object":
        // One key for the whole builtin error family — they genuinely
        // share errT, so `Error[]` and `TypeError[]` are one vector type
        // (and were, back when "object" meant only errT). Every emitted
        // class is its own element representation and its own key.
        //
        // Nothing else in arrays.ts and vec/ needed a class-element gate: get/set/
        // push/slice/splice/newLen are representation-generic, indexOf
        // and includes go through ref.eq (JS-exact for objects), and JOIN
        // — the one helper that would have to STRINGIFY an element —
        // already refuses every ref element as `arrIntrinsic:join:ref-elem`
        // before the helper is asked for. Verified against the corpus:
        // there is no class-element hole there to plug.
        return RUNTIME_ERROR_CLASSES.has(t.className) ? "object" : `obj:${t.className}`;
      case "classval": {
        // Keyed by the classobj TYPE, which is already per (root, ABI) —
        // exactly the set of classvals that can flow into one another.
        const soft = this.mapTypeSoft(t);
        return `clsv:${valKey(soft)}`;
      }
      case "map":
        // Recursive, exactly like array/record/func above — the default
        // arm's bare `t.kind` would answer "map" for EVERY map type
        // regardless of its own key/value, colliding e.g. an array of
        // `Map<string, number>` with an array of `Map<string, string>`
        // into one (wrong) shared vector type. mapInfoFor's OWN top-level
        // key deliberately does NOT add this "map:" prefix (the Set<T>/
        // Map<T,number> collapse), but vecKeyFor is reached recursively —
        // as a map's own VALUE type, or here as an array/map element —
        // where map and set must stay distinguishable from each other and
        // from every other nested map/set shape (review finding, stage A).
        return `map(${this.vecKeyFor(t.key)},${this.vecKeyFor(t.value)})`;
      case "set":
        return `set(${this.vecKeyFor(t.elem)})`;
      case "bytes":
        // Collision-proof: the default arm's bare `t.kind` would answer
        // "bytes" for EVERY elem kind, colliding e.g. `Uint8Array[]` with
        // `Uint32Array[]` into one (wrong) shared vector type (the
        // increment-17 vecKeyFor bare-"map" bug, same class).
        return `bytes:${t.elem}`;
      case "generator":
        // Collision-proof, same class as bytes/map/set above: the default
        // arm's bare `t.kind` would answer "generator" for EVERY channel
        // triple, colliding e.g. `Generator<number,void,unknown>[]` with
        // `Generator<string,void,unknown>[]` into one (wrong) shared
        // vector type. typeKey(t) already IS the full triple (nodes.ts),
        // exactly the key mapType's own generator arm interns by
        // (generators.ts) — reusing it here keeps the two from drifting
        // apart, the BUG-CLASS WARNING's whole point. Dormant today (the
        // frontend fences generators out of array elements, same as
        // map/set — the "generator" arm just above), grown anyway per
        // that same warning: a lagging arm here is a call-site vs global
        // type clash the day the frontend fence lifts, not before.
        return `gen:${typeKey(t)}`;
      // jsval ≡ dyn (mapType above): the array/struct TYPES themselves
      // never needed this arm to unify — ModuleBuilder's arrayType/
      // structType (module.ts:146–153) intern by STRUCTURAL SHAPE, not
      // by the string key vecs.info() is handed, so `vecs.info("jsval",
      // dyn.dynRef(), ...)` would already produce the identical wasm
      // array/struct indices `vecs.info("dyn", dyn.dynRef(), ...)` does,
      // key or no key — jsExit's array<jsval> arm handing the dyn ARR
      // payload's vector over BY REFERENCE is legal EITHER WAY (measured:
      // both interning routes land on the same struct index).
      //
      // CORRECTED (review round 2, D6): this arm does NOT actually make
      // array<jsval> share dyn's OWN ARR-payload VecInfo — dynVecInfo()
      // keys its cache entry bare `"dyn"`, but an ARRAY type's own key is
      // built recursively (`vec(${vecKeyFor(elem)})`, this function's
      // "array" arm above), so array<jsval> keys as `"vec(dyn)"` even
      // WITH this arm — a DIFFERENT cache entry than dyn's `"dyn"`-keyed
      // one, always (same struct index via structural interning, but a
      // SECOND VecInfo object and a second push/newLen/etc. helper-
      // function family, keyed by name strings that embed it). What this
      // arm actually unifies: without it, array<jsval>'s default key
      // would be `vec(jsval)` (vecKeyFor's own default arm, `t.kind`);
      // WITH it, array<jsval> keys as `vec(dyn)` — the EXACT SAME key
      // `array<dyn>` uses. No TS local has either type: an `any[]` or
      // `unknown[]` local lowers to a dyn value (types.ts mapType). A
      // static array<jsval> is only the RESULT of `.map` with
      // an any-returning callback over a typed array; for-of, destructuring
      // and Promise.all over one compile, so its vector is really built.
      // The real effect is sharing ONE helper-function family between
      // array<jsval> and array<dyn>, not between array<jsval> and dyn's
      // own ARR payload.
      case "jsval":
        return "dyn";
      default:
        return t.kind;
    }
  },

  /** The KEY representation for a map/set key type — f64, string, or
   * (INC-27 U1) symbol, hashed on the $sym struct's own monotone id and
   * compared by ref.eq (symbols.ts's own header). netServer is the one
   * remaining ref-identity case this still refuses (measured, not
   * assumed — the two ref-identity cases here were never symmetric):
   *   - Set<symbol> IS reachable and now succeeds: `isSupportedSetElem`
   *     admits it at the TYPE level, so `new Set<symbol>()` alone (no
   *     Symbol() call even needed) compiles past the frontend — this
   *     arm is what makes it represent, lifting `setNew:ref-elem` for
   *     symbol specifically (every OTHER ref kind reaching this
   *     function, netServer included, still falls through and refuses).
   *   - Map<symbol, V> stays genuinely dead regardless of this arm:
   *     `isSupportedMapKey` has no symbol arm, so the FRONTEND rejects
   *     it outright (before any IR reaches this backend at all) —
   *     `mapNew:ref-key` can still fire on this path in principle, it
   *     just has no known live program to name today. */
  mapKeyRepFor(
    t: IrType,
    loc: SrcLoc | undefined,
    soft: boolean,
  ): { kind: MapKeyKind; val: ValType; fns?: () => MapKeyFns } | null {
    if (t.kind === "f64") return { kind: "f64", val: F64 };
    if (t.kind === "string") {
      return { kind: "str", val: { kind: "ref", nullable: true, typeIndex: this.strType } };
    }
    if (t.kind === "symbol") return { kind: "sym", val: this.syms.symRef() };
    // BigInt keys by value (SameValueZero is mathematical equality).
    if (t.kind === "bigint") {
      return { kind: "custom", val: this.big.bigRef(), fns: () => ({ hash: this.big.hash(), eq: this.big.eq() }) };
    }
    // INC-29 U2: a net.Server by reference identity (Set<http.Server>).
    if (t.kind === "netServer") return { kind: "ref", val: this.net.srvRef() };
    // Object keys (docs/design/object-keys.md): every other key kind is
    // "custom" — equality and hash are helpers below.
    if (t.kind === "bool") {
      return { kind: "custom", val: I32, fns: () => ({ hash: this.keyBoolHashFn(), eq: this.keyI32EqFn() }) };
    }
    if (t.kind === "dyn" || t.kind === "jsval") {
      return {
        kind: "custom",
        val: this.dyn.dynRef(),
        fns: () => ({ hash: this.keyDynHashFn(), eq: this.dyn.svZero(), norm: this.keyDynNormFn() }),
      };
    }
    const val = soft ? this.mapTypeSoft(t) : this.mapType(t, loc);
    if (val === null || val.kind !== "ref") return null;
    if (t.kind === "union") {
      const unionId = t.unionId;
      return {
        kind: "custom",
        val,
        fns: () => {
          const eq = this.keyUnionEqFn(unionId, loc);
          const hash = this.keyUnionHashFn(unionId, loc);
          const norm = this.keyUnionNormFn(unionId, loc);
          if (eq === null || hash === null) throw new Error(`wasm emitter bug: union key helpers for ${unionId}`);
          return norm === null ? { hash, eq } : { hash, eq, norm };
        },
      };
    }
    return {
      kind: "custom",
      val,
      fns: () => ({ hash: this.keyIdHashFn(t, val), eq: t.kind === "func" ? this.keyFuncEqFn(val) : this.keyRefEqFn(val) }),
    };
  },

  /** The dyn args array's raw `array (mut dyn)` buffer type — dyn.ts's
   * ARR payload uses the SAME shape (arrays.ts's vector), so this must
   * be the identical interned type, not a second declaration: fetched
   * through the dyn vector's own info rather than re-derived. */
  dynArgsBufType(): number {
    return this.dynVecInfo().bufType;
  },

  dynArrStructType(): number {
    return this.dynVecInfo().struct;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dynVecInfo: (typeof typesContainersPart)["dynVecInfo"];
    eventsRegType: (typeof typesContainersPart)["eventsRegType"];
    streamStateType: (typeof typesContainersPart)["streamStateType"];
    f64VecInfo: (typeof typesContainersPart)["f64VecInfo"];
    bytesVecInfo: (typeof typesContainersPart)["bytesVecInfo"];
    vecInfoFor: (typeof typesContainersPart)["vecInfoFor"];
    vecKeyFor: (typeof typesContainersPart)["vecKeyFor"];
    mapKeyRepFor: (typeof typesContainersPart)["mapKeyRepFor"];
    dynArgsBufType: (typeof typesContainersPart)["dynArgsBufType"];
    dynArrStructType: (typeof typesContainersPart)["dynArrStructType"];
  }
}
