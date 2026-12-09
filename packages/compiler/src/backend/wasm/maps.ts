/* JS Map<K,V> and Set<T> over WasmGC: ONE compact-dict design (scr_map.c's
 * shape, ported) backs both surfaces — a Set is a Map whose value slot is
 * pinned to a constant f64 0, never read. Unlike scr_map.c's array-of-
 * ScrMapEntry (an allocation per entry), this backend uses PARALLEL DENSE
 * ARRAYS (keys/vals/live), the natural WasmGC translation of arrays.ts's
 * own len+buf vector shape: f64 keys/values sit UNPACKED in their arrays
 * (no boxing at all), and there is no per-entry heap object. Dense index i
 * denotes "entry i" across all three arrays identically — behaviorally
 * identical to the C layout, just Struct-of-Arrays instead of Array-of-
 * Structs. The bucket table (open addressing, i32 entry indices, -1 =
 * empty, linear probe `(i+1)&mask`, power-of-two size) is its own fourth
 * array, of ONE globally-shared element type (i32) regardless of key/value
 * representation.
 *
 * Struct layout (8 fields, no rc/trace/retain/release — WasmGC's real GC
 * deletes ALL of scr_map.c's C-side memory-management machinery; a map of
 * cycle-capable values needs no val_trace analog, the collector traces the
 * backing arrays like any other field):
 *   0 nentries  1 nlive  2 nbuckets  3 iterDepth
 *   4 keys (array<keyVal>)     5 vals (array<valStorage>)
 *   6 live (array<i8>)         7 buckets (array<i32>, globally-shared type)
 * Every array field is NON-NULLABLE — `new` allocates all four at
 * zero-length rather than leaving them null, so no read site ever needs a
 * null guard beyond the `nbuckets == 0` short-circuit find() already needs
 * for an empty map (mirrors arrays.ts's non-nullable BUF field + nullable
 * LOCAL-only scratch typing for the two-phase grow).
 *
 * SameValueZero key handling (measured against Node directly — see the
 * increment-17 report, not assumed from scr_map.c):
 *   - -0 normalizes to +0 IN STORAGE (Node: `m.set(-0,1); [...m.keys()]`
 *     reads back `[0]`) — canonicalized once, at set()'s write site.
 *   - NaN does NOT canonicalize in storage — Node PRESERVES whichever
 *     exact NaN bit pattern was first inserted (measured: a NaN built via
 *     DataView with a custom payload round-trips its own bits through
 *     `keys()`, and overwriting via set() with a DIFFERENT NaN payload
 *     keeps the ORIGINAL stored bits, matching the "overwrite touches the
 *     value only" invariant). scr_map.c's `scr_map_f64_bits` collapses
 *     every NaN to ONE canonical bit pattern before storing — a genuine
 *     C-lane-vs-Node divergence (undetected: no corpus program inspects
 *     NaN payload bits after a Map round-trip). This backend does NOT
 *     replicate that collapse: storage keeps the caller's NaN bits as-is,
 *     only -0 is normalized. See the increment-17 report for the full
 *     writeup — flagged for the C lane, not fixed there (out of scope).
 *   - Equality (used by find()'s probe) is therefore NOT bit equality: it
 *     is `f64Eq(a,b) | (isNaN(a) & isNaN(b))` — f64Eq alone already
 *     treats -0 == +0 (IEEE), and the OR-clause makes any two NaNs equal
 *     regardless of payload, matching SameValueZero exactly.
 *   - HASH must be consistent with that equality (equal keys MUST hash
 *     identically, or probing from a different bucket would never find an
 *     existing entry) — so hashing canonicalizes NaN to a fixed sentinel
 *     (unlike storage) purely for bucket placement; this canonicalization
 *     is internal-only and never observable, so its exact bit choice is
 *     free (unlike storage, which Node's behavior pins).
 *   - String keys: a simple polynomial rolling hash over UTF-16 code
 *     units (h = h*31 + unit) — NOT scr_map.c's FNV-1a-over-UTF-8; hash
 *     values are never observable (iteration order is insertion order,
 *     never hash order), only bucket-consistency matters. Equality is
 *     exact code-unit content compare (strEq, borrowed dep) — the S005
 *     collation order is a DIFFERENT predicate, not used here.
 *
 * Growth/compaction ports scr_map.c's policy whole (increment-17 brief
 * §0): entries capacity doubles from 8 (tracked via keysBuf's own
 * arrayLen(), no separate ecap field — arrays.ts's own precedent for
 * deriving capacity from the buffer rather than storing it twice);
 * buckets rebuild whenever nbuckets < 2*(nentries+1), starting at 16,
 * doubling; reserveAppend PREFERS compaction over growth when
 * `iterDepth==0 && nlive <= nentries/2 && nentries>0`. iterExit ALSO
 * opportunistically compacts on depth->0, but through a DIFFERENT gate,
 * not "the same way" (review P5) — it adds `nentries>=16` (skip
 * compacting a small map even when tombstone-heavy — not worth a
 * rebuild) and drops the `nentries>0` check (redundant once >=16 holds).
 * Compaction NEVER runs while iterDepth>0 — live-iteration (forEach)
 * desugars hold dense indices across user callbacks, and append-only
 * growth during iteration is what makes Node's mutate-during-forEach
 * semantics (measured: clear() mid-iteration tombstones in place,
 * appends after the clear are still visited) fall out for free.
 *
 * Every op below is interned per the FULL (key type, value type)
 * representation — a string built from assembler/keys/map-info.ts's `mapInfoFor`
 * (`map(${vecKeyFor(keyType)},${vecKeyFor(valueType)})`), NOT the
 * coarser (keyKind, valKind) PAIR an earlier draft of this comment
 * claimed: two maps sharing a (keyKind, valKind) but differing in the
 * CONCRETE key/value type (e.g. `Map<string, Record1>` vs
 * `Map<string, Record2>`, both keyKind "str" / valKind "ref") must NOT
 * collapse onto one struct — that coarser collapse is exactly the bug
 * class review MAJOR-1 found and fixed (vecKeyFor's recursive map/set
 * arms). The brief's `%w.map.*:<kk>:<vk>` naming is a MNEMONIC for the
 * axes this file is generic over, not the literal cache key. Only
 * `find` and `rebuildBuckets` genuinely depend on keyKind alone (neither
 * ever touches vals); `compact` and `reserveAppend` copy/allocate the
 * vals array too and so depend on BOTH axes like everything else. The
 * val-kind axis (f64 | bool | ref) is generic on purpose: overflow maps
 * (stage B) will instantiate val kinds this file's own Map/Set surface
 * never does (dyn refs, func closures, nested map/set refs) — nothing
 * here assumes val is scalar or non-recursive. */
