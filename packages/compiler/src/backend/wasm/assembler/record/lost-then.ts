/* Assembler part: the hidden mark on a copy that lost a `then`
 * (SEMANTICS.md S083, IR `lostThen`; frontend/lowering/thenables/
 * lost-thens.ts).
 *
 * The mark is one i32 slot that starts 0, where the representation is LIVE:
 * some node sets it on the record shape, or on a class of the hierarchy. A
 * record's sits past its identity-hash and level slots (recordTailN), a
 * class instance's in its hierarchy's prefix past the level and its spill
 * words (classes.ts). It costs 4 bytes an object of those types, and
 * nothing in a module without such a copy.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrRecordShape, IrType } from "../../../../ir/nodes.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import type { WExpr, WModule } from "../../smb/wir.js";
import { classRoot } from "../integrity/live.js";
import { recordOrderSlot } from "../state.js";

export interface LostThenLive {
  shapes: ReadonlySet<string>;
  /** The root classes of the hierarchies. */
  roots: ReadonlySet<string>;
}

/** Scans the whole module once for `lostThen` nodes that set the mark. */
export function lostThenLiveOf(mod: WModule): LostThenLive {
  const shapes = new Set<string>();
  const roots = new Set<string>();
  const bases = new Map<string, string | undefined>((mod.classes ?? []).map((c) => [c.name, c.base]));
  const seen = new Set<object>();
  const scan = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) return node.forEach(scan);
    const rec = node as Record<string, unknown>;
    if (rec["kind"] === "lostThen" && rec["set"] === true) {
      const t = (rec["value"] as { type: IrType }).type;
      if (t.kind === "record") shapes.add(t.shapeId);
      if (t.kind === "object") roots.add(classRoot(bases, t.className));
    }
    for (const [k, value] of Object.entries(rec)) if (k !== "type" && k !== "loc") scan(value);
  };
  scan(mod.functions);
  return { shapes, roots };
}

export const lostThenPart = {
  /** A live shape's mark: past the fields, the overflow, the order pair,
   * the identity-hash slot and the level slot. */
  recordLostThenSlot(shape: IrRecordShape): number | null {
    if (!this.lostThenLive.shapes.has(shape.id)) return null;
    return shape.fields.length + (shape.indexValue !== undefined ? 1 : 0) + (recordOrderSlot(shape) !== null ? 2 : 0) +
      (this.recordIdhSlot(shape) !== null ? 1 : 0) + (this.recordLevelSlot(shape) !== null ? 1 : 0);
  },

  /** `lostThen`: reads the mark (0 where nothing sets it), or sets it. */
  emitLostThen(e: WExpr & { kind: "lostThen" }): void {
    const c = this.fn.code;
    const t = e.value.type;
    let slot: { struct: number; field: number } | null = null;
    if (t.kind === "record") {
      const info = this.recordInfo(t.shapeId, e.loc, false);
      const field = this.recordLostThenSlot(this.recordShapes.get(t.shapeId)!);
      if (info !== null && field !== null) slot = { struct: info.struct, field };
    } else if (t.kind === "object") {
      const info = this.classInfo(t.className, e.loc);
      if (info?.lostThen !== undefined) slot = { struct: info.struct, field: info.lostThen };
    }
    this.walkExpr(e.value);
    if (slot === null) {
      c.drop();
      if (e.set !== true) c.i32Const(0);
      return;
    }
    if (e.set === true) {
      c.i32Const(1);
      c.structSet(slot.struct, slot.field);
      return;
    }
    c.structGet(slot.struct, slot.field);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    recordLostThenSlot: (typeof lostThenPart)["recordLostThenSlot"];
    emitLostThen: (typeof lostThenPart)["emitLostThen"];
  }
}
