/* Assembler part: bindings. Local and global writes, slot stores, flat
 * shadows and eager flattening, and the local and global indices.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrGlobal, SrcLoc } from "../../../../ir/nodes.js";
import { I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { flatReadIds, accumulatingIds } from "../string-prescan.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const walkBindingsPart = {
  /** A local or global write — `assign` and non-boxed varDecl share it.
   * Globals live in the "%g." namespace (IrGlobal docs) and get their wasm
   * slot lazily, right here at first use; a boxed local writes THROUGH
   * its box (the shared binding every capture sees). */
  storeVar(localId: string, value: WExpr, loc: SrcLoc): void {
    if (this.isI32Binding(localId)) {
      // Perf unit P1: an i32 binding's every write is a proven int32 —
      // a guarded loop update by its loop test (i32.ts).
      if (this.i32Plan.guardedSteps.has(value) && value.kind === "bin") {
        this.walkI32Exact(value.left);
        this.walkI32Exact(value.right);
        if (value.op === "+") this.fn.code.i32Add();
        else this.fn.code.i32Sub();
      } else this.walkI32Exact(value);
      this.bindingSetValue(localId, loc, false, false);
      return;
    }
    const local = this.fn.localById.get(localId);
    if (local?.boxed === true) {
      const box = this.boxTypeForLocal(local);
      this.fn.code.localGet(this.localIndex(localId));
      this.walkValue(value);
      if (local.tdz === true) {
        // The initializing assign fills the tdz slot: scalars wrap in
        // their indirection struct (the non-null ref IS "initialized").
        const inner = this.tdzInnerFor(this.mapTypeSoft(local.type));
        if (inner !== null) this.fn.code.structNew(inner);
      }
      this.fn.code.structSet(box, 0);
      return;
    }
    if (value.type.kind === "string" && this.bindingShadow(localId, loc) !== undefined) {
      if (this.isFlatStringExpr(value)) {
        // Statically flat: it fills the shadow as it is stored.
        this.walkExprValue(value);
        this.bindingSet(localId, loc, true, false);
        return;
      }
      if (this.bindingEager(localId)) {
        // Read flat somewhere: flatten once here, not at the reads.
        this.walkExpr(value);
        this.bindingSet(localId, loc, true, false);
        return;
      }
    }
    this.walkValue(value);
    this.bindingSet(localId, loc, false, false);
  },

  /** A slot write that bypasses bindingSet — legal only for a binding
   * with no flat shadow (a box, a catch binding, a capture's box). A
   * cached string binding written here would leave its shadow stale, so
   * this refuses to emit that write at all. */
  rawSlotSet(localId: string): void {
    if (this.fn.flatShadow.has(localId)) {
      throw new Error(`wasm emitter bug: raw write to flat-shadowed string binding "${localId}" (route it through bindingSet)`);
    }
    this.fn.code.localSet(this.localIndex(localId));
  },

  /** The string binding's flat shadow — a local's shadow slot or a
   * global's shadow global — or undefined (no shadow: not a string, or
   * boxed). */
  bindingShadow(localId: string, loc: SrcLoc): { slot: number; global: boolean } | undefined {
    const global = this.globalById.get(localId);
    if (global !== undefined) {
      this.globalIndex(global, loc);
      const g = this.globalFlatShadow.get(global.id);
      return g === undefined ? undefined : { slot: g, global: true };
    }
    const s = this.fn.flatShadow.get(localId);
    return s === undefined ? undefined : { slot: s, global: false };
  },

  bindingEager(localId: string): boolean {
    const global = this.globalById.get(localId);
    if (global !== undefined) return this.globalEagerFlat().has(global.id);
    return this.fn.eagerFlat.has(localId);
  },

  /** THE funnel for writing an unboxed local's slot or a global (every
   * write after the prologue: storeVar, a for-of binding, assignExpr —
   * locals and globals are set nowhere else). The new value is on the
   * stack; `flat`: it is statically `$chars`; `keep`: leave the assigned
   * value on the stack. A string binding's flat shadow is kept in step
   * here, and only here: filled when the value is flat or the binding is
   * eager (read flat somewhere — its reads then do no test), cleared
   * otherwise (lazy: the next flat read fills it). */
  bindingSet(localId: string, loc: SrcLoc, flat: boolean, keep: boolean): void {
    const w = this.globalById.has(localId) ? undefined : this.fn.winShadow.get(localId);
    if (w !== undefined) {
      // Strings unit S3: the window shadow follows every write (O(1)).
      this.bindingSetValue(localId, loc, flat, false);
      const slot = this.localIndex(localId);
      const shadowed = this.bindingShadow(localId, loc);
      if (flat && shadowed !== undefined) {
        // Statically flat: the whole array is the window, no test.
        const code = this.fn.code;
        code.localGet(shadowed.slot);
        code.localTee(w.b);
        code.arrayLen();
        code.localSet(w.len);
        code.i32Const(0);
        code.localSet(w.off);
      } else {
        this.slices.emitWindowFill(this.fn.code, slot, w.b, w.off, w.len);
      }
      if (keep) {
        const shadow = this.bindingShadow(localId, loc);
        this.fn.code.localGet(flat && shadow !== undefined ? shadow.slot : slot);
      }
      return;
    }
    this.bindingSetValue(localId, loc, flat, keep);
  },

  /** bindingSet's slot and flat-shadow half. */
  bindingSetValue(localId: string, loc: SrcLoc, flat: boolean, keep: boolean): void {
    const code = this.fn.code;
    const global = this.globalById.get(localId);
    const slot = global !== undefined ? this.globalIndex(global, loc) : this.localIndex(localId);
    const set = (i: number, g: boolean): void => (g ? code.globalSet(i) : code.localSet(i));
    const get = (i: number, g: boolean): void => (g ? code.globalGet(i) : code.localGet(i));
    const isG = global !== undefined;
    const shadow = this.bindingShadow(localId, loc);
    if (shadow === undefined) {
      if (keep && !isG) {
        code.localTee(slot);
      } else {
        set(slot, isG);
        if (keep) get(slot, isG);
      }
      return;
    }
    if (flat) {
      set(shadow.slot, isG);
      get(shadow.slot, isG);
      set(slot, isG);
      if (keep) get(shadow.slot, isG);
      return;
    }
    set(slot, isG);
    if (this.bindingEager(localId)) {
      get(slot, isG);
      this.emitFlat();
    } else {
      code.refNull(this.strType);
    }
    set(shadow.slot, isG);
    if (keep) get(slot, isG);
  },

  /** The string globals some function reads flat (flatReadIds over every
   * function body) — eager shadows, like an eager local's. */
  globalEagerFlat(): Set<string> {
    if (this.globalEagerFlatField === null) {
      const ids = new Set<string>();
      for (const g of this.globalById.values()) if (g.type.kind === "string") ids.add(g.id);
      const bodies = this.mod.functions.map((f) => f.body);
      const eager = ids.size > 0 ? flatReadIds(bodies, ids, this.nodesLive, this.strViewsLive) : new Set<string>();
      if (this.nodesLive && eager.size > 0) for (const id of accumulatingIds(bodies, eager, this.strViewsLive)) eager.delete(id);
      this.globalEagerFlatField = eager;
    }
    return this.globalEagerFlatField;
  },

  localIndex(localId: string): number {
    const index = this.fn.localIndex.get(localId);
    if (index === undefined) {
      throw new Error(`local "${localId}" not in function "${this.fn.fn.name}"`);
    }
    return index;
  },

  globalIndex(g: IrGlobal, loc: SrcLoc | undefined): number {
    const existing = this.globalWasmIndex.get(g.id);
    if (existing !== undefined) return existing;
    // Zero-value init per representation; the frontend's %init functions
    // perform the real initialization, exactly like the native backends.
    const type = this.i32Plan.globals.has(g.id) ? I32 : (this.mapType(g.type, loc) ?? I32); // placeholder en route to the refusal
    const index = this.mb.addGlobal(type, true, (w) => {
      switch (type.kind) {
        case "i32":
        case "i64":
          w.u8(type.kind === "i32" ? 0x41 : 0x42);
          w.sleb(0);
          break;
        case "f64":
          w.u8(0x44);
          w.f64(0);
          break;
        case "ref":
          // ref.null of the global's OWN heap type — anything else fails
          // validation the moment a non-string ref global exists.
          w.u8(0xd0);
          w.sleb(type.typeIndex);
          break;
      }
    });
    this.globalWasmIndex.set(g.id, index);
    if (g.type.kind === "string") {
      const strType = this.strType;
      this.globalFlatShadow.set(
        g.id,
        this.mb.addGlobal(this.strRef, true, (w) => {
          w.u8(0xd0);
          w.sleb(strType);
        }),
      );
    }
    return index;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    storeVar: (typeof walkBindingsPart)["storeVar"];
    rawSlotSet: (typeof walkBindingsPart)["rawSlotSet"];
    bindingShadow: (typeof walkBindingsPart)["bindingShadow"];
    bindingEager: (typeof walkBindingsPart)["bindingEager"];
    bindingSet: (typeof walkBindingsPart)["bindingSet"];
    bindingSetValue: (typeof walkBindingsPart)["bindingSetValue"];
    globalEagerFlat: (typeof walkBindingsPart)["globalEagerFlat"];
    localIndex: (typeof walkBindingsPart)["localIndex"];
    globalIndex: (typeof walkBindingsPart)["globalIndex"];
  }
}