import { Code } from "./code.js";
import { I32, ModuleBuilder, type FieldType, type StorageType, type ValType } from "./module.js";
import {
  NO_MAPMEMO,
  MAP_IDH,
} from "./map/layout.js";
import { installPart } from "./assembler/install-part.js";
import { mapHashPart } from "./map/hash.js";
import { mapTablePart } from "./map/table.js";
import { mapInsertPart } from "./map/insert.js";
import { mapOpsPart } from "./map/ops.js";
import { mapIterPart } from "./map/iter.js";
import { mapConvertPart } from "./map/convert.js";

/** "ref" (INC-29 U2): a handle key compared by reference identity — a
 * net.Server in a Set (SameValueZero for objects). It has no identity
 * number to hash, so every key lands in one bucket: correct, linear. */
/** "custom" (object keys, docs/design/object-keys.md): equality, hash and
 * the stored-key normalization are emitter helpers (MapKeyFns) — booleans,
 * object identity keys with their identity hash, unions, dynamic values. */
export type MapKeyKind = "f64" | "str" | "sym" | "ref" | "custom";

/** A custom key kind's helpers: `hash` (key) -> i32, consistent with `eq`
 * (key, key) -> i32 (SameValueZero); `norm` (key) -> key, applied before
 * a NEW key is stored (-0 to +0 inside a union or a dynamic number). */
