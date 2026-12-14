/* ChildProcBuilder part: promisified execFile's child, with its options
 * as the IR's fields (execCapture) or as values (execFileRun).
 *
 * Installed on ChildProcBuilder.prototype by installPart (childproc.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { SR_HAS_STATUS, SR_STATUS, SR_ERR_CODE, SR_STDERR } from "./layout.js";
import type { ChildProcBuilder } from "../childproc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpExecFilePart = {
  /** `%w.cp.execCapture(file, argv, cwd, hasEnv, pairs, timeout) ->
   * spawnRes` — promisified execFile's child (the IR's async helper turns a
   * throw into the rejection). Validation in Node's ASYNC order — execFile
   * checks the timeout before spawn normalizes the file, args, cwd and env
   * (Node throws these synchronously from the call; here the promise
   * rejects, SEMANTICS.md S085). Then Node's exithandler: an errno other
   * than ETIMEDOUT is "spawn <file> <CODE>" with code; a non-zero status
   * or a signal (a timeout's kill included) is "Command failed: <file>
   * <args>\n<stderr>" (newline unconditional, no numeric code); a child
   * that exits 0 after the timeout's signal resolves. */
  execCaptureHelper(): number {
    const vec = this.deps.stringVecRef();
    return this.cached(
      "execCapture",
      [this.strRef(), vec, this.strRef(), I32, vec, F64],
      [this.spawnResRef()],
      (idx) => {
        const c = new Code();
        const FILE = 0;
        const ARGV = 1;
        const CWD = 2;
        const HAS_ENV = 3;
        const PAIRS = 4;
        const TIMEOUT = 5;
        const RES = 6; // spawnRes
        const CODE = 7; // string
        const ERRC = 8;
        const fail = (): void => {
          c.i32Eqz();
          c.ifVoid();
          c.refNull(this.spawnResType());
          c.return_();
          c.end();
        };
        c.localGet(TIMEOUT);
        c.call(this.checkTimeoutHelper());
        fail();
        c.localGet(FILE);
        c.call(this.checkFileHelper());
        fail();
        c.localGet(ARGV);
        c.i32Const(0);
        c.call(this.checkArgsHelper());
        fail();
        c.localGet(CWD);
        c.localGet(HAS_ENV);
        c.localGet(PAIRS);
        c.call(this.checkCwdEnvHelper());
        fail();
        c.localGet(FILE);
        c.localGet(ARGV);
        c.localGet(CWD);
        c.localGet(HAS_ENV);
        c.ifResult(vec);
        c.localGet(PAIRS);
        c.else_();
        c.call(this.deps.envPairs());
        c.end();
        c.refNull(this.deps.strType());
        c.i32Const(0);
        c.i32Const(0);
        c.i32Const(0);
        c.i32Const(15);
        c.localGet(TIMEOUT);
        c.i32Const(1);
        c.i32Const(0);
        c.localGet(HAS_ENV);
        c.i32Eqz();
        c.call(this.runHelper());
        c.localSet(RES);
        c.localGet(RES);
        c.structGet(this.spawnResType(), SR_ERR_CODE);
        c.localTee(ERRC);
        c.i32Const(0);
        c.i32Ne();
        c.localGet(ERRC);
        c.i32Const(13); // ETIMEDOUT: judged by status/signal below
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        c.localGet(ERRC);
        c.call(this.codeNameHelper());
        c.localSet(CODE);
        this.emitThrowError(
          c,
          (c2) => {
            this.deps.pushStrLit(c2, "spawn ");
            c2.localGet(FILE);
            c2.call(this.deps.concat());
            this.deps.pushStrLit(c2, " ");
            c2.call(this.deps.concat());
            c2.localGet(CODE);
            c2.call(this.deps.concat());
          },
          CODE,
        );
        c.refNull(this.spawnResType());
        c.return_();
        c.end();
        c.localGet(RES);
        c.structGet(this.spawnResType(), SR_HAS_STATUS);
        c.ifResult(I32);
        c.localGet(RES);
        c.structGet(this.spawnResType(), SR_STATUS);
        c.f64Const(0);
        c.f64Ne();
        c.else_();
        c.i32Const(1);
        c.end();
        c.ifVoid();
        this.emitThrowError(
          c,
          (c2) => {
            this.deps.pushStrLit(c2, "Command failed: ");
            c2.localGet(FILE);
            c2.call(this.deps.concat());
            c2.localGet(ARGV);
            this.deps.stringVecLen(c2);
            c2.ifResult(this.strRef());
            this.deps.pushStrLit(c2, " ");
            c2.localGet(ARGV);
            c2.i32Const(0);
            c2.call(this.joinHelper());
            c2.call(this.deps.concat());
            c2.else_();
            this.deps.pushStrLit(c2, "");
            c2.end();
            c2.call(this.deps.concat());
            this.deps.pushStrLit(c2, "\n");
            c2.call(this.deps.concat());
            c2.localGet(RES);
            c2.structGet(this.spawnResType(), SR_STDERR);
            c2.call(this.deps.concat());
          },
          -1,
        );
        c.refNull(this.spawnResType());
        c.return_();
        c.end();
        c.localGet(RES);
        this.mb.setBody(idx, [this.spawnResRef(), this.strRef(), I32], c.bytes());
      },
    );
  },

  /** `%w.cp.execFileRun(file, argv, cwd, hasEnv, pairs, timeout, killName,
   * killNum, raw) -> spawnRes` — the promisified execFile's child for
   * option VALUES (lowering/child-options/): Node's synchronous checks in
   * its execFile order (the timeout, the kill signal — `killNum` is NaN
   * unless the option was a number, else `killName` is the name, "" for
   * the SIGTERM default — then spawn's file, args, cwd and env), each a
   * throw; then the child, run to completion. Never throws after that: the
   * lowering reads the result (spawnRes.errName, status, signal) and
   * builds Node's rejection itself. `raw` captures both streams as latin1
   * strings, for the Buffer encodings. */
  execFileRunHelper(): number {
    const vec = this.deps.stringVecRef();
    return this.cached(
      "execFileRun",
      [this.strRef(), vec, this.strRef(), I32, vec, F64, this.strRef(), F64, I32],
      [this.spawnResRef()],
      (idx) => {
        const c = new Code();
        const FILE = 0;
        const ARGV = 1;
        const CWD = 2;
        const HAS_ENV = 3;
        const PAIRS = 4;
        const TIMEOUT = 5;
        const KILLNAME = 6;
        const KILLNUM = 7;
        const RAW = 8;
        const KILL = 9; // i32
        const NAME = 10; // string
        const fail = (): void => {
          c.i32Eqz();
          c.ifVoid();
          c.refNull(this.spawnResType());
          c.return_();
          c.end();
        };
        const unknownSignal = (pushWhat: (c2: Code) => void): void => {
          this.deps.throwCoded(
            c,
            "%TypeError",
            "TypeError",
            (c2) => {
              this.deps.pushStrLit(c2, "Unknown signal: ");
              pushWhat(c2);
              c2.call(this.deps.concat());
            },
            (c2) => this.deps.pushStrLit(c2, "ERR_UNKNOWN_SIGNAL"),
          );
          c.refNull(this.spawnResType());
          c.return_();
        };
        c.localGet(TIMEOUT);
        c.call(this.checkTimeoutHelper());
        fail();
        // The kill signal: a number must name a signal of the host OS; a
        // name must be one (killSignalByName answers 15 for "").
        c.localGet(KILLNUM);
        c.localGet(KILLNUM);
        c.f64Eq();
        c.ifVoid();
        c.localGet(KILLNUM);
        c.f64Trunc();
        c.localGet(KILLNUM);
        c.f64Ne();
        c.ifVoid();
        unknownSignal((c2) => {
          c2.localGet(KILLNUM);
          c2.call(this.deps.f64ToStr());
        });
        c.end();
        c.localGet(KILLNUM);
        c.f64Const(1);
        c.f64Lt();
        c.localGet(KILLNUM);
        c.f64Const(1024);
        c.f64Gt();
        c.i32Or();
        c.ifResult(this.strRef());
        this.deps.pushStrLit(c, "");
        c.else_();
        c.localGet(KILLNUM);
        c.i32TruncF64S();
        c.call(this.deps.osSignalName());
        c.end();
        c.localTee(NAME);
        c.arrayLen();
        c.i32Eqz();
        c.ifVoid();
        unknownSignal((c2) => {
          c2.localGet(KILLNUM);
          c2.call(this.deps.f64ToStr());
        });
        c.end();
        c.localGet(KILLNUM);
        c.i32TruncF64S();
        c.localSet(KILL);
        c.else_();
        c.localGet(KILLNAME);
        c.call(this.deps.killSignalByName());
        c.i32TruncF64S();
        c.localTee(KILL);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        unknownSignal((c2) => c2.localGet(KILLNAME));
        c.end();
        c.end();
        c.localGet(FILE);
        c.call(this.checkFileHelper());
        fail();
        c.localGet(ARGV);
        c.i32Const(0);
        c.call(this.checkArgsHelper());
        fail();
        c.localGet(CWD);
        c.localGet(HAS_ENV);
        c.localGet(PAIRS);
        c.call(this.checkCwdEnvHelper());
        fail();
        const run = (raw: boolean): void => {
          c.localGet(FILE);
          c.localGet(ARGV);
          c.localGet(CWD);
          c.localGet(HAS_ENV);
          c.ifResult(vec);
          c.localGet(PAIRS);
          c.else_();
          c.call(this.deps.envPairs());
          c.end();
          c.refNull(this.deps.strType());
          c.i32Const(0);
          c.i32Const(0);
          c.i32Const(0);
          c.localGet(KILL);
          c.localGet(TIMEOUT);
          c.i32Const(1);
          c.i32Const(0);
          c.localGet(HAS_ENV);
          c.i32Eqz();
          c.call(this.runHelper(raw));
        };
        c.localGet(RAW);
        c.ifResult(this.spawnResRef());
        run(true);
        c.else_();
        run(false);
        c.end();
        this.mb.setBody(idx, [I32, this.strRef()], c.bytes());
      },
    );
  },
} satisfies ThisType<ChildProcBuilder> & PartMethods;

declare module "../childproc.js" {
  interface ChildProcBuilder {
    execCaptureHelper: (typeof cpExecFilePart)["execCaptureHelper"];
    execFileRunHelper: (typeof cpExecFilePart)["execFileRunHelper"];
  }
}
