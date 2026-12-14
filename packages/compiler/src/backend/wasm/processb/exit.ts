/* ProcessBuilder part: the 'exit' listener list (D3, design §4): its struct
 * and globals, the draining flag process._exiting reads, onExit, offExit
 * and the drain every reported exit path shares.
 *
 * Installed on ProcessBuilder.prototype by installPart (process.ts). */
import { Code } from "../code.js";
import { F64, I32, type FieldType, type ValType } from "../module.js";
import { REF_EQ } from "./eq.js";
import type { ProcessBuilder } from "../process.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const processExitPart = {
  exitDrainingG(): number {
    if (this.exitDrainingGlobal === null) {
      this.exitDrainingGlobal = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(0);
      });
    }
    return this.exitDrainingGlobal;
  },

  /** `process._exiting`'s model (INC-26 P3, W3, design §4.3): the SAME
   * flag `exitDrainHelper` sets to 1 at its own top, BEFORE draining the
   * 'exit' listener list, on ALL THREE reported exit paths (design §4.3
   * shares one drain helper across all of them) — zero new host, zero
   * new state. Public only so the emitter's `process.exiting` arm can
   * `globalGet` it directly. */
  exitingFlagGlobal(): number {
    return this.exitDrainingG();
  },

  /* ── the exit listener list's struct ──────────────────────────────────── */

  /** Has the exit listener struct EVER been built in this module — i.e.
   * has `process.exit`, `process.onExit` or `process.offExit` been
   * reached at all? Lets the emitter skip the quiescence drain call in
   * `_start`'s tail / `%w.tick`'s two sites entirely for a module that
   * touches only argv/env/cwd/platform — the machinery this file builds
   * for those never creates the listener struct on its own. */
  hasExitListenerSurface(): boolean {
    return this.exitListenerStructField !== null;
  },

  exitListenerT(): number {
    if (this.exitListenerStructField === null) {
      this.exitListenerStructField = this.mb.selfStructType("%w.proc.exitListener", (self) => {
        const fields: FieldType[] = [
          { storage: REF_EQ, mutable: false }, // cb — either arity, upcast to eq on store
          { storage: I32, mutable: false }, // shape: 0 = zero-arg, 1 = one-arg(code)
          { storage: I32, mutable: false }, // once — stored per D3/design §4.1; never read (see file header)
          { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // next
        ];
        return fields;
      });
    }
    return this.exitListenerStructField;
  },

  exitListenerRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.exitListenerT() };
  },

  exitListHeadG(): number {
    if (this.exitListHeadGlobal === null) {
      const t = this.exitListenerRef();
      this.exitListHeadGlobal = this.mb.addGlobal(t, true, (w) => {
        w.u8(0xd0);
        w.sleb(this.exitListenerT());
      });
    }
    return this.exitListHeadGlobal;
  },

  exitListTailG(): number {
    if (this.exitListTailGlobal === null) {
      const t = this.exitListenerRef();
      this.exitListTailGlobal = this.mb.addGlobal(t, true, (w) => {
        w.u8(0xd0);
        w.sleb(this.exitListenerT());
      });
    }
    return this.exitListTailGlobal;
  },

  /* ── the 'exit' listener list and its drain (D3, design §4) ───────────── */

  /** `%w.proc.onExit(cb: eq, shape: i32, once: i32)` — append at tail. */
  onExitAppend(): number {
    return this.cached("onExit", [REF_EQ, I32, I32], [], (idx) => {
      const c = new Code();
      const CB = 0;
      const SHAPE = 1;
      const ONCE = 2;
      const NODE = 3;
      c.localGet(CB);
      c.localGet(SHAPE);
      c.localGet(ONCE);
      c.refNull(this.exitListenerT());
      c.structNew(this.exitListenerT());
      c.localSet(NODE);
      c.globalGet(this.exitListTailG());
      c.refIsNull();
      c.ifVoid();
      c.localGet(NODE);
      c.globalSet(this.exitListHeadG());
      c.else_();
      c.globalGet(this.exitListTailG());
      c.localGet(NODE);
      c.structSet(this.exitListenerT(), 3);
      c.end();
      c.localGet(NODE);
      c.globalSet(this.exitListTailG());
      this.mb.setBody(idx, [this.exitListenerRef()], c.bytes());
    });
  },

  /** `%w.proc.offExit(cb: eq)` — remove the FIRST identity match (Node's
   * removeListener contract), walking with a trailing `prev` pointer so
   * unlinking a middle or head node is one structSet either way. */
  offExitRemove(): number {
    return this.cached("offExit", [REF_EQ], [], (idx) => {
      const c = new Code();
      const CB = 0;
      const PREV = 1;
      const CUR = 2;
      c.refNull(this.exitListenerT());
      c.localSet(PREV);
      c.globalGet(this.exitListHeadG());
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1); // exhausted: no match, no-op
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 0);
      c.localGet(CB);
      c.refEq();
      c.ifVoid();
      // Unlink CUR: PREV.next = CUR.next (or head = CUR.next if PREV is null).
      c.localGet(PREV);
      c.refIsNull();
      c.ifVoid();
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 3);
      c.globalSet(this.exitListHeadG());
      c.else_();
      c.localGet(PREV);
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 3);
      c.structSet(this.exitListenerT(), 3);
      c.end();
      // If CUR was the tail, the tail must follow.
      c.globalGet(this.exitListTailG());
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(PREV);
      c.globalSet(this.exitListTailG());
      c.end();
      c.return_();
      c.end();
      c.localGet(CUR);
      c.localSet(PREV);
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 3);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [this.exitListenerRef(), this.exitListenerRef()], c.bytes());
    });
  },

  /** `%w.proc.exitDrain(code: i32)` — design §4.2, verbatim: re-entrancy
   * guard; SNAPSHOT by swapping the live head/tail to empty FIRST (so a
   * listener registered mid-drain lands on the fresh, now-live list and
   * does NOT run this round — the first unit row) and iterating the SAVED
   * old head (so a listener removed mid-drain, already visited or not,
   * cannot be un-removed by the walk — `offExit` mutates the OLD chain's
   * `next` pointers directly, which the walk already read past or is
   * about to read, either way producing "still runs" for the second unit
   * row); call each listener in the saved list, in order, with `code`. A
   * listener that calls `process.exit` re-enters this function — the
   * guard makes that "call the import with the new code" and nothing
   * else, which is exactly M-18(iii)/(iv)'s measured shape.
   *
   * RULING P1-R2 (findings-rev26-p1-throwing-listener.txt befdf83e/75,
   * five Node v24.18.1 probes): a throwing listener ALWAYS stops the
   * walk (unchanged), but what happens to the pending-exception cell
   * splits on whether a pending exception was ALREADY there at drain
   * ENTRY — WAS_FATAL below, read from SAVED_KIND on the iteration the
   * throw happened on (constant for the whole drain call: nothing before
   * a throw can change what SAVED_KIND was captured as, and the loop
   * stops the instant one occurs).
   *   WAS_FATAL (reportUncaughtHelper's own top-of-function call, and
   *   emitReport's exitDrainFatal hook, both already have a real
   *   exception/rejection rendering to do): restore the ORIGINAL over
   *   the listener's — the caller renders what was already pending, the
   *   listener's own error is silently dropped, exactly the prior
   *   behaviour (M-18(ii)).
   *   NOT WAS_FATAL (the three implicit-code sites: tick quiescence,
   *   `_start`'s tail, `process.exit`'s arm — SAVED_KIND is 0 at entry
   *   on every one of them by construction, nothing was pending): do
   *   NOT restore — restoring here would overwrite the listener's OWN
   *   exception with "nothing pending" and silently swallow it (the
   *   bug rev-26 named: "your check + restore unconditionally is
   *   exactly right on the fatal path and WRONG on the non-fatal
   *   paths"). Leave it live in the cell for the CALLER to notice and
   *   report — see emitter.ts's post-drain check at each of those three
   *   sites. */
  exitDrainHelper(): number {
    return this.cached("exitDrain", [I32], [], (idx) => {
      // Resolved once, here — the caller (emitter.ts) never needs to know
      // these pairs exist, matching every other DI entry in this file.
      const oneArgClosPair = this.deps.closPairFor([F64], []);
      const zeroArgClosPair = this.deps.closPairFor([], []);
      const cell = this.deps.excCell();
      const c = new Code();
      const CODE = 0;
      const OLD_HEAD = 1;
      const CUR = 2;
      const SAVED_KIND = 3;
      const SAVED_F64 = 4;
      const SAVED_REF = 5;
      const SAVED_PRE = 6;
      const THREW = 7;
      const WAS_FATAL = 8;
      c.globalGet(this.exitDrainingG());
      c.ifVoid();
      c.return_();
      c.end();
      c.i32Const(1);
      c.globalSet(this.exitDrainingG());
      c.globalGet(this.exitListHeadG());
      c.localSet(OLD_HEAD);
      c.refNull(this.exitListenerT());
      c.globalSet(this.exitListHeadG());
      c.refNull(this.exitListenerT());
      c.globalSet(this.exitListTailG());
      c.localGet(OLD_HEAD);
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      // Snapshot the pending-exception cell BEFORE the call: this drain
      // runs INSIDE reportUncaughtHelper/emitReport, before either has
      // rendered anything from that SAME cell (design §4.4) — a listener
      // that itself throws must not corrupt what the caller is about to
      // print. Cleared (not just saved) so the listener's own call site
      // starts from "nothing pending", matching every other call site's
      // invariant in this tier.
      c.globalGet(cell.kindG);
      c.localSet(SAVED_KIND);
      c.globalGet(cell.f64G);
      c.localSet(SAVED_F64);
      c.globalGet(cell.refG);
      c.localSet(SAVED_REF);
      c.globalGet(cell.preG);
      c.localSet(SAVED_PRE);
      c.i32Const(0);
      c.globalSet(cell.kindG);
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 1); // shape
      c.ifVoid();
      // shape 1: (f64) => void — call_ref needs [env, f64-arg, funcref],
      // funcref LAST (the wasm call_ref operand order: every declared
      // param in order, THEN the typed function reference on top).
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 0);
      c.refCast(oneArgClosPair.clos);
      c.localGet(CODE);
      c.f64ConvertI32S();
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 0);
      c.refCast(oneArgClosPair.clos);
      c.structGet(oneArgClosPair.clos, 0);
      c.callRef(oneArgClosPair.fn);
      c.else_();
      // shape 0: () => void
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 0);
      c.refCast(zeroArgClosPair.clos);
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 0);
      c.refCast(zeroArgClosPair.clos);
      c.structGet(zeroArgClosPair.clos, 0);
      c.callRef(zeroArgClosPair.fn);
      c.end();
      // P1-R2: a throwing listener always stops the walk — check BEFORE
      // touching the cell (the check reads what the listener just did).
      // Whether to restore the SAVED_* snapshot over it now depends on
      // WAS_FATAL (see the doc comment above): restoring unconditionally
      // was the bug — on the non-fatal paths SAVED_KIND is 0, so an
      // unconditional restore would overwrite the listener's own
      // exception with "nothing pending" and silently swallow it.
      c.globalGet(cell.kindG);
      c.i32Const(0);
      c.i32Ne();
      c.localSet(THREW);
      c.localGet(SAVED_KIND);
      c.i32Const(0);
      c.i32Ne();
      c.localSet(WAS_FATAL);
      c.localGet(THREW);
      c.ifVoid();
      c.localGet(WAS_FATAL);
      c.ifVoid();
      // Fatal: the caller already has a real exception/rejection to
      // render — restore it over the listener's, which is dropped.
      c.localGet(SAVED_KIND);
      c.globalSet(cell.kindG);
      c.localGet(SAVED_F64);
      c.globalSet(cell.f64G);
      c.localGet(SAVED_REF);
      c.globalSet(cell.refG);
      c.localGet(SAVED_PRE);
      c.globalSet(cell.preG);
      c.end();
      // Non-fatal: leave the listener's own exception exactly as it set
      // it — nothing to restore over it (SAVED_KIND was already 0).
      c.br(2); // stop iterating — exits the drain's outer block
      c.else_();
      // Did not throw: restore the snapshot (a no-op on the non-fatal
      // paths, since it was 0 either side) and continue to the next
      // listener.
      c.localGet(SAVED_KIND);
      c.globalSet(cell.kindG);
      c.localGet(SAVED_F64);
      c.globalSet(cell.f64G);
      c.localGet(SAVED_REF);
      c.globalSet(cell.refG);
      c.localGet(SAVED_PRE);
      c.globalSet(cell.preG);
      c.localGet(CUR);
      c.structGet(this.exitListenerT(), 3);
      c.localSet(CUR);
      c.br(1); // continue the loop
      c.end();
      c.end();
      c.end();
      this.mb.setBody(
        idx,
        [this.exitListenerRef(), this.exitListenerRef(), I32, F64, cell.refType, I32, I32, I32],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<ProcessBuilder> & PartMethods;

declare module "../process.js" {
  interface ProcessBuilder {
    exitDrainingG: (typeof processExitPart)["exitDrainingG"];
    exitingFlagGlobal: (typeof processExitPart)["exitingFlagGlobal"];
    hasExitListenerSurface: (typeof processExitPart)["hasExitListenerSurface"];
    exitListenerT: (typeof processExitPart)["exitListenerT"];
    exitListenerRef: (typeof processExitPart)["exitListenerRef"];
    exitListHeadG: (typeof processExitPart)["exitListHeadG"];
    exitListTailG: (typeof processExitPart)["exitListTailG"];
    onExitAppend: (typeof processExitPart)["onExitAppend"];
    offExitRemove: (typeof processExitPart)["offExitRemove"];
    exitDrainHelper: (typeof processExitPart)["exitDrainHelper"];
  }
}
