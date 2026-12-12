/* RegexCompilerBuilder part: the embedded tables' one-time set-up
 * (fInitTables) and the pattern's code-unit and code-point access.
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32 } from "../asm.js";
import {
  canonPairs,
  gcRowMask,
  gcAliasBlob,
  propAliasBlob,
  propRangeOffsets,
  propRanges,
  identFirstRanges,
  identNextRanges,
} from "../regex-compiler-tables.js";
import { REOP_SIZE } from "../regex-opcodes.js";
import { GC_NAME_ROWS, GC_TABLE } from "../regex-unicode-tables.js";
import { opcodeClasses } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcPatternAccessPart = {
  /* ── tables ─────────────────────────────────────────────────────── */

  get fInitTables(): number {
    return this.fn("initTables", [], [], ($) => {
      $.if(this.gg($, "tablesReady"), () => $.ret());
      const pairs = canonPairs();
      const xs: number[] = [];
      for (let i = 0; i < pairs.length; i += 2) xs.push(pairs[i]!, pairs[i]! + 1);
      // xs as a CharRange: merge touching singletons.
      const nf: number[] = [];
      for (let i = 0; i < xs.length; i += 2) {
        if (nf.length > 0 && nf[nf.length - 1] === xs[i]) nf[nf.length - 1] = xs[i + 1]!;
        else nf.push(xs[i]!, xs[i + 1]!);
      }
      const opSize = Uint8Array.from(REOP_SIZE);
      this.gs($, "tIdFirst", this.dataI32($, identFirstRanges()));
      this.gs($, "tIdNext", this.dataI32($, identNextRanges()));
      this.gs($, "tCanon", this.dataI32($, pairs));
      this.gs($, "tCanonNF", this.dataI32($, nf));
      this.gs($, "tGcMask", this.dataI32($, GC_NAME_ROWS.map((_, i) => gcRowMask(i))));
      this.gs($, "tGc", this.dataU8($, Uint8Array.from(GC_TABLE)));
      this.gs($, "tAlias", this.dataU8($, gcAliasBlob()));
      this.gs($, "tScAlias", this.dataU8($, propAliasBlob("sc")));
      this.gs($, "tBinAlias", this.dataU8($, propAliasBlob("bin")));
      this.gs($, "tProp", this.dataI32($, propRanges()));
      this.gs($, "tPropOff", this.dataI32($, propRangeOffsets()));
      this.gs($, "tOpSize", this.dataU8($, opSize));
      this.gs($, "tOpClass", this.dataU8($, opcodeClasses()));
      this.gs($, "tablesReady", $.i(1));
    });
  },

  /* ── pattern access ─────────────────────────────────────────────── */

  /** The code unit at i, or -1 past either end (charCodeAt's NaN). */
  get fCh(): number {
    return this.fn("ch", [I32], [I32], ($) => {
      const I = 0;
      $.if($.either($.lt($.l(I), $.i(0)), $.ge($.l(I), this.gg($, "len"))), () => $.ret($.i(-1)));
      $.ret($.agetU(this.strT, this.gg($, "pat"), $.l(I)));
    });
  },

  /** codePointAt(i), -1 past the end. */
  get fCpAt(): number {
    return this.fn("cpAt", [I32], [I32], ($) => {
      const I = 0;
      const U = $.local(I32);
      const V = $.local(I32);
      $.put(U, this.ch($, $.l(I)));
      $.if($.inR($.l(U), 0xd800, 0xdbff), () => {
        $.put(V, this.ch($, $.add($.l(I), $.i(1))));
        $.if($.inR($.l(V), 0xdc00, 0xdfff), () =>
          $.ret($.add($.i(0x10000), $.add($.shl($.sub($.l(U), $.i(0xd800)), $.i(10)), $.sub($.l(V), $.i(0xdc00))))),
        );
      });
      $.ret($.l(U));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fInitTables: (typeof rxcPatternAccessPart)["fInitTables"];
    readonly fCh: (typeof rxcPatternAccessPart)["fCh"];
    readonly fCpAt: (typeof rxcPatternAccessPart)["fCpAt"];
  }
}
