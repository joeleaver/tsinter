/* Assembler part: node:buffer. The Buffer static libCalls
 * (typed/'s encoding surface) and the checked-dynamic argument
 * ladders (the C runtime's validators, ported).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import type { WExpr } from "../../smb/wir.js";
import { DK, DYN_KIND, DYN_NUM, OBJ_PROTO } from "../../dynb/layout.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { concatCheckedHelper, concatOptionalLenHelper, pushMissingArg } from "../../typed/optional-args.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallBufferPart = {
  /** Fill the cell with Node's ERR_INVALID_ARG_TYPE for argument `name`:
   * `The "<name>" argument must be <expected>. Received <specificType(d)>`
   * (scr_dyn_arg_type_fail). */
  emitTailArgTypeFail(c: Code, name: string, expected: string, pushDyn: (c: Code) => void): void {
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => {
      this.pushStrLitInto(x, `The "${name}" argument must be ${expected}. Received `);
      pushDyn(x);
      x.call(this.dyn.specificType());
      x.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
  },

  /** scr_bytes_chk_u8, inline: a non-BYTES dyn in local `d` fills the cell
   * and returns `ret` from the helper. */
  emitTailChkU8(c: Code, d: number, name: string, ret: (c: Code) => void): void {
    c.localGet(d);
    c.structGet(this.dyn.dynT(), DYN_KIND);
    c.i32Const(DK.BYTES);
    c.i32Ne();
    c.ifVoid();
    this.emitTailArgTypeFail(c, name, "an instance of Buffer or Uint8Array", (x) => x.localGet(d));
    ret(c);
    c.return_();
    c.end();
  },

  /** `%w.buf.compareChk(a, b) -> f64` (scr_buffer_compare_chk): the static
   * Buffer.compare's buf1/buf2 ladder, then the real comparison. */
  bufCompareChkHelper(): number {
    const dynRef = this.dyn.dynRef();
    return this.tailDef("buf.compareChk", [dynRef, dynRef], [F64], (c) => {
      const zero = (x: Code): void => x.f64Const(0);
      this.emitTailChkU8(c, 0, "buf1", zero);
      this.emitTailChkU8(c, 1, "buf2", zero);
      this.dyn.bytesPayloadBytes(c, (x) => x.localGet(0));
      this.dyn.bytesPayloadBytes(c, (x) => x.localGet(1));
      for (let i = 0; i < 4; i++) pushMissingArg(c);
      c.call(this.bytesB.compareBufHelper());
    });
  },

  /** `%w.buf.equalsChk(recv, other) -> i32` (scr_bytes_equals_chk). */
  bytesEqualsChkHelper(): number {
    const dynRef = this.dyn.dynRef();
    return this.tailDef("buf.equalsChk", [this.bytesB.bytesRef(), dynRef], [I32], (c) => {
      this.emitTailChkU8(c, 1, "otherBuffer", (x) => x.i32Const(0));
      c.localGet(0);
      this.dyn.bytesPayloadBytes(c, (x) => x.localGet(1));
      c.call(this.bytesB.equalsHelper("u8"));
    });
  },

  /** `%w.buf.compareChk5(src, target, ts, te, ss, se) -> f64`
   * (scr_bytes_compare_chk): target first, then each offset slot in order
   * — undefined takes Node's default, a non-number is ERR_INVALID_ARG_TYPE
   * "of type number", a number runs validateOffset — then the comparison
   * over the now-validated four. */
  bytesCompareChkHelper(): number {
    const dynRef = this.dyn.dynRef();
    const bytesRef = this.bytesB.bytesRef();
    return this.tailDef(
      "buf.compareChk5",
      [bytesRef, dynRef, dynRef, dynRef, dynRef, dynRef],
      [F64],
      (c, local) => {
        const SRC = 0, TGT = 1;
        const T = local(bytesRef);
        const V = [local(F64), local(F64), local(F64), local(F64)];
        const zero = (x: Code): void => x.f64Const(0);
        const lenOf = (l: number) => (x: Code): void => {
          x.localGet(l);
          x.call(this.bytesB.length());
        };
        this.emitTailChkU8(c, TGT, "target", zero);
        this.dyn.bytesPayloadBytes(c, (x) => x.localGet(TGT));
        c.localSet(T);
        const slots: { name: string; max: (x: Code) => void; dflt: (x: Code) => void }[] = [
          { name: "targetStart", max: (x) => x.f64Const(9007199254740991), dflt: zero },
          { name: "targetEnd", max: lenOf(T), dflt: lenOf(T) },
          { name: "sourceStart", max: (x) => x.f64Const(9007199254740991), dflt: zero },
          { name: "sourceEnd", max: lenOf(SRC), dflt: lenOf(SRC) },
        ];
        slots.forEach((s, i) => {
          const D = 2 + i;
          c.localGet(D);
          c.structGet(this.dyn.dynT(), DYN_KIND);
          c.i32Const(DK.UNDEF);
          c.i32Eq();
          c.ifVoid();
          s.dflt(c);
          c.localSet(V[i]!);
          c.else_();
          c.localGet(D);
          c.structGet(this.dyn.dynT(), DYN_KIND);
          c.i32Const(DK.NUM);
          c.i32Ne();
          c.ifVoid();
          this.emitTailArgTypeFail(c, s.name, "of type number", (x) => x.localGet(D));
          c.f64Const(0);
          c.return_();
          c.end();
          c.localGet(D);
          c.structGet(this.dyn.dynT(), DYN_NUM);
          c.localSet(V[i]!);
          this.pushStrLitInto(c, s.name);
          c.localGet(V[i]!);
          s.max(c);
          c.call(this.bytesB.validateOffHelper());
          c.i32Eqz();
          c.ifVoid();
          c.f64Const(0);
          c.return_();
          c.end();
          c.end();
        });
        c.localGet(SRC);
        c.localGet(T);
        for (const v of V) c.localGet(v);
        c.call(this.bytesB.compareBufHelper());
      },
    );
  },

  /** `%w.buf.newStringFail(got) -> bytes` — `new Buffer(<value not typed
   * string>, encoding)`, Node's deprecated ctor over the value's runtime
   * kind. (Node prints DEP0005 before any of these; no lane prints it,
   * which the corpus covers with `// @no-deprecation`.)
   *   - a number: the string arm, `The "string" argument must be of type
   *     string` (scr_buffer_new_string_fail);
   *   - undefined, null, a boolean, a function: Buffer.from's own
   *     `The first argument must be of type string or an instance of
   *     Buffer, ArrayBuffer, or Array or an Array-like Object`;
   *   - anything else (a string, array, object, bytes, handle ...) goes
   *     through Buffer.from's ladder in Node — a conversion for a string,
   *     an array or an array-like, the same TypeError for a plain object
   *     or a Map — which this libCall cannot run for what Node CONVERTS
   *     (the encoding is not carried): the S094 fence, which ends the
   *     program (S122); a plain object no rung converts throws Node's
   *     TypeError.
   * Always throws. */
  bufNewStringFailHelper(): number {
    const dynRef = this.dyn.dynRef();
    return this.tailDef("buf.newStringFail", [dynRef], [this.bytesB.bytesRef()], (c, local) => {
      const K = local(I32);
      const fromTypeFail = (): void =>
        this.emitSetCellError(c, "%TypeError", "TypeError", (x) => {
          this.pushStrLitInto(
            x,
            "The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object. Received ",
          );
          x.localGet(0);
          x.call(this.dyn.specificType());
          x.call(this.concatHelper());
        }, "ERR_INVALID_ARG_TYPE");
      c.localGet(0);
      c.structGet(this.dyn.dynT(), DYN_KIND);
      c.localSet(K);
      c.localGet(K);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.ifVoid();
      this.emitTailArgTypeFail(c, "string", "of type string", (x) => x.localGet(0));
      c.else_();
      [DK.UNDEF, DK.NULL, DK.BOOL, DK.FUNC].forEach((k, i) => {
        c.localGet(K);
        c.i32Const(k);
        c.i32Eq();
        if (i > 0) c.i32Or();
      });
      c.ifVoid();
      fromTypeFail();
      c.else_();
      // GH #86 review: a plain object Buffer.from's ladder cannot convert —
      // no `length`, `buffer`, `type` or `valueOf` member of its own (a
      // plain object's inherited valueOf answers itself) — is Node's same
      // TypeError, catchable. Everything Node CONVERTS (a string, an array,
      // an array-like) stays the fence: the encoding is not carried.
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult(I32);
      this.dyn.objPayload(c, (x) => x.localGet(0));
      c.structGet(this.dyn.objT(), OBJ_PROTO);
      c.i32Eqz();
      // an error's rendering ("an instance of Error") is not the dyn
      // specificType's: it stays the fence
      c.localGet(0);
      c.call(this.dyn.isError());
      c.i32Eqz();
      c.i32And();
      for (const key of ["length", "buffer", "type", "valueOf"]) {
        this.dyn.objPayload(c, (x) => x.localGet(0));
        this.pushStrLitInto(c, key);
        c.call(this.dyn.objGet());
        c.refIsNull();
        c.i32And();
      }
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      fromTypeFail();
      c.else_();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "new Buffer(value, encoding) over a string, an array or an array-like value is not supported yet (SEMANTICS.md S094)"), null);
      c.end();
      c.end();
      c.end();
      c.refNull(this.bytesB.bytesType());
    });
  },

  /** The Buffer static libCalls (typed/'s encoding surface,
   * stage B). Split out like emitTimerCall's own cluster — one small
   * dispatcher rather than growing the enormous e.fn if-chain above.
   * Returns false (unhandled) for anything not listed here yet. */
  emitBufferLibCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    if (e.fn === "buffer.fromStr") {
      // Buffer.from(string, enc) — enc is ALWAYS a compile-time strLit
      // (nodes.ts's bufEncoding fence), so the concrete encode helper is
      // picked here, at emit time; never throws.
      const encArg = e.args[1];
      if (encArg === undefined || encArg.kind !== "strLit") {
        throw new Error("emitter bug: buffer.fromStr without a strLit encoding");
      }
      if (e.bytesKind === undefined) throw new Error("emitter bug: buffer.fromStr without the kind of its result");
      this.walkExpr(e.args[0]!);
      code.call(this.bytesB.fromStrHelper(encArg.value, e.bytesKind));
      return true;
    }
    if (e.fn === "buffer.byteLenStr") {
      // Buffer.byteLength(string, enc?) — enc is ALWAYS a compile-time
      // strLit (lowering/containers/buffer-instance.ts's bufEncoding fence); never throws.
      const encArg = e.args[1];
      if (encArg === undefined || encArg.kind !== "strLit") {
        throw new Error("emitter bug: buffer.byteLenStr without a strLit encoding");
      }
      this.walkExpr(e.args[0]!);
      code.call(this.bytesB.byteLenStrHelper(encArg.value));
      return true;
    }
    if (e.fn === "buffer.isEncoding") {
      // Buffer.isEncoding(name) — the ONE case where the encoding is a
      // genuine RUNTIME string, not a compile-time strLit (it's the
      // alias-set TEST itself); never throws.
      this.walkExpr(e.args[0]!);
      code.call(this.bytesB.isEncodingHelper());
      return true;
    }
    if (e.fn === "buffer.concat") {
      // concatLenHelper's length check, which this defers to, fails only for
      // a total above 2^53 - 1; the shared check stands after it.
      this.walkExpr(e.args[0]!); // list
      if (e.checked !== undefined) {
        pushMissingArg(code);
        code.call(concatCheckedHelper(this.bytesB));
        this.emitPendingCheck();
        return true;
      }
      code.call(this.bytesB.concatHelper());
      return true;
    }
    if (e.fn === "buffer.concatLen") {
      this.walkExpr(e.args[0]!); // list
      this.walkExpr(e.args[1]!); // total
      code.call(e.checked !== undefined ? concatCheckedHelper(this.bytesB) : mayBeSlotUndef(e.args[1] as WExpr) ? concatOptionalLenHelper(this.bytesB) : this.bytesB.concatLenHelper());
      this.emitPendingCheck();
      return true;
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitTailArgTypeFail: (typeof libcallBufferPart)["emitTailArgTypeFail"];
    emitTailChkU8: (typeof libcallBufferPart)["emitTailChkU8"];
    bufCompareChkHelper: (typeof libcallBufferPart)["bufCompareChkHelper"];
    bytesEqualsChkHelper: (typeof libcallBufferPart)["bytesEqualsChkHelper"];
    bytesCompareChkHelper: (typeof libcallBufferPart)["bytesCompareChkHelper"];
    bufNewStringFailHelper: (typeof libcallBufferPart)["bufNewStringFailHelper"];
    emitBufferLibCall: (typeof libcallBufferPart)["emitBufferLibCall"];
  }
}
