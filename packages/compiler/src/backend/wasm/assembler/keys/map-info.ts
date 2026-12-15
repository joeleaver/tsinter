/* Assembler part: the map/set representation for one key and value
 * type (MapInfo), interned, and the table an untyped Map, WeakMap or
 * WeakSet stores its entries in.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, typeKey, JSVAL } from "../../../../ir/nodes.js";
import type { MapInfo, MapValKind } from "../../maps.js";
import type { StorageType, ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const keysMapInfoPart = {
  /** The VALUE representation for a map value / set element type (a Set
   * pins this to the constant f64 `{ kind: "f64" }` — its value slot is
   * never read). `soft` mirrors mapTypeSoft's own no-refusal contract —
   * but unlike `mapType`, `mapTypeSoft` never answers null on failure, it
   * answers the I32 placeholder (its whole contract: "a placeholder for
   * unmappable types, NO refusal"). I32 is never a LEGITIMATE non-bool
   * resolution anywhere in mapTypeSoft's switch (every other case answers
   * a ref, or the array/record/object/classval sub-checks that fail
   * answer I32 for the same reason) — so `val.kind === "i32"` on the soft
   * path, for a `t.kind` that ISN'T "bool", unambiguously means the
   * placeholder fired and this value type didn't actually resolve. Must
   * be treated as failure here (review MAJOR-2): the earlier draft
   * derived `kind` from `t.kind` unconditionally, so an unmappable soft
   * value type interned a MapInfo claiming `valKind: "ref"` while
   * `valVal` was the bare I32 placeholder — a struct whose declared
   * field type disagreed with the kind every reader would branch on. */
  mapValRepFor(
    t: IrType,
    loc: SrcLoc | undefined,
    soft: boolean,
  ): { kind: MapValKind; val: ValType; storage: StorageType } | null {
    const val = soft ? this.mapTypeSoft(t) : this.mapType(t, loc);
    if (val === null) return null;
    if (soft && val.kind === "i32" && t.kind !== "bool") return null;
    const kind: MapValKind = t.kind === "f64" ? "f64" : t.kind === "bool" ? "bool" : "ref";
    const storage: StorageType = t.kind === "bool" ? "i8" : val;
    return { kind, val, storage };
  },

  /** The map/set types for one (key, value) representation, interned —
   * `t.kind` is "map" (key/value) or "set" (elem, value pinned to f64 0).
   * Deliberately does NOT prefix the interning key with "map"/"set": a
   * `Set<T>` and a `Map<T, number>` collapse onto the SAME struct + one
   * helper family when their keys agree — maps.ts's "ONE representation"
   * thesis taken one layer tighter than the deleted C runtime's map,
   * which kept a distinct set constructor entry point it didn't need
   * to share. */
  /** GH #183/#185: the table an untyped Map / WeakMap (map<jsval, jsval>)
   * or WeakSet (set<jsval>) stores its entries in. */
  builtinTableInfo(set: boolean): MapInfo {
    const t: IrType = set ? { kind: "set", elem: JSVAL } : { kind: "map", key: JSVAL, value: JSVAL };
    const info = this.mapInfoFor(t, undefined, false);
    if (info === null) throw new Error("wasm emitter: the untyped container table has no map representation");
    return info;
  },

  mapInfoFor(t: IrType, loc: SrcLoc | undefined, soft: boolean): MapInfo | null {
    if (t.kind !== "map" && t.kind !== "set") {
      throw new Error(`mapInfoFor on a non-map/set type ${t.kind}`);
    }
    const keyType = t.kind === "map" ? t.key : t.elem;
    const valueType: IrType = t.kind === "map" ? t.value : { kind: "f64" };
    const kr = this.mapKeyRepFor(keyType, loc, soft);
    if (kr === null) {
      if (!soft) this.refuse(t.kind === "map" ? "mapNew:ref-key" : "setNew:ref-elem", loc);
      return null;
    }
    const vr = this.mapValRepFor(valueType, loc, soft);
    // Hard path: mapType already recorded the honest `type:*` refusal.
    // Soft path: mapTypeSoft never refuses — vr === null here just means
    // the placeholder fired (mapValRepFor's own doc), so this call site
    // (mapTypeSoft's own map/set arm) falls back to I32 without a refuse.
    if (vr === null) return null;
    return this.maps.info(this.mapStructKey(t), kr.kind, kr.val, vr.kind, vr.val, vr.storage, kr.fns, this.mapLevelLive(t));
  },

  /** The interning key of `t`'s map struct (a Map or Set type), named
   * without interning the struct (the key and value names may intern the
   * types a function or class value names, vecKeyFor). */
  mapStructKey(t: IrType & { kind: "map" | "set" }): string {
    const keyType = t.kind === "map" ? t.key : t.elem;
    const valueType: IrType = t.kind === "map" ? t.value : { kind: "f64" };
    // A custom key kind's helpers (hash, equality, -0 normalization) depend
    // on the key TYPE, not just its representation: vecKeyFor answers one
    // "union" for every union, so a custom key (mapKeyRepFor: every kind
    // but a number, string, symbol or net.Server) interns by its typeKey.
    const plainKey = keyType.kind === "f64" || keyType.kind === "string" || keyType.kind === "symbol" || keyType.kind === "netServer";
    const keyName = plainKey ? this.vecKeyFor(keyType) : `key:${typeKey(keyType)}`;
    return `map(${keyName},${this.vecKeyFor(valueType)})`;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    mapValRepFor: (typeof keysMapInfoPart)["mapValRepFor"];
    builtinTableInfo: (typeof keysMapInfoPart)["builtinTableInfo"];
    mapInfoFor: (typeof keysMapInfoPart)["mapInfoFor"];
    mapStructKey: (typeof keysMapInfoPart)["mapStructKey"];
  }
}
