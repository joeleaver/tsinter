/* ChildAsyncBuilder part: the record primitives (u32 loads and stores, a
 * run's size, the buffer base, the host-failure trap) and the table of
 * children by host handle.
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { HOST_FAILURE } from "./abi.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpaTablePart = {
  /* ── record primitives ─────────────────────────────────────────────── */

  /** u32 little-endian load at local `addr` + off (two 16-bit loads, no
   * alignment claimed). */
  emitLoadU32(c: Code, addr: number, off: number): void {
    c.localGet(addr);
    c.i32Const(off);
    c.i32Add();
    c.i32Load16U();
    c.localGet(addr);
    c.i32Const(off + 2);
    c.i32Add();
    c.i32Load16U();
    c.i32Const(16);
    c.i32Shl();
    c.i32Or();
  },

  emitStoreU32(c: Code, addr: number, off: number, push: () => void): void {
    c.localGet(addr);
    c.i32Const(off);
    c.i32Add();
    push();
    c.i32Store();
  },

  /** Push the byte size of one run for the string in local `s`:
   * 4 + roundUp4(2 * length) (childproc.ts's run). */
  emitRunSize(c: Code, s: number): void {
    c.localGet(s);
    c.arrayLen();
    c.i32Const(2);
    c.i32Mul();
    c.i32Const(3);
    c.i32Add();
    c.i32Const(-4);
    c.i32And();
    c.i32Const(4);
    c.i32Add();
  },

  /** The stage base: the cursor rounded up to 4. */
  emitBase(c: Code, local: number): void {
    c.globalGet(this.deps.stageCursor());
    c.i32Const(3);
    c.i32Add();
    c.i32Const(-4);
    c.i32And();
    c.localSet(local);
  },

  trap(c: Code): void {
    this.deps.namedTrap(c, HOST_FAILURE);
  },

  /* ── the handle table ──────────────────────────────────────────────── */

  /** `%w.cpa.tableSet(h, child)` — grows by copy. */
  tableSetHelper(): number {
    return this.cached("tableSet", [I32, this.childRef()], [], (idx) => {
      const g = this.g();
      const c = new Code();
      const H = 0;
      const CH = 1;
      const NT = 2;
      c.globalGet(g.table);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(8);
      c.arrayNewDefault(this.tableT);
      c.globalSet(g.table);
      c.end();
      c.block();
      c.loop();
      c.localGet(H);
      c.globalGet(g.table);
      c.arrayLen();
      c.i32LtU();
      c.brIf(1);
      c.globalGet(g.table);
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(this.tableT);
      c.localSet(NT);
      c.localGet(NT);
      c.i32Const(0);
      c.globalGet(g.table);
      c.i32Const(0);
      c.globalGet(g.table);
      c.arrayLen();
      c.arrayCopy(this.tableT, this.tableT);
      c.localGet(NT);
      c.globalSet(g.table);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(g.table);
      c.localGet(H);
      c.localGet(CH);
      c.arraySet(this.tableT);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.tableT }], c.bytes());
    });
  },

  /** `%w.cpa.tableGet(h) -> child` — the named trap for a handle the
   * module does not hold. */
  tableGetHelper(): number {
    return this.cached("tableGet", [I32], [this.childRef()], (idx) => {
      const g = this.g();
      const c = new Code();
      const H = 0;
      const CH = 1;
      c.globalGet(g.table);
      c.refIsNull();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(H);
      c.globalGet(g.table);
      c.arrayLen();
      c.i32GeU();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.globalGet(g.table);
      c.localGet(H);
      c.arrayGet(this.tableT);
      c.localTee(CH);
      c.refIsNull();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(CH);
      this.mb.setBody(idx, [this.childRef()], c.bytes());
    });
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    emitLoadU32: (typeof cpaTablePart)["emitLoadU32"];
    emitStoreU32: (typeof cpaTablePart)["emitStoreU32"];
    emitRunSize: (typeof cpaTablePart)["emitRunSize"];
    emitBase: (typeof cpaTablePart)["emitBase"];
    trap: (typeof cpaTablePart)["trap"];
    tableSetHelper: (typeof cpaTablePart)["tableSetHelper"];
    tableGetHelper: (typeof cpaTablePart)["tableGetHelper"];
  }
}
