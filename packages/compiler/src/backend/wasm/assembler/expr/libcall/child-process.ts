/* Assembler part: walkExprValue's libCall arms for child_process:
 * spawnSync and execSync with their results, StringDecoder, and spawned
 * children's streams, events and state.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING } from "../../../../../ir/nodes.js";
import { CP_CODES } from "../../../childprocb/abi.js";
import { SR_ERR_CODE, SR_HAS_STATUS, SR_SIGNAL, SR_STATUS, SR_STDERR, SR_STDOUT } from "../../../childprocb/layout.js";
import { errnoIndex } from "../../../os-names.js";
import { CH_CODE, CH_ERR, CH_HAS_PID, CH_KILLED, CH_OUT, CH_PID, CH_SIGNAL, CH_STATE } from "../../../childasyncb/layout.js";
import { Code } from "../../../code.js";
import { I32 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallChildProcessPart = {
  /** walkExprValue's libCall arms for child_process: spawnSync and
   * execSync with their results, StringDecoder, and spawned children's
   * streams, events and state: a run of its if-chain (unit E10b cut it
   * into ordered segments). Returns false when none of them matched, and
   * walkExprValue tries the next segment. */
  walkLibCallChildProcess(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        // ── INC-26 pass P5 — the fs tail + the fsp twins + the os tail +
        // the stats surface (brief-p5-v3.md a8dc6daa/303; CP1 delta
        // 29286fa4 + cp1b f7f2f8d1; design-host-v7.txt cccf7d6e §2.6/
        // §3.3-§3.6/§6.2-§6.6/§9 P5). 908 -> 920.
        // ── INC-28 U1 — child_process's synchronous surface (childproc.ts,
        // abi.ts cpCall). Every cp.* arm can throw (Node's own argument
        // validation), so each is followed by the pending check.
        if (e.fn === "cp.spawnSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.f64Const(0);
          this.pushStrLitInto(code, "");
          code.i32Const(0);
          code.i32Const(0);
          code.i32Const(0);
          code.call(this.cp.spawnSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.spawnSyncOpts") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          for (const k of [4, 5, 6]) {
            this.walkExpr(e.args[k]!);
            code.i32TruncF64S();
          }
          code.call(this.cp.spawnSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.spawnSyncStdioStr") {
          for (const k of [0, 1, 2, 3, 4]) this.walkExpr(e.args[k]!);
          code.call(this.cp.spawnSyncStdioStrHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.execSync") {
          // (cmd, argv, shell, input, hasInput, cwd, hasEnv, envPairs,
          // timeout, stdoutMode, stderrMode) — validate.ts's row.
          for (const k of [0, 1, 2, 3, 4, 5, 6, 7, 8]) this.walkExpr(e.args[k]!);
          this.walkExpr(e.args[9]!);
          code.i32TruncF64S();
          this.walkExpr(e.args[10]!);
          code.i32TruncF64S();
          code.call(this.cp.execSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.execCapture") {
          // (cmd, argv, cwd, hasEnv, envPairs, timeout).
          for (const k of [0, 1, 2, 3, 4, 5]) this.walkExpr(e.args[k]!);
          code.call(this.cp.execCaptureHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.execFileRun") {
          // (cmd, argv, cwd, hasEnv, envPairs, timeout, killName, killNum,
          // raw) — lowering/child-options/exec-file-async.ts builds the rejection.
          for (const k of [0, 1, 2, 3, 4, 5, 6, 7, 8]) this.walkExpr(e.args[k]!);
          code.call(this.cp.execFileRunHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "spawnRes.errName") {
          this.walkExpr(e.args[0]!);
          code.call(this.cp.errNameHelper());
          return;
        }
        if (e.fn === "spawnRes.errno") {
          // Node's (negative, libuv) errno for the result's code: a
          // CP_CODES index names it (the host OS's number, S118); a code
          // outside the table carries -(256 + n) for host errno -n.
          const R = this.acquireScratch(I32);
          const N = this.acquireScratch(I32);
          this.walkExpr(e.args[0]!);
          code.structGet(this.cp.spawnResType(), SR_ERR_CODE);
          code.localSet(R);
          code.i32Const(0);
          code.localSet(N);
          code.localGet(R);
          code.i32Const(0);
          code.i32LtS();
          code.ifVoid();
          code.localGet(R);
          code.i32Const(256);
          code.i32Add();
          code.localSet(N);
          code.end();
          CP_CODES.forEach((name, i) => {
            code.localGet(R);
            code.i32Const(i + 1);
            code.i32Eq();
            code.ifVoid();
            code.i32Const(errnoIndex(name));
            code.call(this.os.errnoNumHelper());
            code.localSet(N);
            code.end();
          });
          code.localGet(N);
          code.f64ConvertI32S();
          this.releaseScratch(I32, N);
          this.releaseScratch(I32, R);
          return;
        }
        if (e.fn === "spawnRes.stdout" || e.fn === "spawnRes.stderr") {
          this.walkExpr(e.args[0]!);
          code.structGet(this.cp.spawnResType(), e.fn === "spawnRes.stdout" ? SR_STDOUT : SR_STDERR);
          return;
        }
        if (e.fn === "spawnRes.status" || e.fn === "spawnRes.signal" || e.fn === "spawnRes.error") {
          // The result is the call site's interned union (validate.ts):
          // `number | null`, `string | null` (the signal's name) or
          // `Error | undefined` (a FRESH error per read, S085) — built
          // here, process.envGet's union-wrap shape.
          if (e.type.kind !== "union") {
            this.refuse(`libCall:${e.fn}:unexpected-result-shape`, e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const emptyKind = e.fn === "spawnRes.error" ? "undefinedT" : "nullT";
          const valueKind = e.fn === "spawnRes.status" ? "f64" : e.fn === "spawnRes.signal" ? "string" : "object";
          const emptyTag = def.arms.findIndex((a) => a.kind === emptyKind);
          const valueTag = def.arms.findIndex((a) => a.kind === valueKind);
          if (emptyTag < 0 || valueTag < 0 || def.arms.length !== 2) {
            this.refuse(`libCall:${e.fn}:unexpected-union-shape`, e.loc);
            code.unreachable();
            return;
          }
          const armSt = this.unionArmStruct(unionId, valueTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (armSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          const resT = this.cp.spawnResType();
          const R = this.acquireScratch(this.cp.spawnResRef());
          this.walkExpr(e.args[0]!);
          code.localSet(R);
          code.localGet(R);
          code.structGet(resT, e.fn === "spawnRes.status" ? SR_HAS_STATUS : e.fn === "spawnRes.signal" ? SR_SIGNAL : SR_ERR_CODE);
          code.i32Eqz();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.unitGlobal(def.arms, emptyTag));
          code.else_();
          code.i32Const(valueTag);
          code.localGet(R);
          if (e.fn === "spawnRes.status") {
            code.structGet(resT, SR_STATUS);
          } else if (e.fn === "spawnRes.signal") {
            code.structGet(resT, SR_SIGNAL);
            code.call(this.cp.signalNameHelper());
          } else {
            code.call(this.cp.errorHelper());
          }
          code.structNew(armSt);
          this.close();
          this.releaseScratch(this.cp.spawnResRef(), R);
          return;
        }
        // ── INC-28 U3 — node:string_decoder's pure steps (strdec.ts): the
        // front end's interned %strdec helpers thread the packed state.
        if (e.fn === "strdec.write" || e.fn === "strdec.next") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(e.fn === "strdec.write" ? this.strdec.writeHelper() : this.strdec.nextHelper());
          return;
        }
        if (e.fn === "strdec.end") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.strdec.endHelper());
          return;
        }
        // ── INC-28 U2 — spawn's asynchronous surface (childasync.ts; abi.ts
        // cpCall ops 5-8, evPoll). spawn validates and can throw (Node's
        // own argument checks, and the spawn failures Node throws at once),
        // so it is followed by the pending check.
        if (e.fn === "cp.spawnOptsRt") {
          // cp.spawnOpts over RUN-TIME modes, each 0 (ignore), 1 (inherit)
          // or 2 (fd): the front end's option-value reader
          // (lowering/child-options/spawn.ts) fences "pipe", so none of the
          // static pipe checks below apply.
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          for (const k of [2, 3, 4, 5, 6]) {
            this.walkExpr(e.args[k]!);
            code.call(this.toInt32Helper());
          }
          for (const k of [7, 8, 9, 10]) this.walkExpr(e.args[k]!);
          code.call(this.cpa.spawnHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.spawn" || e.fn === "cp.spawnOpts") {
          const opts = e.fn === "cp.spawnOpts";
          const modes = opts ? [e.args[2]!, e.args[3]!, e.args[4]!] : [];
          for (const m of modes) {
            if (m.kind !== "numLit") {
              this.refuse("libCall:cp.spawnOpts:mode-shape", e.loc);
              code.unreachable();
              return;
            }
          }
          const mv = modes.map((m) => (m.kind === "numLit" ? m.value : -1));
          // Inherited and fd outputs are routed by the host (abi.ts: SPAWN's
          // modes, evPoll's kinds 2 and 3); INC-28 U3: a piped output slot
          // is child.stdout / child.stderr's stream (evPoll's kinds 4 and 5).
          // The front end fences a piped stdin.
          if (mv[0] === 3 || (mv.includes(3) && !this.pipeModule)) {
            this.refuse("libCall:cp.spawnOpts:pipe", e.loc);
            code.unreachable();
            return;
          }
          // A piped output beside an inherited or fd output: the host would
          // have to hold the exit for the captured stream, which reorders it
          // against the piped stream's events (Node emits 'exit' when the
          // child is reaped) — refused by name; no corpus program needs it.
          if ((mv[1] === 3 && mv[2] !== 3 && mv[2] !== 0) || (mv[2] === 3 && mv[1] !== 3 && mv[1] !== 0)) {
            this.refuse("libCall:cp.spawnOpts:pipeMixed", e.loc);
            code.unreachable();
            return;
          }
          const vecT = this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, e.loc);
          if (vecT === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          if (opts) {
            for (const v of mv) code.i32Const(v);
            this.walkExpr(e.args[5]!);
            code.call(this.toInt32Helper());
            this.walkExpr(e.args[6]!);
            code.call(this.toInt32Helper());
            this.walkExpr(e.args[7]!);
            this.walkExpr(e.args[8]!);
            this.walkExpr(e.args[9]!);
            this.walkExpr(e.args[10]!);
          } else {
            for (let k = 0; k < 7; k++) code.i32Const(0);
            code.refNull(vecT.struct);
            this.pushStrLitInto(code, "");
          }
          code.call(this.cpa.spawnHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "child.onExit") {
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func") {
            this.refuse("libCall:child.onExit:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          if (cbType.rest === true) {
            this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", e.loc);
            code.unreachable();
            return;
          }
          const adapter = this.exitAdapterFor(cbType, e.loc);
          if (adapter === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(e.args[1]!);
          code.structNew(adapter.env);
          code.call(this.cpa.addExitHelper());
          return;
        }
        if (e.fn === "child.unref") {
          // INC-28 U3: Node unrefs only the process handle — a piped stream
          // keeps the loop alive while it reads and stops holding it when it
          // pauses, which this tier does not model; a module that pipes a
          // child's output refuses unref by name.
          if (this.pipeModule) {
            this.refuse("libCall:child.unref:pipe", e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(this.cpa.unrefHelper());
          return;
        }
        // ── INC-28 U3 — child output streams (childasync.ts). child.stdout /
        // child.stderr build the call site's `Readable | null` union: the
        // stream for a piped slot, null otherwise (Node's own answer for
        // "ignore", "inherit" and fd slots).
        if (e.fn === "child.stdout" || e.fn === "child.stderr") {
          if (e.type.kind !== "union") {
            this.refuse(`libCall:${e.fn}:unexpected-result-shape`, e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const emptyTag = def.arms.findIndex((a) => a.kind === "nullT");
          const valueTag = def.arms.findIndex((a) => a.kind === "childStream");
          if (emptyTag < 0 || valueTag < 0 || def.arms.length !== 2) {
            this.refuse(`libCall:${e.fn}:unexpected-union-shape`, e.loc);
            code.unreachable();
            return;
          }
          const armSt = this.unionArmStruct(unionId, valueTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (armSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          const ST = this.acquireScratch(this.cpa.streamRef());
          this.walkExpr(e.args[0]!);
          code.structGet(this.cpa.childType(), e.fn === "child.stdout" ? CH_OUT : CH_ERR);
          code.localTee(ST);
          code.refIsNull();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.unitGlobal(def.arms, emptyTag));
          code.else_();
          code.i32Const(valueTag);
          code.localGet(ST);
          code.structNew(armSt);
          this.close();
          this.releaseScratch(this.cpa.streamRef(), ST);
          return;
        }
        if (e.fn === "stream.onData" || e.fn === "stream.onEnd") {
          const data = e.fn === "stream.onData";
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func") {
            this.refuse(`libCall:${e.fn}:unexpected-callback-shape`, e.loc);
            code.unreachable();
            return;
          }
          if (cbType.rest === true) {
            this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", e.loc);
            code.unreachable();
            return;
          }
          const adapter = this.streamAdapterFor(cbType, data, e.loc);
          if (adapter === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(e.args[1]!);
          code.structNew(adapter.env);
          this.walkExpr(e.args[2]!);
          code.call(data ? this.cpa.onDataHelper() : this.cpa.onEndHelper());
          return;
        }
        if (e.fn === "child.onError") {
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func") {
            this.refuse("libCall:child.onError:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          if (cbType.rest === true) {
            this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", e.loc);
            code.unreachable();
            return;
          }
          const adapter = this.errorAdapterFor(cbType, e.loc);
          if (adapter === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(e.args[1]!);
          code.structNew(adapter.env);
          code.call(this.cpa.addErrorHelper());
          return;
        }
        // kill validates its signal (Node's ERR_UNKNOWN_SIGNAL) and can
        // throw "kill EINVAL" or emit 'error' at once, so it is followed by
        // the pending check.
        if (e.fn === "child.kill" || e.fn === "child.killNum") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(e.fn === "child.kill" ? this.cpa.killHelper() : this.cpa.killNumHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "child.killed") {
          this.walkExpr(e.args[0]!);
          code.structGet(this.cpa.childType(), CH_KILLED);
          return;
        }
        if (e.fn === "child.signalCode") {
          // `Signals | null`: the terminating signal's name once a signal
          // death was delivered (state 2), null otherwise: Node's
          // signalCode, set in the same exit handling that fires 'exit'.
          if (e.type.kind !== "union") {
            this.refuse("libCall:child.signalCode:unexpected-result-shape", e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
          const valueTag = def.arms.findIndex((a) => a.kind === "string");
          if (nullTag < 0 || valueTag < 0 || def.arms.length !== 2) {
            this.refuse("libCall:child.signalCode:unexpected-union-shape", e.loc);
            code.unreachable();
            return;
          }
          const armSt = this.unionArmStruct(unionId, valueTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (armSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          const childT = this.cpa.childType();
          const CH = this.acquireScratch(this.cpa.childRef());
          this.walkExpr(e.args[0]!);
          code.localSet(CH);
          code.localGet(CH);
          code.structGet(childT, CH_STATE);
          code.i32Const(2);
          code.i32Eq();
          this.openIfResult(unionVal);
          code.i32Const(valueTag);
          code.localGet(CH);
          code.structGet(childT, CH_SIGNAL);
          code.call(this.cp.signalNameHelper());
          code.structNew(armSt);
          code.else_();
          code.globalGet(this.unions.unitGlobal(def.arms, nullTag));
          this.close();
          this.releaseScratch(this.cpa.childRef(), CH);
          return;
        }
        if (e.fn === "child.pid" || e.fn === "child.exitCode") {
          // The call site's interned union (validate.ts): `number |
          // undefined` for pid, `number | null` for exitCode — built here,
          // spawnRes.status's shape. exitCode is the code once an exit was
          // delivered (state 1), the negative errno once a failed spawn's
          // 'error' fired (state 3), null otherwise (running, or a signal).
          if (e.type.kind !== "union") {
            this.refuse(`libCall:${e.fn}:unexpected-result-shape`, e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const emptyTag = def.arms.findIndex((a) => a.kind === (e.fn === "child.pid" ? "undefinedT" : "nullT"));
          const valueTag = def.arms.findIndex((a) => a.kind === "f64");
          if (emptyTag < 0 || valueTag < 0 || def.arms.length !== 2) {
            this.refuse(`libCall:${e.fn}:unexpected-union-shape`, e.loc);
            code.unreachable();
            return;
          }
          const armSt = this.unionArmStruct(unionId, valueTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (armSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          const childT = this.cpa.childType();
          const CH = this.acquireScratch(this.cpa.childRef());
          this.walkExpr(e.args[0]!);
          code.localSet(CH);
          if (e.fn === "child.pid") {
            code.localGet(CH);
            code.structGet(childT, CH_HAS_PID);
          } else {
            code.localGet(CH);
            code.structGet(childT, CH_STATE);
            code.i32Const(1);
            code.i32Eq();
            code.localGet(CH);
            code.structGet(childT, CH_STATE);
            code.i32Const(3);
            code.i32Eq();
            code.i32Or();
          }
          this.openIfResult(unionVal);
          code.i32Const(valueTag);
          code.localGet(CH);
          code.structGet(childT, e.fn === "child.pid" ? CH_PID : CH_CODE);
          code.structNew(armSt);
          code.else_();
          code.globalGet(this.unions.unitGlobal(def.arms, emptyTag));
          this.close();
          this.releaseScratch(this.cpa.childRef(), CH);
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallChildProcess: (typeof libCallChildProcessPart)["walkLibCallChildProcess"];
  }
}
