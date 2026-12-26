/* Assembler part: an error object that stands for a thrown value that is no
 * Error (GH #1051).
 *
 * Node hands whatever `_read`, `_final` or `_destroy` threw to the stream's
 * 'error' listeners, to finished(), pipeline(), `for await` and
 * `stream.errored`. The stream's error slot and a listener's parameter hold an
 * Error only, so such a value travels inside one: a plain %Error whose name
 * and message are null, which no real error has, and whose encoding slot
 * (ERR_BOX) is the value itself, dynamic. It becomes the value again
 *  - where it is read as a dynamic value (fromError answers the slot),
 *  - as text (errToStrHelper),
 *  - where it is thrown on, or rejects a promise (raiseCarried, settleCarried).
 * What reads it as the Error it is typed as has no value to read: `e.message`
 * is null and its first use ends the program (SEMANTICS.md S175).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import { ANY_REF, ERR_BOX, ERR_NAME, EQ_HEAP, EXC_BOOL, EXC_F64, EXC_OBJ, EXC_REF, EXC_STR } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const streamCarriedErrorPart = {
  /** Can this module hold one? Only streams make them. */
  carriedErrors(): boolean {
    return this.classes.meta("%Readable") !== undefined || this.classes.meta("%Writable") !== undefined;
  },

  /** Is the (non-null) error that `pushErr` pushes a carried value? */
  emitIsCarried(c: Code, pushErr: (c: Code) => void): void {
    pushErr(c);
    c.structGet(this.exc().errT, ERR_NAME);
    c.refIsNull();
  },

  /** `%w.err.carry() -> errRef`: take the pending exception, which is no
   * Error, out of the cell: carried, or null if it is a false value. */
  carryThrownHelper(): number {
    if (this.carryThrownFunc !== null) return this.carryThrownFunc;
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([], [errRef]), "%w.err.carry");
    this.carryThrownFunc = idx;
    const c = new Code();
    const D = 0, T = 1;
    this.emitCellHasDynForm(c);
    c.ifVoid();
    c.call(this.dcCellToDynHelper());
    c.localSet(D);
    c.end();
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
    // No dynamic form (S022): the cell's own content, to be thrown on.
    c.localGet(D);
    c.refIsNull();
    c.ifResult({ kind: "ref", nullable: true, typeIndex: EQ_HEAP });
    c.localGet(T);
    c.else_();
    c.localGet(D);
    c.end();
    c.structNew(exc.errT);
    this.mb.setBody(idx, [this.dyn.dynRef(), { kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    return idx;
  },

  /** i32: has the cell's value a dynamic form (dcCellToDynHelper answers)? */
  emitCellHasDynForm(c: Code): void {
    const exc = this.exc();
    const kindIs = (kind: number): void => {
      c.globalGet(exc.kindG);
      c.i32Const(kind);
      c.i32Eq();
    };
    kindIs(EXC_F64);
    kindIs(EXC_BOOL);
    c.i32Or();
    kindIs(EXC_STR);
    c.i32Or();
    c.globalGet(exc.refG);
    c.refTest(this.dyn.dynT());
    c.i32Or();
    const lifts = this.thrownLifts();
    if (lifts.all.size > lifts.classes.size) {
      kindIs(EXC_REF);
      c.globalGet(exc.refG);
      c.refTest(this.thrownWrapT());
      c.i32And();
      c.i32Or();
    }
    for (const className of lifts.classes.keys()) {
      const meta = this.classes.meta(className);
      if (meta === undefined) continue;
      kindIs(EXC_OBJ);
      c.globalGet(exc.preG);
      c.i32Const(meta.pre);
      c.i32GeS();
      c.i32And();
      c.globalGet(exc.preG);
      c.i32Const(meta.post);
      c.i32LeS();
      c.i32And();
      c.i32Or();
    }
  },

  /** `%w.err.raiseCarried()`: if the pending exception is a carried value,
   * make it the value. */
  raiseCarriedHelper(): number {
    if (this.raiseCarriedFunc !== null) return this.raiseCarriedFunc;
    const exc = this.exc();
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
    c.localSet(E);
    this.emitIsCarried(c, (x) => x.localGet(E));
    c.i32Eqz();
    c.ifVoid();
    c.return_();
    c.end();
    this.emitCellClearInto(c);
    const box = (x: Code): void => {
      x.localGet(E);
      x.structGet(exc.errT, ERR_BOX);
    };
    box(c);
    c.refTest(this.dyn.dynT());
    c.ifVoid();
    box(c);
    c.refCast(this.dyn.dynT());
    c.call(this.throwDynHelper());
    c.else_();
    this.stream.deps.raiseThrown(c, box);
    c.end();
    this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: exc.errT }], c.bytes());
    return idx;
  },

  /** `%w.err.settleCarried(p, kind, f64, ref, pre, state)`: a promise's
   * settle, with a carried value as the value. Called between the program's
   * own steps, where no exception is pending. */
  settleCarriedHelper(): number {
    if (this.settleCarriedFunc !== null) return this.settleCarriedFunc;
    const exc = this.exc();
    const settle = this.proms.settle();
    const idx = this.mb.declareFunc(this.mb.funcType([this.proms.promRef(), I32, F64, ANY_REF, I32, I32], []), "%w.err.settleCarried");
    this.settleCarriedFunc = idx;
    const c = new Code();
    const KIND = 1, REF = 3, PRE = 4;
    c.localGet(KIND);
    c.i32Const(EXC_OBJ);
    c.i32Eq();
    c.ifResult(I32);
    c.localGet(REF);
    c.refTest(exc.errT);
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    c.localGet(REF);
    c.globalSet(exc.refG);
    c.localGet(PRE);
    c.globalSet(exc.preG);
    c.localGet(KIND);
    c.globalSet(exc.kindG);
    c.call(this.raiseCarriedHelper());
    for (const [local, g] of [[KIND, exc.kindG], [2, exc.f64G], [REF, exc.refG], [PRE, exc.preG]] as const) {
      c.globalGet(g);
      c.localSet(local);
    }
    this.emitCellClearInto(c);
    c.end();
    for (let i = 0; i < 6; i++) c.localGet(i);
    c.call(settle);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    carriedErrors: (typeof streamCarriedErrorPart)["carriedErrors"];
    emitIsCarried: (typeof streamCarriedErrorPart)["emitIsCarried"];
    carryThrownHelper: (typeof streamCarriedErrorPart)["carryThrownHelper"];
    emitCellHasDynForm: (typeof streamCarriedErrorPart)["emitCellHasDynForm"];
    raiseCarriedHelper: (typeof streamCarriedErrorPart)["raiseCarriedHelper"];
    settleCarriedHelper: (typeof streamCarriedErrorPart)["settleCarriedHelper"];
  }
}
