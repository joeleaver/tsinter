/* NetBuilder part: the field shorthands (the module's globals, $sock
 * and $srv field reads and writes, the Readable / Writable state
 * bits) and the small pieces shared over them: the exception return,
 * the writable / readable / destroyed getters and the destroyed error.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { EV_FIRST_CAPACITY } from "./abi.js";
import { kEndEmitted, kDestroyed, kErrored, kErrorEmitted, wEnding, wEnded } from "./bits.js";
import { S_RS, S_WS } from "./layout.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbFieldsPart = {
  g(): NonNullable<NetBuilder["globalsField"]> {
    if (this.globalsField === null) {
      const i32 = (v: number): number =>
        this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(v);
        });
      const tableT = this.tableT;
      this.globalsField = {
        table: this.mb.addGlobal(this.ref(tableT), true, (w) => {
          w.u8(0xd0);
          w.sleb(tableT);
        }),
        cap: i32(EV_FIRST_CAPACITY),
        closing: this.mb.addGlobal(this.ref(tableT), true, (w) => {
          w.u8(0xd0);
          w.sleb(tableT);
        }),
        closingN: i32(0),
        closingSrv: i32(0),
        pend: this.mb.addGlobal(this.ref(tableT), true, (w) => {
          w.u8(0xd0);
          w.sleb(tableT);
        }),
        pendN: i32(0),
        resolving: i32(0),
        autosel: this.mb.addGlobal(F64, true, (w) => {
          w.u8(0x44);
          w.f64(250);
        }),
        emitArg: i32(0),
        lastErr: this.mb.addGlobal(this.errRef, true, (w) => {
          w.u8(0xd0);
          w.sleb(this.deps.errType());
        }),
        stage: i32(0),
      };
    }
    return this.globalsField;
  },

  /** The f64 global behind get/setDefaultAutoSelectFamilyAttemptTimeout
   * (Node's autoSelectFamilyAttemptTimeoutDefault, 250). */
  autoselGlobal(): number {
    return this.g().autosel;
  },

  /** The i32 global a dyn 'close' listener reads its hadError from. */
  emitArgGlobal(): number {
    return this.g().emitArg;
  },

  /* ── field shorthands ──────────────────────────────────────────────── */

  sget(c: Code, s: number, field: number): void {
    c.localGet(s);
    c.structGet(this.sockType(), field);
  },

  sset(c: Code, s: number, field: number, push: () => void): void {
    c.localGet(s);
    push();
    c.structSet(this.sockType(), field);
  },

  vget(c: Code, v: number, field: number): void {
    c.localGet(v);
    c.structGet(this.srvType(), field);
  },

  vset(c: Code, v: number, field: number, push: () => void): void {
    c.localGet(v);
    push();
    c.structSet(this.srvType(), field);
  },

  /** push (sock.field & mask) != 0 */
  sbits(c: Code, s: number, field: number, mask: number): void {
    this.sget(c, s, field);
    c.i32Const(mask);
    c.i32And();
    c.i32Const(0);
    c.i32Ne();
  },

  /** push (sock.field & mask) == want */
  sbitsEq(c: Code, s: number, field: number, mask: number, want: number): void {
    this.sget(c, s, field);
    c.i32Const(mask);
    c.i32And();
    c.i32Const(want);
    c.i32Eq();
  },

  sbitSet(c: Code, s: number, field: number, mask: number): void {
    this.sset(c, s, field, () => {
      this.sget(c, s, field);
      c.i32Const(mask);
      c.i32Or();
    });
  },

  sbitClr(c: Code, s: number, field: number, mask: number): void {
    this.sset(c, s, field, () => {
      this.sget(c, s, field);
      c.i32Const(~mask);
      c.i32And();
    });
  },

  /** Set both sides' copy of a shared bit (destroy.js sets r and w). */
  sbitSetBoth(c: Code, s: number, mask: number): void {
    this.sbitSet(c, s, S_RS, mask);
    this.sbitSet(c, s, S_WS, mask);
  },

  /** push (r.destroyed || w.destroyed) */
  destroyedEither(c: Code, s: number): void {
    this.sbits(c, s, S_RS, kDestroyed);
    this.sbits(c, s, S_WS, kDestroyed);
    c.i32Or();
  },

  /* ── shared small pieces ───────────────────────────────────────────── */

  /** After a call that may run a listener: an exception pending means the
   * program is dying (every emission here runs from an event, a tick or
   * the closing phase) — stop, exactly where Node's stack unwinds. */
  excReturn(c: Code, push?: () => void): void {
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    if (push !== undefined) push();
    c.return_();
    c.end();
  },

  /** Readable.writable's getter (Writable's): not destroyed, not errored,
   * not ending, not ended. */
  writableHelper(): number {
    return this.fn("writable", [this.sockRef()], [I32], (f) => {
      const c = f.c;
      this.sbits(f.c, 0, S_WS, kDestroyed | kErrored | wEnding | wEnded);
      c.i32Eqz();
    });
  },

  /** Readable.readable's getter: not destroyed, no error emitted, no end
   * emitted. */
  readableHelper(): number {
    return this.fn("readable", [this.sockRef()], [I32], (f) => {
      const c = f.c;
      this.sbits(c, 0, S_RS, kDestroyed | kErrorEmitted | kEndEmitted);
      c.i32Eqz();
    });
  },

  /** Duplex.destroyed: both sides destroyed. */
  destroyedHelper(): number {
    return this.fn("destroyed", [this.sockRef()], [I32], (f) => {
      const c = f.c;
      this.sbits(c, 0, S_RS, kDestroyed);
      this.sbits(c, 0, S_WS, kDestroyed);
      c.i32And();
    });
  },

  /** writable public getter (the same as Writable.prototype.writable). */
  writableGetterHelper(): number {
    return this.writableHelper();
  },

  destroyedErr(c: Code, name: string): void {
    this.nodeErr(c, `Cannot call ${name} after a stream was destroyed`, "ERR_STREAM_DESTROYED");
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    g: (typeof netbFieldsPart)["g"];
    autoselGlobal: (typeof netbFieldsPart)["autoselGlobal"];
    emitArgGlobal: (typeof netbFieldsPart)["emitArgGlobal"];
    sget: (typeof netbFieldsPart)["sget"];
    sset: (typeof netbFieldsPart)["sset"];
    vget: (typeof netbFieldsPart)["vget"];
    vset: (typeof netbFieldsPart)["vset"];
    sbits: (typeof netbFieldsPart)["sbits"];
    sbitsEq: (typeof netbFieldsPart)["sbitsEq"];
    sbitSet: (typeof netbFieldsPart)["sbitSet"];
    sbitClr: (typeof netbFieldsPart)["sbitClr"];
    sbitSetBoth: (typeof netbFieldsPart)["sbitSetBoth"];
    destroyedEither: (typeof netbFieldsPart)["destroyedEither"];
    excReturn: (typeof netbFieldsPart)["excReturn"];
    writableHelper: (typeof netbFieldsPart)["writableHelper"];
    readableHelper: (typeof netbFieldsPart)["readableHelper"];
    destroyedHelper: (typeof netbFieldsPart)["destroyedHelper"];
    writableGetterHelper: (typeof netbFieldsPart)["writableGetterHelper"];
    destroyedErr: (typeof netbFieldsPart)["destroyedErr"];
  }
}
