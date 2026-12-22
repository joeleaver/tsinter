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
 *     (`om.isIntegrity`, or Object.setPrototypeOf, which leaves a
 *     non-extensible one its prototype), since a typed array crosses by
 *     reference.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, typeKey } from "../../../../ir/nodes.js";
import type { WExpr, WModule } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** Per Assembler: the coarse names (coarseStructName) of the live Map and
 * Set types (live.ts), named once. */
const liveNames = new WeakMap<object, ReadonlySet<string>>();

/** A level slot of a Map, Set or byte array: `bit` when it holds 0/1
 * (a byte array's) rather than the packed level. */
export interface ContainerSlot {
  struct: number;
  field: number;
  spill: 0;
  bit?: true;
}

type MapLike = IrType & { kind: "map" | "set" };

export const typedContainersPart = {
  /** A name for `t` that its vecKeyFor (assembler/types/containers.ts)
   * coarsens, built without interning a type: vecKeyFor with every
   * function and class value named alike. Those are vecKeyFor's only arms
   * that map a type to name it (by its closure or class object type
   * index), and mapping a type can intern map structs. So two types with
   * one vecKeyFor share this name; two with one name may not share a
   * vecKeyFor, which costs only an unused level slot. */
  coarseVecName(t: IrType): string {
    switch (t.kind) {
      case "func":
        return "fn";
      case "classval":
        return "clsv";
      case "array":
        return `vec(${this.coarseVecName(t.elem)})`;
      case "map":
        return `map(${this.coarseVecName(t.key)},${this.coarseVecName(t.value)})`;
      case "set":
        return `set(${this.coarseVecName(t.elem)})`;
      default:
        return this.vecKeyFor(t);
    }
  },

  /** mapStructKey (keys/map-info.ts), with coarseVecName for vecKeyFor. */
  coarseStructName(t: MapLike): string {
    const keyType = t.kind === "map" ? t.key : t.elem;
    const valueType: IrType = t.kind === "map" ? t.value : { kind: "f64" };
    const plainKey = keyType.kind === "f64" || keyType.kind === "string" || keyType.kind === "symbol" || keyType.kind === "netServer";
    const keyName = plainKey ? this.coarseVecName(keyType) : `key:${typeKey(keyType)}`;
    return `map(${keyName},${this.coarseVecName(valueType)})`;
  },

  /** Does `t`'s map struct carry a level slot? mapInfoFor asks as it
   * interns the struct. Yes when some live Map or Set type (live.ts)
   * shares its coarse name. Naming interns nothing, so the whole live set
   * is settled before any struct is asked about, in whatever order the
   * structs are interned (a function type's key, named on the way to
   * another struct, interns the map structs its signature names). */
  mapLevelLive(t: MapLike): boolean {
    const live = this.integrityLive.maps;
    if (live.size === 0) return false;
    let names = liveNames.get(this);
    if (names === undefined) {
      names = new Set([...live.values()].map((m) => this.coarseStructName(m)));
      liveNames.set(this, names);
    }
    return names.has(this.coarseStructName(t));
  },

  /** Does `$bytes` carry its level field? Asked once, before `$bytes` is
   * declared (emitter.ts). */
  bytesLevelLive(mod: WModule): boolean {
    const reach = (fn: string): boolean => this.libCallReachable(mod, [fn]);
    if (reach("om.integrity")) return true;
    // An extras table rises with its value through %w.om.integrity
    // (assembler/extras/extras.ts raiseExtrasTable).
    if (this.extrasLive.arrays.size > 0 || this.extrasLive.shapes.size > 0) return true;
    const live = this.integrityLive;
    return live.bytes || (live.bytesFrozen && (reach("om.isIntegrity") || this.bytesB.protoField() !== null));
  },

  /** The level slot of a Map, Set or byte array value, or null where it
   * has none (or `e` is of another kind). */
  containerLevelSlot(e: WExpr): ContainerSlot | null {
    const t = e.type;
    if (t.kind === "map" || t.kind === "set") {
      const info = this.mapInfoFor(t, e.loc, false);
      if (info === null) return null;
      // A live type's struct always learns so as it is interned (above).
      // One without the slot would make this freeze a silent no-op.
      if (info.level === null && this.mapLevelLive(t)) {
        this.refuse(`typedIntegrity:map-interned-before-live:${this.mapStructKey(t)}`, e.loc);
        return null;
      }
      return info.level === null ? null : { struct: info.struct, field: info.level, spill: 0 };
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
    coarseVecName: (typeof typedContainersPart)["coarseVecName"];
    coarseStructName: (typeof typedContainersPart)["coarseStructName"];
    mapLevelLive: (typeof typedContainersPart)["mapLevelLive"];
    bytesLevelLive: (typeof typedContainersPart)["bytesLevelLive"];
    containerLevelSlot: (typeof typedContainersPart)["containerLevelSlot"];
  }
}
