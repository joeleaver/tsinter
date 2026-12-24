/* PromiseBuilder part: the unhandled-rejection report: the rendered
 * line and its trap (S010), the top-level-await root's own stop, the
 * quiescent ledger walk, and its listener-dispatching twin.
 *
 * Installed on PromiseBuilder.prototype by installPart (promises.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { FD_STDERR } from "../abi.js";
import { I32 } from "../module.js";
import { PROM_STATE, PROM_KIND, PROM_F64, PROM_REF, PROM_OBSERVED, P_NEXT, PROM_PRE } from "./fields.js";
import type { PromiseBuilder } from "../promises.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const promiseReportPart = {
  /** The rejection line itself: `Unhandled promise rejection: <reason>` to
   * fd 2, then the trap that IS this tier's exit 1 (SEMANTICS.md S010).
   * `p` holds the rejected promise and `k` is a scratch i32; both the
   * ledger walk (report) and the module ROOT's own stop-and-trap
   * (rootReport) render through here, so the two lines cannot drift. */
  emitReport(c: Code, p: number, k: number): void {
    // INC-26 P1 drain site 6/6 (design §4.4): INSIDE this function, at the
    // top, before anything renders — covers BOTH callers (the ledger
    // walk's `report()` and the TLA root's `rootReport()`) by construction.
    // Fatal path: code is always 1 (an unhandled rejection is always
    // exit-1, S010).
    this.deps.exitDrainFatal(c);
    const out = this.deps.out();
    const tags = this.deps.tags;
    this.deps.lit(c, "Unhandled promise rejection: ");
    c.call(out.stage);
    c.localGet(p);
    c.structGet(this.promT, PROM_KIND);
    c.localSet(k);
    // The payload's four typed shapes, the C runtime's report exactly;
    // anything else rides the reference (the last arm).
    c.localGet(k);
    c.i32Const(tags.f64);
    c.i32Eq();
    c.ifVoid();
    c.localGet(p);
    c.structGet(this.promT, PROM_F64);
    c.call(this.deps.f64ToStr());
    c.call(out.stage);
    c.else_();
    c.localGet(k);
    c.i32Const(tags.bool);
    c.i32Eq();
    c.ifVoid();
    c.localGet(p);
    c.structGet(this.promT, PROM_F64);
    c.f64Const(0);
    c.f64Ne();
    c.ifVoid();
    this.deps.lit(c, "true");
    c.call(out.stage);
    c.else_();
    this.deps.lit(c, "false");
    c.call(out.stage);
    c.end();
    c.else_();
    c.localGet(k);
    c.i32Const(tags.str);
    c.i32Eq();
    c.ifVoid();
    c.localGet(p);
    c.structGet(this.promT, PROM_REF);
    emitFlatCast(c, this.strType);
    c.call(out.stage);
    c.else_();
    c.localGet(k);
    c.i32Const(tags.obj);
    c.i32Eq();
    c.ifVoid();
    // An OBJ payload is an error only when its interval says so — any
    // class can be rejected with now, and the errT cast would trap on
    // one that is not (scr_error_is, as an interval test). A non-error
    // reason renders as Node's plain object spelling; the report is
    // stderr on a nonzero exit, which S010 already says is not Node's.
    c.localGet(p);
    c.structGet(this.promT, PROM_PRE);
    this.deps.errInterval(c);
    c.ifVoid();
    c.localGet(p);
    c.structGet(this.promT, PROM_REF);
    c.refCast(this.deps.errT());
    c.call(this.deps.errToStr());
    c.call(out.stage);
    c.else_();
    this.deps.lit(c, "[object Object]");
    c.call(out.stage);
    c.end();
    c.else_();
    // A dynamic undefined, null, boolean, number or string (a primitive a
    // thenable rejects with) reads as its String(), as uncaught; any other
    // value "[object]".
    c.localGet(p);
    c.structGet(this.promT, PROM_REF);
    c.call(this.deps.stageUncaughtRef());
    c.end();
    c.end();
    c.end();
    c.end();
    c.i32Const(0x0a);
    c.call(out.putc);
    c.i32Const(FD_STDERR);
    c.call(out.flush);
    // Node exits 1 on an unhandled rejection; the trap is how this
    // artifact says that (SEMANTICS.md S010).
    c.unreachable();
  },

  /** %w.async.rootReport(p) — the TOP-LEVEL-AWAIT root's own stop: a
   * rejected module evaluation promise ends the program at the checkpoint
   * that observed it, before any later timer can run (S010, and
   * scr_loop_run's root break). The root is marked handled the moment it
   * exists, so the ledger walk deliberately skips it and this is the only
   * place it is answered for. Never returns. */
  rootReport(): number {
    return this.cached("rootReport", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.promRef()], []), "%w.async.rootReport");
      const c = new Code();
      const P = 0, K = 1;
      this.emitReport(c, P, K);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.async.report() — the quiescent unhandled-rejection check. Walks
   * the ledger, and on the FIRST rejection nobody observed writes Node's
   * line to stderr and traps (S010: the trap IS the exit-1 channel, and
   * the harness skips the stderr compare on a nonzero exit). Returns
   * normally when every rejection was handled.
   *
   * No stdout flush first, where the C runtime needs one: console output
   * here goes through the host's `write` synchronously per statement, so
   * the staging region is always empty between statements — there is no
   * buffered stdout to lose ahead of the stderr line. */
  report(): number {
    return this.cached("report", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.async.report");
      const led = this.led();
      const c = new Code();
      const P = 0, K = 1;
      c.globalGet(led.head);
      c.localSet(P);
      c.loop();
      c.localGet(P);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(this.promT, PROM_STATE);
      c.i32Const(2);
      c.i32Eq();
      c.localGet(P);
      c.structGet(this.promT, PROM_OBSERVED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      // INC-26 P1 (§3.2): a registered onUnhandledRejection listener
      // takes over from here — the default report/trap is the FALLBACK,
      // not rootReport's own path (design: the module ROOT's rejection is
      // marked observed at birth and never reaches this ledger walk at
      // all, so it is unaffected and stays wired to `emitReport` directly).
      this.deps.dispatchOrReport(c, P, K, () => this.emitReport(c, P, K));
      c.end();
      c.localGet(P);
      c.structGet(this.promT, P_NEXT);
      c.localSet(P);
      c.br(0);
      c.end();
      this.mb.setBody(idx, [this.promRef(), I32], c.bytes());
      return idx;
    });
  },

  /** %w.async.reportInvoked() — board #139 (INC-26 B1, design-139-v2 §B/§C).
   * SAME walk as report(), a SEPARATE cached entry under a SEPARATE name
   * (never touching report()'s own []→[] signature — changing THAT would
   * move the type index for every hasProms module, listener-free or not,
   * §C) — built and called ONLY when emitCheckpointCore's
   * needsListenerLoopTerm is true (unhandledRejectionReachable(mod) ||
   * rejectionHandledReachable(mod), assembler/loop/checkpoint.ts). Returns i32: TRUE when
   * this pass (i) dispatched to a listener (found a qualifying promise —
   * the ONLY other arm is emitReport's S010 trap, which never returns, so
   * finding one implies a real dispatch) OR (ii) the ledger's generation
   * counter moved during the walk (term (ii), redundant with (i) for
   * every row this pass measured — see ledgerGenerationGlobal's own
   * comment). A listener-free module never builds this function at all
   * (the `cached()`-by-name discipline). */
  reportInvoked(): number {
    return this.cached("reportInvoked", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [I32]), "%w.async.reportInvoked");
      const led = this.led();
      const c = new Code();
      const P = 0, K = 1, INVOKED = 2, GEN_BEFORE = 3;
      c.globalGet(this.ledgerGenerationGlobal());
      c.localSet(GEN_BEFORE);
      c.i32Const(0);
      c.localSet(INVOKED);
      c.globalGet(led.head);
      c.localSet(P);
      c.loop();
      c.localGet(P);
      c.refIsNull();
      c.ifVoid();
      c.localGet(INVOKED);
      c.globalGet(this.ledgerGenerationGlobal());
      c.localGet(GEN_BEFORE);
      c.i32Ne();
      c.i32Or();
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(this.promT, PROM_STATE);
      c.i32Const(2);
      c.i32Eq();
      c.localGet(P);
      c.structGet(this.promT, PROM_OBSERVED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      // Term (i): finding a qualifying promise here IS "dispatched" —
      // dispatchOrReport's only other arm traps and never returns (see
      // report()'s own comment above, unchanged reasoning).
      c.i32Const(1);
      c.localSet(INVOKED);
      this.deps.dispatchOrReport(c, P, K, () => this.emitReport(c, P, K));
      c.end();
      c.localGet(P);
      c.structGet(this.promT, P_NEXT);
      c.localSet(P);
      c.br(0);
      c.end();
      // The loop's only exit is the return_() inside the null-check arm
      // above (unlike report()'s own []→[] twin, this function's [I32]
      // result means the validator requires a value at fallthrough —
      // `unreachable` tells it this point is provably never reached).
      c.unreachable();
      this.mb.setBody(idx, [this.promRef(), I32, I32, I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<PromiseBuilder> & PartMethods;

declare module "../promises.js" {
  interface PromiseBuilder {
    emitReport: (typeof promiseReportPart)["emitReport"];
    rootReport: (typeof promiseReportPart)["rootReport"];
    report: (typeof promiseReportPart)["report"];
    reportInvoked: (typeof promiseReportPart)["reportInvoked"];
  }
}
