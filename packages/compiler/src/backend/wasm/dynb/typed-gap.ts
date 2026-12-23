/* The typed gap (dyn-array.ts, header; SEMANTICS.md S119 (b)): the guard a
 * presence read of a slot runs, and the mark by which it knows an `undefined`
 * that is no hole of a typed array. */
import type { DynBuilder } from "../dyn.js";
import { Code } from "../code.js";
import type { A, X } from "../asm.js";
import { DK, DYN_KIND, DYN_NUM, EQ_HEAP } from "./layout.js";

/** The typed-gap guard's stop (SEMANTICS.md S119 (b)). */
export const TYPED_GAP_STOP =
  "observing a dynamic array element that holds undefined once the program has made a hole in a typed array (the undefined may be a hole Node keeps, which a dynamic array cannot tell apart once copied — SEMANTICS.md S119)";

/** `%w.dyn.typedGapGuard(slot) → slot` (header, "the typed gap"): stops by
 * name when the slot holds `undefined` and the program has made a typed
 * hole; a hole (null) or any other value passes through. */
export function typedGapGuard(b: DynBuilder): number {
  return b.arrKit().cached("typedGapGuard", [b.dynRef()], [b.dynRef()], (idx) => setGuardBody(b, idx, false));
}

/** The guard's body; with `known`, a known `undefined` passes as well. */
function setGuardBody(b: DynBuilder, idx: number, known: boolean): void {
  const k = b.arrKit();
  const c = new Code();
  c.globalGet(k.deps.holesMade!());
  c.ifVoid();
  c.localGet(0);
  c.refIsNull();
  c.i32Eqz();
  c.ifVoid();
  c.localGet(0);
  c.structGet(b.dynT(), DYN_KIND);
  c.i32Const(DK.UNDEF);
  c.i32Eq();
  if (known) {
    c.localGet(0);
    c.structGet(b.dynT(), DYN_NUM);
    c.f64Const(0);
    c.f64Eq();
    c.i32And();
  }
  c.ifVoid();
  k.deps.fence(c, (x) => k.deps.lit(x, TYPED_GAP_STOP));
  c.end();
  c.end();
  c.end();
  c.localGet(0);
  k.mb.setBody(idx, [], c.bytes());
}

/** A known `undefined` (header, "the typed gap"): one that was in a slot
 * before the program had made any typed hole. From here on the module's
 * guard lets such a one through. */
export function trustKnownUndefined(b: DynBuilder, a: A): X {
  setGuardBody(b, typedGapGuard(b), true);
  return a.new_(b.dynT(), a.i(DK.UNDEF), a.d(1), a.nul(EQ_HEAP));
}
