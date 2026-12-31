/* Assembler part: fs/promises open and the FileHandle methods, each an
 * already-settled promise (SEMANTICS.md S074), with Node's integer and
 * range validation of their arguments.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { EXC_OBJ, ANY_HEAP } from "../consts/layout.js";
import { OPEN_FLAG_CODES } from "../../../../ir/open-flags.js";
import type { PlainRecordInfo } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const fsPromisesPart = {
  /** Push 1 when the f64 in `local` is not an integer (Number.isInteger
   * false: NaN, ±Infinity, a fraction), Node's validateInteger test. */
  emitNotInteger(code: Code, local: number): void {
    code.localGet(local);
    code.localGet(local);
    code.f64Trunc();
    code.f64Ne();
    code.localGet(local);
    code.f64Abs();
    code.f64Const(Infinity);
    code.f64Eq();
    code.i32Or();
  },

  /** Node's ERR_OUT_OF_RANGE RangeError into the pending cell: `The value
   * of "<name>" is out of range. It must be <range>. Received <value>`
   * (addNumericalSeparator past 2^32, numReceived). */
  emitRangeErrorInto(code: Code, name: string, range: string, valueLocal: number): void {
    this.emitSetCellError(
      code,
      "%RangeError",
      "RangeError",
      (c) => {
        this.pushStrLitInto(c, `The value of "${name}" is out of range. It must be ${range}. Received `);
        c.localGet(valueLocal);
        c.call(this.bytesB.numReceivedHelper());
        c.call(this.concatHelper());
      },
      "ERR_OUT_OF_RANGE",
    );
  },

  /** fs/promises open and the FileHandle methods (fs.ts's fh* helpers,
   * abi.ts ops 21/25-30): each an already-settled promise (S074). The
   * arguments evaluate first, in order; then a closed handle rejects
   * Node's 'file closed' Error (fsCall's own check), then the method's
   * own validation, then the syscall. */
  emitFileHandleCall(code: Code, e: Extract<IrExpr, { kind: "libCall" }>): void {
    const F64T: ValType = { kind: "f64" };
    const bytesRef = this.bytesB.bytesRef();
    if (e.fn === "fh.fd") {
      this.walkExpr(e.args[0]!);
      code.structGet(this.fs.fhType(), 0);
      code.f64ConvertI32S();
      return;
    }
    if (e.fn === "fsp.open" || e.fn === "fsp.openNum") {
      const PATH = this.acquireScratch(this.strRef);
      const MODE = this.acquireScratch(I32);
      this.walkExpr(e.args[0]!);
      code.localSet(PATH);
      let FLAGS: number | null = null;
      let flagCode: number | undefined;
      let flagText = "";
      if (e.fn === "fsp.openNum") {
        FLAGS = this.acquireScratch(I32);
        this.walkExpr(e.args[1]!);
        code.call(this.toInt32Helper());
        code.localSet(FLAGS);
      } else {
        const f = e.args[1]!;
        if (f.kind !== "strLit") throw new Error("emitter bug: fsp.open flags must be a string literal");
        flagText = f.value;
        const FLAGS_ENUM: Record<string, number> = OPEN_FLAG_CODES;
        flagCode = FLAGS_ENUM[f.value];
      }
      this.walkExpr(e.args[2]!);
      code.call(this.toInt32Helper());
      code.localSet(MODE);
      this.emitFspSettled(code, this.fs.fhRef(), () => {
        if (e.fn === "fsp.open" && flagCode === undefined) {
          this.emitSetCellErrorCoded(
            code,
            "%TypeError",
            "TypeError",
            (cc) => this.pushStrLitInto(cc, `The argument 'flags' is invalid. Received '${flagText}'`),
            (cc) => this.pushStrLitInto(cc, "ERR_INVALID_ARG_VALUE"),
          );
          code.refNull(this.fs.fhType());
          return;
        }
        code.localGet(PATH);
        if (FLAGS !== null) code.localGet(FLAGS);
        else code.i32Const(flagCode!);
        code.localGet(MODE);
        code.call(this.fs.fhOpenHelper(e.fn === "fsp.openNum"));
      });
      if (FLAGS !== null) this.releaseScratch(I32, FLAGS);
      this.releaseScratch(I32, MODE);
      this.releaseScratch(this.strRef, PATH);
      return;
    }
    if (e.fn === "fh.close") {
      this.walkExpr(e.args[0]!);
      const H = this.acquireScratch(this.fs.fhRef());
      code.localSet(H);
      this.emitFspSettled(code, null, () => {
        code.localGet(H);
        code.call(this.fs.fhCloseHelper());
      });
      this.releaseScratch(this.fs.fhRef(), H);
      return;
    }
    // The handle methods: every argument into a scratch local, in order.
    const H = this.acquireScratch(this.fs.fhRef());
    this.walkExpr(e.args[0]!);
    code.localSet(H);
    const argLocals: { t: ValType; l: number }[] = [];
    for (let i = 1; i < e.args.length; i++) {
      const a = e.args[i]!;
      const t: ValType = a.type.kind === "f64" ? F64T : a.type.kind === "string" ? this.strRef : bytesRef;
      const l = this.acquireScratch(t);
      this.walkExpr(a);
      code.localSet(l);
      argLocals.push({ t, l });
    }
    const arg = (i: number): number => argLocals[i - 1]!.l;
    const SYSCALL: Record<string, string> = {
      "fh.stat": "fstat", "fh.read": "read", "fh.write": "write", "fh.writeStr": "write", "fh.writeFile": "writeFile",
      "fh.readFile": "readFile", "fh.readFileStr": "readFile", "fh.sync": "fsync", "fh.chmod": "fchmod", "fh.truncate": "ftruncate",
    };
    let syscall = SYSCALL[e.fn];
    if (syscall === undefined) throw new Error(`emitter bug: ${e.fn}`);
    if (e.fn === "fh.sync" && e.args[1]?.kind === "numLit" && e.args[1].value === 1) syscall = "fdatasync";
    let resultType: ValType | null = null;
    let rec: PlainRecordInfo | null = null;
    let recShape: string | null = null;
    if (e.fn === "fh.read" || e.fn === "fh.write" || e.fn === "fh.writeStr") {
      if (e.type.kind !== "promise" || e.type.inner.kind !== "record") throw new Error(`emitter bug: ${e.fn} result`);
      recShape = e.type.inner.shapeId;
      rec = this.plainRecordInfo(recShape, e.loc, false);
      if (rec === null) {
        code.unreachable();
        return;
      }
      resultType = { kind: "ref", nullable: true, typeIndex: rec.struct };
    } else if (e.fn === "fh.stat") resultType = this.fs.statsRef();
    else if (e.fn === "fh.readFile") resultType = bytesRef;
    else if (e.fn === "fh.readFileStr") resultType = this.strRef;
    const dummy = (): void => {
      if (resultType === null) return;
      if (resultType.kind === "ref") code.refNull(resultType.typeIndex);
    };
    const FD = this.acquireScratch(I32);
    // the record { <count>, buffer } of read/write
    const record = (countName: string, pushCount: () => void, bufLocal: number): void => {
      const R = this.acquireScratch(resultType!);
      this.emitNewRuntimeRecord(code, recShape!, R, [countName, "buffer"], e.loc);
      const ci = rec!.fieldIndex.get(countName);
      const bi = rec!.fieldIndex.get("buffer");
      if (ci === undefined || bi === undefined) throw new Error(`emitter bug: ${e.fn} record fields`);
      code.localGet(R);
      pushCount();
      code.structSet(rec!.struct, ci);
      code.localGet(R);
      code.localGet(bufLocal);
      code.structSet(rec!.struct, bi);
      code.localGet(R);
      this.releaseScratch(resultType!, R);
    };
    this.emitFspSettled(code, resultType, () => {
      code.localGet(H);
      code.call(this.fs.fhLiveHelper(syscall!));
      code.localSet(FD);
      code.localGet(FD);
      code.i32Const(-1);
      code.i32Eq();
      if (resultType !== null) code.ifResult(resultType);
      else code.ifVoid();
      dummy();
      code.else_();
      switch (e.fn) {
        case "fh.stat":
          code.localGet(FD);
          code.call(this.fs.statFullHelper("fstat"));
          break;
        case "fh.readFile":
          code.localGet(FD);
          code.call(this.fs.fdReadAllHelper());
          break;
        case "fh.readFileStr": {
          code.localGet(FD);
          code.call(this.fs.fdReadAllHelper());
          const B = this.acquireScratch(bytesRef);
          code.localSet(B);
          code.globalGet(this.exc().kindG);
          code.ifResult(this.strRef);
          code.refNull(this.strType);
          code.else_();
          code.localGet(B);
          code.call(this.bytesB.toStrHelper("utf8"));
          code.end();
          this.releaseScratch(bytesRef, B);
          break;
        }
        case "fh.sync":
          code.localGet(FD);
          code.i32Const(syscall === "fdatasync" ? 1 : 0);
          code.f64Const(0);
          code.call(this.fs.fdOpHelper(28, syscall!));
          break;
        case "fh.chmod": {
          // parseFileMode -> validateUint32(mode, 'mode')
          const M = arg(1);
          this.emitNotInteger(code, M);
          code.ifVoid();
          this.emitRangeErrorInto(code, "mode", "an integer", M);
          code.else_();
          code.localGet(M);
          code.f64Const(0);
          code.f64Lt();
          code.localGet(M);
          code.f64Const(4294967295);
          code.f64Gt();
          code.i32Or();
          code.ifVoid();
          this.emitRangeErrorInto(code, "mode", ">= 0 && <= 4294967295", M);
          code.else_();
          code.localGet(FD);
          code.localGet(M);
          code.i32TruncF64U();
          code.f64Const(0);
          code.call(this.fs.fdOpHelper(30, "fchmod"));
          code.end();
          code.end();
          break;
        }
        case "fh.truncate": {
          // validateInteger(len, 'len'), then max(0, len)
          const L = arg(1);
          this.emitNotInteger(code, L);
          code.ifVoid();
          this.emitRangeErrorInto(code, "len", "an integer", L);
          code.else_();
          code.localGet(L);
          code.f64Abs();
          code.f64Const(9007199254740991);
          code.f64Gt();
          code.ifVoid();
          this.emitRangeErrorInto(code, "len", ">= -9007199254740991 && <= 9007199254740991", L);
          code.else_();
          code.localGet(FD);
          code.i32Const(0);
          code.localGet(L);
          code.f64Const(0);
          code.f64Max();
          code.call(this.fs.fdOpHelper(29, "ftruncate"));
          code.end();
          code.end();
          break;
        }
        case "fh.writeFile":
          code.localGet(FD);
          code.localGet(arg(1));
          code.f64Const(-1);
          code.i32Const(1);
          code.call(this.fs.fdWriteAtHelper());
          code.drop();
          break;
        case "fh.write":
        case "fh.writeStr": {
          const data = e.fn === "fh.write" ? arg(1) : arg(2);
          record("bytesWritten", () => {
            code.localGet(FD);
            code.localGet(data);
            code.f64Const(-1);
            code.i32Const(0);
            code.call(this.fs.fdWriteAtHelper());
          }, arg(1));
          break;
        }
        case "fh.read": {
          const BUF = arg(1), OFF = arg(2), LEN = arg(3), POS = arg(4);
          const hasLen = e.args[5]?.kind === "numLit" && e.args[5].value === 1;
          const BL = this.acquireScratch(F64T);
          code.localGet(BUF);
          code.call(this.bytesB.length());
          code.localSet(BL);
          const range = (name: string, pushRange: (c: Code) => void, value: number): void => {
            this.emitSetCellError(
              code,
              "%RangeError",
              "RangeError",
              (c) => {
                this.pushStrLitInto(c, `The value of "${name}" is out of range. It must be `);
                pushRange(c);
                c.call(this.concatHelper());
                this.pushStrLitInto(c, ". Received ");
                c.call(this.concatHelper());
                c.localGet(value);
                c.call(this.bytesB.numReceivedHelper());
                c.call(this.concatHelper());
              },
              "ERR_OUT_OF_RANGE",
            );
          };
          const lit = (t: string) => (c: Code): void => this.pushStrLitInto(c, t);
          // validateInteger(offset, 'offset', 0)
          code.blockResult(resultType!);
          this.emitNotInteger(code, OFF);
          code.ifVoid();
          range("offset", lit("an integer"), OFF);
          dummy();
          code.br(1);
          code.end();
          code.localGet(OFF);
          code.f64Const(0);
          code.f64Lt();
          code.localGet(OFF);
          code.f64Const(9007199254740991);
          code.f64Gt();
          code.i32Or();
          code.ifVoid();
          range("offset", lit(">= 0 && <= 9007199254740991"), OFF);
          dummy();
          code.br(1);
          code.end();
          if (!hasLen) {
            // length ??= buffer.byteLength - offset
            code.localGet(BL);
            code.localGet(OFF);
            code.f64Sub();
            code.localSet(LEN);
          }
          // validatePosition(position, 'position', length): a null position
          // arrives as -1 (the current one), which passes
          this.emitNotInteger(code, POS);
          code.ifVoid();
          range("position", lit("an integer"), POS);
          dummy();
          code.br(1);
          code.end();
          code.localGet(POS);
          code.f64Const(-1);
          code.f64Lt();
          code.localGet(POS);
          code.f64Const(9007199254740991);
          code.f64Gt();
          code.i32Or();
          code.ifVoid();
          range("position", lit(">= -1 && <= 9007199254740991"), POS);
          dummy();
          code.br(1);
          code.end();
          // length 0: { bytesRead: 0, buffer } without a read
          code.localGet(LEN);
          code.f64Const(0);
          code.f64Eq();
          code.ifVoid();
          record("bytesRead", () => code.f64Const(0), BUF);
          code.br(1);
          code.end();
          code.localGet(BL);
          code.f64Const(0);
          code.f64Eq();
          code.ifVoid();
          this.emitSetCellErrorCoded(
            code,
            "%TypeError",
            "TypeError",
            (c) => this.pushStrLitInto(c, "The argument 'buffer' is empty and cannot be written. Received <Buffer >"),
            (c) => this.pushStrLitInto(c, "ERR_INVALID_ARG_VALUE"),
          );
          dummy();
          code.br(1);
          code.end();
          // validateOffsetLengthRead(offset, length, bufferLength)
          code.localGet(LEN);
          code.f64Const(0);
          code.f64Lt();
          code.ifVoid();
          range("length", lit(">= 0"), LEN);
          dummy();
          code.br(1);
          code.end();
          code.localGet(OFF);
          code.localGet(LEN);
          code.f64Add();
          code.localGet(BL);
          code.f64Gt();
          code.ifVoid();
          range("length", (c) => {
            this.pushStrLitInto(c, "<= ");
            c.localGet(BL);
            c.localGet(OFF);
            c.f64Sub();
            c.call(this.f64ToStrHelper());
            c.call(this.concatHelper());
          }, LEN);
          dummy();
          code.br(1);
          code.end();
          record("bytesRead", () => {
            code.localGet(FD);
            code.localGet(BUF);
            code.localGet(OFF);
            code.call(this.toInt32Helper());
            code.localGet(LEN);
            code.call(this.toInt32Helper());
            code.localGet(POS);
            code.call(this.fs.fdReadAtHelper());
          }, BUF);
          code.end();
          this.releaseScratch(F64T, BL);
          break;
        }
        default:
          throw new Error(`emitter bug: ${e.fn}`);
      }
      code.end();
    });
    this.releaseScratch(I32, FD);
    for (const a of argLocals.reverse()) this.releaseScratch(a.t, a.l);
    this.releaseScratch(this.fs.fhRef(), H);
  },

  /** INC-26 P5 (design §6.5, S074 — "no new async machinery"): wraps a
   * SYNC fs.ts helper call into an ALREADY-SETTLED promise, the fsp
   * twins' own mechanism. `pushSyncResult` performs the sync operation
   * (the SAME wrapper the sync key itself calls) — it does NOT call
   * `emitPendingCheck()` (that would UNWIND the caller, wrong here: an
   * fsp twin's own failure is a REJECTION, never a propagating throw).
   * `resultType` is the success payload's ValType, or null for a VOID
   * result. MIRRORS `emitRejectCheckOn`'s own four-field restore, in
   * reverse: a rejection settles straight from the pending cell's OWN
   * f64G/refG/preG/kindG (never hand-built), then the cell is cleared —
   * S074's own "a pending exception carried out of the active cell as
   * the rejection." The fulfilled path's OWN kind tag is never consulted
   * by any reader for a ref/void payload (`emitSettledPayload`'s general
   * arm reads PROM_REF unconditionally, ignoring PROM_KIND) — EXC_OBJ is
   * pushed there as a harmless, unread placeholder, not a claim about
   * the value's real shape. */
  emitFspSettled(code: Code, resultType: ValType | null, pushSyncResult: () => void): void {
    const exc = this.exc();
    const P = this.acquireScratch(this.proms.promRef());
    code.call(this.proms.mint());
    code.localSet(P);
    let VAL: number | null = null;
    if (resultType !== null) {
      VAL = this.acquireScratch(resultType);
      pushSyncResult();
      code.localSet(VAL);
    } else {
      pushSyncResult();
    }
    code.globalGet(exc.kindG);
    code.ifVoid();
    // REJECTED: settle straight from the cell's own four fields, then
    // clear it — never re-propagated as a plain throw.
    code.localGet(P);
    code.globalGet(exc.kindG);
    code.globalGet(exc.f64G);
    code.globalGet(exc.refG);
    code.globalGet(exc.preG);
    code.i32Const(2); // state: rejected
    code.call(this.proms.settle());
    this.emitCellClearInto(code);
    code.else_();
    // FULFILLED.
    code.localGet(P);
    code.i32Const(EXC_OBJ); // kind: unread placeholder for a ref/void payload
    code.f64Const(0);
    if (VAL !== null) code.localGet(VAL);
    else code.refNull(ANY_HEAP);
    code.i32Const(0); // pre: unused outside EXC_OBJ instanceof tests
    code.i32Const(1); // state: fulfilled
    code.call(this.proms.settle());
    code.end();
    code.localGet(P);
    if (VAL !== null) this.releaseScratch(resultType!, VAL);
    this.releaseScratch(this.proms.promRef(), P);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitNotInteger: (typeof fsPromisesPart)["emitNotInteger"];
    emitRangeErrorInto: (typeof fsPromisesPart)["emitRangeErrorInto"];
    emitFileHandleCall: (typeof fsPromisesPart)["emitFileHandleCall"];
    emitFspSettled: (typeof fsPromisesPart)["emitFspSettled"];
  }
}
