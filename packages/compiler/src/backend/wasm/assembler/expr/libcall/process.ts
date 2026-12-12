/* Assembler part: walkExprValue's libCall arms for process resources,
 * CPU usage, active resources, stdin raw mode, kill, chdir, umask, the
 * exit code and warnings.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING } from "../../../../../ir/nodes.js";
import {
  FD_STDERR,
  HOST_NUM_KIND_AVAILABLE_MEMORY,
  HOST_NUM_KIND_CONSTRAINED_MEMORY,
  HOST_NUM_KIND_CPU_SYSTEM,
  HOST_NUM_KIND_CPU_USER,
  HOST_NUM_KIND_IS_TTY,
  HOST_NUM_KIND_RUSAGE,
  HOST_NUM_KIND_THREAD_CPU_SYSTEM,
  HOST_NUM_KIND_THREAD_CPU_USER,
  HOST_NUM_KIND_UPTIME,
  HOST_STR_KIND_CWD,
} from "../../../abi.js";
import { Code } from "../../../code.js";
import { F64, I32 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallProcessPart = {
  /** walkExprValue's libCall arms for process resources, CPU usage,
   * active resources, stdin raw mode, kill, chdir, umask, the exit code
   * and warnings: a run of its if-chain (unit E10b cut it into ordered
   * segments). Returns false when none of them matched, and
   * walkExprValue tries the next segment. */
  walkLibCallProcess(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        if (
          e.fn === "process.uptime" ||
          e.fn === "process.availableMemory" ||
          e.fn === "process.constrainedMemory" ||
          e.fn === "process.cpuUser" ||
          e.fn === "process.cpuSystem" ||
          e.fn === "process.threadCpuUser" ||
          e.fn === "process.threadCpuSystem"
        ) {
          const kind =
            e.fn === "process.uptime"
              ? HOST_NUM_KIND_UPTIME
              : e.fn === "process.availableMemory"
                ? HOST_NUM_KIND_AVAILABLE_MEMORY
                : e.fn === "process.constrainedMemory"
                  ? HOST_NUM_KIND_CONSTRAINED_MEMORY
                  : e.fn === "process.cpuUser"
                    ? HOST_NUM_KIND_CPU_USER
                    : e.fn === "process.cpuSystem"
                      ? HOST_NUM_KIND_CPU_SYSTEM
                      : e.fn === "process.threadCpuUser"
                        ? HOST_NUM_KIND_THREAD_CPU_USER
                        : HOST_NUM_KIND_THREAD_CPU_SYSTEM;
          code.i32Const(kind);
          code.i32Const(0); // arg ignored for these kinds
          code.call(this.hostNumFuncOrThrow());
          return;
        }
        if (
          e.fn === "process.cpuUserDiff" ||
          e.fn === "process.cpuSystemDiff" ||
          e.fn === "process.threadCpuUserDiff" ||
          e.fn === "process.threadCpuSystemDiff"
        ) {
          // IN-MODULE subtraction (design §3.2): only the raw counters
          // cross the ABI; `fresh - prev` mirrors scr_lib.c's own
          // scr_cpu_user_diff etc. exactly.
          const kind =
            e.fn === "process.cpuUserDiff"
              ? HOST_NUM_KIND_CPU_USER
              : e.fn === "process.cpuSystemDiff"
                ? HOST_NUM_KIND_CPU_SYSTEM
                : e.fn === "process.threadCpuUserDiff"
                  ? HOST_NUM_KIND_THREAD_CPU_USER
                  : HOST_NUM_KIND_THREAD_CPU_SYSTEM;
          code.i32Const(kind);
          code.i32Const(0);
          code.call(this.hostNumFuncOrThrow());
          this.walkExpr(e.args[0]!);
          code.f64Sub();
          return;
        }
        if (e.fn === "process.rusage") {
          code.i32Const(HOST_NUM_KIND_RUSAGE);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.hostNumFuncOrThrow());
          return;
        }
        if (e.fn === "process.cpuPrevValidate") {
          // Pure validation, VOID result (design §3.2): user checked
          // BEFORE system (scr_cpu_prev_check_field's own two-call
          // order, scr_lib.c:1184-1196), RangeError ERR_INVALID_ARG_VALUE
          // "The property 'prevValue.<name>' is invalid. Received <n>"
          // for a non-finite or negative value (NaN/negative/+Infinity
          // all fail the SAME two-comparison test the C uses).
          const user = this.acquireScratch(F64);
          const system = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(user);
          this.walkExpr(e.args[1]!);
          code.localSet(system);
          this.emitCpuPrevFieldCheck(code, user, "user");
          this.emitCpuPrevFieldCheck(code, system, "system");
          this.releaseScratch(F64, system);
          this.releaseScratch(F64, user);
          return;
        }
        if (e.fn === "process.activeResources") {
          const arrType = arrayOf(STRING) as IrType & { kind: "array" };
          const vecInfo = this.vecInfoFor(arrType, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const counters = this.timers.reffedCounters();
          const TIMEOUT_N = this.acquireScratch(I32);
          const IMMEDIATE_N = this.acquireScratch(I32);
          // heap.reffed (armed, ref'd, off the currently-firing one) PLUS
          // the firing entry IF it is currently firing, was ref'd, and
          // has not been cleared from inside its own callback (R-3(b),
          // timers.ts's own reffedCounters() doc comment on why firingId
          // must gate the other two, which are otherwise stale).
          code.globalGet(counters.firingIdG);
          code.f64Const(0);
          code.f64Ne();
          code.globalGet(counters.firingReffedG);
          code.i32And();
          code.globalGet(counters.firingClearedG);
          code.i32Eqz();
          code.i32And();
          code.globalGet(counters.timeoutReffedG);
          code.i32Add();
          code.localSet(TIMEOUT_N);
          code.globalGet(counters.immediateReffedG);
          code.localSet(IMMEDIATE_N);
          const vecRefT = this.vecs.vecRef(vecInfo);
          const VEC = this.acquireScratch(vecRefT);
          code.f64Const(0);
          code.call(this.vecs.newLen(vecInfo));
          code.localSet(VEC);
          // Node groups BY KIND — every Timeout, then every Immediate,
          // regardless of arming order (rev-26 CP1 ruling (b),
          // rev-activeres-order.out f7036bd0 — measured, not guessed;
          // matches scr_active_resources's own two-loop shape,
          // scr_async.c:614-621).
          code.block();
          code.loop();
          code.localGet(TIMEOUT_N);
          code.i32Eqz();
          code.brIf(1);
          code.localGet(VEC);
          this.pushStrLit("Timeout");
          code.call(this.vecs.pushOne(vecInfo));
          code.localGet(TIMEOUT_N);
          code.i32Const(1);
          code.i32Sub();
          code.localSet(TIMEOUT_N);
          code.br(0);
          code.end();
          code.end();
          code.block();
          code.loop();
          code.localGet(IMMEDIATE_N);
          code.i32Eqz();
          code.brIf(1);
          code.localGet(VEC);
          this.pushStrLit("Immediate");
          code.call(this.vecs.pushOne(vecInfo));
          code.localGet(IMMEDIATE_N);
          code.i32Const(1);
          code.i32Sub();
          code.localSet(IMMEDIATE_N);
          code.br(0);
          code.end();
          code.end();
          code.localGet(VEC);
          this.releaseScratch(vecRefT, VEC);
          this.releaseScratch(I32, IMMEDIATE_N);
          this.releaseScratch(I32, TIMEOUT_N);
          return;
        }
        if (e.fn === "process.stdinDestroy") {
          // A no-op (design §3.2) — Node's stdin.destroy() on the
          // piped/non-TTY stream this tier always presents has nothing
          // observable to do.
          return;
        }
        if (e.fn === "process.stdinSetRawMode") {
          // Gated on isTTY(0) (design §3.2/§11): under a non-TTY stdin
          // (every corpus/differential run) the property is ABSENT on
          // Node's own Socket-shaped stdin (R-11, measured), so the tier
          // produces the exact TypeError text FROM THE GATE, with no
          // `.code`. The bool argument is only meaningful on the TTY arm.
          this.walkExpr(e.args[0]!);
          code.drop();
          code.i32Const(HOST_NUM_KIND_IS_TTY);
          code.i32Const(0);
          code.call(this.hostNumFuncOrThrow());
          code.f64Const(0);
          code.f64Eq();
          this.openIf();
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (c) => this.pushStrLitInto(c, "process.stdin.setRawMode is not a function"),
            null,
          );
          this.emitUnwind();
          this.close();
          // TTY arm (A-3/D-P3-7): unreachable by design (§11 serves
          // isTTY false for fds 0/1/2) — the module cannot change
          // termios, so it TRAPS with a named stderr line rather than
          // silently no-opping (rule 1's loudness contract).
          this.pushStrLit("process.stdinSetRawMode: no TTY control in this tier\n");
          {
            const helpers = this.ensureHelpers();
            code.call(helpers.stage);
            code.i32Const(FD_STDERR);
            code.call(helpers.flush);
          }
          code.unreachable();
          return;
        }
        if (e.fn === "process.kill" || e.fn === "process.killNum") {
          const PID = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(PID);
          this.emitKillPidCheck(code, PID);
          const SIG = this.acquireScratch(I32);
          if (e.fn === "process.kill") {
            // The string arm: D-2's falsy-then-lookup, entirely inside
            // killSignalByNameHelper (Node's own `sig = sig || 'SIGTERM'`
            // BEFORE the table — an empty string sends SIGTERM, never
            // "Unknown signal: "). Unknown -> TypeError ERR_UNKNOWN_SIGNAL
            // BEFORE any host call (B-2/R-7).
            const NAMELOCAL = this.acquireScratch(this.strRef);
            this.walkExpr(e.args[1]!);
            code.localSet(NAMELOCAL);
            code.localGet(NAMELOCAL);
            code.call(this.proc.killSignalByNameHelper());
            const RESOLVED = this.acquireScratch(F64);
            code.localSet(RESOLVED);
            code.localGet(RESOLVED);
            code.f64Const(-1);
            code.f64Eq();
            this.openIf();
            this.emitSetCellError(
              code,
              "%TypeError",
              "TypeError",
              (c) => {
                this.pushStrLitInto(c, "Unknown signal: ");
                c.localGet(NAMELOCAL);
                c.call(this.concatHelper());
              },
              "ERR_UNKNOWN_SIGNAL",
            );
            this.emitUnwind();
            this.close();
            code.localGet(RESOLVED);
            code.call(this.toInt32Helper());
            code.localSet(SIG);
            this.releaseScratch(F64, RESOLVED);
            this.releaseScratch(this.strRef, NAMELOCAL);
          } else {
            // killNum (B-2, independently re-measured CP1 §0
            // killgate.mjs): the gate is Node's INT32 ROUND-TRIP
            // `sig === (sig|0)`, NOT Number.isInteger (M-17's own
            // target). Inside int32: pass RAW. Outside: NaN (the only
            // FALSY non-int32 number) resolves to SIGTERM(15); every
            // OTHER value throws "Unknown signal: <the tier's own
            // Number->string>". THERE IS NO THIRD ARM (delta-3e E-5,
            // rev-26 F-2): a value reaching this point already failed
            // the int32 round-trip, so it can NEVER be an integer in
            // [1,31] — every such value round-trips through ToInt32 by
            // construction and would already have taken the RAW branch
            // above. A "is it an in-range integer after all" check here
            // is unreachable dead code that encodes a false model (that
            // a non-int32 number could equal a table value); deleted,
            // not built. The only two outcomes past the int32 test are
            // NaN -> SIGTERM and everything else -> the TypeError.
            const RAWSIG = this.acquireScratch(F64);
            this.walkExpr(e.args[1]!);
            code.localSet(RAWSIG);
            const SIGI32 = this.acquireScratch(I32);
            code.localGet(RAWSIG);
            code.call(this.toInt32Helper());
            code.localSet(SIGI32);
            code.localGet(RAWSIG);
            code.localGet(SIGI32);
            code.f64ConvertI32S();
            code.f64Eq();
            this.openIfResult(I32);
            code.localGet(SIGI32);
            code.else_();
            code.localGet(RAWSIG);
            code.localGet(RAWSIG);
            code.f64Ne(); // true iff RAWSIG is NaN (self-inequality)
            this.openIfResult(I32);
            code.i32Const(15); // SIGTERM
            code.else_();
            this.emitSetCellError(
              code,
              "%TypeError",
              "TypeError",
              (c) => {
                this.pushStrLitInto(c, "Unknown signal: ");
                c.localGet(RAWSIG);
                c.call(this.f64ToStrHelper());
                c.call(this.concatHelper());
              },
              "ERR_UNKNOWN_SIGNAL",
            );
            this.emitUnwind();
            code.i32Const(0); // unreachable after unwind; keeps the if typed
            this.close();
            this.close();
            code.localSet(SIG);
            this.releaseScratch(I32, SIGI32);
            this.releaseScratch(F64, RAWSIG);
          }
          const PIDI32 = this.acquireScratch(I32);
          code.localGet(PID);
          code.call(this.toInt32Helper());
          code.localSet(PIDI32);
          code.localGet(PIDI32);
          code.localGet(SIG);
          code.call(this.killFuncOrThrow());
          this.emitKillResultRender(code);
          this.releaseScratch(I32, SIG);
          this.releaseScratch(I32, PIDI32);
          this.releaseScratch(F64, PID);
          return;
        }
        if (e.fn === "process.chdir") {
          // THE FIRST PATH is the cwd BEFORE the call (design §0.5 W5),
          // read DIRECTLY via readHostStr — never through path.ts's
          // cwdSnapshotHelper, which may be stale/absent.
          const BEFORE = this.acquireScratch(this.strRef);
          code.i32Const(HOST_STR_KIND_CWD);
          code.i32Const(0);
          code.call(this.proc.readHostStr());
          code.localSet(BEFORE);
          const DIR = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(DIR);
          code.localGet(DIR);
          code.call(this.stageStrUtf16Helper());
          const LEN = this.acquireScratch(I32);
          code.localSet(LEN);
          code.globalGet(this.cursorGlobal); // ptr — the cursor is 0 by
          // construction at every libCall dispatch (M-17's own invariant)
          code.localGet(LEN);
          code.call(this.chdirFuncOrThrow());
          const STATUS = this.acquireScratch(I32);
          code.localSet(STATUS);
          code.localGet(STATUS);
          code.i32Const(0);
          code.i32Ne();
          this.openIf();
          this.emitChdirErrorRender(code, STATUS, BEFORE, DIR);
          this.close();
          // Success: process.cwd() reads fresh (no cache of its own), but
          // path.ts's memo MUST be invalidated (§0.5's own text) or
          // path.resolve() answers the OLD directory.
          this.path.invalidateCwdSnapshot(code);
          this.releaseScratch(I32, STATUS);
          this.releaseScratch(I32, LEN);
          this.releaseScratch(this.strRef, DIR);
          this.releaseScratch(this.strRef, BEFORE);
          return;
        }
        if (e.fn === "process.umaskRead") {
          // board #142: the 0-ary READ form, now its OWN IrLibFn — always
          // isRead=1, mask ignored. No collision possible: this arm is
          // reached ONLY by an actual 0-ary `process.umask()` call; an
          // explicit `process.umask(-1)` lowers to the SET arm below and
          // reaches its own RangeError, matching Node exactly.
          code.i32Const(1); // isRead
          code.i32Const(0); // mask ignored
          code.call(this.umaskFuncOrThrow());
          code.f64ConvertI32S();
          return;
        }
        if (e.fn === "process.umask") {
          // board #142: the SET form ONLY — the -1 read-sentinel branch
          // is GONE (it lived here through P3; process.umaskRead above is
          // its replacement). A user-written `process.umask(-1)` now
          // reaches Node's own ERR_OUT_OF_RANGE below, on every lane.
          const MASK = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(MASK);
          // Node's own check ORDER (measured): INTEGER FIRST, RANGE
          // SECOND — a non-integer mask throws even when ALSO out of
          // range.
          code.localGet(MASK);
          code.localGet(MASK);
          code.f64Trunc();
          code.f64Eq();
          code.i32Eqz();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "mask" is out of range. It must be an integer. Received ');
              c.localGet(MASK);
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          code.localGet(MASK);
          code.f64Const(0);
          code.f64Ge();
          code.localGet(MASK);
          code.f64Const(4294967295);
          code.f64Le();
          code.i32And();
          code.i32Eqz();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "mask" is out of range. It must be >= 0 && <= 4294967295. Received ');
              c.localGet(MASK);
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          code.i32Const(0); // isRead=0, SET mask
          code.localGet(MASK);
          code.i32TruncF64U();
          code.call(this.umaskFuncOrThrow());
          code.f64ConvertI32S();
          this.releaseScratch(F64, MASK);
          return;
        }
        if (e.fn === "process.setExitCode") {
          // The lowering validated the code (validateInteger); the held
          // value is its ToInt32, the exit status the host truncates.
          const g = this.exitCodeGlobals();
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.globalSet(g.val);
          code.i32Const(1);
          code.globalSet(g.set);
          return;
        }
        if (e.fn === "process.clearExitCode") {
          code.i32Const(0);
          code.globalSet(this.exitCodeGlobals().set);
          return;
        }
        if (e.fn === "process.exitCodeOr0") {
          if (!this.usesExitCode) {
            code.f64Const(0);
            return;
          }
          const g = this.exitCodeGlobals();
          code.globalGet(g.set);
          this.openIfResult(F64);
          code.globalGet(g.val);
          code.f64ConvertI32S();
          code.else_();
          code.f64Const(0);
          this.close();
          return;
        }
        if (e.fn === "process.exiting") {
          // W3: the SAME flag exitDrainHelper sets at its own top on ALL
          // THREE reported exit paths (design §4.3) — zero new host.
          code.globalGet(this.proc.exitingFlagGlobal());
          return;
        }
        if (e.fn === "process.stderrWriteBytes") {
          // W1: stdoutWriteBytes's own MIRROR, FD_STDERR substituted.
          this.walkExpr(e.args[0]!);
          code.call(this.stageBytesHelper());
          code.i32Const(FD_STDERR);
          code.call(this.ensureHelpers().flush);
          code.i32Const(1); // Node's constant backpressure answer
          return;
        }
        if (e.fn === "process.offRejectionHandled") {
          // W2: offUnhandledRejectionRemove's own MIRROR (process.ts),
          // scoped to the rejectionHandled list.
          this.walkExpr(e.args[0]!);
          code.call(this.proc.offRejectionHandledRemove());
          return;
        }
        if (e.fn === "process.onWarning") {
          this.walkExpr(e.args[0]!);
          code.call(this.proc.onWarningAppend());
          return;
        }
        if (e.fn === "process.offWarning") {
          this.walkExpr(e.args[0]!);
          code.call(this.proc.offWarningRemove());
          return;
        }
        if (e.fn === "process.emitWarning") {
          this.emitProcessEmitWarning(code, e.args[0]!);
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallProcess: (typeof libCallProcessPart)["walkLibCallProcess"];
  }
}
