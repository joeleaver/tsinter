/* InspectBuilder part: a composite's frame: begin, entry and the
 * `... N more items` trailer, the ARR items' deps, the Buffer hex
 * form (bufferForm), and popping a frame and pushing its items.
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import type { ArrItemsDeps } from "../inspect-arr-items.js";
import { F64, I32 } from "../module.js";
import { EQ_HEAP, EQ_REF } from "./consts.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspFramesPart = {
  /** `%w.insp.begin(recurse)` — formatRaw's frame entry: `recurseTimes +=
   * 1; ctx.currentDepth = recurseTimes` plus the uniform +2 the children
   * format under (formatProperty's `diff`, which is 2 whenever compact is a
   * number — always, here). A recursion depth of 1 is a fresh TOP-LEVEL
   * value, and resets the per-inspect circular state the way Node's
   * per-call ctx does. */
  begin(): number {
    return this.cached("begin", [F64], [], (idx) => {
      const c = new Code();
      const R = 0;
      c.localGet(R);
      c.f64Const(1);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0);
      c.globalSet(this.nseen());
      c.i32Const(0);
      c.globalSet(this.ncirc());
      c.end();
      // Room for one more frame, keeping the frames already stacked.
      c.globalGet(this.nframes());
      c.i32Const(1);
      c.i32Add();
      c.globalGet(this.nframes());
      c.call(this.growI32("growFbase", () => this.fbase()));
      c.globalGet(this.nframes());
      c.i32Const(1);
      c.i32Add();
      c.globalGet(this.nframes());
      c.call(this.growI32("growFnum", () => this.fnum()));
      c.globalGet(this.fbase());
      c.globalGet(this.nframes());
      c.globalGet(this.nitems());
      c.arraySet(this.i32Arr());
      c.globalGet(this.fnum());
      c.globalGet(this.nframes());
      c.i32Const(1); // all_num starts true
      c.arraySet(this.i32Arr());
      c.globalGet(this.nframes());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.nframes());
      c.localGet(R);
      c.globalSet(this.curDepth());
      c.globalGet(this.indentGlobal());
      c.i32Const(2);
      c.i32Add();
      c.globalSet(this.indentGlobal());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.entry(s, isNum)` — one already-rendered entry. `isNum`
   * mirrors `typeof value[i] === 'number'`, which decides grid grouping's
   * padStart-vs-padEnd order. */
  entry(): number {
    return this.cached("entry", [EQ_REF, I32], [], (idx) => {
      const c = new Code();
      const S = 0;
      const NUM = 1;
      c.globalGet(this.nitems());
      c.i32Const(1);
      c.i32Add();
      c.call(this.growItems());
      c.globalGet(this.items());
      c.globalGet(this.nitems());
      c.localGet(S);
      c.arraySet(this.eqArr());
      c.globalGet(this.nitems());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.nitems());
      c.localGet(NUM);
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.fnum());
      c.globalGet(this.nframes());
      c.i32Const(1);
      c.i32Sub();
      c.i32Const(0);
      c.arraySet(this.i32Arr());
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** What inspect-arr-items.ts builds an array's items with. */
  arrItemsDeps(): ArrItemsDeps {
    return {
      dyn: this.deps.dyn(),
      cached: (n, p, r, b) => this.cached(n, p, r, b),
      setBody: (i, l, b) => this.mb.setBody(i, l, b),
      strRef: this.deps.strRef(),
      lenGlobal: this.len(),
      ibPuts: this.ibPuts(),
      ibPutc: this.ibPutc(),
      ibTake: this.ibTake(),
      f64ToStr: this.deps.f64ToStr(),
      lit: (c, t) => this.deps.lit(c, t),
      entry: this.entry(),
      moreItems: this.moreItems(),
    };
  },

  /** `%w.insp.moreItems(remaining)` — remainingText's tail entry. */
  moreItems(): number {
    return this.cached("moreItems", [F64], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const REM = 0;
      const MARK = 1;
      c.globalGet(this.len());
      c.localSet(MARK);
      this.deps.lit(c, "... ");
      c.call(this.ibPuts());
      c.localGet(REM);
      c.call(this.deps.f64ToStr());
      c.call(this.ibPuts());
      this.deps.lit(c, " more item");
      c.call(this.ibPuts());
      c.localGet(REM);
      c.f64Const(1);
      c.f64Gt();
      c.ifVoid();
      c.i32Const(0x73); // 's'
      c.call(this.ibPutc());
      c.end();
      c.localGet(MARK);
      c.call(this.ibTake());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** Pushes the lowercase hex digit CHARACTER for the i32 0-15 value in
   * local D — typed/encoding.ts's own `emitHexDigit`, repeated here for the
   * same reason `kindArm` is: this file needs nothing from that one but
   * the four-line computation. */
  hexDigit(c: Code, D: number): void {
    c.localGet(D);
    c.i32Const(10);
    c.i32LtU();
    c.ifResult(I32);
    c.localGet(D);
    c.i32Const(0x30);
    c.i32Add();
    c.else_();
    c.localGet(D);
    c.i32Const(0x61 - 10);
    c.i32Add();
    c.end();
  },

  /** `%w.insp.bufferForm(bytes)` → `<Buffer aa bb cc>` — `Buffer.prototype
   * [util.inspect.custom]`'s own rendering, NOT the generic dyn walker's
   * composite path: two lowercase hex digits per byte, space-joined, the
   * first `Buffer.INSPECT_MAX_BYTES` (50, Node's default) shown and then
   * `... N more byte(s)` before the closing `>` (measured against Node
   * 24.18 at 50/51/52 bytes to pin the exact truncation boundary and the
   * singular/plural split). An EMPTY buffer still prints the trailing
   * space before `>` — `<Buffer >` — because the space is part of the
   * fixed "<Buffer " prefix, not a separator the loop owns; nothing here
   * special-cases zero length.
   *
   * UNLIKE a plain Uint8Array's rendering (this function's caller's OTHER
   * arm), this ignores `ctx.depth` entirely — measured: a Buffer nested
   * past the default inspect depth still prints its full form where a
   * Uint8Array there substitutes `[Uint8Array]` (Buffer's custom-inspect
   * override runs before the generic depth-cutoff check ever applies) —
   * and needs none of the recursive machinery (`begin`/`entry`/`end`, the
   * seen stack) a composite's rendering does: the bytes are numbers,
   * never references, so a Buffer can never itself be part of a cycle. */
  bufferForm(): number {
    return this.cached("bufferForm", [this.deps.bytesRefU8()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const B = 0;
      const N = 1;
      const I = 2;
      const SHOWN = 3;
      const MARK = 4;
      const BYTE = 5;
      const NIB = 6;
      const MAX_SHOWN = 50;
      // An empty slot's undefined (S119).
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "undefined");
      c.return_();
      c.end();
      c.globalGet(this.len());
      c.localSet(MARK);
      this.deps.lit(c, "<Buffer ");
      c.call(this.ibPuts());
      c.localGet(B);
      c.call(this.deps.bytesLen());
      c.i32TruncF64S();
      c.localSet(N);
      c.localGet(N);
      c.i32Const(MAX_SHOWN);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(N);
      c.else_();
      c.i32Const(MAX_SHOWN);
      c.end();
      c.localSet(SHOWN);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(SHOWN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(I);
      c.ifVoid();
      c.i32Const(0x20); // ' '
      c.call(this.ibPutc());
      c.end();
      c.localGet(B);
      c.localGet(I);
      c.f64ConvertI32U();
      c.call(this.deps.bytesGet());
      c.i32TruncF64S(); // byte values are always 0..255, non-negative
      c.localSet(BYTE);
      c.localGet(BYTE);
      c.i32Const(4);
      c.i32ShrU();
      c.localSet(NIB);
      this.hexDigit(c, NIB);
      c.call(this.ibPutc());
      c.localGet(BYTE);
      c.i32Const(0xf);
      c.i32And();
      c.localSet(NIB);
      this.hexDigit(c, NIB);
      c.call(this.ibPutc());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.i32Const(MAX_SHOWN);
      c.i32GtS();
      c.ifVoid();
      this.deps.lit(c, " ... ");
      c.call(this.ibPuts());
      c.localGet(N);
      c.i32Const(MAX_SHOWN);
      c.i32Sub();
      c.f64ConvertI32S();
      c.call(this.deps.f64ToStr());
      c.call(this.ibPuts());
      this.deps.lit(c, " more byte");
      c.call(this.ibPuts());
      c.localGet(N);
      c.i32Const(MAX_SHOWN + 1);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0x73); // 's'
      c.call(this.ibPutc());
      c.end();
      c.end();
      c.i32Const(0x3e); // '>'
      c.call(this.ibPutc());
      c.localGet(MARK);
      c.call(this.ibTake());
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32], c.bytes());
    });
  },

  /** `%w.insp.popFrame(baseIdx)` — drop the top frame, releasing the item
   * slots so a finished render stops pinning its strings (C releases each;
   * the flat stack has to null them or the module-global array keeps every
   * string of the largest render alive for the process's life). */
  popFrame(): number {
    return this.cached("popFrame", [I32], [], (idx) => {
      const c = new Code();
      const BI = 0;
      const I = 1;
      c.localGet(BI);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(this.nitems());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.items());
      c.localGet(I);
      c.refNull(EQ_HEAP);
      c.arraySet(this.eqArr());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(BI);
      c.globalSet(this.nitems());
      c.globalGet(this.nframes());
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(this.nframes());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** The top frame's item base — `fbase[nframes - 1]`. */
  pushTopBase(c: Code): void {
    c.globalGet(this.fbase());
    c.globalGet(this.nframes());
    c.i32Const(1);
    c.i32Sub();
    c.arrayGet(this.i32Arr());
  },

  /** The item at a flat index (pushed by the caller). */
  pushItem(c: Code, pushIndex: (c: Code) => void): void {
    c.globalGet(this.items());
    pushIndex(c);
    c.arrayGet(this.eqArr());
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    begin: (typeof inspFramesPart)["begin"];
    entry: (typeof inspFramesPart)["entry"];
    arrItemsDeps: (typeof inspFramesPart)["arrItemsDeps"];
    moreItems: (typeof inspFramesPart)["moreItems"];
    hexDigit: (typeof inspFramesPart)["hexDigit"];
    bufferForm: (typeof inspFramesPart)["bufferForm"];
    popFrame: (typeof inspFramesPart)["popFrame"];
    pushTopBase: (typeof inspFramesPart)["pushTopBase"];
    pushItem: (typeof inspFramesPart)["pushItem"];
  }
}
