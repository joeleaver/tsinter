/* InspectBuilder part: closing a frame: reduceToSingleString's one-line
 * and multi-line forms (end, endV) and the base prefix before the
 * braces.
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { COMPACT, EQ_REF } from "./consts.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspEndPart = {
  /** `%w.insp.end(base, b0, b1, recurse, arrayExtras, trailingMore)` →
   * reduceToSingleString for the default options, popping the frame. The
   * single-line form needs three things at once: the composite to be within
   * `compact` levels of the deepest one entered, grouping not to have
   * fired, and the joined entries to fit in breakLength without a newline
   * anywhere. Otherwise one entry per line at indent + 2.
   *
   * The FLAT form, for callers outside the engine (the frontend's typed
   * helpers, and arms whose result leaves as a string): `endV` flattened. */
  end(): number {
    const params = [this.deps.strRef(), this.deps.strRef(), this.deps.strRef(), F64, I32, I32];
    return this.cached("end", params, [this.deps.strRef()], (idx) => {
      const c = new Code();
      params.forEach((_, i) => c.localGet(i));
      c.call(this.endV());
      c.call(this.flat());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.endV(...)` — `end` answering a RENDERING (inspect-buffer.ts):
   * the entries are referenced, not copied, so a composite costs its own
   * separators and braces whatever the size of what it holds. */
  endV(): number {
    return this.cached(
      "endV",
      [this.deps.strRef(), this.deps.strRef(), this.deps.strRef(), F64, I32, I32],
      [EQ_REF],
      (idx) => {
        const c = new Code();
        const BASE = 0;
        const B0 = 1;
        const B1 = 2;
        const RECURSE = 3;
        const EXTRAS = 4;
        const MORE = 5;
        const BI = 6;
        const ENTRIES = 7;
        const N = 8;
        const MARK = 9;
        const I = 10;
        const MULTI = 11;
        const R = 12;
        this.pushTopBase(c);
        c.localSet(BI);
        c.globalGet(this.indentGlobal());
        c.i32Const(2);
        c.i32Sub();
        c.globalSet(this.indentGlobal());
        c.globalGet(this.nitems());
        c.localGet(BI);
        c.i32Sub();
        c.localSet(ENTRIES);
        // Grid grouping runs BEFORE the output region opens (C's order),
        // so its per-row marks nest above nothing of ours.
        c.localGet(EXTRAS);
        c.ifVoid();
        c.localGet(ENTRIES);
        c.i32Const(6);
        c.i32GtS();
        c.ifVoid();
        c.localGet(MORE);
        c.call(this.group());
        c.end();
        c.end();
        c.globalGet(this.nitems());
        c.localGet(BI);
        c.i32Sub();
        c.localSet(N);
        // The single-line attempt.
        c.globalGet(this.curDepth());
        c.localGet(RECURSE);
        c.f64Sub();
        c.f64Const(COMPACT);
        c.f64Lt();
        c.ifVoid();
        c.localGet(ENTRIES);
        c.localGet(N);
        c.i32Eq();
        c.ifVoid();
        c.localGet(BASE);
        c.localGet(N);
        c.globalGet(this.indentGlobal());
        c.i32Add();
        c.localGet(B0);
        c.arrayLen();
        c.i32Add();
        c.localGet(BASE);
        c.arrayLen();
        c.i32Add();
        c.i32Const(10);
        c.i32Add();
        c.call(this.belowBreak());
        c.ifVoid();
        c.i32Const(0);
        c.localSet(MULTI);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        this.pushItem(c, (x) => {
          x.localGet(BI);
          x.localGet(I);
          x.i32Add();
        });
        // Bounded: the entries already fit in breakLength.
        c.call(this.flat());
        c.localSet(R);
        c.localGet(R);
        c.i32Const(0);
        c.localGet(R);
        c.arrayLen();
        c.i32Const(0x0a);
        c.call(this.contains());
        c.ifVoid();
        c.i32Const(1);
        c.localSet(MULTI);
        c.br(2);
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(MULTI);
        c.i32Eqz();
        c.ifVoid();
        c.globalGet(this.len());
        c.localSet(MARK);
        this.emitBasePrefix(c, BASE);
        c.localGet(B0);
        c.call(this.ibPuts());
        c.i32Const(0x20);
        c.call(this.ibPutc());
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(I);
        c.ifVoid();
        this.deps.lit(c, ", ");
        c.call(this.ibPuts());
        c.end();
        this.pushItem(c, (x) => {
          x.localGet(BI);
          x.localGet(I);
          x.i32Add();
        });
        c.call(this.ibPuts());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(0x20);
        c.call(this.ibPutc());
        c.localGet(B1);
        c.call(this.ibPuts());
        // The frame goes first, so the take sees whether a render is
        // still live (inspect-buffer.ts's drop rule).
        c.localGet(BI);
        c.call(this.popFrame());
        c.localGet(MARK);
        c.call(this.ibTakeV());
        c.return_();
        c.end();
        c.end();
        c.end();
        c.end();
        // The multi-line form: one entry per line at indent + 2.
        c.globalGet(this.len());
        c.localSet(MARK);
        this.emitBasePrefix(c, BASE);
        c.localGet(B0);
        c.call(this.ibPuts());
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(I);
        c.ifVoid();
        this.deps.lit(c, ",\n");
        c.call(this.ibPuts());
        c.else_();
        c.i32Const(0x0a);
        c.call(this.ibPutc());
        c.end();
        c.globalGet(this.indentGlobal());
        c.i32Const(2);
        c.i32Add();
        c.call(this.ibSpaces());
        this.pushItem(c, (x) => {
          x.localGet(BI);
          x.localGet(I);
          x.i32Add();
        });
        c.call(this.ibPuts());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(0x0a);
        c.call(this.ibPutc());
        c.globalGet(this.indentGlobal());
        c.call(this.ibSpaces());
        c.localGet(B1);
        c.call(this.ibPuts());
        // The frame goes first, so the take sees whether a render is
        // still live (inspect-buffer.ts's drop rule).
        c.localGet(BI);
        c.call(this.popFrame());
        c.localGet(MARK);
        c.call(this.ibTakeV());
        this.mb.setBody(
          idx,
          [I32, I32, I32, I32, I32, I32, this.deps.strRef()],
          c.bytes(),
        );
      },
    );
  },

  /** `base ? `${base} ` : ''` — the constructor prefix both forms share. */
  emitBasePrefix(c: Code, BASE: number): void {
    c.localGet(BASE);
    c.arrayLen();
    c.ifVoid();
    c.localGet(BASE);
    c.call(this.ibPuts());
    c.i32Const(0x20);
    c.call(this.ibPutc());
    c.end();
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    end: (typeof inspEndPart)["end"];
    endV: (typeof inspEndPart)["endV"];
    emitBasePrefix: (typeof inspEndPart)["emitBasePrefix"];
  }
}