export interface MapKeyFns {
  hash: number;
  eq: number;
  norm?: number;
}
/** How the VALUE is represented — f64/bool unpacked, everything else
 * (string, record, array, union, object, promise, classval, map, set,
 * dyn — anything mapType hands back as a ref) is one "ref" bucket: unlike
 * array elements, map values never need content equality or ToString
 * inside this runtime (no join/indexOf here), so string needs no separate
 * kind the way arrays.ts's ElemKind gives it one. */
export type MapValKind = "f64" | "bool" | "ref";

export interface MapInfo {
  key: string;
  keyKind: MapKeyKind;
  /** Resolved on first use — never while a type is being planned. */
  keyFns?: () => MapKeyFns;
  valKind: MapValKind;
  keyVal: ValType;
  valVal: ValType;
  valStorage: StorageType;
  struct: number;
  keysBufType: number;
  valsBufType: number;
  liveBufType: number;
  bucketsBufType: number;
  /** SEMANTICS.md S156: the integrity level slot's field (the struct's
   * last), or null on a map struct nothing both freezes and observes. */
  level: number | null;
}

export interface MapDeps {
  /** %w.strEq's index (content equality for string keys). */
  strEq: () => number;
  /** The interned string array type's index — needed to read code units
   * (arrayGetU) while hashing a string key; string EQUALITY goes through
   * strEq instead, which already knows its own type. */
  strType: () => number;
  /** %w.dyn.idxKey's index (str) -> f64: the canonical array-index a key
   * spells, or -1 — dyn.ts's own predicate, injected rather than
   * reimplemented (increment-17 stage B's house rule: ONE own-key-order
   * classification helper in the whole tier, shared by objWalk mode 2
   * and map/convert.ts's keysJsOrder, never a second slightly-different one). */
  idxKey: () => number;
  /** INC-27 U1: pushes the $sym struct's own i32 id field, given a $sym
   * ref already on the stack (a symbol key's hash reads it) — injected
   * as one closure so this file never needs symbols.ts's own struct or
   * field index. */
  readSymId: (c: Code) => void;
  /** SEMANTICS.md S156: does the map struct of `key` carry an integrity
   * level slot (assembler/integrity/typed-containers.ts: some Map or Set
   * type of this representation is both frozen and observed)? Asked once
   * per key, when its struct is first interned. Absent: none does. */
  levelLive?: (key: string) => boolean;
}

function memoKeyFns(f: () => MapKeyFns): () => MapKeyFns {
  let got: MapKeyFns | null = null;
  return () => (got ??= f());
}

