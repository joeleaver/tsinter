/* Assembler part: SEMANTICS.md S156, where a typed Map, Set or byte array
 * keeps its integrity level (typed-freeze PR 4; the frontend's rules are
 * frontend/lowering/integrity-containers.ts).
 *
 *   - A Map or Set: a level slot, the map struct's last field
 *     (maps.ts MapInfo.level), on the struct of a key and value
 *     representation that some live Map or Set type (live.ts) maps to. It
 *     holds the packed level typed-integrity.ts reads and raises for every
 *     other composite. Nothing writes it but `typedIntegrity`: a frozen
 *     Map still takes `set`/`add`/`delete`/`clear`, as in Node.
 *   - A byte array: `$bytes`'s level field (typedarrays.ts
 *     withIntegrityLevel, typed/bytes-fields.ts BYTES_LEVEL), which GH
 *     #382's dynamic side already reads and raises
 *     (dyn-typed-integrity.ts). It stays 0 extensible / 1 not: one bit
 *     answers every query of a typed array, so typed code reads and sets
 *     it the same way (a `bit` slot). The field exists where dynamic code
 *     can raise a level (`om.integrity`), or where typed code raises one
 *     and anything reads it: typed code (live.ts `bytes`) or dynamic code
 *     (`om.isIntegrity`), since a typed array crosses by reference.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { WExpr, WModule } from "../../statemachine.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../install-part.js";

/** Per Assembler: the map struct keys that carry a level slot, as far as
 * they are known yet. */
const mapKeys = new WeakMap<object, Set<string>>();

/** A level slot of a Map, Set or byte array: `bit` when it holds 0/1
 * (a byte array's) rather than the packed level. */
export interface ContainerSlot {
  struct: number;
  field: number;
  spill: 0;
  bit?: true;
}

/** Can `t`'s map struct key be named without interning a type (vecKeyFor
 * maps a function or class value's type first)? */
function plainName(kind: string): boolean {
  return kind !== "func" && kind !== "classval";
}

export const typedContainersPart = {
  /** MapBuilder's `levelLive`: does map struct `key` carry a level slot?
   * The keys of the live Map and Set types (live.ts) are named once, on
   * the first question, the plain ones first (as vecLevelLive does); a
   * struct interned without the slot before its key was known cannot be
   * given one, and that program refuses by name. */
  mapLevelLive(key: string): boolean {
    const live = this.integrityLive.maps;
    if (live.size === 0) return false;
    let known = mapKeys.get(this);
    if (known === undefined) {
      const keys = new Set<string>();
      known = keys;
      mapKeys.set(this, keys);
      const types = [...live.values()];
      const plain = (t: (typeof types)[number]): boolean =>
        t.kind === "set" ? plainName(t.elem.kind) : plainName(t.key.kind) && plainName(t.value.kind);
      for (const t of types) if (plain(t)) keys.add(this.mapStructKey(t));
      for (const t of types) {
        if (plain(t)) continue;
        const k = this.mapStructKey(t);
        if (this.maps.infos.get(k)?.level === null) this.refuse(`typedIntegrity:map-interned-before-live:${k}`);
        keys.add(k);
      }
    }
    return known.has(key);
  },

  /** Does `$bytes` carry its level field? Asked once, before `$bytes` is
   * declared (emitter.ts). */
  bytesLevelLive(mod: WModule): boolean {
    const reach = (fn: string): boolean => this.libCallReachable(mod, [fn]);
    if (reach("om.integrity")) return true;
    const live = this.integrityLive;
    return live.bytes || (live.bytesFrozen && reach("om.isIntegrity"));
  },

  /** The level slot of a Map, Set or byte array value, or null where it
   * has none (or `e` is of another kind). */
  containerLevelSlot(e: WExpr): ContainerSlot | null {
    const t = e.type;
    if (t.kind === "map" || t.kind === "set") {
      const info = this.mapInfoFor(t, e.loc, false);
      return info === null || info.level === null ? null : { struct: info.struct, field: info.level, spill: 0 };
    }
    if (t.kind === "bytes") {
      const field = this.bytesB.levelField();
      return field === null ? null : { struct: this.bytesB.bytesType(), field, spill: 0, bit: true };
    }
    return null;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    mapLevelLive: (typeof typedContainersPart)["mapLevelLive"];
    bytesLevelLive: (typeof typedContainersPart)["bytesLevelLive"];
    containerLevelSlot: (typeof typedContainersPart)["containerLevelSlot"];
  }
}
