/* HttpBuilder part: the headers object (IncomingMessage's `headers`
 * getter): the field flags and _addHeaderLine's matching.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { I32 } from "../module.js";
import { I_RAWH, I_HCOUNT, I_JOINDUP } from "./layout.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbIncomingHeadersPart = {
  /* ── the headers object (IncomingMessage's `headers` getter) ──────── */

  /** matchKnownFields(lowercased field) as a flag: 0 joins with ', ',
   * 1 is set-cookie (an array), 2 joins with '; ' (cookie), 3 keeps the
   * first value (unless joinDuplicateHeaders). */
  fieldFlagFn(): number {
    return this.fn("fieldFlag", [this.strRef], [I32], (f, $) => {
      const plain = [
        "age", "host", "from", "etag", "server", "referer", "expires", "location", "user-agent", "retry-after",
        "content-type", "max-forwards", "authorization", "last-modified", "content-length", "if-modified-since",
        "proxy-authorization", "if-unmodified-since",
      ];
      for (const name of plain) $.if(this.streq($, $.l(0), this.lit($, name)), () => $.ret($.i(3)));
      $.if(this.streq($, $.l(0), this.lit($, "set-cookie")), () => $.ret($.i(1)));
      $.if(this.streq($, $.l(0), this.lit($, "cookie")), () => $.ret($.i(2)));
      $.do($.i(0));
    });
  },

  /** req.headers[key] for a lowercased key -> the string, or null
   * (undefined); a set-cookie that is present answers its values joined
   * with ', ' and sets the module's arrayHeader flag (the caller fences). */
  incHeaderFn(): number {
    return this.fn("incHeader", [this.incRef(), this.strRef], [this.strRef], (f, $) => {
      const [INC, K] = [0, 1];
      const IT = this.IT;
      const N = f.local(I32);
      const R = f.local(this.strRef);
      const FL = f.local(I32);
      const V = f.local(this.strRef);
      const raw = $.get(IT, I_RAWH, $.l(INC));
      $.put(FL, $.call(this.fieldFlagFn(), $.l(K)));
      $.for(N, $.i(0), $.get(IT, I_HCOUNT, $.l(INC)), () => {
        $.if(this.streq($, $.call(this.asciiLowerFn(), $.aget(this.strArrT, raw, $.l(N))), $.l(K)), () => {
          $.put(V, $.aget(this.strArrT, raw, $.add($.l(N), $.i(1))));
          $.if($.isNull($.l(R)), () => $.put(R, $.l(V)), () => {
            $.if($.or($.eq($.l(FL), $.i(0)), $.eq($.l(FL), $.i(1))), () => $.put(R, this.cat($, $.l(R), this.lit($, ", "), $.l(V))));
            $.if($.eq($.l(FL), $.i(2)), () => $.put(R, this.cat($, $.l(R), this.lit($, "; "), $.l(V))));
            $.if($.both($.eq($.l(FL), $.i(3)), $.get(IT, I_JOINDUP, $.l(INC))), () => $.put(R, this.cat($, $.l(R), this.lit($, ", "), $.l(V))));
          });
        });
        $.put(N, $.add($.l(N), $.i(1)));
      });
      $.do($.l(R));
    });
  },

  /** The headers object's keys in insertion order, as lowercased-key /
   * value pairs (`set-cookie`'s values as one entry each, flagged by the
   * caller through fieldFlag). */
  incHeaderPairsFn(): number {
    return this.fn("incHeaderPairs", [this.incRef()], [this.ref(this.strArrT)], (f, $) => {
      const INC = 0;
      const IT = this.IT;
      const N = f.local(I32);
      const KEYS = f.local(this.ref(this.strArrT));
      const KN = f.local(I32);
      const I = f.local(I32);
      const K = f.local(this.strRef);
      const SEEN = f.local(I32);
      const OUT = f.local(this.ref(this.strArrT));
      const raw = $.get(IT, I_RAWH, $.l(INC));
      $.put(KEYS, $.anew(this.strArrT, $.add($.get(IT, I_HCOUNT, $.l(INC)), $.i(1))));
      $.for(N, $.i(0), $.get(IT, I_HCOUNT, $.l(INC)), () => {
        $.put(K, $.call(this.asciiLowerFn(), $.aget(this.strArrT, raw, $.l(N))));
        $.put(SEEN, $.i(0));
        $.for(I, $.i(0), $.l(KN), () => {
          $.if(this.streq($, $.aget(this.strArrT, $.l(KEYS), $.l(I)), $.l(K)), () => $.put(SEEN, $.i(1)));
        });
        $.if($.not($.l(SEEN)), () => {
          $.aset(this.strArrT, $.l(KEYS), $.l(KN), $.l(K));
          $.put(KN, $.add($.l(KN), $.i(1)));
        });
        $.put(N, $.add($.l(N), $.i(1)));
      });
      $.put(OUT, $.anew(this.strArrT, $.mul($.l(KN), $.i(2))));
      $.for(I, $.i(0), $.l(KN), () => {
        $.aset(this.strArrT, $.l(OUT), $.mul($.l(I), $.i(2)), $.aget(this.strArrT, $.l(KEYS), $.l(I)));
        $.aset(this.strArrT, $.l(OUT), $.add($.mul($.l(I), $.i(2)), $.i(1)), $.call(this.incHeaderFn(), $.l(INC), $.aget(this.strArrT, $.l(KEYS), $.l(I))));
      });
      $.do($.l(OUT));
    });
  },

  /** /(?:^|\W)<word>(?:$|\W)/i.test(req.headers[key]) (undefined reads
   * "undefined", as RegExp.test stringifies it). */
  incHeaderWordFn(): number {
    return this.fn("incHeaderWord", [this.incRef(), this.strRef, this.strRef], [I32], (f, $) => {
      const V = f.local(this.strRef);
      $.put(V, $.call(this.incHeaderFn(), $.l(0), $.l(1)));
      $.if($.isNull($.l(V)), () => $.put(V, this.lit($, "undefined")));
      $.do($.call(this.wordMatchFn(), $.l(V), $.l(2)));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    fieldFlagFn: (typeof httpbIncomingHeadersPart)["fieldFlagFn"];
    incHeaderFn: (typeof httpbIncomingHeadersPart)["incHeaderFn"];
    incHeaderPairsFn: (typeof httpbIncomingHeadersPart)["incHeaderPairsFn"];
    incHeaderWordFn: (typeof httpbIncomingHeadersPart)["incHeaderWordFn"];
  }
}
