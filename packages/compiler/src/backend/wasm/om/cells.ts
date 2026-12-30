/* ObjModel part: accessor cells. Building one, its inspect text, its
 * getter and setter halves, and a call of its setter.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, DYN_REF } from "../dynb/layout.js";
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omCellsPart = {
  /* ── accessor cells ─────────────────────────────────────────────────── */

  /** A fresh accessor cell from getter and setter boxes (either may be the
   * undefined box). `mark`: a carried accessor's (dyn-carried-cells.ts). */
  pushCell(c: Code, get: number, set: number, mark = 0): void {
    c.i32Const(DK.JSVAL);
    c.f64Const(mark);
    c.localGet(get);
    c.localGet(set);
    c.structNew(this.accT());
  },

  /** %w.om.cellText(cell) → Node's inspect text for an accessor:
   * `[Getter/Setter]`, `[Getter]` or `[Setter]`. */
  cellText(): number {
    return this.fn("cellText", [this.d.dynRef()], [this.strRef()], [I32, I32], (c) => {
      const G = 1;
      const S = 2;
      c.localGet(0);
      this.cellGetter(c);
      c.structGet(this.d.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.localSet(G);
      c.localGet(0);
      this.cellSetter(c);
      c.structGet(this.d.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.localSet(S);
      c.localGet(G);
      c.localGet(S);
      c.i32And();
      c.ifResult(this.strRef());
      this.lit(c, "[Getter/Setter]");
      c.else_();
      c.localGet(S);
      c.ifResult(this.strRef());
      this.lit(c, "[Setter]");
      c.else_();
      this.lit(c, "[Getter]");
      c.end();
      c.end();
    });
  },

  /** With a cell on the stack: its getter box (undefined box when none). */
  cellGetter(c: Code): void {
    c.structGet(this.d.dynT(), DYN_REF);
    c.refCast(this.d.dynT());
  },

  /** With a cell on the stack: its setter box (undefined box when none). */
  cellSetter(c: Code): void {
    c.call(
      this.fn("cellSetter", [this.d.dynRef()], [this.d.dynRef()], [], (x) => {
        x.localGet(0);
        x.refTest(this.accT());
        x.ifResult(this.d.dynRef());
        x.localGet(0);
        x.refCast(this.accT());
        x.structGet(this.accT(), 3);
        x.else_();
        x.globalGet(this.d.undefinedGlobal());
        x.end();
      }),
    );
  },

  /** %w.om.callSetter(recv, cell, value) → i32: 1 when a setter ran (or
   * threw: the error pending), 0 when the cell has no setter. */
  callSetter(): number {
    const dynT = this.d.dynT();
    return this.fn("callSetter", [this.d.dynRef(), this.d.dynRef(), this.d.dynRef()], [I32], [this.d.dynRef(), this.d.arrRef()], (c) => {
      const S = 3;
      const A = 4;
      c.localGet(1);
      this.cellSetter(c);
      c.localTee(S);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.d.pushNewArr(c);
      c.localSet(A);
      c.localGet(A);
      c.localGet(2);
      c.call(this.k.deps.arrPush());
      c.localGet(0);
      c.call(this.d.thisPush());
      c.localGet(S);
      c.localGet(A);
      this.lit(c, "setter");
      c.call(this.d.callFn());
      c.drop();
      c.call(this.d.thisPop());
      c.i32Const(1);
    });
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    pushCell: (typeof omCellsPart)["pushCell"];
    cellText: (typeof omCellsPart)["cellText"];
    cellGetter: (typeof omCellsPart)["cellGetter"];
    cellSetter: (typeof omCellsPart)["cellSetter"];
    callSetter: (typeof omCellsPart)["callSetter"];
  }
}
