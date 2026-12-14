/* NetBuilder part: record I/O in linear memory (the u32 loads and
 * stores, a run's bytes, netCall) and the handle table that maps a
 * host handle to its socket or server.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { EQ_REF } from "./layout.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbRecordsPart = {
  /* ── record I/O in linear memory ───────────────────────────────────── */

  loadU32(c: Code, addr: number, off: number): void {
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

  storeU32(c: Code, addr: number, off: number, push: () => void): void {
    c.localGet(addr);
    c.i32Const(off);
    c.i32Add();
    push();
    c.i32Store();
  },

  /** The stage base: the cursor rounded up to 4, into `local`. */
  base(c: Code, local: number): void {
    c.globalGet(this.deps.stageCursor());
    c.i32Const(3);
    c.i32Add();
    c.i32Const(-4);
    c.i32And();
    c.localSet(local);
  },

  /** push the byte size of one UTF-16 run for the string in `s`. */
  runSize(c: Code, s: number): void {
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

  /** `%w.net.readRun(ptr) -> string` — the UTF-16 run at ptr (a u32 count,
   * then the code units). */
  readRunHelper(): number {
    return this.fn("readRun", [I32], [this.strRef], (f) => {
      const c = f.c;
      const P = 0;
      const N = f.local(I32);
      const I = f.local(I32);
      const S = f.local(this.strRef);
      this.loadU32(c, P, 0);
      c.localSet(N);
      c.localGet(N);
      c.arrayNewDefault(this.deps.strType());
      c.localSet(S);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtU();
      }, () => {
        c.localGet(S);
        c.localGet(I);
        c.localGet(P);
        c.i32Const(4);
        c.i32Add();
        c.localGet(I);
        c.i32Const(1);
        c.i32Shl();
        c.i32Add();
        c.i32Load16U();
        c.arraySet(this.deps.strType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.localGet(S);
    });
  },

  /** `%w.net.bytesAt(ptr, len) -> bytes` — a fresh Buffer of the bytes at
   * [ptr, ptr + len). */
  bytesAtHelper(): number {
    return this.fn("bytesAt", [I32, I32], [this.bytesRef], (f) => {
      const c = f.c;
      const P = 0;
      const L = 1;
      const A = f.local(this.ref(this.deps.bufType()));
      const I = f.local(I32);
      c.localGet(L);
      c.arrayNewDefault(this.deps.bufType());
      c.localSet(A);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(L);
        c.i32LtU();
      }, () => {
        c.localGet(A);
        c.localGet(I);
        c.localGet(P);
        c.localGet(I);
        c.i32Add();
        c.i32Load8U();
        c.arraySet(this.deps.bufType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.localGet(A);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(L);
      c.structNew(this.deps.bytesType());
    });
  },

  /** `%w.net.call(op, ptr, len, h, x) -> i32` is the import itself. */
  netCall(c: Code): void {
    c.call(this.deps.netCallFunc());
  },

  /* ── the handle table ──────────────────────────────────────────────── */

  /** `%w.net.tableSet(h, obj)` — grows by copy; a null obj clears. */
  tableSetHelper(): number {
    return this.fn("tableSet", [I32, EQ_REF], [], (f) => {
      const c = f.c;
      const H = 0;
      const O = 1;
      const NT = f.local(this.ref(this.tableT));
      const g = this.g();
      this.if_(c, () => {
        c.globalGet(g.table);
        c.refIsNull();
      }, () => {
        c.i32Const(16);
        c.arrayNewDefault(this.tableT);
        c.globalSet(g.table);
      });
      this.while_(c, () => {
        c.localGet(H);
        c.globalGet(g.table);
        c.arrayLen();
        c.i32GeU();
      }, () => {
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
      });
      c.globalGet(g.table);
      c.localGet(H);
      c.localGet(O);
      c.arraySet(this.tableT);
    });
  },

  /** `%w.net.tableGet(h) -> eqref` — the named trap for a handle the
   * module does not hold. */
  tableGetHelper(): number {
    return this.fn("tableGet", [I32], [EQ_REF], (f) => {
      const c = f.c;
      const H = 0;
      const O = f.local(EQ_REF);
      const g = this.g();
      this.if_(c, () => {
        c.globalGet(g.table);
        c.refIsNull();
        c.localGet(H);
        c.i32Const(1);
        c.i32LtS();
        c.i32Or();
      }, () => this.trap(c));
      this.if_(c, () => {
        c.localGet(H);
        c.globalGet(g.table);
        c.arrayLen();
        c.i32GeU();
      }, () => this.trap(c));
      c.globalGet(g.table);
      c.localGet(H);
      c.arrayGet(this.tableT);
      c.localTee(O);
      c.refIsNull();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(O);
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    loadU32: (typeof netbRecordsPart)["loadU32"];
    storeU32: (typeof netbRecordsPart)["storeU32"];
    base: (typeof netbRecordsPart)["base"];
    runSize: (typeof netbRecordsPart)["runSize"];
    readRunHelper: (typeof netbRecordsPart)["readRunHelper"];
    bytesAtHelper: (typeof netbRecordsPart)["bytesAtHelper"];
    netCall: (typeof netbRecordsPart)["netCall"];
    tableSetHelper: (typeof netbRecordsPart)["tableSetHelper"];
    tableGetHelper: (typeof netbRecordsPart)["tableGetHelper"];
  }
}
