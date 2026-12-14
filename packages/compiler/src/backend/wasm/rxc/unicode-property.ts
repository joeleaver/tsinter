/* RegexCompilerBuilder part: \p{...} / \P{...}: the alias lookups
 * (General_Category, Script, binary properties), a property's ranges,
 * and parse_unicode_property.
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32, type X } from "../asm.js";
import { fenceId, RX } from "../regex-compiler-tables.js";
import { C } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcUnicodePropertyPart = {
  /** A General_Category alias spelled by pattern[s..e) -> its row, or -1. */
  get fGcLookup(): number {
    return this.aliasLookup("gcLookup", "tAlias");
  },

  /** A ported Script value / binary property alias spelled by
   * pattern[s..e) -> its PROP_ROWS index, or -1. */
  get fScLookup(): number {
    return this.aliasLookup("scLookup", "tScAlias");
  },

  get fBinLookup(): number {
    return this.aliasLookup("binLookup", "tBinAlias");
  },

  /** A fresh CharRange holding PROP_ROWS[row]'s ranges. */
  get fPropCr(): number {
    return this.fn("propCr", [I32], [this.crRef()], ($) => {
      const ROW = 0;
      const OFF = $.local(I32);
      const N = $.local(I32);
      const RES = $.local(this.crRef());
      $.put(OFF, $.aget(this.crT, this.gg($, "tPropOff"), $.l(ROW)));
      $.put(N, $.sub($.aget(this.crT, this.gg($, "tPropOff"), $.add($.l(ROW), $.i(1))), $.l(OFF)));
      $.put(RES, $.anew(this.crT, $.l(N)));
      $.do($.l(RES), $.i(0), this.gg($, "tProp"), $.l(OFF), $.l(N));
      $.c.arrayCopy(this.crT, this.crT);
      $.ret($.l(RES));
    });
  },

  /** parse_unicode_property (libregexp.c:882),
   * `p` at the `{`. Sets aCr/aNext. A name outside General_Category and
   * PROP_ROWS is the unported-unicode-property fence. */
  get fUnicodeProperty(): number {
    return this.fn("unicodeProperty", [I32, I32], [I32], ($) => {
      const P = 0;
      const INV = 1;
      const NS = $.local(I32);
      const NE = $.local(I32);
      const VS = $.local(I32);
      const VE = $.local(I32);
      const HAS_EQ = $.local(I32);
      const ROW = $.local(I32);
      const PROP = $.local(I32);
      const CR = $.local(this.crRef());
      const propChar = (x: X): X => $.or($.or($.inR(x, 0x30, 0x39), $.inR(x, 0x41, 0x5a)), $.or($.inR(x, 0x61, 0x7a), $.eq(x, $.i(0x5f))));
      $.if($.ne(this.ch($, $.l(P)), $.i(C("{"))), () => $.ret($.i(RX.INVALID_PROP_NAME)));
      $.bump(P);
      $.put(NS, $.l(P));
      $.while(propChar(this.ch($, $.l(P))), () => $.bump(P));
      $.put(NE, $.l(P));
      $.put(VS, $.l(P));
      $.put(VE, $.l(P));
      $.if($.eq(this.ch($, $.l(P)), $.i(C("="))), () => {
        $.put(HAS_EQ, $.i(1));
        $.bump(P);
        $.put(VS, $.l(P));
        $.while(propChar(this.ch($, $.l(P))), () => $.bump(P));
        $.put(VE, $.l(P));
      });
      $.if($.ne(this.ch($, $.l(P)), $.i(C("}"))), () => $.ret($.i(RX.INVALID_PROP_NAME)));
      $.bump(P);
      $.put(ROW, $.i(-1));
      // V8's verdicts (ParsePropertyClassName / LookupPropertyValueName),
      // measured: `Name=Value` takes only General_Category / gc / Script /
      // sc / Script_Extensions / scx as its name, never an empty value, and
      // a General_Category value must be one; a lone name must not be one
      // of those six or empty. Anything else is "Invalid property name".
      // What only Node's property tables can decide — a Script value, or a
      // lone name that is not a General_Category value (a binary property,
      // or an invalid name V8 rejects right here) — is the
      // unported-unicode-property fence, reported WHERE MET: the name may be
      // invalid, and then V8's error is this one, not a later one.
      //
      // The ported subset (PROP_ROWS: a few Script values, a few binary
      // properties; SEMANTICS.md S102) resolves from its pre-decoded
      // ranges; Script_Extensions and every other Script value or binary
      // name stay the fence.
      const isScript = $.or(this.spells($, NS, NE, "Script"), this.spells($, NS, NE, "sc"));
      const isScx = $.or(this.spells($, NS, NE, "Script_Extensions"), this.spells($, NS, NE, "scx"));
      const isGc = $.or(this.spells($, NS, NE, "General_Category"), this.spells($, NS, NE, "gc"));
      const pending = (): void => $.ret($.i(fenceId("unported-unicode-property")));
      $.put(PROP, $.i(-1));
      $.if(
        $.l(HAS_EQ),
        () => {
          $.if($.eq($.l(VS), $.l(VE)), () => $.ret($.i(RX.INVALID_PROP_NAME)));
          $.if(isScript, () => {
            $.put(PROP, $.call(this.fScLookup, $.l(VS), $.l(VE)));
            $.if($.lt($.l(PROP), $.i(0)), pending);
          });
          $.if($.lt($.l(PROP), $.i(0)), () => {
            $.if(isScx, pending);
            $.if($.not(isGc), () => $.ret($.i(RX.INVALID_PROP_NAME)));
            $.put(ROW, $.call(this.fGcLookup, $.l(VS), $.l(VE)));
            $.if($.lt($.l(ROW), $.i(0)), () => $.ret($.i(RX.INVALID_PROP_NAME)));
          });
        },
        () => {
          $.if($.or($.eq($.l(NS), $.l(NE)), $.or($.or(isScript, isScx), isGc)), () => $.ret($.i(RX.INVALID_PROP_NAME)));
          $.put(ROW, $.call(this.fGcLookup, $.l(NS), $.l(NE)));
          $.if($.lt($.l(ROW), $.i(0)), () => {
            $.put(PROP, $.call(this.fBinLookup, $.l(NS), $.l(NE)));
            $.if($.lt($.l(PROP), $.i(0)), pending);
          });
        },
      );
      $.if(
        $.ge($.l(PROP), $.i(0)),
        () => $.put(CR, $.call(this.fPropCr, $.l(PROP))),
        () => $.put(CR, $.call(this.fGc1, $.aget(this.crT, this.gg($, "tGcMask"), $.l(ROW)))),
      );
      $.if($.l(INV), () => $.put(CR, $.call(this.fCrInvert, $.l(CR))));
      this.gs($, "aCr", $.l(CR));
      this.gs($, "aNext", $.l(P));
      $.ret($.i(0));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fGcLookup: (typeof rxcUnicodePropertyPart)["fGcLookup"];
    readonly fScLookup: (typeof rxcUnicodePropertyPart)["fScLookup"];
    readonly fBinLookup: (typeof rxcUnicodePropertyPart)["fBinLookup"];
    readonly fPropCr: (typeof rxcUnicodePropertyPart)["fPropCr"];
    readonly fUnicodeProperty: (typeof rxcUnicodePropertyPart)["fUnicodeProperty"];
  }
}
