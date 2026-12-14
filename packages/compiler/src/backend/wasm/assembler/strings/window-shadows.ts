/* Assembler part: the flat and window shadows of string bindings
 * (strings units S2 / S3): which operands read flat, the window
 * refill and its check, slice-family ops with views live, and the
 * flat-shadow read and check.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { SrcLoc } from "../../../../ir/nodes.js";
import type { SliceOpKind, WinForm } from "../../slices.js";
import { I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { FLAT_CHECK } from "../consts/env-flags.js";
import { FLAT_STRING_EXPRS } from "../consts/surfaces.js";
import { VIEW_PRODUCER_METHODS } from "../string-prescan.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const stringsWindowShadowsPart = {
  /** Statically flat: a string expression whose walkExprValue already
   * leaves a flat `$chars` (FLAT_STRING_EXPRS) — except, with slice views
   * live, a view producer, whose VALUE may be a view. */
  isFlatStringExpr(e: WExpr): boolean {
    if (!FLAT_STRING_EXPRS.has(e.kind)) return false;
    return !(this.strViewsLive && e.kind === "strIntrinsic" && VIEW_PRODUCER_METHODS.has(e.method));
  },

  /** A window reader's string operand (strings unit S3): "flat" when it
   * left a flat `$chars` (an eager binding's shadow, a statically flat
   * expression — the reader's flat helper takes it, no test), "value"
   * when it left the str VALUE (`(ref null eq)`: maybe a view, read in
   * place by the reader's window helper). Without views: always flat. */
  walkWindowOperand(e: WExpr): "flat" | "value" | "window" {
    const w = this.windowShadowOf(e);
    if (w !== undefined) {
      // A window shadow: the held (base, off, len) — no shape test, no
      // copy; an unfilled one (a rope was written) is filled first.
      this.emitWindowEnsure(e as WExpr & { kind: "varRef" }, w);
      this.fn.code.localGet(w.b);
      this.fn.code.localGet(w.off);
      this.fn.code.localGet(w.len);
      return "window";
    }
    if (this.windowOperandFlat(e)) {
      this.walkExpr(e);
      return "flat";
    }
    this.walkValue(e);
    return "value";
  },

  /** A window shadow about to be read: refilled from the binding's value
   * when a write left it unfilled (B null: a rope or a null was stored —
   * the rope is flattened here, once, and cached in the node; a null
   * stays null and the W reader traps on it). TSINTER_WASM_FLAT_CHECK=1
   * re-derives the window from the value and traps unless the two spell
   * the same code units. */
  emitWindowEnsure(e: WExpr & { kind: "varRef" }, w: { b: number; off: number; len: number }): void {
    const code = this.fn.code;
    const slot = this.localIndex(e.localId);
    code.localGet(w.b);
    code.refIsNull();
    code.ifVoid();
    this.slices.emitWindow(code, slot, w.b, w.off, w.len, true);
    code.end();
    if (FLAT_CHECK) this.emitWindowCheck(slot, w);
  },

  /** FLAT_CHECK for a window shadow: the value's window re-derived into
   * scratch must have the shadow's length and units (by content: a
   * view materialised since the write re-points at an equal copy). */
  emitWindowCheck(slot: number, w: { b: number; off: number; len: number }): void {
    const code = this.fn.code;
    const b2 = this.acquireScratch(this.strRef);
    const off2 = this.acquireScratch(I32);
    const len2 = this.acquireScratch(I32);
    const i = this.acquireScratch(I32);
    this.slices.emitWindow(code, slot, b2, off2, len2, true);
    code.localGet(len2);
    code.localGet(w.len);
    code.i32Ne();
    code.ifVoid();
    code.unreachable();
    code.end();
    // The same base and offset is the common answer (O(1)); only a view
    // materialised since the write (re-pointed at its copy) compares units.
    code.localGet(b2);
    code.refIsNull();
    code.i32Eqz();
    code.localGet(b2);
    code.localGet(w.b);
    code.refEq();
    code.localGet(off2);
    code.localGet(w.off);
    code.i32Eq();
    code.i32And();
    code.i32Eqz();
    code.i32And();
    code.ifVoid();
    code.i32Const(0);
    code.localSet(i);
    code.block();
    code.loop();
    code.localGet(i);
    code.localGet(len2);
    code.i32GeS();
    code.brIf(1);
    code.localGet(b2);
    code.localGet(off2);
    code.localGet(i);
    code.i32Add();
    code.arrayGetU(this.strType);
    code.localGet(w.b);
    code.localGet(w.off);
    code.localGet(i);
    code.i32Add();
    code.arrayGetU(this.strType);
    code.i32Ne();
    code.ifVoid();
    code.unreachable();
    code.end();
    code.localGet(i);
    code.i32Const(1);
    code.i32Add();
    code.localSet(i);
    code.br(0);
    code.end();
    code.end();
    code.end();
    this.releaseScratch(I32, i);
    this.releaseScratch(I32, len2);
    this.releaseScratch(I32, off2);
    this.releaseScratch(this.strRef, b2);
  },

  /** A bare local read with a window shadow (strings unit S3). */
  windowShadowOf(e: WExpr): { b: number; off: number; len: number } | undefined {
    if (!this.strViewsLive || e.kind !== "varRef" || this.globalById.has(e.localId)) return undefined;
    return this.fn.winShadow.get(e.localId);
  },

  /** walkWindowOperand's choice, without walking (false for a window
   * shadow too: callers test windowShadowOf first). */
  windowOperandFlat(e: WExpr): boolean {
    if (!this.strViewsLive) return true;
    if (this.windowShadowOf(e) !== undefined) return false;
    if (e.kind === "varRef" && this.bindingShadow(e.localId, e.loc) !== undefined && this.bindingEager(e.localId)) return true;
    return this.isFlatStringExpr(e) || e.kind === "strConcat";
  },

  /** slice / substring / trim* with views live: `asView` (value
   * position) builds a str value — a view at 13 units or more — else the
   * flat span; the receiver is read as a window either way (slices.ts). */
  emitSliceOp(e: WExpr & { kind: "strIntrinsic" }, asView: boolean): void {
    const code = this.fn.code;
    const m = e.method;
    const kind: SliceOpKind = m === "slice" ? "slice" : m === "substring" ? "substring" : m === "trim" ? "trim:both" : m === "trimStart" ? "trim:start" : "trim:end";
    // A window shadow's held window, else the receiver's value (any
    // shape: the V helper extracts the window).
    const form: WinForm = this.walkWindowOperand(e.receiver) === "window" ? "W" : "V";
    if (kind === "slice" || kind === "substring") {
      const a0 = e.args[0];
      if (a0 !== undefined) this.walkExpr(a0);
      else code.f64Const(0);
      const a1 = e.args[1];
      if (a1 !== undefined) this.walkExpr(a1);
      else code.f64Const(Number.POSITIVE_INFINITY);
    }
    code.call(this.slices.op(kind, asView, form));
  },

  /** A code-unit read of a string binding through its flat shadow (a
   * local's slot, a global's shadow global): the cached flat form, or —
   * the first read since a write — flatten the binding's value and cache
   * it. False when the binding has no shadow (a boxed local), leaving the
   * plain read + flatten. */
  readFlatShadow(localId: string, loc: SrcLoc): boolean {
    const code = this.fn.code;
    const global = this.globalById.get(localId);
    if (global !== undefined) {
      const index = this.globalIndex(global, loc);
      const gshadow = this.globalFlatShadow.get(global.id);
      if (gshadow === undefined) return false;
      if (this.globalEagerFlat().has(global.id)) {
        if (FLAT_CHECK) this.emitFlatCheck(gshadow, index, true);
        code.globalGet(gshadow);
        return true;
      }
      code.globalGet(gshadow);
      code.refIsNull();
      code.ifVoid();
      code.globalGet(index);
      this.emitFlat();
      code.globalSet(gshadow);
      code.end();
      code.globalGet(gshadow);
      return true;
    }
    const shadow = this.fn.flatShadow.get(localId);
    if (shadow === undefined) return false;
    if (this.fn.eagerFlat.has(localId)) {
      if (FLAT_CHECK) this.emitFlatCheck(shadow, this.localIndex(localId), false);
      code.localGet(shadow);
      return true;
    }
    code.localGet(shadow);
    code.refIsNull();
    code.ifResult(this.strRef);
    code.localGet(this.localIndex(localId));
    this.emitFlat();
    code.localTee(shadow);
    code.else_();
    code.localGet(shadow);
    code.end();
    return true;
  },

  /** FLAT_CHECK: trap unless an eager shadow equals the binding's value,
   * flattened now (identity today: flat strings flatten to themselves). */
  emitFlatCheck(shadow: number, slot: number, global: boolean): void {
    const code = this.fn.code;
    if (global) {
      code.globalGet(shadow);
      code.globalGet(slot);
    } else {
      code.localGet(shadow);
      code.localGet(slot);
    }
    this.emitFlat();
    code.refEq();
    code.i32Eqz();
    code.ifVoid();
    code.unreachable();
    code.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    isFlatStringExpr: (typeof stringsWindowShadowsPart)["isFlatStringExpr"];
    walkWindowOperand: (typeof stringsWindowShadowsPart)["walkWindowOperand"];
    emitWindowEnsure: (typeof stringsWindowShadowsPart)["emitWindowEnsure"];
    emitWindowCheck: (typeof stringsWindowShadowsPart)["emitWindowCheck"];
    windowShadowOf: (typeof stringsWindowShadowsPart)["windowShadowOf"];
    windowOperandFlat: (typeof stringsWindowShadowsPart)["windowOperandFlat"];
    emitSliceOp: (typeof stringsWindowShadowsPart)["emitSliceOp"];
    readFlatShadow: (typeof stringsWindowShadowsPart)["readFlatShadow"];
    emitFlatCheck: (typeof stringsWindowShadowsPart)["emitFlatCheck"];
  }
}
