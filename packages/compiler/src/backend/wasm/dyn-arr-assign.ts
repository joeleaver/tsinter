/* `Object.assign(target, src)` onto a dynamic ARRAY or a view (a typed
 * value shared as a dynamic one, S115): the source's own enumerable
 * members, in order, each written through `keySet` — so an index key
 * writes the element (past the end leaving holes, GH #214 H2), `length`
 * truncates or grows, and any other key stops by name where Node adds an
 * expando (SEMANTICS.md S016: the array has no property table). A view's
 * writes go through its accessors' checks the same way. */
import { DK, DYN_KIND, DYN_REF, type DynBuilder } from "./dyn.js";
import { Code } from "./code.js";
import { I32 } from "./module.js";
import { emitFlatCast } from "./strings.js";

/** The function locals the copy uses (the caller's frame: param 0 is the
 * target, param 1 the source). */
export interface AssignLocals {
  /** ref null vec: the source's [key, value] pairs. */
  pairs: number;
  /** i32: their count. */
  n: number;
  /** i32: the cursor. */
  i: number;
  /** ref null dyn: one pair. */
  p: number;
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

/** `%w.dyn.assignArr(target, src) → target`: Object.assign onto a
 * dynamic ARRAY target (dyn.ts assignRaw's ARR arm). */
export function assignArr(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("assignArr", [b.dynRef(), b.dynRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    emitAssignByKeySet(b, c, { pairs: 2, n: 3, i: 4, p: 5 });
    k.mb.setBody(idx, [b.arrRef(), I32, I32, b.dynRef()], c.bytes());
  });
}
