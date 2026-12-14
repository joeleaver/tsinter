/* Assembler part: the host imports a reached surface declared at
 * construction, each read through an accessor that throws a
 * descriptive error when the constructor's prescan did not declare it.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processHostFuncsPart = {
  /** `this.nowFunc`, or a descriptive throw — the constructor's own
   * prescan (`timerSurfaceReachable(mod) || perfNowReachable(mod)`) and
   * the walk disagreeing can only mean the scan stopped seeing an IR
   * shape it must see (the timers builder's own `now` closure has the
   * identical check, for the identical reason). */
  nowFuncOrThrow(): number {
    if (this.nowFunc === null) {
      throw new Error("emitter bug: perf.now/a timer was reached but tsinter.now was never imported");
    }
    return this.nowFunc;
  },

  /** `this.wallClockFunc`, or a descriptive throw — the constructor's own
   * `dateNowReachable` prescan and the walk disagreeing can only mean the
   * scan stopped seeing an IR shape it must see. */
  wallClockFuncOrThrow(): number {
    if (this.wallClockFunc === null) {
      throw new Error("emitter bug: date.now was reached but tsinter.wallClock was never imported");
    }
    return this.wallClockFunc;
  },

  /** `this.hostStrFunc`, or a descriptive throw (wallClockFuncOrThrow's
   * exact shape, INC-26 P1). */
  hostStrFuncOrThrow(): number {
    if (this.hostStrFunc === null) {
      throw new Error("emitter bug: a host-fact key was reached but tsinter.hostStr was never imported");
    }
    return this.hostStrFunc;
  },

  /** `this.hostNumFunc`, or a descriptive throw. */
  hostNumFuncOrThrow(): number {
    if (this.hostNumFunc === null) {
      throw new Error("emitter bug: a host-fact key was reached but tsinter.hostNum was never imported");
    }
    return this.hostNumFunc;
  },

  /** `this.exitFunc`, or a descriptive throw. */
  exitFuncOrThrow(): number {
    if (this.exitFunc === null) {
      throw new Error("emitter bug: process.exit was reached but tsinter.exit was never imported");
    }
    return this.exitFunc;
  },

  /** `this.killFunc`, or a descriptive throw. */
  killFuncOrThrow(): number {
    if (this.killFunc === null) {
      throw new Error("emitter bug: process.kill/killNum was reached but tsinter.kill was never imported");
    }
    return this.killFunc;
  },

  /** `this.chdirFunc`, or a descriptive throw. */
  chdirFuncOrThrow(): number {
    if (this.chdirFunc === null) {
      throw new Error("emitter bug: process.chdir was reached but tsinter.chdir was never imported");
    }
    return this.chdirFunc;
  },

  /** `this.umaskFunc`, or a descriptive throw. */
  umaskFuncOrThrow(): number {
    if (this.umaskFunc === null) {
      throw new Error("emitter bug: process.umask was reached but tsinter.umask was never imported");
    }
    return this.umaskFunc;
  },

  /** `this.fsCallFunc`, or a descriptive throw naming the OP — unlike
   * kill/chdir/umask's single-key message, `fsCall` is reached by any of 13
   * keys, so "fsCall was reached" alone would not say which one; the
   * caller passes the op number it was about to dispatch. */
  fsCallFuncOrThrow(op: number): number {
    if (this.fsCallFunc === null) {
      throw new Error(`emitter bug: an fs key (op ${op}) was reached but tsinter.fsCall was never imported`);
    }
    return this.fsCallFunc;
  },

  /** `this.cpCallFunc`, or a descriptive throw (fsCallFuncOrThrow's
   * shape). */
  cpCallFuncOrThrow(): number {
    if (this.cpCallFunc === null) {
      throw new Error("emitter bug: a child_process key was reached but tsinter.cpCall was never imported");
    }
    return this.cpCallFunc;
  },

  /** `this.evPollFunc`, or a descriptive throw (cpCallFuncOrThrow's
   * shape). */
  evPollFuncOrThrow(): number {
    if (this.evPollFunc === null) {
      throw new Error("emitter bug: a child's event was polled but tsinter.evPoll was never imported");
    }
    return this.evPollFunc;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    nowFuncOrThrow: (typeof processHostFuncsPart)["nowFuncOrThrow"];
    wallClockFuncOrThrow: (typeof processHostFuncsPart)["wallClockFuncOrThrow"];
    hostStrFuncOrThrow: (typeof processHostFuncsPart)["hostStrFuncOrThrow"];
    hostNumFuncOrThrow: (typeof processHostFuncsPart)["hostNumFuncOrThrow"];
    exitFuncOrThrow: (typeof processHostFuncsPart)["exitFuncOrThrow"];
    killFuncOrThrow: (typeof processHostFuncsPart)["killFuncOrThrow"];
    chdirFuncOrThrow: (typeof processHostFuncsPart)["chdirFuncOrThrow"];
    umaskFuncOrThrow: (typeof processHostFuncsPart)["umaskFuncOrThrow"];
    fsCallFuncOrThrow: (typeof processHostFuncsPart)["fsCallFuncOrThrow"];
    cpCallFuncOrThrow: (typeof processHostFuncsPart)["cpCallFuncOrThrow"];
    evPollFuncOrThrow: (typeof processHostFuncsPart)["evPollFuncOrThrow"];
  }
}
