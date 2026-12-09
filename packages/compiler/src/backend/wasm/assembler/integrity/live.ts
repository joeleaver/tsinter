/* SEMANTICS.md S156: which typed representations carry a run-time
 * integrity level.
 *
 * A record shape, or a user class hierarchy (keyed by its root class), gets
 * a level slot only when it is LIVE: the program both freezes it (some
 * `typedIntegrity` node's operand has the type) and observes it (some
 * `typedLevel` node reads it: an integrity query, or the write guard the
 * frontend's integrity pass puts on a frozen representation's writes).
 * Frozen and never observed, a freeze is the identity; observed and never
 * frozen, the level reads as 0. Either way the representation's layout, and
 * so the module's bytes, are what they were before typed integrity
 * existed.
 *
 * A live class hierarchy also carries SPILL words, i32 slots past its
 * level slot, when the frontend gave it presence bits that do not fit
 * beside the level (frontend/lowering/integrity-presence.ts): as many as
 * the highest `word` any typedLevel or typedDefined node of it names.
 *
 * An array type is live the same way (by its IR type; typed-freeze PR 2).
 * Its level lives on its VECTOR, which every array type of the same
 * element representation shares (VecBuilder.info, keyed by vecKeyFor), so
 * the emitter turns the live array types into the vector keys that carry
 * the slot (liveVecKeys). */
import { typeKey, type IrType } from "../../../../ir/nodes.js";
import type { WModule } from "../../statemachine.js";

/** The live representations: record shape ids and class hierarchy roots. */
export interface IntegrityLive {
  shapes: ReadonlySet<string>;
  roots: ReadonlySet<string>;
  /** The spill words of each live root that has any. */
  spill: ReadonlyMap<string, number>;
  /** The live array types, by typeKey. */
  arrays: ReadonlyMap<string, IrType & { kind: "array" }>;
}

export const NO_INTEGRITY_LIVE: IntegrityLive = { shapes: new Set(), roots: new Set(), spill: new Map(), arrays: new Map() };

/** The root class of `className`'s hierarchy, by the module's class table. */
export function classRoot(bases: ReadonlyMap<string, string | undefined>, className: string): string {
  let at = className;
  for (let base = bases.get(at); base !== undefined; base = bases.get(at)) at = base;
  return at;
}

/** Scans the whole module once for typedIntegrity and typedLevel nodes and
 * answers the representations that are both frozen and observed. */
export function typedIntegrityLive(mod: WModule): IntegrityLive {
  const frozen = new Set<string>();
  const observed = new Set<string>();
  const words = new Map<string, number>();
  const bases = new Map<string, string | undefined>((mod.classes ?? []).map((c) => [c.name, c.base]));
  const arrayTypes = new Map<string, IrType & { kind: "array" }>();
  const keyOf = (t: IrType): string | null => {
    if (t.kind === "record") return `r:${t.shapeId}`;
    if (t.kind === "object") return `c:${classRoot(bases, t.className)}`;
    if (t.kind !== "array") return null;
    const k = typeKey(t);
    arrayTypes.set(k, t);
    return `a:${k}`;
  };
  let any = false;
  const seen = new Set<object>();
  const scan = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    const kind = rec["kind"];
    if (kind === "typedIntegrity" || kind === "typedLevel" || kind === "typedDefined") {
      const value = rec["value"] as { type: IrType };
      const key = keyOf(value.type);
      if (key !== null && kind !== "typedDefined") {
        (kind === "typedIntegrity" ? frozen : observed).add(key);
        any = true;
      }
      const word = rec["word"];
      if (key !== null && typeof word === "number") words.set(key, Math.max(words.get(key) ?? 0, word));
    }
    // A tagged template's strings array is created frozen (Node freezes
    // it): its type is frozen as an Object.freeze operand's is.
    if (kind === "templateStrings") {
      const key = keyOf(rec["type"] as IrType);
      if (key !== null) {
        frozen.add(key);
        any = true;
      }
    }
    for (const [k, value] of Object.entries(rec)) if (k !== "type" && k !== "loc") scan(value);
  };
  scan(mod.functions);
  scan(mod.globals);
  if (!any) return NO_INTEGRITY_LIVE;
  const shapes = new Set<string>();
  const roots = new Set<string>();
  const spill = new Map<string, number>();
  const arrays = new Map<string, IrType & { kind: "array" }>();
  for (const key of frozen) {
    if (!observed.has(key)) continue;
    if (key.startsWith("a:")) {
      arrays.set(key.slice(2), arrayTypes.get(key.slice(2))!);
      continue;
    }
    if (key.startsWith("r:")) {
      shapes.add(key.slice(2));
      continue;
    }
    roots.add(key.slice(2));
    const n = words.get(key);
    if (n !== undefined) spill.set(key.slice(2), n);
  }
  return { shapes, roots, spill, arrays };
}
