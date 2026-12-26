/* Assembler part: an error object that stands for a thrown value that is no
 * Error (GH #1051).
 *
 * A stream's error slot and an 'error' listener's parameter hold an Error
 * only, so what `_read`, `_final` or `_destroy` threw travels inside one: a
 * plain %Error whose name and message are null, which no real error has, and
 * whose encoding slot (ERR_BOX) holds the exception cell's content. No code
 * of the program ever reads one: a module whose listeners could doesn't make
 * them (thrown-consumers.ts, SEMANTICS.md S175). Thrown on, by a listener or
 * for want of one, it is the value again (raiseCarried).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import { ERR_BOX, ERR_NAME, EQ_HEAP, EXC_OBJ } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const streamCarriedErrorPart = {
  /** `%w.err.carry() -> errRef`: take the pending exception, which is no
   * Error, out of the cell: carried, or null if it is a false value. */
  carryThrownHelper(): number {
    if (this.carryThrownFunc !== null) return this.carryThrownFunc;
    const exc = this.exc();
    const idx = this.mb.declareFunc(this.mb.funcType([], [{ kind: "ref", nullable: true, typeIndex: exc.errT }]), "%w.err.carry");
    this.carryThrownFunc = idx;
    const c = new Code();
    const T = 0;
    this.stream.deps.takeThrown(c);
    c.localTee(T);
    c.refIsNull();
    c.ifVoid();
    c.refNull(exc.errT);
    c.return_();
    c.end();
    c.globalGet(this.errVtGlobal("%Error", "Error"));
    c.refNull(this.strType);
    c.refNull(this.strType);
    c.refNull(this.strType);
    c.localGet(T);
    c.structNew(exc.errT);
    this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    return idx;
  },

  /** `%w.err.raiseCarried()`: if the pending exception is a carried value,
   * make it the value. */
  raiseCarriedHelper(): number {
    if (this.raiseCarriedFunc !== null) return this.raiseCarriedFunc;
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.err.raiseCarried");
    this.raiseCarriedFunc = idx;
    const c = new Code();
    const E = 0;
    c.globalGet(exc.kindG);
    c.i32Const(EXC_OBJ);
    c.i32Ne();
    c.ifVoid();
    c.return_();
    c.end();
    c.globalGet(exc.refG);
    c.refTest(exc.errT);
    c.i32Eqz();
    c.ifVoid();
    c.return_();
    c.end();
    c.globalGet(exc.refG);
    c.refCast(exc.errT);
    c.localTee(E);
    c.structGet(exc.errT, ERR_NAME);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.return_();
    c.end();
    this.emitCellClearInto(c);
    this.stream.deps.raiseThrown(c, (x) => {
      x.localGet(E);
      x.structGet(exc.errT, ERR_BOX);
    });
    this.mb.setBody(idx, [errRef], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    carryThrownHelper: (typeof streamCarriedErrorPart)["carryThrownHelper"];
    raiseCarriedHelper: (typeof streamCarriedErrorPart)["raiseCarriedHelper"];
  }
}
