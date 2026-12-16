/* The dynamic printer's half of array-extending interfaces (frontend
 * array-extras/): an array value a dynamic slot holds as a VIEW of typed
 * storage whose core carries an extras table prints the table's named
 * members after its elements, `key: value` entries of the same list, as
 * the typed printer does (frontend array-extras/inspect.ts) and Node's
 * formatList does. The view's token is the static value, so the table is
 * found from it (deps.extras.of: null for every other array). */
import type { Code } from "../code.js";
import { DYN_REF } from "../dynb/layout.js";
import { emitFlatCast } from "../stringsb/flat.js";
import type { InspectBuilder } from "../inspect.js";
import { MAX_ARRAY_LENGTH } from "./consts.js";

export interface ExtrasWalkLocals {
  c: Code;
  /** the array's circular identity (a view's token) */
  OID: number;
  /** scratch: the table, then objWalk's result box */
  ENTS: number;
  V: number;
  N: number;
  I: number;
  E: number;
  P: number;
  KS: number;
  VS: number;
  MARK: number;
  /** the output entries pushed so far; the extras are added to it */
  OC: number;
  DEPTH: number;
  /** the recursive render function */
  idx: number;
  deeper: () => void;
  bailIfPending: () => void;
  /** MORE: set to "the output outgrew maxArrayLength" when extras grow it */
  MORE: number;
  /** pushes the i32 count of entries already pushed beyond OC (the
   * showHidden `[length]` entry) */
  beyondOC: (c: Code) => void;
}

/** Pushes the named-member entries of the array whose identity is in
 * `OID` (nothing when it has no table) and adds their count to `OC`.
 * Clobbers V, N, I, E, P, KS, VS, MARK and ENTS. */
export function emitExtrasEntries(ib: InspectBuilder, x: ExtrasWalkLocals): void {
  const extras = ib.deps.extras;
  if (extras === undefined) return;
  const dyn = ib.deps.dyn();
  const dynT = dyn.dynT();
  const strT = ib.deps.strType();
  const { c } = x;
  c.localGet(x.OID);
  c.call(extras.of());
  c.localTee(x.ENTS);
  c.refIsNull();
  c.i32Eqz();
  c.ifVoid();
  c.localGet(x.ENTS);
  // Object.entries mode: [key, value] pairs of the own enumerable keys,
  // the symbol-keyed ones after the string keys
  c.i32Const(2 | (dyn.symLive ? 8 : 0));
  c.call(dyn.objWalk());
  c.localSet(x.ENTS);
  dyn.arrPayload(c, (y) => y.localGet(x.ENTS));
  c.localSet(x.V);
  dyn.arrLen(c, (y) => y.localGet(x.V));
  c.localSet(x.N);
  c.i32Const(0);
  c.localSet(x.I);
  c.block();
  c.loop();
  c.localGet(x.I);
  c.localGet(x.N);
  c.i32GeS();
  c.brIf(1);
  dyn.arrOwn(c, (y) => y.localGet(x.V), (y) => y.localGet(x.I), "pair");
  c.localSet(x.E);
  dyn.arrPayload(c, (y) => y.localGet(x.E));
  c.localSet(x.P);
  dyn.arrOwn(c, (y) => y.localGet(x.P), (y) => y.i32Const(0), "pair");
  c.structGet(dynT, DYN_REF);
  emitFlatCast(c, strT);
  if (dyn.symLive) {
    // a symbol's reserved key prints as `Symbol(desc)` (Node 24 puts no
    // brackets around it in an array's list)
    c.localTee(x.KS);
    c.call(dyn.reservedKey());
    c.ifResult(ib.deps.strRef());
    c.localGet(x.KS);
    c.call(dyn.symKeyText());
    c.else_();
    c.localGet(x.KS);
    c.call(ib.key());
    c.end();
  } else {
    c.call(ib.key());
  }
  c.localSet(x.KS);
  dyn.arrOwn(c, (y) => y.localGet(x.P), (y) => y.i32Const(1), "pair");
  x.deeper();
  c.localGet(x.DEPTH);
  c.call(x.idx);
  c.localSet(x.VS);
  x.bailIfPending();
  c.globalGet(ib.len());
  c.localSet(x.MARK);
  c.localGet(x.KS);
  c.call(ib.ibPuts());
  ib.deps.lit(c, ": ");
  c.call(ib.ibPuts());
  c.localGet(x.VS);
  c.call(ib.ibPuts());
  c.localGet(x.MARK);
  c.call(ib.ibTakeV());
  c.i32Const(0); // a property entry is never the grid's number case
  c.call(ib.entry());
  c.localGet(x.I);
  c.i32Const(1);
  c.i32Add();
  c.localSet(x.I);
  c.br(0);
  c.end();
  c.end();
  c.localGet(x.OC);
  c.localGet(x.N);
  c.i32Add();
  c.localTee(x.OC);
  x.beyondOC(c);
  c.i32Add();
  c.i32Const(MAX_ARRAY_LENGTH);
  c.i32GtS();
  c.localSet(x.MORE);
  c.end();
}

/** Leaves i32 "the array whose identity is in `OID` has no named member"
 * on the stack, and'd with the i32 already there (the empty shortcut's
 * test: Node prints `[ k: 1 ]` for an empty array with one). */
export function andNoExtras(ib: InspectBuilder, c: Code, OID: number): void {
  const extras = ib.deps.extras;
  if (extras === undefined) return;
  c.localGet(OID);
  c.call(extras.count());
  c.i32Eqz();
  c.i32And();
}
