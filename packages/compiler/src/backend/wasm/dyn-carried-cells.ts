/* Accessor cells of the records that carry accessors (GH #1366, frontend
 * lowering/carried-accessors.ts): what such a record's member becomes in a
 * dynamic object made from it, or in a live view's entry table.
 *
 * The cell is the object model's own (om/cells.ts), so its readers, writers
 * and printers treat it as they do any accessor; a module that turns such a
 * record dynamic has the object model on (assembler/init.ts). It is marked,
 * for the readers of typed values that refuse a program's own accessor by
 * name: this one stands for a plain field there, and answers. */
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_NUM } from "./dynb/layout.js";

const CARRIED = 1;

/** A live view's hidden members: the accessor's halves, for the key that
 * follows (the frontend's carried-uses.ts answers them). */
const VIEW_GET = "\0get:";
const VIEW_SET = "\0set:";

/** With (value, getter, setter) boxes on the stack: the accessor's cell, or
 * `value` when neither half is a function. */
export function emitCarriedCell(b: DynBuilder, c: Code): void {
  c.call(
    b.cached("carriedCell", [b.dynRef(), b.dynRef(), b.dynRef()], [b.dynRef()], (idx) => {
      const x = new Code();
      for (const half of [1, 2]) {
        x.localGet(half);
        x.structGet(b.dynT(), DYN_KIND);
        x.i32Const(DK.FUNC);
        x.i32Eq();
      }
      x.i32Or();
      x.ifResult(b.dynRef());
      b.om.pushCell(x, 1, 2, CARRIED);
      x.else_();
      x.localGet(0);
      x.end();
      b.mb.setBody(idx, [], x.bytes());
    }),
  );
}

/** %w.dyn.viewCell(view, key) → the member as an entry holds it: an
 * accessor's cell, its getter not called, else its value. */
export function viewCell(b: DynBuilder): number {
  return b.cached("viewCell", [b.dynRef(), b.deps.strRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    const CELL = 2;
    c.globalGet(b.undefinedGlobal());
    for (const prefix of [VIEW_GET, VIEW_SET]) {
      c.localGet(0);
      b.deps.lit(c, prefix);
      c.localGet(1);
      c.call(b.deps.concat());
      c.call(b.viewGetK());
    }
    emitCarriedCell(b, c);
    c.localTee(CELL);
    c.structGet(b.dynT(), DYN_KIND);
    c.i32Const(DK.JSVAL);
    c.i32Eq();
    c.ifResult(b.dynRef());
    c.localGet(CELL);
    c.else_();
    c.localGet(0);
    c.localGet(1);
    c.call(b.viewGetK());
    c.end();
    b.mb.setBody(idx, [b.dynRef()], c.bytes());
  });
}

/** With a raw entry in local 0 of a reader of typed values: a carried
 * accessor's answer is returned (undefined with the exception pending when
 * its getter throws); anything else goes on. */
export function emitCarriedAnswer(b: DynBuilder, c: Code, scratch: number): void {
  c.localGet(0);
  b.isAccessorCell(c);
  c.ifVoid();
  c.localGet(0);
  c.structGet(b.dynT(), DYN_NUM);
  c.f64Const(CARRIED);
  c.f64Eq();
  c.ifVoid();
  c.globalGet(b.undefinedGlobal());
  c.localGet(0);
  c.call(b.callGetter());
  c.localTee(scratch);
  c.refIsNull();
  c.ifResult(b.dynRef());
  c.globalGet(b.undefinedGlobal());
  c.else_();
  c.localGet(scratch);
  c.end();
  c.return_();
  c.end();
  c.end();
}
