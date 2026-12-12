/* Assembler part: node:path's argument check (validateString over a
 * packed join / resolve list) and the one-path resolve url.ts uses.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallNodePathArgsPart = {
  /** %w.path.args(parts) → parts: Node's validateString over a packed
   * path.join / path.resolve argument list holding a slot's undefined.
   * join walks forward and names "path"; resolve walks from the end, names
   * paths[i], and stops at an absolute path. */
  pathArgsCheckHelper(resolve: boolean): number {
    const hit = this.pathArgsCheck.get(resolve);
    if (hit !== undefined) return hit;
    const info = this.strVecInfo();
    const vr = this.vecs.vecRef(info);
    const idx = this.mb.declareFunc(this.mb.funcType([vr], [vr]), `%w.path.args:${resolve ? "resolve" : "join"}`);
    this.pathArgsCheck.set(resolve, idx);
    const c = new Code();
    const [I, N, S, B] = [1, 2, 3, 4];
    c.localGet(0);
    c.structGet(info.struct, 0); // VEC_LEN
    c.localSet(N);
    if (resolve) {
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
    }
    c.block();
    c.loop();
    c.localGet(I);
    if (resolve) {
      c.i32Const(0);
      c.i32LtS();
    } else {
      c.localGet(N);
      c.i32GeS();
    }
    c.brIf(1);
    c.localGet(0);
    c.structGet(info.struct, 1); // VEC_BUF
    c.localGet(I);
    c.arrayGet(info.bufType);
    c.localTee(S);
    c.refIsNull();
    c.ifVoid();
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => {
      if (resolve) {
        this.pushStrLitInto(x, 'The "paths[');
        x.localGet(I);
        x.f64ConvertI32S();
        x.call(this.f64ToStrHelper());
        x.call(this.concatHelper());
        this.pushStrLitInto(x, ']" argument must be of type string. Received undefined');
        x.call(this.concatHelper());
      } else {
        this.pushStrLitInto(x, 'The "path" argument must be of type string. Received undefined');
      }
    }, "ERR_INVALID_ARG_TYPE");
    c.localGet(0);
    c.return_();
    c.end();
    if (resolve) {
      // an absolute path ends the walk: nothing before it is read
      c.localGet(S);
      emitFlatCast(c, this.strType);
      c.arrayLen();
      c.ifVoid();
      c.localGet(S);
      emitFlatCast(c, this.strType);
      c.i32Const(0);
      c.arrayGetU(this.strType);
      c.i32Const(47);
      c.i32Eq();
      c.ifVoid();
      // the arguments before it are never read: the tail alone resolves
      c.localGet(N);
      c.localGet(I);
      c.i32Sub();
      c.localTee(N);
      c.arrayNewDefault(info.bufType);
      c.localSet(B);
      c.localGet(B);
      c.i32Const(0);
      c.localGet(0);
      c.structGet(info.struct, 1); // VEC_BUF
      c.localGet(I);
      c.localGet(N);
      c.arrayCopy(info.bufType, info.bufType);
      c.localGet(N);
      c.localGet(B);
      c.refCast(info.bufType);
      c.structNew(info.struct);
      c.return_();
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
    } else {
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
    }
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(0);
    this.mb.setBody(idx, [I32, I32, info.elemVal, { kind: "ref", nullable: true, typeIndex: info.bufType }], c.bytes());
    return idx;
  },

  /** `%w.url.resolve1(str) -> str` — path.posix.resolve over one path
   * (path.ts's resolve takes the parts as a string[]). */
  urlResolve1Fn(): number {
    if (this.urlResolve1Idx !== null) return this.urlResolve1Idx;
    const info = this.strVecInfo();
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [this.strRef]), "%w.url.resolve1");
    this.urlResolve1Idx = idx;
    const c = new Code();
    c.i32Const(1);
    c.localGet(0);
    c.arrayNewFixed(info.bufType, 1);
    c.structNew(info.struct);
    c.call(this.path.resolveHelper());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    pathArgsCheckHelper: (typeof libcallNodePathArgsPart)["pathArgsCheckHelper"];
    urlResolve1Fn: (typeof libcallNodePathArgsPart)["urlResolve1Fn"];
  }
}
