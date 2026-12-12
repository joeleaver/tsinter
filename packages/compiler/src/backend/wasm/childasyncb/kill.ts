/* ChildAsyncBuilder part: kill (by signal name or number) and unref.
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { OP_KILL, OP_UNREF } from "./abi.js";
import { CH_HANDLE, CH_KILLED, CH_REFFED, CH_CONSUMED } from "./layout.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpaKillPart = {
  /* ── kill ──────────────────────────────────────────────────────────── */

  /** Throw Node's ERR_UNKNOWN_SIGNAL TypeError, "Unknown signal: " + the
   * string `pushArg` pushes. */
  emitUnknownSignal(c: Code, pushArg: (c: Code) => void): void {
    this.deps.throwCoded(
      c,
      "%TypeError",
      "TypeError",
      (c2) => {
        this.deps.pushStrLit(c2, "Unknown signal: ");
        pushArg(c2);
        c2.call(this.deps.concat());
      },
      (c2) => this.deps.pushStrLit(c2, "ERR_UNKNOWN_SIGNAL"),
    );
  },

  /** `%w.cpa.killSend(child, signum) -> i32` — Node's kill after the
   * signal is validated: no host child (a failed spawn) or an exit already
   * delivered answers false without asking the host; otherwise KILL:
   * sent -> killed, true; ESRCH (already reaped) -> false; EINVAL or
   * ENOSYS -> throws "kill <CODE>"; any other errno -> 'error'
   * "kill <CODE>" emitted at once, false. */
  killSendHelper(): number {
    return this.cached("killSend", [this.childRef(), I32], [I32], (idx) => {
      const c = new Code();
      const CH = 0;
      const SIG = 1;
      const R = 2;
      const CODE = 3;
      const childT = this.childType();
      c.localGet(CH);
      c.structGet(childT, CH_HANDLE);
      c.i32Const(1);
      c.i32LtS();
      c.localGet(CH);
      c.structGet(childT, CH_CONSUMED);
      c.i32Or();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(OP_KILL);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(CH);
      c.structGet(childT, CH_HANDLE);
      c.localGet(SIG);
      c.call(this.deps.cpCallFunc());
      c.localTee(R);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CH);
      c.i32Const(1);
      c.structSet(childT, CH_KILLED);
      c.i32Const(1);
      c.return_();
      c.end();
      // A KILL answer is 0 or a negative errno in -4095..-1.
      c.localGet(R);
      c.i32Const(-4095);
      c.i32LtS();
      c.localGet(R);
      c.i32Const(0);
      c.i32GtS();
      c.i32Or();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(R);
      this.deps.osErrnoNum(c, "ESRCH");
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(R);
      c.i32Const(256);
      c.i32Sub();
      c.call(this.deps.codeName());
      c.localSet(CODE);
      c.localGet(R);
      this.deps.osErrnoNum(c, "EINVAL");
      c.i32Eq();
      c.localGet(R);
      this.deps.osErrnoNum(c, "ENOSYS");
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.throwCoded(
        c,
        "%Error",
        "Error",
        (c2) => {
          this.deps.pushStrLit(c2, "kill ");
          c2.localGet(CODE);
          c2.call(this.deps.concat());
        },
        (c2) => c2.localGet(CODE),
      );
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(CH);
      this.deps.pushStrLit(c, "kill ");
      c.localGet(CODE);
      c.call(this.errorEventHelper());
      c.i32Const(0);
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  },

  /** `%w.cpa.kill(child, name) -> i32` — child.kill with a signal NAME:
   * Node's convertToValidSignal upper-cases it (the tier's full
   * toUpperCase) and looks it up; an unknown name (the empty one too)
   * throws "Unknown signal: <name as given>" even for a child that is
   * gone. */
  killHelper(): number {
    return this.cached("kill", [this.childRef(), this.deps.strRef()], [I32], (idx) => {
      const c = new Code();
      const CH = 0;
      const NAME = 1;
      const SIG = 2;
      c.i32Const(-1);
      c.localSet(SIG);
      c.localGet(NAME);
      c.arrayLen();
      c.ifVoid();
      c.localGet(NAME);
      c.call(this.deps.toUpperCase());
      c.call(this.deps.killSignalByName());
      c.i32TruncF64S();
      c.localSet(SIG);
      c.end();
      c.localGet(SIG);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.emitUnknownSignal(c, (c2) => c2.localGet(NAME));
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(CH);
      c.localGet(SIG);
      c.call(this.killSendHelper());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.cpa.killNum(child, n) -> i32` — child.kill with a NUMBER: 0 is
   * sent as is (the existence probe); otherwise only an integer naming a
   * Linux signal Node knows (1..31) passes, and anything else throws
   * "Unknown signal: <n>" (Node's convertToValidSignal over its
   * number-to-name table). */
  killNumHelper(): number {
    return this.cached("killNum", [this.childRef(), F64], [I32], (idx) => {
      const c = new Code();
      const CH = 0;
      const N = 1;
      const OKAY = 2;
      c.localGet(N);
      c.f64Const(0);
      c.f64Eq();
      c.localGet(N);
      c.f64Trunc();
      c.localGet(N);
      c.f64Eq();
      c.localGet(N);
      c.f64Const(1);
      c.f64Ge();
      c.i32And();
      c.localGet(N);
      c.f64Const(31);
      c.f64Le();
      c.i32And();
      c.i32Or();
      c.localSet(OKAY);
      c.localGet(OKAY);
      c.i32Eqz();
      c.ifVoid();
      this.emitUnknownSignal(c, (c2) => {
        c2.localGet(N);
        c2.call(this.deps.f64ToStr());
      });
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(CH);
      c.localGet(N);
      c.i32TruncF64S();
      c.call(this.killSendHelper());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /* ── unref ─────────────────────────────────────────────────────────── */

  /** `%w.cpa.unref(child)` — a live, ref'd child stops holding the loop
   * (and the host is told); anything else is a no-op, as in Node. */
  unrefHelper(): number {
    return this.cached("unref", [this.childRef()], [], (idx) => {
      const c = new Code();
      const CH = 0;
      const childT = this.childType();
      const g = this.g();
      c.localGet(CH);
      c.structGet(childT, CH_REFFED);
      c.localGet(CH);
      c.structGet(childT, CH_CONSUMED);
      c.i32Eqz();
      c.i32And();
      c.localGet(CH);
      c.structGet(childT, CH_HANDLE);
      c.i32Const(1);
      c.i32GeS();
      c.i32And();
      c.ifVoid();
      c.localGet(CH);
      c.i32Const(0);
      c.structSet(childT, CH_REFFED);
      c.globalGet(g.refLive);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(g.refLive);
      c.i32Const(OP_UNREF);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(CH);
      c.structGet(childT, CH_HANDLE);
      c.i32Const(0);
      c.call(this.deps.cpCallFunc());
      c.ifVoid();
      this.trap(c);
      c.end();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    emitUnknownSignal: (typeof cpaKillPart)["emitUnknownSignal"];
    killSendHelper: (typeof cpaKillPart)["killSendHelper"];
    killHelper: (typeof cpaKillPart)["killHelper"];
    killNumHelper: (typeof cpaKillPart)["killNumHelper"];
    unrefHelper: (typeof cpaKillPart)["unrefHelper"];
  }
}
