/* util.inspect's ARRAY ITEMS over a dynamic array, holes included (GH #214
 * H1; Node v24's formatArray and formatSpecialArray, lib/internal/util/
 * inspect.js). Moved out of inspb/dyn-walk.ts's `%w.insp.dyn` ARR arm with the
 * hole handling, so that file does not grow.
 *
 * Node's rule: at most maxArrayLength (100) OUTPUT entries. A present
 * element is one entry; a run of consecutive holes is ONE entry, "<N empty
 * items>" ("<1 empty item>" singular). When the entries reach the limit
 * with elements left, the tail is "... N more items", N counted from the
 * first element not shown; a trailing run of holes is its own entry while
 * there is room.
 *
 * The grid flag of entry k (padStart vs padEnd, groupArrayElements) is
 * `typeof value[k] === 'number'` — the element at the entry's OUTPUT
 * position, which after a run of holes is not the element it renders. */
import type { Code } from "./code.js";
import { Code as CodeImpl } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND } from "./dynb/layout.js";
import { F64, I32, type ValType } from "./module.js";

const MAX_ARRAY_LENGTH = 100;

/** The inspect builder's pieces the ARR items need. */
export interface ArrItemsDeps {
  readonly dyn: DynBuilder;
  readonly cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void) => number;
  readonly setBody: (idx: number, locals: ValType[], bytes: Uint8Array) => void;
  readonly strRef: ValType;
  /** The render buffer's length global (a region mark). */
  readonly lenGlobal: number;
  readonly ibPuts: number;
  readonly ibPutc: number;
  readonly ibTake: number;
  readonly f64ToStr: number;
  readonly lit: (c: Code, s: string) => void;
  /** `%w.insp.entry(s, isNum)`. */
  readonly entry: number;
  /** `%w.insp.moreItems(remaining)`. */
  readonly moreItems: number;
}

/** The `%w.insp.dyn` frame the items loop emits into. */
export interface ArrItemsFrame {
  readonly c: Code;
  /** Locals: the payload vector, its length, the array cursor, the
   * output limit, the current slot, the output count, a run's end. */
  readonly V: number;
  readonly N: number;
  readonly I: number;
  readonly SHOWN: number;
  readonly E: number;
  readonly OC: number;
  readonly J: number;
  /** Renders the present element in local E and leaves its rendering on
   * the stack (bailing out of the helper if it threw). */
  readonly renderPresent: () => void;
}

/** `%w.insp.emptyItems(n) → str`: "<n empty items>", singular at 1. */
function emptyItems(d: ArrItemsDeps): number {
  return d.cached("emptyItems", [F64], [d.strRef], (idx) => {
    const c = new CodeImpl();
    const NUM = 0;
    const MARK = 1;
    c.globalGet(d.lenGlobal);
    c.localSet(MARK);
    d.lit(c, "<");
    c.call(d.ibPuts);
    c.localGet(NUM);
    c.call(d.f64ToStr);
    c.call(d.ibPuts);
    d.lit(c, " empty item");
    c.call(d.ibPuts);
    c.localGet(NUM);
    c.f64Const(1);
    c.f64Gt();
    c.ifVoid();
    c.i32Const(0x73); // 's'
    c.call(d.ibPutc);
    c.end();
    c.i32Const(0x3e); // '>'
    c.call(d.ibPutc);
    c.localGet(MARK);
    c.call(d.ibTake);
    d.setBody(idx, [I32], c.bytes());
  });
}

/** i32: is `value[k]` a number, for the entry at output position k (the
 * local `pos`)? A hole or a position past the end is not. */
export function emitNumAt(d: ArrItemsDeps, f: Pick<ArrItemsFrame, "c" | "V" | "N">, pos: number): void {
  const { c, V, N } = f;
  c.localGet(pos);
  c.localGet(N);
  c.i32LtU();
  c.ifResult(I32);
  d.dyn.arrGet(c, (x) => x.localGet(V), (x) => x.localGet(pos));
  c.structGet(d.dyn.dynT(), DYN_KIND);
  c.i32Const(DK.NUM);
  c.i32Eq();
  c.else_();
  c.i32Const(0);
  c.end();
}