export class MapBuilder {
  readonly infos = new Map<string, MapInfo>();
  readonly fns = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: MapDeps,
    /** The module has identity-keyed containers: map structs carry the
     * identity-hash slot (MAP_IDH). */
    readonly idSlot = false,
  ) {}

  /** The map types for one (key, value) representation, interned. Callers
   * (emitter.ts) key by meaning — mapKeyFor/vecKeyFor-style strings — the
   * SAME key for `Set<T>` and `Map<T, number>` intentionally collapses
   * them onto one struct + one helper family (the "ONE representation"
   * thesis, one layer tighter than scr_map.c: C still has a distinct
   * `scr_set_new_ref` entry point, but nothing here needs one). */
  info(
    key: string,
    keyKind: MapKeyKind,
    keyVal: ValType,
    valKind: MapValKind,
    valVal: ValType,
    valStorage: StorageType,
    keyFns?: () => MapKeyFns,
  ): MapInfo {
    const existing = this.infos.get(key);
    if (existing !== undefined) return existing;
    const level = this.deps.levelLive?.(key) === true;
    // Answering may have interned this very key (a function value's key
    // names its signature's types).
    const interned = this.infos.get(key);
    if (interned !== undefined) return interned;
    const keysBufType = this.mb.arrayType(keyVal, true);
    const valsBufType = this.mb.arrayType(valStorage, true);
    const liveBufType = this.mb.arrayType("i8", true);
    const bucketsBufType = this.mb.arrayType(I32, true);
    const fields: FieldType[] = [
      { storage: I32, mutable: true },
      { storage: I32, mutable: true },
      { storage: I32, mutable: true },
      { storage: I32, mutable: true },
      { storage: { kind: "ref", nullable: false, typeIndex: keysBufType }, mutable: true },
      { storage: { kind: "ref", nullable: false, typeIndex: valsBufType }, mutable: true },
      { storage: { kind: "ref", nullable: false, typeIndex: liveBufType }, mutable: true },
      { storage: { kind: "ref", nullable: false, typeIndex: bucketsBufType }, mutable: true },
      // Object keys: the identity-hash slot (MAP_IDH) when the module has
      // identity-keyed containers — a Map/Set can itself be a key.
      ...(this.idSlot ? [{ storage: I32, mutable: true } as FieldType] : []),
      // A string-keyed map's lookup memo (perf unit P1, find): the last
      // probe key reference found, its entry index, the key reference
      // that entry held then, and a miss count.
      ...(keyKind === "str" && !NO_MAPMEMO
        ? [
            { storage: { kind: "ref", nullable: true, typeIndex: this.deps.strType() }, mutable: true } as FieldType,
            { storage: I32, mutable: true } as FieldType,
            { storage: { kind: "ref", nullable: true, typeIndex: this.deps.strType() }, mutable: true } as FieldType,
            { storage: I32, mutable: true } as FieldType,
          ]
        : []),
      // SEMANTICS.md S156's integrity level, last (new_ starts it at 0).
      ...(level ? [{ storage: I32, mutable: true } as FieldType] : []),
    ];
    const struct = this.mb.structType(fields);
    const made: MapInfo = {
      key,
      keyKind,
      ...(keyKind === "custom" ? { keyFns: memoKeyFns(keyFns!) } : {}),
      valKind,
      keyVal,
      valVal,
      valStorage,
      struct,
      keysBufType,
      valsBufType,
      liveBufType,
      bucketsBufType,
      level: level ? fields.length - 1 : null,
    };
    this.infos.set(key, made);
    return made;
  }

  mapRef(m: MapInfo): ValType {
    return { kind: "ref", nullable: true, typeIndex: m.struct };
  }

  /** The lookup memo's field indices (string keys only): after MAP_IDH
   * when the module has it. */
  memoKeyField(): number {
    return this.idSlot ? MAP_IDH + 1 : MAP_IDH;
  }

  /** valsBuf[i] with the storage-appropriate get — bool values pack into
   * i8 (arrays.ts's own convention), which `array.get` REJECTS outright
   * (packed storage requires the signed/unsigned form); f64/ref values
   * are unpacked and take plain `array.get`. Expects (valsBuf, i) already
   * pushed on the stack. */
  emitValRead(c: Code, m: MapInfo): void {
    if (m.valKind === "bool") c.arrayGetU(m.valsBufType);
    else c.arrayGet(m.valsBufType);
  }

  nullableBuf(typeIndex: number): ValType {
    return { kind: "ref", nullable: true, typeIndex };
  }

  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }
}

/* MapBuilder's methods that live in part files (map/, assembler/install-part.ts). */
installPart(MapBuilder, mapHashPart);
installPart(MapBuilder, mapTablePart);
installPart(MapBuilder, mapInsertPart);
installPart(MapBuilder, mapOpsPart);
installPart(MapBuilder, mapIterPart);
installPart(MapBuilder, mapConvertPart);
