/* Assembler part: node:crypto's keys (crypto.ts) and node:zlib's two
 * (zlib.ts).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { ZLIB_ERRORS } from "../../zlibb/errors.js";
import { F64, I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallNodeCryptoZlibPart = {
  /** node:crypto's keys (crypto.ts). The size check of randomBytes and the
   * X509Certificate parse's errors are set here, at the call site. */
  emitCryptoLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (!e.fn.startsWith("crypto.")) return false;
    const code = this.fn.code;
    const cr = this.crypto;
    /** randomBytes' size, walked and checked: Node's ERR_OUT_OF_RANGE
     * (0 <= size <= 2^31 - 1, NaN out), then truncated to an i32. */
    const size = (): void => {
      this.walkExpr(e.args[0]!);
      const N = this.acquireScratch(F64);
      code.localTee(N);
      code.f64Const(0);
      code.f64Ge();
      code.localGet(N);
      code.f64Const(2147483647);
      code.f64Le();
      code.i32And();
      code.i32Eqz();
      this.openIf();
      this.emitSetCellError(code, "%RangeError", "RangeError", (c) => {
        this.pushStrLitInto(c, 'The value of "size" is out of range. It must be >= 0 && <= 2147483647. Received ');
        c.localGet(N);
        c.call(this.bytesB.numReceivedHelper());
        c.call(this.concatHelper());
      }, "ERR_OUT_OF_RANGE");
      this.emitUnwind();
      this.close();
      code.localGet(N);
      code.i32TruncF64U();
      this.releaseScratch(F64, N);
    };
    /** a bytes<u8> value and its length (validate.ts: the data is u8) */
    const withLen = (): void => {
      const D = this.acquireScratch(this.bytesB.bytesRef());
      code.localTee(D);
      code.localGet(D);
      code.structGet(this.bytesB.bytesType(), 2);
      this.releaseScratch(this.bytesB.bytesRef(), D);
    };
    switch (e.fn) {
      case "crypto.randomUUID":
        code.call(cr.randomUuidFn());
        return true;
      case "crypto.randomBytes":
        size();
        code.call(cr.randomBytesFn());
        return true;
      case "crypto.randomBytesToString":
        size();
        this.walkExpr(e.args[1]!);
        code.call(cr.randomStringFn());
        return true;
      case "crypto.hashDigestStr":
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.bytesB.fromStrHelper("utf8", "internal"));
        withLen();
        this.walkExpr(e.args[2]!);
        code.call(cr.hashDigestFn());
        return true;
      case "crypto.hashDigestBytes":
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        withLen();
        this.walkExpr(e.args[2]!);
        code.call(cr.hashDigestFn());
        return true;
      case "crypto.x509Fingerprint":
      case "crypto.x509FingerprintStr":
      case "crypto.x509ValidFrom":
      case "crypto.x509ValidFromStr":
      case "crypto.x509ValidTo":
      case "crypto.x509ValidToStr": {
        this.walkExpr(e.args[0]!);
        if (e.fn.endsWith("Str")) code.call(this.bytesB.fromStrHelper("utf8", "internal"));
        const which = e.fn.replace(/Str$/, "");
        code.call(which === "crypto.x509Fingerprint" ? cr.fingerprintFn() : cr.validityFn(which === "crypto.x509ValidTo"));
        const R = this.acquireScratch(this.strRef);
        code.localTee(R);
        code.refIsNull();
        this.openIf();
        this.emitX509Error();
        this.close();
        code.localGet(R);
        this.releaseScratch(this.strRef, R);
        return true;
      }
      default:
        return false;
    }
  },

  /** node:zlib's two keys (zlib.ts): deflateSync at Node's default level
   * (-1, i.e. 6) and inflateSync, whose failure is Node's plain Error with
   * zlib's message and code (SEMANTICS.md S101: no errno), then the
   * unwind. */
  emitZlibLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (e.fn !== "zlib.deflateSync" && e.fn !== "zlib.inflateSync") return false;
    const code = this.fn.code;
    const z = this.zlib;
    this.walkExpr(e.args[0]!);
    if (e.fn === "zlib.deflateSync") {
      code.i32Const(-1);
      code.call(z.deflateSyncFn());
      return true;
    }
    code.call(z.inflateSyncFn());
    const R = this.acquireScratch(this.bytesB.bytesRef());
    code.localTee(R);
    code.refIsNull();
    this.openIf();
    {
      const E = this.acquireScratch(I32);
      code.globalGet(z.errGlobal());
      code.localSet(E);
      for (const [id, message, errCode] of ZLIB_ERRORS) {
        code.localGet(E);
        code.i32Const(id);
        code.i32Eq();
        this.openIf();
        this.emitSetCellErrorLit("%Error", "Error", message, errCode);
        this.emitUnwind();
        this.close();
      }
      this.releaseScratch(I32, E);
      code.unreachable();
    }
    this.close();
    code.localGet(R);
    this.releaseScratch(this.bytesB.bytesRef(), R);
    return true;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitCryptoLibCall: (typeof libcallNodeCryptoZlibPart)["emitCryptoLibCall"];
    emitZlibLibCall: (typeof libcallNodeCryptoZlibPart)["emitZlibLibCall"];
  }
}
