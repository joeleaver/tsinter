/* ChildProcBuilder part: execSync and execFileSync (the command line's
 * join, the thrown %Error and Node's checkExecSyncError).
 *
 * Installed on ChildProcBuilder.prototype by installPart (childproc.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { SR_HAS_STATUS, SR_STATUS, SR_ERR_CODE, SR_STDOUT, SR_STDERR } from "./layout.js";
import type { ChildProcBuilder } from "../childproc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpExecSyncPart = {
  /* ── the exec family (execSync, execFileSync, promisified execFile) ──── */

  /** `%w.cp.join(argv, from) -> string` — argv[from..] joined by " ". */
  joinHelper(): number {
    return this.cached("join", [this.deps.stringVecRef(), I32], [this.strRef()], (idx) => {
      const c = new Code();
      const V = 0;
      const I = 1;
      const N = 2;
      const OUT = 3;
      c.localGet(V);
      this.deps.stringVecLen(c);
      c.localSet(N);
      this.deps.pushStrLit(c, "");
      c.localSet(OUT);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OUT);
      c.arrayLen();
      c.ifVoid();
      c.localGet(OUT);
      this.deps.pushStrLit(c, " ");
      c.call(this.deps.concat());
      c.localSet(OUT);
      c.end();
      c.localGet(OUT);
      c.localGet(V);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.call(this.deps.concat());
      c.localSet(OUT);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      this.mb.setBody(idx, [I32, this.strRef()], c.bytes());
    });
  },

  /** Throw a plain %Error with `message` (pushed by `pushMessage`) and the
   * code string in local `codeLocal`, or no code when `codeLocal` < 0. */
  emitThrowError(c: Code, pushMessage: (c: Code) => void, codeLocal: number): void {
    this.deps.throwCoded(c, "%Error", "Error", pushMessage, (c2) => {
      if (codeLocal < 0) c2.refNull(this.deps.strType());
      else c2.localGet(codeLocal);
    });
  },

  /** `%w.cp.execSync(file, argv, shell, input, hasInput, cwd, hasEnv,
   * pairs, timeout, stdoutMode, stderrMode) -> stdout` — execSync (shell
   * = 1: file is /bin/sh, argv ["-c", command]) and execFileSync. The IR's
   * modes: stdout 1 capture / 0 ignore / 2 inherit, plus 4 when stdin is
   * inherited; stderr 0 capture AND echo (no stdio option — Node's
   * inheritStderr) / 1 capture / 2 ignore / 3 inherit. Validation in
   * Node's order, then the child; then Node's checkExecSyncError: an
   * errno wins ("spawnSync <file> <CODE>" with code), else a non-zero
   * status or a signal is "Command failed: <display>" plus "\n" + stderr
   * when stderr was captured and is not empty (no code). The echo is
   * written raw inside `run`, before any throw. */
  execSyncHelper(): number {
    const vec = this.deps.stringVecRef();
    return this.cached(
      "execSync",
      [this.strRef(), vec, I32, this.strRef(), I32, this.strRef(), I32, vec, F64, I32, I32],
      [this.strRef()],
      (idx) => {
        const c = new Code();
        const FILE = 0;
        const ARGV = 1;
        const SHELL = 2;
        const INPUT = 3;
        const HAS_INPUT = 4;
        const CWD = 5;
        const HAS_ENV = 6;
        const PAIRS = 7;
        const TIMEOUT = 8;
        const OUTM = 9;
        const ERRM = 10;
        const CMD = 11; // string
        const RES = 12; // spawnRes
        const CODE = 13; // string
        const IN = 14;
        const OUT = 15;
        const ERR = 16;
        const fail = (): void => {
          c.i32Eqz();
          c.ifVoid();
          this.deps.pushStrLit(c, "");
          c.return_();
          c.end();
        };
        // The file, or the shell form's command (argv[1]).
        c.localGet(SHELL);
        c.ifVoid();
        c.localGet(ARGV);
        c.f64Const(1);
        c.call(this.deps.stringVecGet());
        c.localSet(CMD);
        c.localGet(CMD);
        this.deps.pushStrLit(c, "The argument 'command' must be a string without null bytes. Received ");
        c.call(this.checkNulHelper());
        fail();
        c.localGet(CMD);
        c.call(this.checkFileHelper());
        fail();
        c.else_();
        c.localGet(FILE);
        c.call(this.checkFileHelper());
        fail();
        c.localGet(ARGV);
        c.i32Const(0);
        c.call(this.checkArgsHelper());
        fail();
        c.end();
        c.localGet(CWD);
        c.localGet(HAS_ENV);
        c.localGet(PAIRS);
        c.call(this.checkCwdEnvHelper());
        fail();
        c.localGet(TIMEOUT);
        c.call(this.checkTimeoutHelper());
        fail();
        // The request modes.
        c.localGet(HAS_INPUT);
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(OUTM);
        c.i32Const(4);
        c.i32And();
        c.ifResult(I32);
        c.i32Const(2);
        c.else_();
        c.i32Const(0);
        c.end();
        c.end();
        c.localSet(IN);
        // stdout: 1 -> 0 capture, 0 -> 1 discard, 2 -> 2 inherit.
        c.localGet(OUTM);
        c.i32Const(3);
        c.i32And();
        c.localTee(OUT);
        c.i32Const(2);
        c.i32Ne();
        c.ifVoid();
        c.i32Const(1);
        c.localGet(OUT);
        c.i32Sub();
        c.localSet(OUT);
        c.end();
        // stderr: 0/1 -> 0 capture, 2 -> 1 discard, 3 -> 2 inherit.
        c.localGet(ERRM);
        c.i32Const(1);
        c.i32Sub();
        c.localTee(ERR);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        c.i32Const(0);
        c.localSet(ERR);
        c.end();
        // The child.
        c.localGet(FILE);
        c.localGet(ARGV);
        c.localGet(CWD);
        c.localGet(HAS_ENV);
        c.ifResult(vec);
        c.localGet(PAIRS);
        c.else_();
        c.call(this.deps.envPairs());
        c.end();
        c.localGet(HAS_INPUT);
        c.ifResult(this.strRef());
        c.localGet(INPUT);
        c.else_();
        c.refNull(this.deps.strType());
        c.end();
        c.localGet(IN);
        c.localGet(OUT);
        c.localGet(ERR);
        c.i32Const(15);
        c.localGet(TIMEOUT);
        c.i32Const(1); // unbounded (SEMANTICS.md S085)
        c.localGet(ERRM);
        c.i32Eqz(); // the echo: no stdio option
        c.localGet(HAS_ENV);
        c.i32Eqz(); // the module's own map: cut at U+0000
        c.call(this.runHelper());
        c.localSet(RES);
        // An errno wins.
        c.localGet(RES);
        c.structGet(this.spawnResType(), SR_ERR_CODE);
        c.ifVoid();
        c.localGet(RES);
        c.structGet(this.spawnResType(), SR_ERR_CODE);
        c.call(this.codeNameHelper());
        c.localSet(CODE);
        this.emitThrowError(
          c,
          (c2) => {
            this.deps.pushStrLit(c2, "spawnSync ");
            c2.localGet(FILE);
            c2.call(this.deps.concat());
            this.deps.pushStrLit(c2, " ");
            c2.call(this.deps.concat());
            c2.localGet(CODE);
            c2.call(this.deps.concat());
          },
          CODE,
        );
        this.deps.pushStrLit(c, "");
        c.return_();
        c.end();
        // A non-zero status or a signal.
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
            c2.localGet(SHELL);
            c2.ifResult(this.strRef());
            c2.localGet(ARGV);
            c2.f64Const(1);
            c2.call(this.deps.stringVecGet());
            c2.else_();
            c2.localGet(FILE);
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
            c2.end();
            c2.call(this.deps.concat());
            c2.localGet(RES);
            c2.structGet(this.spawnResType(), SR_STDERR);
            c2.arrayLen();
            c2.ifResult(this.strRef());
            this.deps.pushStrLit(c2, "\n");
            c2.localGet(RES);
            c2.structGet(this.spawnResType(), SR_STDERR);
            c2.call(this.deps.concat());
            c2.else_();
            this.deps.pushStrLit(c2, "");
            c2.end();
            c2.call(this.deps.concat());
          },
          -1,
        );
        this.deps.pushStrLit(c, "");
        c.return_();
        c.end();
        c.localGet(RES);
        c.structGet(this.spawnResType(), SR_STDOUT);
        this.mb.setBody(idx, [this.strRef(), this.spawnResRef(), this.strRef(), I32, I32, I32], c.bytes());
      },
    );
  },
} satisfies ThisType<ChildProcBuilder> & PartMethods;

declare module "../childproc.js" {
  interface ChildProcBuilder {
    joinHelper: (typeof cpExecSyncPart)["joinHelper"];
    emitThrowError: (typeof cpExecSyncPart)["emitThrowError"];
    execSyncHelper: (typeof cpExecSyncPart)["execSyncHelper"];
  }
}