/** The items: every entry through `entry`. Leaves OC = the number of
 * entries pushed (the "... more items" one included) — the caller's
 * grid test reads it. */
export function emitArrItems(d: ArrItemsDeps, f: ArrItemsFrame): void {
  const { c, V, N, I, SHOWN, E, OC, J } = f;
  /** One entry: the string on the stack, its grid flag from position OC. */
  const entry = (): void => {
    emitNumAt(d, f, OC);
    c.call(d.entry);
    c.localGet(OC);
    c.i32Const(1);
    c.i32Add();
    c.localSet(OC);
  };
  // shown = min(n, 100): the output limit
  c.localGet(N);
  c.i32Const(MAX_ARRAY_LENGTH);
  c.i32LtS();
  c.ifResult(I32);
  c.localGet(N);
  c.else_();
  c.i32Const(MAX_ARRAY_LENGTH);
  c.end();
  c.localSet(SHOWN);
  c.i32Const(0);
  c.localSet(I);
  c.i32Const(0);
  c.localSet(OC);
  c.block();
  c.loop();
  c.localGet(I);
  c.localGet(N);
  c.i32GeS();
  c.localGet(OC);
  c.localGet(SHOWN);
  c.i32GeS();
  c.i32Or();
  c.brIf(1);
  d.dyn.arrHas(c, (x) => x.localGet(V), (x) => x.localGet(I));
  c.localTee(E);
  c.refIsNull();
  c.ifVoid();
  // A run of holes [I, J): one entry.
  emitHoleRun(d, c, V, N, I, J);
  entry();
  c.localGet(J);
  c.localSet(I);
  c.else_();
  f.renderPresent();
  entry();
  c.localGet(I);
  c.i32Const(1);
  c.i32Add();
  c.localSet(I);
  c.end();
  c.br(0);
  c.end();
  c.end();
  // Elements left once the limit is reached: "... N more items".
  c.localGet(I);
  c.localGet(N);
  c.i32LtS();
  c.ifVoid();
  c.localGet(N);
  c.localGet(I);
  c.i32Sub();
  c.f64ConvertI32S();
  c.call(d.moreItems);
  entry();
  c.end();
}

/** The run of holes starting at slot I (a hole): sets J to the run's end
 * and leaves its "<n empty items>" text on the stack. */
function emitHoleRun(d: ArrItemsDeps, c: Code, V: number, N: number, I: number, J: number): void {
  c.localGet(I);
  c.localSet(J);
  c.block();
  c.loop();
  c.localGet(J);
  c.localGet(N);
  c.i32GeS();
  c.brIf(1);
  d.dyn.arrHas(c, (x) => x.localGet(V), (x) => x.localGet(J));
  c.refIsNull();
  c.i32Eqz();
  c.brIf(1);
  c.localGet(J);
  c.i32Const(1);
  c.i32Add();
  c.localSet(J);
  c.br(0);
  c.end();
  c.end();
  c.localGet(J);
  c.localGet(I);
  c.i32Sub();
  c.f64ConvertI32S();
  c.call(emptyItems(d));
}

/** One item of an assert-message array (`cfValue`'s ARR arm, which shows
 * every element: assert's inspect options have maxArrayLength Infinity).
 * A run of holes prints as one "<n empty items>" item and leaves I on the
 * run's LAST slot, so the caller's separator test and step stay as they
 * are for a present element. */
export function emitCfItem(
  d: ArrItemsDeps,
  f: { readonly c: Code; readonly V: number; readonly N: number; readonly I: number; readonly J: number },
  renderPresent: () => void,
): void {
  const { c, V, N, I, J } = f;
  d.dyn.arrHas(c, (x) => x.localGet(V), (x) => x.localGet(I));
  c.refIsNull();
  c.ifVoid();
  emitHoleRun(d, c, V, N, I, J);
  c.call(d.ibPuts);
  c.localGet(J);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(I);
  c.else_();
  renderPresent();
  c.end();
}
