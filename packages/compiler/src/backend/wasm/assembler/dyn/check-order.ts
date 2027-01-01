/* The own-key order a dynamic object checked into a record shape keeps
 * (GH #227 for index-signature records, GH #633 for a declared shape whose
 * records keep their own order). */
import { isArrayIndexKey, recordOrderFields, type IrRecordShape, type SrcLoc } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN } from "../../dynb/layout.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { RecordInfo, WalkerCtx } from "../state.js";

/** Emits the store of dynamic object `o`'s key order into the record `r`
 * just built from it (both locals of `w`): a presence flag and a field
 * number per declared key, integer keys ascending first and the rest in the
 * source's entry order, and on an index-signature shape a marker per
 * non-index added key. The order is stored only when it is not the fast
 * path's: keys out of declared order, an optional key holding undefined, an
 * added key before a declared one (`undefinedOnly`: an optional key holding
 * undefined alone). False when the module has no number[]. */
export function emitCheckedOrder(asm: Assembler, w: WalkerCtx, shape: IrRecordShape, info: RecordInfo & { order: number }, o: number, r: number, loc: SrcLoc | undefined, undefinedOnly = false): boolean {
  const c = w.c;
  const dyn = asm.dyn;
  const objT = dyn.objT();
  const entries = dyn.entriesArrayType();
  const entryT = dyn.entryT();
  const vec = asm.vecInfoFor({ kind: "array", elem: { kind: "f64" } }, loc);
  if (vec === null) return false;
  const fields = recordOrderFields(shape);
  const oN = asm.wlocal(w, I32);
  const oI = asm.wlocal(w, I32);
  const oE = asm.wlocal(w, dyn.entryRef());
  const order = asm.wlocal(w, asm.vecs.vecRef(vec));
  const saw = asm.wlocal(w, I32); // an added key came before
  const re = asm.wlocal(w, I32); // the order is not the fast path's
  const last = asm.wlocal(w, I32); // the last declared key's number
  const addField = (j: number): void => {
    c.localGet(order);
    c.structGet(vec.struct, 1);
    c.i32Const(j);
    c.f64Const(1);
    c.arraySet(vec.bufType);
    c.localGet(order);
    c.f64Const(j);
    c.call(asm.vecs.pushOne(vec));
  };
  const setRe = (): void => {
    c.i32Const(1);
    c.localSet(re);
  };
  c.localGet(o);
  c.structGet(objT, OBJ_LEN);
  c.localSet(oN);
  c.f64Const(fields.length);
  c.call(asm.vecs.newLen(vec));
  c.localSet(order);
  c.i32Const(0);
  c.localSet(saw);
  c.i32Const(0);
  c.localSet(re);
  c.i32Const(-1);
  c.localSet(last);
  // JavaScript lists integer keys first, ascending, whenever they came
  fields.forEach((f, j) => {
    if (!isArrayIndexKey(f.name)) return;
    c.localGet(o);
    asm.pushStrLitInto(c, f.name);
    c.call(dyn.objGet());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    addField(j);
    c.end();
  });
  c.i32Const(0);
  c.localSet(oI);
  c.block();
  c.loop();
  c.localGet(oI);
  c.localGet(oN);
  c.i32GeU();
  c.brIf(1);
  c.localGet(o);
  c.structGet(objT, OBJ_ENTRIES);
  c.localGet(oI);
  c.arrayGet(entries);
  c.localSet(oE);
  c.block(); // $next
  fields.forEach((f, j) => {
    c.localGet(oE);
    c.structGet(entryT, ENTRY_KEY);
    asm.pushStrLitInto(c, f.name);
    c.call(asm.strEqHelper());
    c.ifVoid();
    if (f.optional === true) {
      // the fast path has no key for an optional field holding undefined
      c.localGet(oE);
      c.structGet(entryT, ENTRY_VALUE);
      dyn.guardCell(c);
      c.structGet(dyn.dynT(), DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifVoid();
      setRe();
      c.end();
    }
    if (!isArrayIndexKey(f.name)) {
      // first sighting: flag, append, note a reorder
      c.localGet(order);
      c.structGet(vec.struct, 1);
      c.i32Const(j);
      asm.vecs.emitElemRead(c, vec);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      addField(j);
      if (!undefinedOnly) {
        c.localGet(saw);
        c.localGet(last);
        c.i32Const(j);
        c.i32GtS();
        c.i32Or();
        c.ifVoid();
        setRe();
        c.end();
      }
      c.i32Const(j);
      c.localSet(last);
      c.end();
    }
    c.br(1); // $next
    c.end();
  });
  if (shape.indexValue !== undefined) {
    // an added key: a marker unless it is an index key
    c.localGet(oE);
    c.structGet(entryT, ENTRY_KEY);
    c.call(dyn.idxKey());
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    c.localGet(order);
    c.f64Const(-1);
    c.call(asm.vecs.pushOne(vec));
    c.i32Const(1);
    c.localSet(saw);
    c.else_();
    // an index added key: the fast path holds none
    setRe();
    c.end();
  }
  c.end(); // $next
  c.localGet(oI);
  c.i32Const(1);
  c.i32Add();
  c.localSet(oI);
  c.br(0);
  c.end();
  c.end();
  c.localGet(re);
  c.ifVoid();
  c.localGet(r);
  c.localGet(order);
  c.structSet(info.struct, info.order);
  c.end();
  return true;
}
