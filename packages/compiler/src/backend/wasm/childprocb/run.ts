/* ChildProcBuilder part: one child, start to finish (the request, RUN,
 * META, each stream's READ and FREE), and the copy of a stream out of
 * the host's result.
 *
 * Installed on ChildProcBuilder.prototype by installPart (childproc.ts). */
import { Code } from "../code.js";
import { F64, I32, I64 } from "../module.js";
import { OP_RUN, OP_META, OP_READ, OP_FREE, HEADER_BYTES, RESULT_BYTES, HOST_FAILURE } from "./abi.js";
import type { ChildProcBuilder } from "../childproc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpRunPart = {
  /** `%w.cp.readStream(h, which, len, mode, echo) -> string` — copies one
   * stream out of the host's result (READ) when it is non-empty, writes
   * it raw to fd `which` when inherited (mode 2) and to fd 2 when `echo`,
   * and answers its decoded text when captured (mode 0), else "". The
   * RAW variant answers a captured stream's bytes one per code unit (a
   * latin1 string — the lowering turns it into the Buffer, lossless). */
  readStreamHelper(raw = false): number {
    return this.cached(raw ? "readStreamRaw" : "readStream", [I32, I32, I32, I32, I32], [this.strRef()], (idx) => {
      const c = new Code();
      const H = 0;
      const WHICH = 1;
      const LEN = 2;
      const MODE = 3;
      const ECHO = 4;
      const BASE = 5;
      const I = 6;
      const BYTES = 7;
      const STR = 8;
      c.localGet(LEN);
      c.i32Eqz();
      c.ifVoid();
      this.deps.pushStrLit(c, "");
      c.return_();
      c.end();
      this.deps.ensureCapacity(c, () => {
        c.localGet(LEN);
        c.i32Const(3);
        c.i32Add();
      });
      c.globalGet(this.deps.stageCursor());
      c.i32Const(3);
      c.i32Add();
      c.i32Const(-4);
      c.i32And();
      c.localSet(BASE);
      c.i32Const(OP_READ);
      c.localGet(BASE);
      c.i32Const(0);
      c.localGet(H);
      c.localGet(WHICH);
      c.call(this.deps.cpCallFunc());
      c.localGet(LEN);
      c.i32Ne();
      c.ifVoid();
      this.deps.namedTrap(c, HOST_FAILURE);
      c.end();
      c.localGet(MODE);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.localGet(WHICH);
      c.localGet(BASE);
      c.localGet(LEN);
      c.call(this.deps.writeFunc());
      c.end();
      c.localGet(ECHO);
      c.ifVoid();
      c.i32Const(2);
      c.localGet(BASE);
      c.localGet(LEN);
      c.call(this.deps.writeFunc());
      c.end();
      c.localGet(MODE);
      c.ifVoid();
      this.deps.pushStrLit(c, "");
      c.return_();
      c.end();
      if (raw) {
        // Captured raw: one code unit per byte.
        const t = this.deps.strType();
        c.localGet(LEN);
        c.arrayNewDefault(t);
        c.localSet(STR);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LEN);
        c.i32GeU();
        c.brIf(1);
        c.localGet(STR);
        c.localGet(I);
        c.localGet(BASE);
        c.localGet(I);
        c.i32Add();
        c.i32Load8U();
        c.arraySet(t);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(STR);
        this.mb.setBody(idx, [I32, I32, this.deps.bytesRef(), this.strRef()], c.bytes());
        return;
      }
      // Captured: bytes from memory, then the utf8 decoder.
      c.localGet(LEN);
      c.f64ConvertI32U();
      c.call(this.deps.bytesNewLen());
      c.localSet(BYTES);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeU();
      c.brIf(1);
      c.localGet(BYTES);
      c.localGet(I);
      c.f64ConvertI32U();
      c.localGet(BASE);
      c.localGet(I);
      c.i32Add();
      c.i32Load8U();
      c.f64ConvertI32U();
      c.call(this.deps.bytesSetElem());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(BYTES);
      c.call(this.deps.bytesToStrUtf8());
      this.mb.setBody(idx, [I32, I32, this.deps.bytesRef()], c.bytes());
    });
  },

  /** `%w.cp.run(file, argv, cwd, pairs, input, stdinMode, stdoutMode,
   * stderrMode, killSignal, timeoutMs, maxBufferMode, echo, cutEnv) ->
   * spawnRes` — one child, start to finish (abi.ts `cpCall`). `pairs` is
   * the WHOLE environment as [k0, v0, k1, v1, ...]; `cutEnv` = 1 cuts
   * each key and value at its first U+0000 (the module's own map). `input`
   * is read only when stdinMode is 1. Validation is the caller's. `raw`
   * captures the streams as latin1 strings (readStreamHelper). */
  runHelper(raw = false): number {
    const vec = this.deps.stringVecRef();
    return this.cached(
      raw ? "runRaw" : "run",
      [this.strRef(), vec, this.strRef(), vec, this.strRef(), I32, I32, I32, I32, F64, I32, I32, I32],
      [this.spawnResRef()],
      (idx) => {
        const c = new Code();
        const FILE = 0;
        const ARGV = 1;
        const CWD = 2;
        const PAIRS = 3;
        const INPUT = 4;
        const IN_MODE = 5;
        const OUT_MODE = 6;
        const ERR_MODE = 7;
        const KILL = 8;
        const TIMEOUT = 9;
        const MAXBUF = 10;
        const ECHO = 11;
        const CUT = 12;
        const SIZE = 13;
        const I = 14;
        const N = 15;
        const BASE = 16;
        const P = 17;
        const INLEN = 18;
        const H = 19;
        const HAS = 20;
        const SIG = 21;
        const ERRC = 22;
        const OUTLEN = 23;
        const ERRLEN = 24;
        const TMPS = 25; // string scratch
        const INBYTES = 26; // bytes
        const STATUS = 27; // f64
        const BITS = 28; // i64
        const OUTSTR = 29; // string
        const ERRSTR = 30; // string
        const stage = this.stageRunHelper();
        const vecGet = this.deps.stringVecGet();

        // The input's UTF-8 bytes, when there is one.
        c.i32Const(0);
        c.localSet(INLEN);
        c.localGet(IN_MODE);
        c.i32Const(1);
        c.i32Eq();
        c.ifVoid();
        c.localGet(INPUT);
        c.call(this.deps.bytesFromStrUtf8());
        c.localSet(INBYTES);
        c.localGet(INBYTES);
        c.call(this.deps.bytesLength());
        c.i32TruncF64U();
        c.localSet(INLEN);
        c.end();

        // SIZE = header + file + argc + args + cwd + pairCount + pairs +
        // input count + input bytes + 3 bytes of alignment slack.
        c.i32Const(HEADER_BYTES + 4 + 4 + 4 + 3);
        this.emitRunSize(c, FILE);
        c.i32Add();
        this.emitRunSize(c, CWD);
        c.i32Add();
        c.localGet(INLEN);
        c.i32Add();
        c.localSet(SIZE);
        for (const VEC of [ARGV, PAIRS]) {
          c.localGet(VEC);
          this.deps.stringVecLen(c);
          c.localSet(N);
          c.i32Const(0);
          c.localSet(I);
          c.block();
          c.loop();
          c.localGet(I);
          c.localGet(N);
          c.i32GeS();
          c.brIf(1);
          c.localGet(VEC);
          c.localGet(I);
          c.f64ConvertI32S();
          c.call(vecGet);
          c.localSet(TMPS);
          c.localGet(SIZE);
          this.emitRunSize(c, TMPS);
          c.i32Add();
          c.localSet(SIZE);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
        }
        this.deps.ensureCapacity(c, () => {
          c.localGet(SIZE);
        });
        // The base: the cursor rounded up to 4 (it is 0 at every libCall
        // dispatch; the rounding keeps the alignment independent of that).
        c.globalGet(this.deps.stageCursor());
        c.i32Const(3);
        c.i32Add();
        c.i32Const(-4);
        c.i32And();
        c.localSet(BASE);

        // The header.
        this.emitStoreU32(c, BASE, 0, () => c.localGet(IN_MODE));
        this.emitStoreU32(c, BASE, 4, () => c.localGet(OUT_MODE));
        this.emitStoreU32(c, BASE, 8, () => c.localGet(ERR_MODE));
        this.emitStoreU32(c, BASE, 12, () => c.localGet(KILL));
        this.emitStoreF64(c, BASE, 16, TIMEOUT, BITS);
        this.emitStoreU32(c, BASE, 24, () => c.localGet(MAXBUF));
        this.emitStoreU32(c, BASE, 28, () => c.i32Const(0));

        // The runs.
        c.localGet(FILE);
        c.localGet(BASE);
        c.i32Const(HEADER_BYTES);
        c.i32Add();
        c.i32Const(0);
        c.call(stage);
        c.localSet(P);
        const stageVec = (VEC: number, countDivisor: number, cut: () => void): void => {
          c.localGet(VEC);
          this.deps.stringVecLen(c);
          c.localSet(N);
          this.emitStoreU32(c, P, 0, () => {
            c.localGet(N);
            if (countDivisor === 2) {
              c.i32Const(1);
              c.i32ShrU();
            }
          });
          c.localGet(P);
          c.i32Const(4);
          c.i32Add();
          c.localSet(P);
          c.i32Const(0);
          c.localSet(I);
          c.block();
          c.loop();
          c.localGet(I);
          c.localGet(N);
          c.i32GeS();
          c.brIf(1);
          c.localGet(VEC);
          c.localGet(I);
          c.f64ConvertI32S();
          c.call(vecGet);
          c.localGet(P);
          cut();
          c.call(stage);
          c.localSet(P);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
        };
        stageVec(ARGV, 1, () => c.i32Const(0));
        c.localGet(CWD);
        c.localGet(P);
        c.i32Const(0);
        c.call(stage);
        c.localSet(P);
        stageVec(PAIRS, 2, () => c.localGet(CUT));
        // The input: its byte count, then the bytes.
        this.emitStoreU32(c, P, 0, () => c.localGet(INLEN));
        c.localGet(P);
        c.i32Const(4);
        c.i32Add();
        c.localSet(P);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(INLEN);
        c.i32GeU();
        c.brIf(1);
        c.localGet(P);
        c.localGet(I);
        c.i32Add();
        c.localGet(INBYTES);
        c.localGet(I);
        c.f64ConvertI32U();
        c.call(this.deps.bytesGetElem());
        c.i32TruncF64U();
        c.i32Store8();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(P);
        c.localGet(INLEN);
        c.i32Add();
        c.localSet(P);

        // RUN.
        c.i32Const(OP_RUN);
        c.localGet(BASE);
        c.localGet(P);
        c.localGet(BASE);
        c.i32Sub();
        c.i32Const(0);
        c.i32Const(0);
        c.call(this.deps.cpCallFunc());
        c.localTee(H);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        this.deps.namedTrap(c, HOST_FAILURE);
        c.end();
        // META, into the same region.
        c.i32Const(OP_META);
        c.localGet(BASE);
        c.i32Const(0);
        c.localGet(H);
        c.i32Const(0);
        c.call(this.deps.cpCallFunc());
        c.i32Const(RESULT_BYTES);
        c.i32Ne();
        c.ifVoid();
        this.deps.namedTrap(c, HOST_FAILURE);
        c.end();
        this.emitLoadU32(c, BASE, 0);
        c.localSet(HAS);
        c.localGet(BASE);
        c.i32Const(4);
        c.i32Add();
        c.f64Load();
        c.localSet(STATUS);
        this.emitLoadU32(c, BASE, 12);
        c.localSet(SIG);
        this.emitLoadU32(c, BASE, 16);
        c.localSet(ERRC);
        this.emitLoadU32(c, BASE, 20);
        c.localSet(OUTLEN);
        this.emitLoadU32(c, BASE, 24);
        c.localSet(ERRLEN);
        // READ stdout, then stderr (inherit writes and the echo happen
        // inside, in that order).
        c.localGet(H);
        c.i32Const(1);
        c.localGet(OUTLEN);
        c.localGet(OUT_MODE);
        c.i32Const(0);
        c.call(this.readStreamHelper(raw));
        c.localSet(OUTSTR);
        c.localGet(H);
        c.i32Const(2);
        c.localGet(ERRLEN);
        c.localGet(ERR_MODE);
        c.localGet(ECHO);
        c.call(this.readStreamHelper(raw));
        c.localSet(ERRSTR);
        // FREE.
        c.i32Const(OP_FREE);
        c.i32Const(0);
        c.i32Const(0);
        c.localGet(H);
        c.i32Const(0);
        c.call(this.deps.cpCallFunc());
        c.ifVoid();
        this.deps.namedTrap(c, HOST_FAILURE);
        c.end();
        c.localGet(HAS);
        c.localGet(STATUS);
        c.localGet(SIG);
        c.localGet(ERRC);
        c.localGet(FILE);
        c.localGet(OUTSTR);
        c.localGet(ERRSTR);
        c.structNew(this.spawnResType());
        this.mb.setBody(
          idx,
          [
            I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32,
            this.strRef(),
            this.deps.bytesRef(),
            F64,
            I64,
            this.strRef(),
            this.strRef(),
          ],
          c.bytes(),
        );
      },
    );
  },
} satisfies ThisType<ChildProcBuilder> & PartMethods;

declare module "../childproc.js" {
  interface ChildProcBuilder {
    readStreamHelper: (typeof cpRunPart)["readStreamHelper"];
    runHelper: (typeof cpRunPart)["runHelper"];
  }
}
