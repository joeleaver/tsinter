/* InspectBuilder part: the append buffer's entry points over
 * inspect-buffer.ts (the fill length, the mark, the puts and the
 * takes), `ctx.indentationLvl`'s global, and the flattening cast.
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspBufferPart = {
  len(): number {
    return this.ib.len();
  },

  /** `ctx.indentationLvl`. The layout engine moves it by 2 per composite
   * level; every reader here reads the GLOBAL rather than baking 0, so
   * `insp.str` inside a frame splits at the right column once stage B
   * starts mutating it. */
  indentGlobal(): number {
    this.indentG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.indentG;
  },

  /** Open a region: push the current fill length, which the matching
   * `ibTake` consumes. */
  pushMark(c: Code): void {
    c.globalGet(this.len());
  },

  ibPutc(): number {
    return this.ib.putc();
  },

  /** A rendering (flat or piece): copied if short, referenced if not. */
  ibPuts(): number {
    return this.ib.puts();
  },

  ibPutRange(): number {
    return this.ib.putRange();
  },

  ibSpaces(): number {
    return this.ib.spaces();
  },

  /** The region as a fresh FLAT string. */
  ibTake(): number {
    return this.ib.take();
  },

  /** The region as a rendering — a piece when it references a big one:
   * what a composite's own result and its entries are built with, so a
   * child's text is never copied again one level up. */
  ibTakeV(): number {
    return this.ib.takeV();
  },

  /** A rendering as one flat string: where it leaves the engine. */
  flat(): number {
    return this.ib.flat();
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    len: (typeof inspBufferPart)["len"];
    indentGlobal: (typeof inspBufferPart)["indentGlobal"];
    pushMark: (typeof inspBufferPart)["pushMark"];
    ibPutc: (typeof inspBufferPart)["ibPutc"];
    ibPuts: (typeof inspBufferPart)["ibPuts"];
    ibPutRange: (typeof inspBufferPart)["ibPutRange"];
    ibSpaces: (typeof inspBufferPart)["ibSpaces"];
    ibTake: (typeof inspBufferPart)["ibTake"];
    ibTakeV: (typeof inspBufferPart)["ibTakeV"];
    flat: (typeof inspBufferPart)["flat"];
  }
}
