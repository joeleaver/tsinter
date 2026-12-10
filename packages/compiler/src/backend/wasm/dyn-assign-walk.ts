/* The member walk of `Object.assign` (and of the object rest copy) over a
 * plain-object (OBJ) source, as CopyDataProperties does it (GH #214 H2
 * review): the source's own keys are listed ONCE, up front, in Node's
 * order (array indices ascending, then creation order, then the symbol
 * keys); then, key by key, the member is looked up AGAIN in the source's
 * enumerable table and copied — read (Get) and written (Set) — before the
 * next key is looked at. So a getter sees every earlier write, a key a
 * getter deleted or made non-enumerable since the listing is skipped, one
 * it made enumerable is copied, and a value it changed is read as it is
 * now.
 *
 * Program code can run during the walk only where accessors are live (a
 * getter on the source, a setter on the target); elsewhere the callers
 * keep their direct pass over the entry table, which is the same walk
 * when nothing can change the source under it. */
import type { DynBuilder } from "./dyn.js";
import { DYN_REF, ENTRY_KEY, OBJ_ENTRIES, OBJ_LEN } from "./dynb/layout.js";
import { Code } from "./code.js";
import { I32, type ValType } from "./module.js";
import { emitFlatCast } from "./stringsb/flat.js";

/** The function locals the walk uses, in the caller's frame. */
export interface OwnEnumWalkLocals {
  /** ref null dyn: the key listing's box (then the symbol keys' box). */
  list: number;
  /** ref null $arr: the key listing's vector. */
  keys: number;
  /** i32: the bound of the loop running. */
  n: number;
  /** i32: the cursor over the listing. */
  i: number;
  /** i32: one past where the last key was found — where the next key
   * usually is, so an unchanged source costs one compare a key. */
  j: number;
  /** i32: the current key's index in the enumerable table, or -1. */
  idx: number;
  /** ref null str: the current key. */
  k: number;
  /** ref null entry: the member the body copies. */
  e: number;
}

/** The locals' types, in OwnEnumWalkLocals' order from `list`, for a
 * caller that lays them out consecutively (ownEnumWalkLocalsAt). */
export function ownEnumWalkLocalTypes(b: DynBuilder): ValType[] {
  return [b.dynRef(), b.arrRef(), I32, I32, I32, I32, b.arrKit().deps.strRef(), b.entryRef()];
}

/** Consecutive locals from `first`, typed by ownEnumWalkLocalTypes. */
export function ownEnumWalkLocalsAt(first: number): OwnEnumWalkLocals {
  return { list: first, keys: first + 1, n: first + 2, i: first + 3, j: first + 4, idx: first + 5, k: first + 6, e: first + 7 };
}

/** Walks the OBJ source in local `src` (already its user view, GH #193):
 * `body` runs once per member still own and enumerable at its turn, with
 * that member's entry in `L.e`. Where listing the keys leaves an error
 * pending, `onPending` pushes the enclosing function's null answer and it
 * returns. */
