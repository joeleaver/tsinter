/* Assembler part: the hidden slots of a copy whose original a promise may
 * have to ask for a `then` (SEMANTICS.md S083, IR `copyOrigin`; frontend/
 * lowering/thenables/copy-origins.ts).
 *
 * They are an i32 that starts 0 (the source's number) and a `(ref null eq)`
 * that starts null (the original), where the representation is LIVE: some
 * node sets them on the record shape, or on a class of the hierarchy. A
 * record's end its struct: the i32 past its identity-hash and level slots
 * (recordTailN), the reference last, where a tuple's extras table sits (a
 * tuple is no such copy). A class instance's are in its hierarchy's prefix,
 * past the level and its spill words (classes.ts). They cost 8 bytes an
 * object of those types, and nothing in a module without such a copy.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrRecordShape, IrType } from "../../../../ir/nodes.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import type { WExpr, WModule } from "../../smb/wir.js";
import { EQ_HEAP } from "../consts/layout.js";
import { classRoot } from "../integrity/live.js";
import { recordOrderSlot } from "../state.js";

export interface CopyOriginLive {
  shapes: ReadonlySet<string>;
  /** The root classes of the hierarchies. */
  roots: ReadonlySet<string>;
}

/** Scans the whole module once for `copyOrigin` nodes that set the slots. */
export function copyOriginLiveOf(mod: WModule): CopyOriginLive {
  const shapes = new Set<string>();
  const roots = new Set<string>();
  const bases = new Map<string, string | undefined>((mod.classes ?? []).map((c) => [c.name, c.base]));
  const seen = new Set<object>();
  const scan = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) return node.forEach(scan);
    const rec = node as Record<string, unknown>;
    if (rec["kind"] === "copyOrigin" && rec["op"] === "set") {
      const t = (rec["value"] as { type: IrType }).type;
      if (t.kind === "record") shapes.add(t.shapeId);
      if (t.kind === "object") roots.add(classRoot(bases, t.className));
    }
    for (const [k, value] of Object.entries(rec)) if (k !== "type" && k !== "loc") scan(value);
  };
  scan(mod.functions);
  return { shapes, roots };
}

export const copyOriginPart = {
  /** A live shape's number slot: past the fields, the overflow, the order
   * pair, the identity-hash slot and the level slot. The original's slot is
   * the next, and the struct's last. */
  recordCopyOriginSlot(shape: IrRecordShape): number | null {
    if (!this.copyOriginLive.shapes.has(shape.id)) return null;
    if (this.extrasLive.shapes.has(shape.id)) throw new Error(`copyOrigin on tuple shape ${shape.id}`);
    return shape.fields.length + (shape.indexValue !== undefined ? 1 : 0) + (recordOrderSlot(shape) !== null ? 2 : 0) +
      (this.recordIdhSlot(shape) !== null ? 1 : 0) + (this.recordLevelSlot(shape) !== null ? 1 : 0);
  },

  /** `copyOrigin`: reads the slots (0 and a null reference where nothing
   * sets them), or sets them. */
  emitCopyOrigin(e: Extract<WExpr, { kind: "copyOrigin" }>): void {
    if (e.op === "same") return this.emitSameIdentity(e);
    const c = this.fn.code;
    const t = e.value.type;
    let slot: { struct: number; field: number } | null = null;
    if (t.kind === "record") {
      const info = this.recordInfo(t.shapeId, e.loc, false);
      const field = this.recordCopyOriginSlot(this.recordShapes.get(t.shapeId)!);
      if (info !== null && field !== null) slot = { struct: info.struct, field };
    } else if (t.kind === "object") {
      const info = this.classInfo(t.className, e.loc);
      if (info?.copyOrigin !== undefined) slot = { struct: info.struct, field: info.copyOrigin };
    }
    this.walkExpr(e.value);
    if (e.op !== "set") {
      if (e.op === "is") {
        if (slot === null) {
          c.drop();
          c.i32Const(0);
          return;
        }
        c.structGet(slot.struct, slot.field);
        c.i32Const(e.n);
        c.i32Eq();
        return;
      }
      const to = this.mapType(e.type, e.loc);
      if (slot === null || to?.kind !== "ref") {
        c.unreachable(); // (`is` never held.)
        return;
      }
      c.structGet(slot.struct, slot.field + 1);
      c.refCast(to.typeIndex);
      return;
    }
    if (slot === null) {
      c.drop();
      return;
    }
    const own = this.mapType(t, e.loc)!;
    const copy = this.acquireScratch(own);
    c.localTee(copy);
    c.i32Const(e.n);
    c.structSet(slot.struct, slot.field);
    c.localGet(copy);
    if (e.origin) this.walkExpr(e.origin);
    else c.refNull(EQ_HEAP);
    c.structSet(slot.struct, slot.field + 1);
    this.releaseScratch(own, copy);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    recordCopyOriginSlot: (typeof copyOriginPart)["recordCopyOriginSlot"];
    emitCopyOrigin: (typeof copyOriginPart)["emitCopyOrigin"];
  }
}
