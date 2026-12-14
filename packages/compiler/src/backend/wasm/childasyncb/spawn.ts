/* ChildAsyncBuilder part: spawn: the request to the host, the reply's
 * split between a thrown error and a failed spawn's 'error' event, and
 * that event's nextTick.
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { OP_SPAWN, SPAWN_HEADER_BYTES, EMIT_LATER_ERRNOS } from "./abi.js";
import { CH_STATE, CH_CODE, CH_CONSUMED, CH_FILE, CH_OPEN } from "./layout.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpaSpawnPart = {
  /* ── the failed spawn's nextTick ───────────────────────────────────── */

  /** The environment of the failed spawn's tick: a subtype of the void
   * closure struct holding the child and its (negative) errno. */
  failEnvT(): number {
    const pair = this.deps.voidClos();
    return this.mb.subStructType(
      "%w.cpa.failEnv",
      [
        { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
        { storage: this.childRef(), mutable: false },
        { storage: I32, mutable: false },
      ],
      pair.clos,
    );
  },

  /** `%w.cpa.failTick` — Node's onErrorNT -> onexit(err): exitCode is the
   * negative errno, then 'error' ("spawn <file> <CODE>"); never 'exit'. */
  failTickHelper(): number {
    const pair = this.deps.voidClos();
    const hit = this.fns.get("failTick");
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(pair.fn, "%w.cpa.failTick");
    this.fns.set("failTick", idx);
    const env = this.failEnvT();
    const childT = this.childType();
    const c = new Code();
    const CH = 1;
    const ERRNO = 2;
    const CODE = 3;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(CH);
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 2);
    c.localSet(ERRNO);
    c.localGet(CH);
    c.i32Const(3);
    c.structSet(childT, CH_STATE);
    c.localGet(CH);
    c.localGet(ERRNO);
    c.f64ConvertI32S();
    c.structSet(childT, CH_CODE);
    c.localGet(CH);
    c.i32Const(1);
    c.structSet(childT, CH_CONSUMED);
    c.localGet(ERRNO);
    c.i32Const(256);
    c.i32Sub();
    c.call(this.deps.codeName());
    c.localSet(CODE);
    c.localGet(CH);
    this.deps.pushStrLit(c, "spawn ");
    c.localGet(CH);
    c.structGet(childT, CH_FILE);
    c.call(this.deps.concat());
    this.deps.pushStrLit(c, " ");
    c.call(this.deps.concat());
    c.localGet(CODE);
    c.call(this.errorEventHelper());
    if (this.deps.pipes) {
      // INC-28 U3: onexit's tail — process.nextTick(flushStdio), queued
      // after the 'error' listeners ran (none of them threw).
      c.globalGet(this.deps.excKind());
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CH);
      c.call(this.queueFlushHelper());
      c.localGet(CH);
      c.call(this.maybeReleaseHelper());
      c.end();
    }
    this.mb.setBody(idx, [this.childRef(), I32, this.deps.strRef()], c.bytes());
    return idx;
  },

  /* ── spawn ─────────────────────────────────────────────────────────── */

  /** `%w.cpa.spawn(file, argv, inMode, outMode, errMode, outFd, errFd,
   * detached, hasEnv, pairs, cwd) -> child` — validation in Node's order,
   * then SPAWN (abi.ts). A validation failure or a thrown spawn failure
   * leaves the pending cell set and answers null (the caller's check
   * unwinds). */
  spawnHelper(): number {
    const vec = this.deps.stringVecRef();
    const s = this.deps.strRef();
    return this.cached("spawn", [s, vec, I32, I32, I32, I32, I32, I32, I32, vec, s], [this.childRef()], (idx) => {
      const c = new Code();
      const FILE = 0;
      const ARGV = 1;
      const IN_MODE = 2;
      const OUT_MODE = 3;
      const ERR_MODE = 4;
      const OUT_FD = 5;
      const ERR_FD = 6;
      const DETACHED = 7;
      const HAS_ENV = 8;
      const PAIRS = 9;
      const CWD = 10;
      const SIZE = 11;
      const I = 12;
      const N = 13;
      const BASE = 14;
      const P = 15;
      const ANS = 16;
      const ERRNO = 17;
      const DISP = 18;
      const PID = 19;
      const DERIVED = 20;
      const TMPS = 21; // string
      const SEND = 22; // vec: the pairs actually sent
      const CH = 23; // child
      const CODE = 24; // string
      const childT = this.childType();
      const vecGet = this.deps.stringVecGet();
      const stage = this.deps.stageRun();
      const fail = (): void => {
        c.i32Eqz();
        c.ifVoid();
        c.refNull(childT);
        c.return_();
        c.end();
      };
      c.localGet(FILE);
      c.call(this.deps.checkFile());
      fail();
      c.localGet(ARGV);
      c.i32Const(0);
      c.call(this.deps.checkArgs());
      fail();
      c.localGet(CWD);
      c.localGet(HAS_ENV);
      c.localGet(PAIRS);
      c.call(this.deps.checkCwdEnv());
      fail();
      // The environment sent: the replacement pairs, or the module's own
      // map (cut at U+0000 when staged, Node's process.env setter's cut).
      c.localGet(HAS_ENV);
      c.ifResult(vec);
      c.localGet(PAIRS);
      c.else_();
      c.call(this.deps.envPairs());
      c.end();
      c.localSet(SEND);
      // SIZE = header + file + argc + args + cwd + pair count + pairs +
      // 3 bytes of alignment slack.
      c.i32Const(SPAWN_HEADER_BYTES + 4 + 4 + 3);
      this.emitRunSize(c, FILE);
      c.i32Add();
      this.emitRunSize(c, CWD);
      c.i32Add();
      c.localSet(SIZE);
      for (const VEC of [ARGV, SEND]) {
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
      this.deps.ensureCapacity(c, () => c.localGet(SIZE));
      this.emitBase(c, BASE);
      // The header.
      this.emitStoreU32(c, BASE, 0, () => c.localGet(IN_MODE));
      this.emitStoreU32(c, BASE, 4, () => c.localGet(OUT_MODE));
      this.emitStoreU32(c, BASE, 8, () => c.localGet(ERR_MODE));
      this.emitStoreU32(c, BASE, 12, () => c.localGet(OUT_FD));
      this.emitStoreU32(c, BASE, 16, () => c.localGet(ERR_FD));
      this.emitStoreU32(c, BASE, 20, () => c.localGet(DETACHED));
      this.emitStoreU32(c, BASE, 24, () => c.i32Const(0));
      this.emitStoreU32(c, BASE, 28, () => c.i32Const(0));
      // The runs.
      c.localGet(FILE);
      c.localGet(BASE);
      c.i32Const(SPAWN_HEADER_BYTES);
      c.i32Add();
      c.i32Const(0);
      c.call(stage);
      c.localSet(P);
      const stageVec = (VEC: number, pairs: boolean): void => {
        c.localGet(VEC);
        this.deps.stringVecLen(c);
        c.localSet(N);
        this.emitStoreU32(c, P, 0, () => {
          c.localGet(N);
          if (pairs) {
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
        // The module's own map is cut at U+0000; replacement pairs are not
        // (Node validates those, above).
        if (pairs) {
          c.localGet(HAS_ENV);
          c.i32Eqz();
        } else {
          c.i32Const(0);
        }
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
      stageVec(ARGV, false);
      c.localGet(CWD);
      c.localGet(P);
      c.i32Const(0);
      c.call(stage);
      c.localSet(P);
      stageVec(SEND, true);
      // SPAWN.
      c.i32Const(OP_SPAWN);
      c.localGet(BASE);
      c.localGet(P);
      c.localGet(BASE);
      c.i32Sub();
      c.i32Const(0);
      c.i32Const(0);
      c.call(this.deps.cpCallFunc());
      c.localTee(ANS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.trap(c);
      c.end();
      this.emitLoadU32(c, BASE, 0);
      c.localSet(ERRNO);
      this.emitLoadU32(c, BASE, 4);
      c.localSet(DISP);
      this.emitLoadU32(c, BASE, 8);
      c.localSet(PID);
      // The module's own derivation of the disposition from the errno.
      c.localGet(ERRNO);
      c.i32Eqz();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.i32Const(2);
      c.localSet(DERIVED);
      for (const e of EMIT_LATER_ERRNOS) {
        c.localGet(ERRNO);
        this.deps.osErrnoNum(c, e);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(1);
        c.localSet(DERIVED);
        c.end();
      }
      c.localGet(DERIVED);
      c.end();
      c.localGet(DISP);
      c.i32Ne();
      c.ifVoid();
      this.trap(c);
      c.end();
      // The answer is a handle (>= 1) exactly when the child was spawned,
      // and 0 exactly when it was not. INC-28 U3 (pipe modules): a spawn
      // failure reported later whose output slots include a pipe has a
      // handle too — Node creates its streams, and they end.
      const pushExpectHandle = (): void => {
        c.localGet(DISP);
        c.i32Eqz();
        if (this.deps.pipes) {
          c.localGet(DISP);
          c.i32Const(1);
          c.i32Eq();
          c.localGet(OUT_MODE);
          c.i32Const(3);
          c.i32Eq();
          c.localGet(ERR_MODE);
          c.i32Const(3);
          c.i32Eq();
          c.i32Or();
          c.i32And();
          c.i32Or();
        }
      };
      pushExpectHandle();
      c.localGet(ANS);
      c.i32Const(1);
      c.i32GeS();
      c.i32Ne();
      c.ifVoid();
      this.trap(c);
      c.end();
      pushExpectHandle();
      c.i32Eqz();
      c.localGet(ANS);
      c.i32Eqz();
      c.i32Ne();
      c.ifVoid();
      this.trap(c);
      c.end();
      // Disposition 2: thrown now, "spawn <CODE>" (no file).
      c.localGet(DISP);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.localGet(ERRNO);
      c.i32Const(256);
      c.i32Sub();
      c.call(this.deps.codeName());
      c.localSet(CODE);
      this.deps.throwCoded(
        c,
        "%Error",
        "Error",
        (c2) => {
          this.deps.pushStrLit(c2, "spawn ");
          c2.localGet(CODE);
          c2.call(this.deps.concat());
        },
        (c2) => c2.localGet(CODE),
      );
      c.refNull(childT);
      c.return_();
      c.end();
      // The child value: handle, pid, hasPid, state, code, signal, killed,
      // reffed, consumed, file, two empty listener lists.
      c.localGet(DISP);
      c.ifResult(I32);
      c.i32Const(-1);
      c.else_();
      c.localGet(ANS);
      c.end();
      c.localGet(PID);
      c.f64ConvertI32S();
      c.localGet(DISP);
      c.i32Eqz();
      c.i32Const(0);
      c.f64Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(DISP);
      c.i32Eqz();
      c.i32Const(0);
      c.localGet(FILE);
      c.refNull(this.exitArrT);
      c.i32Const(0);
      c.refNull(this.errArrT);
      c.i32Const(0);
      if (this.deps.pipes) {
        // INC-28 U3: a stream per piped slot (handle, which), the count of
        // them, and the host handle.
        for (const [MODE, which] of [[OUT_MODE, 1], [ERR_MODE, 2]] as const) {
          c.localGet(MODE);
          c.i32Const(3);
          c.i32Eq();
          c.ifResult(this.streamRef());
          c.localGet(ANS);
          c.i32Const(which);
          c.call(this.streamNewHelper());
          c.else_();
          c.refNull(this.streamType());
          c.end();
        }
        c.localGet(OUT_MODE);
        c.i32Const(3);
        c.i32Eq();
        c.localGet(ERR_MODE);
        c.i32Const(3);
        c.i32Eq();
        c.i32Add();
        c.localGet(ANS);
        c.i32Const(0);
      }
      c.structNew(childT);
      c.localSet(CH);
      c.localGet(DISP);
      c.ifVoid();
      // Disposition 1: reported on a nextTick (Node's onErrorNT).
      this.mb.declareFuncRef(this.failTickHelper());
      c.refFunc(this.failTickHelper());
      c.localGet(CH);
      c.localGet(ERRNO);
      c.structNew(this.failEnvT());
      c.call(this.deps.nextTickEnqueue());
      if (this.deps.pipes) {
        // Its streams still end: the host holds them behind the handle.
        c.localGet(ANS);
        c.ifVoid();
        c.localGet(ANS);
        c.localGet(CH);
        c.call(this.tableSetHelper());
        c.end();
      }
      c.else_();
      c.localGet(ANS);
      c.localGet(CH);
      c.call(this.tableSetHelper());
      c.globalGet(this.g().refLive);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.g().refLive);
      c.end();
      if (this.deps.pipes) {
        // Every stream whose end is undelivered holds the loop (an active
        // pipe handle in libuv).
        c.globalGet(this.g().refLive);
        c.localGet(CH);
        c.structGet(childT, CH_OPEN);
        c.i32Add();
        c.globalSet(this.g().refLive);
      }
      c.localGet(CH);
      this.mb.setBody(
        idx,
        [I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, this.deps.strRef(), vec, this.childRef(), this.deps.strRef()],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    failEnvT: (typeof cpaSpawnPart)["failEnvT"];
    failTickHelper: (typeof cpaSpawnPart)["failTickHelper"];
    spawnHelper: (typeof cpaSpawnPart)["spawnHelper"];
  }
}
