/* The OBJ arm's fourth step (obj.ts runs it after obj-collections.ts, before its close). */
import { emitFlatCast } from "../../stringsb/flat.js";
import { DYN_REF } from "../../dynb/layout.js";
import type { InspectBuilder } from "../../inspect.js";
import type { ObjFrame } from "./frame.js";

/** The OBJ arm's own entries, `key: value`, in own-key order. */
export function emitObjOwnEntries(this: InspectBuilder, o: ObjFrame): void {
  const { c, dyn, dynT, strT, idx, D, DEPTH, MARK, V, N, I, E, P, KS, VS, ENTS, deeper, bailIfPending } = o;
  // Own-key ORDER, through the one helper that defines it. The
  // receiver is an OBJ, so this walk cannot throw. Where island
  // getters exist (unit A2) it is objWalk's raw entries mode, which
  // hands an accessor member back as its cell (rendered `[Getter]`
  // below, Node's text) instead of calling the getter.
  c.localGet(D);
  // Object.entries mode; symbol-keyed entries after the string keys
  c.i32Const((dyn.accessorsLive ? 3 : 2) | (dyn.symLive ? 8 : 0));
  c.call(dyn.objWalk());
  c.localSet(ENTS);
  dyn.arrPayload(c, (x) => x.localGet(ENTS));
  c.localSet(V);
  dyn.arrLen(c, (x) => x.localGet(V));
  c.localSet(N);
  c.i32Const(0);
  c.localSet(I);
  c.block();
  c.loop();
  c.localGet(I);
  c.localGet(N);
  c.i32GeS();
  c.brIf(1);
  dyn.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "pair");
  c.localSet(E);
  dyn.arrPayload(c, (x) => x.localGet(E));
  c.localSet(P);
  // Key and value are both rendered into their OWN regions, closed
  // before the entry's region opens — C's order (it computes `val`
  // before initializing the entry buffer), and the one that keeps
  // this walker out of the nested-open-region case entirely.
  dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
  c.structGet(dynT, DYN_REF);
  emitFlatCast(c, strT);
  if (dyn.symLive) {
    // a symbol's reserved key prints as `[Symbol(desc)]`
    c.localTee(KS);
    c.call(dyn.reservedKey());
    c.ifResult(this.deps.strRef());
    c.localGet(KS);
    c.call(dyn.symKeyText());
    c.else_();
    c.localGet(KS);
    c.call(this.key());
    c.end();
  } else {
    c.call(this.key());
  }
  c.localSet(KS);
  dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
  deeper();
  c.localGet(DEPTH);
  c.call(idx);
  c.localSet(VS);
  bailIfPending();
  c.globalGet(this.len());
  c.localSet(MARK);
  c.localGet(KS);
  c.call(this.ibPuts());
  this.deps.lit(c, ": ");
  c.call(this.ibPuts());
  c.localGet(VS);
  c.call(this.ibPuts());
  c.localGet(MARK);
  c.call(this.ibTakeV());
  c.i32Const(0); // a property entry is never the grid's number case
  c.call(this.entry());
  c.localGet(I);
  c.i32Const(1);
  c.i32Add();
  c.localSet(I);
  c.br(0);
  c.end();
  c.end();
}