export function emitOwnEnumWalk(
  b: DynBuilder,
  c: Code,
  src: number,
  L: OwnEnumWalkLocals,
  onPending: (c: Code) => void,
  body: (c: Code) => void,
): void {
  const deps = b.arrKit().deps;
  const objT = b.objT();
  const entries = b.entriesArrayType();
  const entryT = b.entryT();
  const listInto = (mode: number | "names"): void => {
    c.localGet(src);
    if (mode === "names") c.call(b.om.ownNames());
    else {
      c.i32Const(mode);
      c.call(b.objWalk());
    }
    c.localTee(L.list);
    c.refIsNull();
    c.ifVoid();
    onPending(c);
    c.return_();
    c.end();
  };
  const keyAt = (vec: (c: Code) => void): void => {
    b.arrOwn(c, vec, (x) => x.localGet(L.i), "keys");
    c.structGet(b.dynT(), DYN_REF);
    emitFlatCast(c, deps.strType());
  };
  const loop = (bound: (c: Code) => void, step: () => void): void => {
    c.i32Const(0);
    c.localSet(L.i);
    bound(c);
    c.localSet(L.n);
    c.block();
    c.loop();
    c.localGet(L.i);
    c.localGet(L.n);
    c.i32GeU();
    c.brIf(1);
    step();
    c.localGet(L.i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(L.i);
    c.br(0);
    c.end();
    c.end();
  };

  // The listing. With the object model, every own string key (the
  // non-enumerable ones too: a getter may make one enumerable before its
  // turn), then the symbol keys, which ownNames does not list; a
  // non-enumerable symbol key cannot become enumerable (om/descriptors.ts
  // defineOn stops that by name), so the enumerable ones suffice.
  // Without the object model every own key is enumerable and stays so.
  if (b.objModelLive) {
    listInto("names");
    b.arrPayload(c, (x) => x.localGet(L.list));
    c.localSet(L.keys);
    if (b.symLive) {
      listInto(8);
      const syms = (x: Code): void => b.arrPayload(x, (y) => y.localGet(L.list));
      loop((x) => b.arrLen(x, syms), () => {
        keyAt(syms);
        c.call(b.reservedKey());
        c.ifVoid();
        c.localGet(L.keys);
        b.arrOwn(c, syms, (x) => x.localGet(L.i), "keys");
        c.call(deps.arrPush());
        c.end();
      });
    }
  } else {
    listInto(b.symLive ? 8 : 0);
    b.arrPayload(c, (x) => x.localGet(L.list));
    c.localSet(L.keys);
  }

  // The copy, one key at a time.
  const table = (x: Code): void => {
    b.objPayload(x, (y) => y.localGet(src));
    x.structGet(objT, OBJ_ENTRIES);
  };
  c.i32Const(0);
  c.localSet(L.j);
  loop((x) => b.arrLen(x, (y) => y.localGet(L.keys)), () => {
    keyAt((x) => x.localGet(L.keys));
    c.localSet(L.k);
    // Where the last key was found, one on: the usual place.
    c.i32Const(-1);
    c.localSet(L.idx);
    c.localGet(L.j);
    b.objPayload(c, (x) => x.localGet(src));
    c.structGet(objT, OBJ_LEN);
    c.i32LtU();
    c.ifVoid();
    table(c);
    c.localGet(L.j);
    c.arrayGet(entries);
    c.structGet(entryT, ENTRY_KEY);
    c.localGet(L.k);
    c.call(deps.strEq());
    c.ifVoid();
    c.localGet(L.j);
    c.localSet(L.idx);
    c.end();
    c.end();
    // Anywhere else in the table; absent (deleted, or now
    // non-enumerable) is skipped.
    c.localGet(L.idx);
    c.i32Const(0);
    c.i32LtS();
    c.ifVoid();
    b.objPayload(c, (x) => x.localGet(src));
    c.localGet(L.k);
    c.call(enumIdx(b));
    c.localSet(L.idx);
    c.end();
    c.localGet(L.idx);
    c.i32Const(0);
    c.i32GeS();
    c.ifVoid();
    c.localGet(L.idx);
    c.i32Const(1);
    c.i32Add();
    c.localSet(L.j);
    table(c);
    c.localGet(L.idx);
    c.arrayGet(entries);
    c.localSet(L.e);
    body(c);
    c.end();
  });
}

/** `%w.dyn.enumIdx(obj, key) → i32`: the key's index in the object's
 * enumerable (main) entry table, or -1. */
function enumIdx(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("enumIdx", [b.objRef(), k.deps.strRef()], [I32], (idx) => {
    const objT = b.objT();
    const c = new Code();
    const I = 2;
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(0);
    c.structGet(objT, OBJ_LEN);
    c.i32GeU();
    c.brIf(1);
    c.localGet(0);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(I);
    c.arrayGet(b.entriesArrayType());
    c.structGet(b.entryT(), ENTRY_KEY);
    c.localGet(1);
    c.call(k.deps.strEq());
    c.ifVoid();
    c.localGet(I);
    c.return_();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.i32Const(-1);
    k.mb.setBody(idx, [I32], c.bytes());
  });
}

/** The member walk over the OBJ source in local `src`, whichever form the
 * module needs: where accessors are live, emitOwnEnumWalk with `walk`'s
 * locals (copied into `table.e` for the body); elsewhere nothing can
 * change the source under the copy, so a direct pass over its entry table
 * with `table`'s locals. `body` runs once per member, its entry in
 * `table.e`. */
export function emitObjMemberWalk(
  b: DynBuilder,
  c: Code,
  src: number,
  table: { n: number; i: number; e: number },
  walk: OwnEnumWalkLocals | undefined,
  onPending: (c: Code) => void,
  body: (c: Code) => void,
): void {
  if (b.accessorsLive) {
    if (walk === undefined) throw new Error("emitObjMemberWalk: accessors are live but no walk locals were laid out");
    emitOwnEnumWalk(b, c, src, walk, onPending, (x) => {
      x.localGet(walk.e);
      x.localSet(table.e);
      body(x);
    });
    return;
  }
  const objT = b.objT();
  b.objPayload(c, (x) => x.localGet(src));
  c.structGet(objT, OBJ_LEN);
  c.localSet(table.n);
  c.i32Const(0);
  c.localSet(table.i);
  c.block();
  c.loop();
  c.localGet(table.i);
  c.localGet(table.n);
  c.i32GeU();
  c.brIf(1);
  b.objPayload(c, (x) => x.localGet(src));
  c.structGet(objT, OBJ_ENTRIES);
  c.localGet(table.i);
  c.arrayGet(b.entriesArrayType());
  c.localSet(table.e);
  body(c);
  c.localGet(table.i);
  c.i32Const(1);
  c.i32Add();
  c.localSet(table.i);
  c.br(0);
  c.end();
  c.end();
}
