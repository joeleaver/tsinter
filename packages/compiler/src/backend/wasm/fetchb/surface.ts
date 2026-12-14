/* FetchBuilder part: the handle surface: dyn keyGet and invoke on a
 * Response, Headers, AbortSignal or ArrayBuffer, and the Headers
 * values a request's init builds.
 *
 * Installed on FetchBuilder.prototype by installPart (fetch.ts). */
import type { X } from "../asm.js";
import { DK, DYN_NUM } from "../dynb/layout.js";
import { I32 } from "../module.js";
import {
  TAG_RESPONSE,
  TAG_HEADERS,
  TAG_SIGNAL,
  TAG_ARRAYBUFFER,
  S_STATUS,
  S_STATUSTEXT,
  S_URL,
  S_REDIRECTED,
  S_HDRS,
  S_USED,
  S_TYPE,
  H_NAMES,
  H_VALUES,
  H_N,
  G_ABORTED,
  G_REASON,
} from "./layout.js";
import { RESPONSE_METHODS, HEADERS_METHODS, FENCED_METHODS } from "./members.js";
import type { FetchBuilder } from "../fetch.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fetchSurfacePart = {
  /* ── the handle surface (dyn keyGet / invoke) ──────────────────────── */

  /** `(d, key) -> dyn` — a property of a Response, Headers, AbortSignal
   * or ArrayBuffer; anything else a named Error. */
  keyGetFn(): number {
    return this.fn("keyGet", [this.dynRef, this.strRef], [this.dynRef], (f, $) => {
      const dyn = this.dyn;
      const ST = this.respT();
      const R = f.local(this.ref(ST));
      const G = f.local(this.ref(this.sigT()));
      const is = (key: string): X => this.streq($, $.l(1), this.lit($, key));
      const tag = $.get(dyn.dynT(), DYN_NUM, $.l(0));
      $.if($.deq(tag, $.d(TAG_RESPONSE)), () => {
        $.put(R, this.payload($, ST, $.l(0)));
        $.if(is("status"), () => $.ret(this.boxNum($, $.get(ST, S_STATUS, $.l(R)))));
        $.if(is("ok"), () =>
          $.ret(this.boxBool($, $.both($.dge($.get(ST, S_STATUS, $.l(R)), $.d(200)), $.dle($.get(ST, S_STATUS, $.l(R)), $.d(299))))),
        );
        $.if(is("statusText"), () => $.ret(this.boxStr($, $.get(ST, S_STATUSTEXT, $.l(R)))));
        $.if(is("url"), () => $.ret(this.boxStr($, $.get(ST, S_URL, $.l(R)))));
        $.if(is("redirected"), () => $.ret(this.boxBool($, $.get(ST, S_REDIRECTED, $.l(R)))));
        $.if(is("type"), () => $.ret(this.boxStr($, $.get(ST, S_TYPE, $.l(R)))));
        $.if(is("bodyUsed"), () => $.ret(this.boxBool($, $.get(ST, S_USED, $.l(R)))));
        $.if(is("headers"), () => $.ret(this.boxHandle($, TAG_HEADERS, $.get(ST, S_HDRS, $.l(R)))));
        $.if(is("body"), () => {
          this.deps.fence($.c, () => (this.lit($, "Response.body (a ReadableStream) is not supported yet"))());
          $.ret($.nul(dyn.dynT()));
        });
        this.deps.fence($.c, () => (this.cat($, this.cat($, this.lit($, "reading the property '"), $.l(1)), this.lit($, "' of a Response is not supported yet")))());
        $.ret($.nul(dyn.dynT()));
      });
      $.if($.deq(tag, $.d(TAG_SIGNAL)), () => {
        $.put(G, this.payload($, this.sigT(), $.l(0)));
        $.if(is("aborted"), () => $.ret(this.boxBool($, $.get(this.sigT(), G_ABORTED, $.l(G)))));
        $.if(is("reason"), () =>
          $.ret($.sel(this.dynRef, $.get(this.sigT(), G_ABORTED, $.l(G)), $.call(dyn.fromError(), $.get(this.sigT(), G_REASON, $.l(G))), this.undef($))),
        );
        this.deps.fence($.c, () => (this.cat($, this.cat($, this.lit($, "reading the property '"), $.l(1)), this.lit($, "' of an AbortSignal is not supported yet")))());
        $.ret($.nul(dyn.dynT()));
      });
      $.if($.deq(tag, $.d(TAG_ARRAYBUFFER)), () => {
        $.if(is("byteLength"), () => $.ret(this.boxNum($, $.i2d($.get(this.deps.bytesType(), 2, $.get(this.abT(), 0, this.payload($, this.abT(), $.l(0))))))));
        this.deps.fence($.c, () => (this.cat($, this.cat($, this.lit($, "reading the property '"), $.l(1)), this.lit($, "' of an ArrayBuffer is not supported yet")))());
        $.ret($.nul(dyn.dynT()));
      });
      this.deps.fence($.c, () => (this.cat($, this.cat($, this.lit($, "reading the property '"), $.l(1)), this.lit($, "' of a Headers value is not supported yet")))());
      $.do($.nul(dyn.dynT()));
    });
  },

  /** The dispatch function for `d.<method>(...args)` on a fetch value, or
   * null when no fetch value has that member. */
  invokeFn(method: string): number | null {
    const kind = RESPONSE_METHODS[method];
    const isHdr = HEADERS_METHODS.includes(method);
    const fenced = FENCED_METHODS[method];
    if (kind === undefined && !isHdr && fenced === undefined) return null;
    const dyn = this.dyn;
    const arrRefT = dyn.arrRef();
    return this.fn(`invoke:${method}`, [this.dynRef, arrRefT, this.strRef], [this.dynRef], (f, $) => {
      const tag = $.get(dyn.dynT(), DYN_NUM, $.l(0));
      const otherwise = (): void => {
        this.deps.fence($.c, () => (this.lit($, `'${method}' on this fetch value is not supported yet`))());
        $.ret($.nul(dyn.dynT()));
      };
      if (fenced !== undefined) {
        this.deps.fence($.c, () => (this.lit($, fenced))());
        $.ret($.nul(dyn.dynT()));
        return;
      }
      if (kind !== undefined) {
        $.if($.dne(tag, $.d(TAG_RESPONSE)), otherwise);
        $.ret($.call(this.consumeFn(), this.payload($, this.respT(), $.l(0)), $.i(kind)));
        return;
      }
      $.if($.dne(tag, $.d(TAG_HEADERS)), otherwise);
      $.ret($.call(this.headersFn(method), this.payload($, this.hdrsT(), $.l(0)), $.l(1), $.l(0)));
    });
  },

  /** `(args, i) -> dyn` — argument i, undefined past the end. */
  argFn(): number {
    const dyn = this.dyn;
    return this.fn("arg", [dyn.arrRef(), I32], [this.dynRef], (f, $) => {
      $.if($.geU($.l(1), $.raw((c) => dyn.arrLen(c, (x) => x.localGet(0)))), () => $.ret(this.undef($)));
      $.do($.raw((c) => dyn.arrOwn(c, (x) => x.localGet(0), (x) => x.localGet(1), "arg")));
    });
  },

  /** `(d) -> string | null` — webidl's ByteString conversion: ToString,
   * then every code unit <= 255 (Node's text); null with the TypeError
   * pending. */
  byteStringFn(): number {
    return this.fn("byteString", [this.dynRef], [this.strRef], (f, $) => {
      const S = f.local(this.strRef);
      const I = f.local(I32);
      const U = f.local(I32);
      const SA = this.deps.strType();
      $.put(S, $.call(this.dyn.toStr(), $.l(0)));
      $.if(this.pending($), () => $.ret($.nul(SA)));
      $.for(I, $.i(0), $.alen($.l(S)), () => {
        $.put(U, $.agetU(SA, $.l(S), $.l(I)));
        $.if($.gtU($.l(U), $.i(255)), () => {
          this.throwErr(
            $,
            "%TypeError",
            "TypeError",
            this.cat(
              $,
              this.cat(
                $,
                this.cat($, this.lit($, "Cannot convert argument to a ByteString because the character at index "), $.call(this.deps.f64ToStr(), $.i2d($.l(I)))),
                this.cat($, this.lit($, " has a value of "), $.call(this.deps.f64ToStr(), $.i2d($.l(U)))),
              ),
              this.lit($, " which is greater than 255."),
            ),
          );
          $.ret($.nul(SA));
        });
      });
      $.do($.l(S));
    });
  },

  /** `(what, d) -> string | null` — Headers' name argument: the ByteString
   * conversion, then the header-name token check (Node's text), lowercased;
   * null with the TypeError pending. */
  headerNameFn(): number {
    return this.fn("headerName", [this.strRef, this.dynRef], [this.strRef], (f, $) => {
      const S = f.local(this.strRef);
      const I = f.local(I32);
      const U = f.local(I32);
      const OK = f.local(I32);
      const OUT = f.local(this.strRef);
      const SA = this.deps.strType();
      $.put(S, $.call(this.byteStringFn(), $.l(1)));
      $.if($.isNull($.l(S)), () => $.ret($.nul(SA)));
      // The token check: !#$%&'*+-.^_`|~, digits and letters, non-empty.
      $.put(OK, $.ne($.alen($.l(S)), $.i(0)));
      $.for(I, $.i(0), $.alen($.l(S)), () => {
        $.put(U, $.agetU(SA, $.l(S), $.l(I)));
        const ranges: X[] = [
          $.both($.geU($.l(U), $.i(0x30)), $.leU($.l(U), $.i(0x39))),
          $.both($.geU($.l(U), $.i(0x41)), $.leU($.l(U), $.i(0x5a))),
          $.both($.geU($.l(U), $.i(0x61)), $.leU($.l(U), $.i(0x7a))),
          ...[..."!#$%&'*+-.^_`|~"].map((ch) => $.eq($.l(U), $.i(ch.charCodeAt(0)))),
        ];
        let any = ranges[0]!;
        for (const r of ranges.slice(1)) any = $.or(any, r);
        $.if($.not(any), () => $.put(OK, $.i(0)));
      });
      $.if($.not($.l(OK)), () => {
        this.throwErr(
          $,
          "%TypeError",
          "TypeError",
          this.cat($, this.cat($, this.cat($, $.l(0), this.lit($, ': "')), $.l(S)), this.lit($, '" is an invalid header name.')),
        );
        $.ret($.nul(SA));
      });
      // ASCII lowercase.
      $.put(OUT, $.anew(SA, $.alen($.l(S))));
      $.for(I, $.i(0), $.alen($.l(S)), () => {
        $.put(U, $.agetU(SA, $.l(S), $.l(I)));
        $.aset(SA, $.l(OUT), $.l(I), $.sel(I32, $.both($.geU($.l(U), $.i(0x41)), $.leU($.l(U), $.i(0x5a))), $.add($.l(U), $.i(32)), $.l(U)));
      });
      $.do($.l(OUT));
    });
  },

  /** `(what, d) -> string | null` — a header value: the ByteString
   * conversion, the normalization (leading and trailing tab, LF, CR and
   * space dropped) and the validity check (no NUL, CR or LF), Node's
   * text naming the normalized value; null with the TypeError pending. */
  headerValueFn(): number {
    return this.fn("headerValue", [this.strRef, this.dynRef], [this.strRef], (f, $) => {
      const S = f.local(this.strRef);
      const A0 = f.local(I32);
      const B0 = f.local(I32);
      const I = f.local(I32);
      const U = f.local(I32);
      const OUT = f.local(this.strRef);
      const SA = this.deps.strType();
      const ws = (u: X): X => $.or($.or($.eq(u, $.i(9)), $.eq(u, $.i(10))), $.or($.eq(u, $.i(13)), $.eq(u, $.i(32))));
      $.put(S, $.call(this.byteStringFn(), $.l(1)));
      $.if($.isNull($.l(S)), () => $.ret($.nul(SA)));
      $.put(B0, $.alen($.l(S)));
      $.while($.andThen($.lt($.l(A0), $.l(B0)), ws($.agetU(SA, $.l(S), $.l(A0)))), () => $.put(A0, $.add($.l(A0), $.i(1))));
      $.while($.andThen($.lt($.l(A0), $.l(B0)), ws($.agetU(SA, $.l(S), $.sub($.l(B0), $.i(1))))), () => $.put(B0, $.sub($.l(B0), $.i(1))));
      $.put(OUT, $.anew(SA, $.sub($.l(B0), $.l(A0))));
      $.do($.l(OUT), $.i(0), $.l(S), $.l(A0), $.sub($.l(B0), $.l(A0)));
      $.c.arrayCopy(SA, SA);
      $.for(I, $.i(0), $.alen($.l(OUT)), () => {
        $.put(U, $.agetU(SA, $.l(OUT), $.l(I)));
        $.if($.or($.or($.eq($.l(U), $.i(0)), $.eq($.l(U), $.i(10))), $.eq($.l(U), $.i(13))), () => {
          this.throwErr(
            $,
            "%TypeError",
            "TypeError",
            this.cat($, this.cat($, this.cat($, $.l(0), this.lit($, ': "')), $.l(OUT)), this.lit($, '" is an invalid header value.')),
          );
          $.ret($.nul(SA));
        });
      });
      $.do($.l(OUT));
    });
  },

  /** `(hdrs, args, self) -> dyn` — get / has / getSetCookie / forEach. */
  headersFn(method: string): number {
    const dyn = this.dyn;
    return this.fn(`headers:${method}`, [this.ref(this.hdrsT()), dyn.arrRef(), this.dynRef], [this.dynRef], (f, $) => {
      const HT = this.hdrsT();
      const STRARR = this.strArrT();
      const NAME = f.local(this.strRef);
      const I = f.local(I32);
      const ACC = f.local(this.strRef);
      const V = f.local(dyn.arrRef());
      const CB = f.local(this.dynRef);
      const ARGS = f.local(dyn.arrRef());
      const argc = $.raw((c) => dyn.arrLen(c, (x) => x.localGet(1)));
      const nameAt = (i: X): X => $.aget(STRARR, $.get(HT, H_NAMES, $.l(0)), i);
      const valueAt = (i: X): X => $.aget(STRARR, $.get(HT, H_VALUES, $.l(0)), i);
      const required = (): void => {
        $.if($.eq(argc, $.i(0)), () => {
          this.throwErr($, "%TypeError", "TypeError", this.lit($, `Headers.${method}: 1 argument required, but 0 found.`));
          $.ret($.nul(dyn.dynT()));
        });
      };
      if (method === "get" || method === "has") {
        required();
        $.put(NAME, $.call(this.headerNameFn(), this.lit($, `Headers.${method}`), $.call(this.argFn(), $.l(1), $.i(0))));
        $.if($.isNull($.l(NAME)), () => $.ret($.nul(dyn.dynT())));
        $.for(I, $.i(0), $.get(HT, H_N, $.l(0)), () => {
          $.if(this.streq($, nameAt($.l(I)), $.l(NAME)), () => {
            if (method === "has") $.ret($.g(dyn.boolGlobal(true)));
            else
              $.put(
                ACC,
                $.sel(this.strRef, $.isNull($.l(ACC)), valueAt($.l(I)), this.cat($, this.cat($, $.l(ACC), this.lit($, ", ")), valueAt($.l(I)))),
              );
          });
        });
        if (method === "has") $.ret($.g(dyn.boolGlobal(false)));
        else $.ret($.sel(this.dynRef, $.isNull($.l(ACC)), $.g(dyn.nullGlobal()), this.boxStr($, $.l(ACC))));
        return;
      }
      if (method === "set" || method === "append" || method === "delete") {
        // Node's order: the argument count, the name, the value
        // (normalized: leading and trailing HTTP whitespace dropped; no
        // NUL, CR or LF), then the guard — a response's headers are
        // immutable.
        const min = method === "delete" ? 1 : 2;
        $.if($.lt(argc, $.i(min)), () => {
          this.throwErr(
            $,
            "%TypeError",
            "TypeError",
            this.cat(
              $,
              this.cat(
                $,
                this.lit($, `Headers.${method}: ${min} argument${min !== 1 ? "s" : ""} required, but`),
                $.sel(this.strRef, $.eq(argc, $.i(0)), this.lit($, " "), this.lit($, " only ")),
              ),
              this.cat($, $.call(this.deps.f64ToStr(), $.i2d(argc)), this.lit($, " found.")),
            ),
          );
          $.ret($.nul(dyn.dynT()));
        });
        $.put(NAME, $.call(this.headerNameFn(), this.lit($, `Headers.${method}`), $.call(this.argFn(), $.l(1), $.i(0))));
        $.if($.isNull($.l(NAME)), () => $.ret($.nul(dyn.dynT())));
        if (min === 2) {
          $.put(ACC, $.call(this.headerValueFn(), this.lit($, `Headers.${method}`), $.call(this.argFn(), $.l(1), $.i(1))));
          $.if($.isNull($.l(ACC)), () => $.ret($.nul(dyn.dynT())));
        }
        this.throwErr($, "%TypeError", "TypeError", this.lit($, "immutable"));
        $.ret($.nul(dyn.dynT()));
        return;
      }
      if (method === "getSetCookie") {
        $.put(V, $.raw((c) => dyn.pushNewArr(c)));
        $.for(I, $.i(0), $.get(HT, H_N, $.l(0)), () => {
          $.if(this.streq($, nameAt($.l(I)), this.lit($, "set-cookie")), () => {
            $.run(dyn.arrPush(), $.l(V), this.boxStr($, valueAt($.l(I))));
          });
        });
        $.ret($.raw((c) => dyn.boxArr(c, (x) => x.localGet(V))));
        return;
      }
      // forEach(callback): each (value, name, headers) in order.
      required();
      $.put(CB, $.call(this.argFn(), $.l(1), $.i(0)));
      $.if($.not(this.isKind($, $.l(CB), DK.FUNC)), () => {
        this.throwErr($, "%TypeError", "TypeError", this.lit($, "Failed to execute 'forEach' on 'Headers': parameter 1 is not of type 'Function'."));
        $.ret($.nul(dyn.dynT()));
      });
      $.for(I, $.i(0), $.get(HT, H_N, $.l(0)), () => {
        $.put(ARGS, $.raw((c) => dyn.pushNewArr(c)));
        $.run(dyn.arrPush(), $.l(ARGS), this.boxStr($, valueAt($.l(I))));
        $.run(dyn.arrPush(), $.l(ARGS), this.boxStr($, nameAt($.l(I))));
        $.run(dyn.arrPush(), $.l(ARGS), $.l(2));
        $.drop($.call(dyn.callFn(), $.l(CB), $.l(ARGS), this.lit($, "callback")));
        $.if(this.pending($), () => $.ret($.nul(dyn.dynT())));
      });
      $.do(this.undef($));
    });
  },
} satisfies ThisType<FetchBuilder> & PartMethods;

declare module "../fetch.js" {
  interface FetchBuilder {
    keyGetFn: (typeof fetchSurfacePart)["keyGetFn"];
    invokeFn: (typeof fetchSurfacePart)["invokeFn"];
    argFn: (typeof fetchSurfacePart)["argFn"];
    byteStringFn: (typeof fetchSurfacePart)["byteStringFn"];
    headerNameFn: (typeof fetchSurfacePart)["headerNameFn"];
    headerValueFn: (typeof fetchSurfacePart)["headerValueFn"];
    headersFn: (typeof fetchSurfacePart)["headersFn"];
  }
}
