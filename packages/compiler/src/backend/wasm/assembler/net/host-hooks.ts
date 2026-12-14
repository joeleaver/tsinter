/* Assembler part: the hooks the net, tls and dgram builders (net.ts,
 * tls.ts, dgram.ts) call back into: the netCall host import, the
 * throw of the error on the stack (throwStack) and its temporary, and
 * the dyn-to-bytes check.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { CI_PRE } from "../../classes.js";
import { Code } from "../../code.js";
import { EXC_OBJ } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const netHostHooksPart = {
  /** `this.netCallFunc`, or a descriptive throw (cpCallFuncOrThrow's
   * shape). */
  netCallFuncOrThrow(): number {
    if (this.netCallFunc === null) {
      throw new Error("emitter bug: a node:net key was reached but tsinter.netCall was never imported");
    }
    return this.netCallFunc;
  },

  /** INC-29 U4: throw the error value on top of the stack (fills the
   * pending cell) — net.ts's throwStack. */
  emitThrowStackTop(c: Code): void {
    const exc = this.exc();
    const tmp = this.netThrowTmpGlobal();
    c.globalSet(tmp);
    c.globalGet(tmp);
    c.globalSet(exc.refG);
    c.globalGet(tmp);
    c.structGet(exc.errT, 0);
    c.structGet(this.classes.ci(), CI_PRE);
    c.globalSet(exc.preG);
    c.i32Const(EXC_OBJ);
    c.globalSet(exc.kindG);
  },

  /** INC-29 U4: `(dyn) -> bytes` for a BYTES value (the bytes check
   * walker with no path). */
  tlsDynBytesFn(): number {
    if (this.tlsDynBytesField !== null) return this.tlsDynBytesField;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [this.bytesB.bytesRef()]), "%w.tls.dynBytes");
    this.tlsDynBytesField = idx;
    const c = new Code();
    c.localGet(0);
    c.refNull(this.dyn.pathT());
    c.call(this.dynBytesPayloadFn());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** The error being thrown, between the two reads throwStack needs. */
  netThrowTmpGlobal(): number {
    const errT = this.exc().errT;
    this.netThrowTmpField ??= this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: errT }, true, (w) => {
      w.u8(0xd0);
      w.sleb(errT);
    });
    return this.netThrowTmpField;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    netCallFuncOrThrow: (typeof netHostHooksPart)["netCallFuncOrThrow"];
    emitThrowStackTop: (typeof netHostHooksPart)["emitThrowStackTop"];
    tlsDynBytesFn: (typeof netHostHooksPart)["tlsDynBytesFn"];
    netThrowTmpGlobal: (typeof netHostHooksPart)["netThrowTmpGlobal"];
  }
}
