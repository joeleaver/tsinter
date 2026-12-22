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
 * A record that stands for process.env (ir/process-env-origin.ts) says so in
 * the same number slot, on every shape some node asks or marks. The checked
 * copy of a view keeps it (emitEnvOriginOfView).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrRecordShape, type IrType, typeKey } from "../../../../ir/nodes.js";
import { PROCESS_ENV_ORIGIN } from "../../../../ir/process-env-origin.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import type { WExpr, WModule } from "../../smb/wir.js";
import type { Code } from "../../code.js";
import { VIEW_SIG, VIEW_TOKEN } from "../../dynb/layout.js";
import { I32 } from "../../module.js";
import { EQ_HEAP } from "../consts/layout.js";
import { classRoot } from "../integrity/live.js";
import { recordOrderSlot } from "../state.js";

export interface CopyOriginLive {
  shapes: ReadonlySet<string>;
  /** The root classes of the hierarchies. */
  roots: ReadonlySet<string>;
  /** The shapes whose records can stand for process.env. */
  env: ReadonlySet<string>;
  /** The shapes whose records can point at an original. */
  linked: ReadonlySet<string>;
}

/** Scans the whole module once for `copyOrigin` nodes that set the slots. */
export function copyOriginLiveOf(mod: WModule): CopyOriginLive {
  const shapes = new Set<string>();
  const roots = new Set<string>();
  const env = new Set<string>();
  const linked = new Set<string>();
  const bases = new Map<string, string | undefined>((mod.classes ?? []).map((c) => [c.name, c.base]));
  const seen = new Set<object>();
  const scan = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) return node.forEach(scan);
    const rec = node as Record<string, unknown>;
    if (rec["kind"] === "copyOrigin" && (rec["op"] === "set" || rec["n"] === PROCESS_ENV_ORIGIN)) {
      const t = (rec["value"] as { type: IrType }).type;
      if (t.kind === "record") (rec["n"] === PROCESS_ENV_ORIGIN ? env : linked).add(t.shapeId);
      if (t.kind === "record") shapes.add(t.shapeId);
      if (t.kind === "object") roots.add(classRoot(bases, t.className));
    }
    for (const [k, value] of Object.entries(rec)) if (k !== "type" && k !== "loc") scan(value);
  };
  scan(mod.functions);
  return { shapes, roots, env, linked };
}

export const copyOriginPart = {
  /** A live shape's number slot: past the fields, the overflow, the order
   * pair, the identity-hash slot and the level slot. The original's slot is
   * the next, and the struct's last. (An extras table has that slot where
   * the record only ever says that it stands for process.env.) */
  recordCopyOriginSlot(shape: IrRecordShape): number | null {
    if (!this.copyOriginLive.shapes.has(shape.id)) return null;
    if (this.extrasLive.shapes.has(shape.id) && this.copyOriginLive.linked.has(shape.id)) throw new Error(`copyOrigin link on shape ${shape.id}, which has an extras table`);
    return shape.fields.length + (shape.indexValue !== undefined ? 1 : 0) + (recordOrderSlot(shape) !== null ? 2 : 0) +
      (this.recordIdhSlot(shape) !== null ? 1 : 0) + (this.recordLevelSlot(shape) !== null ? 1 : 0);
  },

  /** `copyOrigin`: reads the slots (0 and a null reference where nothing
   * sets them), or sets them. */
  emitCopyOrigin(e: Extract<WExpr, { kind: "copyOrigin" }>): void {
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
        if (e.n !== PROCESS_ENV_ORIGIN) {
          c.structGet(slot.struct, slot.field);
          c.i32Const(e.n);
          c.i32Eq();
          return;
        }
        // (A record slot may hold undefined, a null reference.)
        const own = this.mapType(t, e.loc)!;
        const v = this.acquireScratch(own);
        c.localTee(v);
        c.refIsNull();
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        c.localGet(v);
        c.structGet(slot.struct, slot.field);
        c.i32Const(e.n);
        c.i32Eq();
        c.end();
        this.releaseScratch(own, v);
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
    if (e.n !== PROCESS_ENV_ORIGIN) {
      c.localGet(copy);
      if (e.origin) this.walkExpr(e.origin);
      else c.refNull(EQ_HEAP);
      c.structSet(slot.struct, slot.field + 1);
    }
    this.releaseScratch(own, copy);
  },

  /** The checked copy `copy` (a local of `shape`) of the dynamic value in
   * local `d`: where that is a view of a record that stands for process.env,
   * so does the copy. */
  emitEnvOriginOfView(c: Code, shape: IrRecordShape, copy: number, d: number): void {
    const field = this.copyOriginLive.env.has(shape.id) ? this.recordCopyOriginSlot(shape) : null;
    const to = field === null ? null : this.recordInfo(shape.id, undefined, false);
    if (field === null || to === null || !this.dyn.viewsLive) return;
    this.dyn.isView(c, (x) => x.localGet(d));
    c.ifVoid();
    for (const id of this.copyOriginLive.env) {
      const from = this.recordInfo(id, undefined, false);
      const slot = this.recordCopyOriginSlot(this.recordShapes.get(id)!);
      if (from === null || slot === null) continue;
      this.dyn.viewField(c, (x) => x.localGet(d), VIEW_SIG);
      c.i32Const(this.viewSigId(typeKey({ kind: "record", shapeId: id })));
      c.i32Eq();
      c.ifVoid();
      this.dyn.viewField(c, (x) => x.localGet(d), VIEW_TOKEN);
      c.refCast(from.struct);
      c.structGet(from.struct, slot);
      c.i32Const(PROCESS_ENV_ORIGIN);
      c.i32Eq();
      c.ifVoid();
      c.localGet(copy);
      c.i32Const(PROCESS_ENV_ORIGIN);
      c.structSet(to.struct, field);
      c.end();
      c.end();
    }
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    recordCopyOriginSlot: (typeof copyOriginPart)["recordCopyOriginSlot"];
    emitCopyOrigin: (typeof copyOriginPart)["emitCopyOrigin"];
    emitEnvOriginOfView: (typeof copyOriginPart)["emitEnvOriginOfView"];
  }
}
