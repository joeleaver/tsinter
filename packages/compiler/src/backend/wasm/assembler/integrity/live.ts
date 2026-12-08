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
 * existed. */
import type { IrType } from "../../../../ir/nodes.js";
import type { WModule } from "../../statemachine.js";

/** The live representations: record shape ids and class hierarchy roots. */
export interface IntegrityLive {
  shapes: ReadonlySet<string>;
  roots: ReadonlySet<string>;
}

export const NO_INTEGRITY_LIVE: IntegrityLive = { shapes: new Set(), roots: new Set() };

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
  const bases = new Map<string, string | undefined>((mod.classes ?? []).map((c) => [c.name, c.base]));
  const keyOf = (t: IrType): string | null =>
    t.kind === "record" ? `r:${t.shapeId}` : t.kind === "object" ? `c:${classRoot(bases, t.className)}` : null;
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
    if (kind === "typedIntegrity" || kind === "typedLevel") {
      const value = rec["value"] as { type: IrType };
      const key = keyOf(value.type);
      if (key !== null) {
        (kind === "typedIntegrity" ? frozen : observed).add(key);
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
  for (const key of frozen) {
    if (!observed.has(key)) continue;
    if (key.startsWith("r:")) shapes.add(key.slice(2));
    else roots.add(key.slice(2));
  }
  return { shapes, roots };
}
