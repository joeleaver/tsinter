/* Accessor cells of the records that carry accessors (GH #1366, frontend
 * lowering/carried-accessors.ts): what such a record's member becomes in a
 * dynamic object made from it, or in a live view's entry table.
 *
 * The cell is the one jsOp defineGetter makes (dynb/linked-objects.ts), so
 * every reader that calls a getter where Node does, and every one that
 * must not, already knows it. Its number says which halves the accessor
 * has. Only in modules without other accessors and without the object
 * model (`DynBuilder.carriedLive`): there no reader refuses a cell, and a
 * write through the dynamic value replaces it (a setter does not run). */
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_NUM } from "./dynb/layout.js";
import { I32 } from "./module.js";

/** A cell's number: a getter alone is 1. */
const CELL_SETTER = 2;
const CELL_PAIR = 3;

/** A live view's hidden members: the accessor's halves, for the key that
 * follows (the frontend's carried-uses.ts answers them). */
const VIEW_GET = "\0get:";
const VIEW_SET = "\0set:";

/** %w.dyn.carriedCell(value, getter, i32 has a setter) → the accessor's
 * cell, or `value` when it has neither half. */
function carriedCell(b: DynBuilder): number {
  return b.cached("carriedCell", [b.dynRef(), b.dynRef(), I32], [b.dynRef()], (idx) => {
    const c = new Code();
    const HALVES = 3;
    c.localGet(1);
    c.structGet(b.dynT(), DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.localGet(2);
    c.i32Const(1);
    c.i32Shl();
    c.i32Or();
    c.localTee(HALVES);
    c.ifResult(b.dynRef());
    c.i32Const(DK.JSVAL);
    c.localGet(HALVES);
    c.f64ConvertI32U();
    c.localGet(1);
    c.structNew(b.dynT());
    c.else_();
    c.localGet(0);
    c.end();
    b.mb.setBody(idx, [I32], c.bytes());
  });
}

/** With (value box, getter box, has a setter) on the stack: the member's box. */
export function emitCarriedCell(b: DynBuilder, c: Code): void {
  c.call(carriedCell(b));
}

/** %w.dyn.viewCell(view, key) → the member as an entry holds it: an
 * accessor's cell, its getter not called, else its value. */
export function viewCell(b: DynBuilder): number {
  return b.cached("viewCell", [b.dynRef(), b.deps.strRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    const CELL = 2;
    const half = (prefix: string): void => {
      c.localGet(0);
      b.deps.lit(c, prefix);
      c.localGet(1);
      c.call(b.deps.concat());
      c.call(b.viewGetK());
    };
    c.globalGet(b.undefinedGlobal());
    half(VIEW_GET);
    half(VIEW_SET);
    c.structGet(b.dynT(), DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Ne();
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

/** With a cell on the stack: has it no getter? */
export function emitSetterOnly(b: DynBuilder, c: Code): void {
  c.structGet(b.dynT(), DYN_NUM);
  c.f64Const(CELL_SETTER);
  c.f64Eq();
}

/** With a cell on the stack: console.log's text for it. */
export function emitCellLabel(b: DynBuilder, c: Code): void {
  c.call(
    b.cached("carriedLabel", [b.dynRef()], [b.deps.strRef()], (idx) => {
      const x = new Code();
      for (const [halves, label] of [[CELL_PAIR, "[Getter/Setter]"], [CELL_SETTER, "[Setter]"]] as const) {
        x.localGet(0);
        x.structGet(b.dynT(), DYN_NUM);
        x.f64Const(halves);
        x.f64Eq();
        x.ifVoid();
        b.deps.lit(x, label);
        x.return_();
        x.end();
      }
      b.deps.lit(x, "[Getter]");
      b.mb.setBody(idx, [], x.bytes());
    }),
  );
}

/** With a raw entry on the stack, at a reader of typed values: what its
 * getter answers (undefined with the exception pending when it throws). */
export function emitCellValue(b: DynBuilder, c: Code): void {
  c.call(
    b.cached("carriedValue", [b.dynRef()], [b.dynRef()], (idx) => {
      const x = new Code();
      x.localGet(0);
      b.isAccessorCell(x);
      x.i32Eqz();
      x.ifVoid();
      x.localGet(0);
      x.return_();
      x.end();
      x.globalGet(b.undefinedGlobal());
      x.localGet(0);
      x.call(b.callGetter());
      x.localTee(1);
      x.refIsNull();
      x.ifVoid();
      x.globalGet(b.undefinedGlobal());
      x.return_();
      x.end();
      x.localGet(1);
      b.mb.setBody(idx, [b.dynRef()], x.bytes());
    }),
  );
}
