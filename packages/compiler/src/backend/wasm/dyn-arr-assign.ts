/* `Object.assign(target, src)` onto a dynamic ARRAY or a view (a typed
 * value shared as a dynamic one, S115): the source's own enumerable
 * members, in order, each written through `keySet` — so an index key
 * writes the element (past the end leaving holes, GH #214 H2), `length`
 * truncates or grows, and any other key stops by name where Node adds an
 * expando (SEMANTICS.md S016: the array has no property table). A view's
 * writes go through its accessors' checks the same way. A plain-object
 * source whose getters can run is copied a member at a time, each read
 * then written before the next key is looked at (dyn-assign-walk.ts), as
 * Node does; any other source cannot change under the copy, so its
 * members are listed and then written. */
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_REF, ENTRY_KEY, ENTRY_VALUE } from "./dynb/layout.js";
import { emitOwnEnumWalk, ownEnumWalkLocalTypes, ownEnumWalkLocalsAt, type OwnEnumWalkLocals } from "./dyn-assign-walk.js";
import { Code } from "./code.js";
import { I32, type ValType } from "./module.js";
import { emitFlatCast } from "./stringsb/flat.js";

/** The function locals the copy uses (the caller's frame: param 0 is the
 * target, param 1 the source). */
export interface AssignLocals {
  /** ref null vec: the source's [key, value] pairs. */
  pairs: number;
  /** i32: their count. */
  n: number;
  /** i32: the cursor. */
  i: number;
  /** ref null dyn: one pair, or one member's value. */
  p: number;
  /** The member walk's locals (a plain-object source). */
  walk: OwnEnumWalkLocals;
}

/** The locals emitAssignByKeySet uses, from local 2 (after the two
 * parameters): their types, and where each is. */
export function assignFrame(b: DynBuilder): { types: ValType[]; L: AssignLocals } {
  return {
    types: [b.arrRef(), I32, I32, b.dynRef(), ...ownEnumWalkLocalTypes(b)],
    L: { pairs: 2, n: 3, i: 4, p: 5, walk: ownEnumWalkLocalsAt(6) },
  };
}

/** Emits the copy and RETURNS from the caller's function: the target, or
 * null with the error pending when a write threw. A nullish source copies
 * nothing (Node skips it). */
export function emitAssignByKeySet(b: DynBuilder, c: Code, L: AssignLocals): void {
  const dynT = b.dynT();
  const deps = b.arrKit().deps;
  c.localGet(1);
  c.structGet(dynT, DYN_KIND);
  c.i32Const(DK.UNDEF);
  c.i32Eq();
  c.localGet(1);
  c.structGet(dynT, DYN_KIND);
  c.i32Const(DK.NULL);
  c.i32Eq();
  c.i32Or();
  c.ifVoid();
  c.localGet(0);
  c.return_();
  c.end();
  if (b.accessorsLive) emitObjSourceArm(b, c, L);
  c.localGet(1);
  c.i32Const(b.symLive ? 10 : 2); // entries, symbol keys too (CopyDataProperties)
  c.call(b.objWalkUser());
  c.localTee(L.p);
  c.refIsNull();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  b.arrPayload(c, (x) => x.localGet(L.p));
  c.localSet(L.pairs);
  b.arrLen(c, (x) => x.localGet(L.pairs));
  c.localSet(L.n);
  c.i32Const(0);
  c.localSet(L.i);
  c.block();
  c.loop();
  c.localGet(L.i);
  c.localGet(L.n);
  c.i32GeU();
  c.brIf(1);
  b.arrOwn(c, (x) => x.localGet(L.pairs), (x) => x.localGet(L.i), "pair");
  c.localSet(L.p);
  c.localGet(0);
  b.arrOwn(c, (x) => b.arrPayload(x, (y) => y.localGet(L.p)), (x) => x.i32Const(0), "pair");
  c.structGet(dynT, DYN_REF);
  emitFlatCast(c, deps.strType());
  b.arrOwn(c, (x) => b.arrPayload(x, (y) => y.localGet(L.p)), (x) => x.i32Const(1), "pair");
  c.call(b.keySet());
  c.globalGet(deps.excKind());
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  c.localGet(L.i);
  c.i32Const(1);
  c.i32Add();
  c.localSet(L.i);
  c.br(0);
  c.end();
  c.end();
  c.localGet(0);
  c.return_();
}

/** A plain-object source where a getter can run: member by member, the
 * getter's answer (`this` = the source) written before the next key is
 * looked at. Returns from the caller's function. */
function emitObjSourceArm(b: DynBuilder, c: Code, L: AssignLocals): void {
  const dynT = b.dynT();
  const entryT = b.entryT();
  const deps = b.arrKit().deps;
  c.localGet(1);
  c.structGet(dynT, DYN_KIND);
  c.i32Const(DK.OBJ);
  c.i32Eq();
  c.ifVoid();
  // GH #193: an error's encoding copies as its user view.
  b.boxObj(c, (x) => {
    b.objPayload(x, (y) => y.localGet(1));
    x.call(b.errUserView());
  });
  c.localSet(1);
  emitOwnEnumWalk(b, c, 1, L.walk, (x) => x.refNull(dynT), (x) => {
    x.localGet(L.walk.e);
    x.structGet(entryT, ENTRY_VALUE);
    x.localSet(L.p);
    b.resolveCellInto(x, 1, L.p, (y) => y.refNull(dynT));
    x.localGet(0);
    x.localGet(L.walk.e);
    x.structGet(entryT, ENTRY_KEY);
    x.localGet(L.p);
    x.call(b.keySet());
    x.globalGet(deps.excKind());
    x.ifVoid();
    x.refNull(dynT);
    x.return_();
    x.end();
  });
  c.localGet(0);
  c.return_();
  c.end();
}

/** `%w.dyn.assignArr(target, src) → target`: Object.assign onto a
 * dynamic ARRAY target (dyn.ts assignRaw's ARR arm). */
export function assignArr(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("assignArr", [b.dynRef(), b.dynRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    const { types, L } = assignFrame(b);
    emitAssignByKeySet(b, c, L);
    k.mb.setBody(idx, types, c.bytes());
  });
}
