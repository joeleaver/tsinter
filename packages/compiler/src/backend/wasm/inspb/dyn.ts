/* InspectBuilder part: the dyn walker's entry points (dyn, dynS,
 * dynHidden), its per-kind arm helper, the reset that abandons a
 * whole render, and the fence on hidden members. The walk itself is
 * inspb/dyn-walk.ts.
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { DK, DYN_KIND, DYN_REF } from "../dynb/layout.js";
import { F64 } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspDynPart = {
  /* ── the dyn walker ───────────────────────────────────────────────────
   * The one runtime type whose SHAPE lives in the value, so the traversal
   * lives here instead of a synthesized helper: `scr_insp_dyn` ported onto
   * the engine above, with the same defaults and Node as the oracle. Four
   * places it deliberately departs from the C, each measured:
   *
   *  1. KEY ORDER IS JS OWN-KEY ORDER. C walks `d->v.obj.entries` in
   *     insertion order; Node prints integer-like keys ASCENDING FIRST,
   *     the same order `Object.keys` answers (measured: `{b:1,a:2,10:3,
   *     2:4,c:5}` inspects as `{ '2': 4, '10': 3, b: 1, a: 2, c: 5 }`, and
   *     one-at-a-time assignment agrees). So the walk goes through
   *     `objWalk` mode 2 — the one helper that defines that order — rather
   *     than growing a second, subtly different copy of the rule. C's
   *     raw-order walk is a native-lane divergence, tracked separately.
   *     jsonb/put-dyn.ts's `putDyn` made the same call for the same reason.
   *  2. THE CIRCULAR PROTOCOL RUNS HERE. C's dyn arm has none: a cyclic
   *     dyn tree recurses until the process dies. Node prints
   *     `<ref *1> { self: [Circular *1] }`, so the walker drives stage B's
   *     quartet exactly as the frontend's cycle-capable helpers do —
   *     circCheck BEFORE the empty and depth answers (measured: a cycle
   *     found at recursion 3 under depth 2 still says `[Circular *1]`,
   *     because Node's seen check precedes its depth check), seenPush
   *     after begin, refWrap around end.
   *  3. IDENTITY IS THE PAYLOAD, not the `$dyn` box. A keyed write COPIES
   *     the box while the ARR vector and the OBJ payload are SHARED (the
   *     dyn-surface bug filed as its own task), so `ref.eq` on the box
   *     would miss every cycle a program can actually build. The vector /
   *     `$dynObj` reference is what goes on the seen stack.
   *  4. THE RECURSION IS CAPPED — SEMANTICS.md S029. Node catches its own
   *     stack overflow mid-render and substitutes an interruption marker,
   *     then finishes the output; at a fixed depth this emits Node's exact
   *     marker text and finishes the same way.
   *
   * BYTES, HANDLE and JSVAL are `unreachable` for putDyn's reason: no
   * producer on this tier can build one (typed arrays, runtime handles and
   * the island bridge all refuse upstream), so arriving here means the dyn
   * surface grew a kind without growing this walk. PROMISE is DIFFERENT —
   * `dynFrom:promise` boxes a `Promise<any>` — and it fences loudly rather
   * than guess at Node's `Promise { <pending> }` / `Promise { value }`
   * (SEMANTICS.md S030, the handle stance). That fence is the
   * only throw in this file, and the reason `insp.dyn`/`insp.dynS` are
   * may-throw seeded. */

  /** `if (kind is one of ks) { body }` — jsonb/dyn-entry.ts's `emitKindArm`, repeated
   * for the same reason it was: this file needs nothing from dyn.ts but
   * the representation. */
  kindArm(c: Code, kindLocal: number, ks: number[], body: () => void): void {
    ks.forEach((k, i) => {
      c.localGet(kindLocal);
      c.i32Const(k);
      c.i32Eq();
      if (i > 0) c.i32Or();
    });
    c.ifVoid();
    body();
    c.end();
  },

  /** `%w.insp.reset()` — abandon the whole render: the buffer, the frame
   * and item stacks, the circular state and the indentation all go back to
   * their initial values.
   *
   * The promise fence needs this because the throw unwinds through
   * ancestors that will never reach their `end` — their frames would stay
   * stacked, their marks unconsumed and `ctx.indentationLvl` two per level
   * too deep, and the NEXT render would inherit all of it. `begin(1)`
   * clears the circular state on a fresh top-level value but nothing else,
   * because until this arm existed nothing in the engine could throw.
   * Resetting `len` to 0 is also what makes the unwind safe: an ancestor
   * that returned without its `ibTake` leaves a mark ABOVE the fill
   * length, which the next take would read as a negative region. */
  reset(): number {
    return this.cached("reset", [], [], (idx) => {
      const c = new Code();
      this.ib.emitReset(c);
      c.i32Const(0);
      c.globalSet(this.nitems());
      c.i32Const(0);
      c.globalSet(this.nframes());
      c.i32Const(0);
      c.globalSet(this.nseen());
      c.i32Const(0);
      c.globalSet(this.ncirc());
      c.i32Const(0);
      c.globalSet(this.indentGlobal());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.dyn(d, recurse, depth)` → the dyn tree's rendering, or null
   * with the promise fence pending: `dynV` flattened. */
  dyn(): number {
    const dyn = this.deps.dyn();
    return this.cached("dyn", [dyn.dynRef(), F64, F64], [this.deps.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.dynV());
      c.call(this.flat());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.dynS(d, depth)` — util.format's %s (and console.log's
   * rest-argument) rule over a dyn value: a STRING passes VERBATIM, the
   * classic console.log-vs-inspect distinction, and everything else
   * inspects from recursion 0. `scr_insp_dyn_s` exactly. */
  dynS(): number {
    const dyn = this.deps.dyn();
    return this.cached("dynS", [dyn.dynRef(), F64], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const D = 0;
      const DEPTH = 1;
      c.localGet(D);
      c.structGet(dyn.dynT(), DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(D);
      c.structGet(dyn.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.return_();
      c.end();
      c.localGet(D);
      c.f64Const(0);
      c.localGet(DEPTH);
      c.call(this.dyn());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.dynHidden(d, depth)` — util.format's %o over a dyn value
   * (board #192): the walker with showHidden on, which adds an array's
   * `[length]` entry, drops a weak collection's `<items unknown>` marker
   * and fences the kinds whose hidden members it does not model. The flag
   * is cleared on every return, a fence's included. */
  dynHidden(): number {
    const dyn = this.deps.dyn();
    return this.cached("dynHidden", [dyn.dynRef(), F64], [this.deps.strRef()], (idx) => {
      const c = new Code();
      c.i32Const(1);
      c.globalSet(this.hidden());
      c.localGet(0);
      c.f64Const(0);
      c.localGet(1);
      c.call(this.dyn());
      c.i32Const(0);
      c.globalSet(this.hidden());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** In the showHidden render only: abandon it with the named fence for
   * `what`, whose hidden members the walker does not model. */
  hiddenFence(c: Code, what: string): void {
    if (this.deps.showHidden !== true) return;
    c.globalGet(this.hidden());
    c.ifVoid();
    c.call(this.reset());
    this.deps.fence(c, (x) =>
      this.deps.lit(x, `util.format %o of ${what} is not supported yet`));
    c.refNull(this.deps.strType());
    c.return_();
    c.end();
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    kindArm: (typeof inspDynPart)["kindArm"];
    reset: (typeof inspDynPart)["reset"];
    dyn: (typeof inspDynPart)["dyn"];
    dynS: (typeof inspDynPart)["dynS"];
    dynHidden: (typeof inspDynPart)["dynHidden"];
    hiddenFence: (typeof inspDynPart)["hiddenFence"];
  }
}
