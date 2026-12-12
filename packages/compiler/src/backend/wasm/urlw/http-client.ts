/* UrlEngine part: the http client's URL argument (_http_client.js):
 * its target, host, port, path and auth.
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import type { X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { T_HTTP, T_HTTPS, U_SCHEME, U_TYPE, U_USER, U_PASS, U_PORT } from "./layout.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwHttpClientPart = {
  /* ── the http client's URL argument (_http_client.js) ─────────────── */

  /** `new URL(input)` then urlToHttpOptions's decodeURIComponent of the
   * credentials, then ClientRequest's protocol check against http:'s
   * agent — each failure pending in Node's order (null). */
  httpTargetFn(secure = false): number {
    // INC-29 U4: https's (secure) expects "https:".
    return this.fn(secure ? "httpsTarget" : "httpTarget", [this.sRef], [this.urlRef()], (f, $) => {
      const U = f.local(this.urlRef());
      const O = f.local(this.obRef);
      const g = (i: number): X => $.get(this.urlType(), i, $.l(U));
      $.put(U, $.call(this.newFn(), $.l(0)));
      $.if($.isNull($.l(U)), () => $.ret($.nul(this.urlType())));
      $.if($.either($.gt($.alen(g(U_USER)), $.i(0)), $.gt($.alen(g(U_PASS)), $.i(0))), () => {
        $.drop($.call(this.deps.decodeUriComponent(), g(U_USER)));
        $.if(this.pending($), () => $.ret($.nul(this.urlType())));
        $.drop($.call(this.deps.decodeUriComponent(), g(U_PASS)));
        $.if(this.pending($), () => $.ret($.nul(this.urlType())));
      });
      $.if($.ne(g(U_TYPE), $.i(secure ? T_HTTPS : T_HTTP)), () => {
        $.put(O, this.obNew($));
        this.pushLit($, $.l(O), 'Protocol "');
        $.run(this.obAppendStrFn(), $.l(O), g(U_SCHEME));
        this.pushLit($, $.l(O), secure ? ':" not supported. Expected "https:"' : ':" not supported. Expected "http:"');
        this.deps.setCellError($.c, "%TypeError", "TypeError", (c) => {
          c.localGet(O);
          c.call(this.obToStrFn());
        }, "ERR_INVALID_PROTOCOL");
        $.ret($.nul(this.urlType()));
      });
      $.do($.l(U));
    });
  },

  /** options.hostname: the hostname, IPv6 brackets stripped */
  httpHostFn(): number {
    return this.fn("httpHost", [this.urlRef()], [this.sRef], (f, $) => {
      const H = f.local(this.sRef);
      const R = f.local(this.sRef);
      $.put(H, $.call(this.hostnameFn(), $.l(0)));
      $.if($.andThen($.gt($.alen($.l(H)), $.i(0)), $.eq($.agetU(this.S, $.l(H), $.i(0)), $.i(91))), () => {
        $.put(R, $.anew(this.S, $.sub($.alen($.l(H)), $.i(2))));
        $.do($.l(R), $.i(0), $.l(H), $.i(1), $.sub($.alen($.l(H)), $.i(2)));
        $.c.arrayCopy(this.S, this.S);
        $.ret($.l(R));
      });
      $.do($.l(H));
    });
  },

  /** options.port (0 = none) */
  httpPortFn(): number {
    return this.fn("httpPort", [this.urlRef()], [F64], (_f, $) => {
      const p = $.get(this.urlType(), U_PORT, $.l(0));
      $.do($.sel(F64, $.lt(p, $.i(0)), $.d(0), $.i2d(p)));
    });
  },

  /** options.path: pathname + search */
  httpPathFn(): number {
    return this.fn("httpPath", [this.urlRef()], [this.sRef], (f, $) => {
      const O = f.local(this.obRef);
      $.put(O, this.obNew($));
      $.run(this.obAppendStrFn(), $.l(O), $.call(this.pathnameFn(), $.l(0)));
      $.run(this.obAppendStrFn(), $.l(O), $.call(this.searchFn(), $.l(0)));
      $.do(this.obStr($, $.l(O)));
    });
  },

  /** base64(UTF-8(decode(username) + ":" + decode(password))), or null
   * without credentials (the decodes cannot fail after httpTarget). */
  httpAuthFn(): number {
    return this.fn("httpAuth", [this.urlRef()], [this.sRef], (f, $) => {
      const U = 0;
      const UB = f.local(this.ubRef);
      const S = f.local(this.sRef);
      const BY = f.local(this.bRef);
      const O = f.local(this.obRef);
      const I = f.local(I32);
      const N = f.local(I32);
      const V = f.local(I32);
      const g = (i: number): X => $.get(this.urlType(), i, $.l(U));
      $.if($.not($.either($.gt($.alen(g(U_USER)), $.i(0)), $.gt($.alen(g(U_PASS)), $.i(0)))), () => $.ret($.nul(this.S)));
      $.put(UB, this.ubNew($));
      $.put(S, $.call(this.deps.decodeUriComponent(), g(U_USER)));
      $.run(this.ubAppendFn(), $.l(UB), $.l(S), $.i(0), $.alen($.l(S)));
      this.upush($, $.l(UB), $.i(58));
      $.put(S, $.call(this.deps.decodeUriComponent(), g(U_PASS)));
      $.run(this.ubAppendFn(), $.l(UB), $.l(S), $.i(0), $.alen($.l(S)));
      $.put(BY, $.call(this.utf8Fn(), $.call(this.ubToStrFn(), $.l(UB))));
      $.put(N, $.alen($.l(BY)));
      $.put(O, this.obNew($));
      const b64 = (v: X): X => {
        return $.sel(I32, $.lt(v, $.i(26)), $.add(v, $.i(65)), $.sel(I32, $.lt(v, $.i(52)), $.add(v, $.i(71)), $.sel(I32, $.lt(v, $.i(62)), $.sub(v, $.i(4)), $.sel(I32, $.eq(v, $.i(62)), $.i(43), $.i(47)))));
      };
      const byteAt = (k: X): X => $.sel(I32, $.lt(k, $.l(N)), this.u8($, $.l(BY), k), $.i(0));
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(V, $.or($.or($.shl(byteAt($.l(I)), $.i(16)), $.shl(byteAt($.add($.l(I), $.i(1))), $.i(8))), byteAt($.add($.l(I), $.i(2)))));
        this.push($, $.l(O), b64($.and($.shrU($.l(V), $.i(18)), $.i(63))));
        this.push($, $.l(O), b64($.and($.shrU($.l(V), $.i(12)), $.i(63))));
        this.push($, $.l(O), $.sel(I32, $.lt($.add($.l(I), $.i(1)), $.l(N)), b64($.and($.shrU($.l(V), $.i(6)), $.i(63))), $.i(61)));
        this.push($, $.l(O), $.sel(I32, $.lt($.add($.l(I), $.i(2)), $.l(N)), b64($.and($.l(V), $.i(63))), $.i(61)));
        $.put(I, $.add($.l(I), $.i(3)));
      });
      $.do(this.obStr($, $.l(O)));
    });
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    httpTargetFn: (typeof urlwHttpClientPart)["httpTargetFn"];
    httpHostFn: (typeof urlwHttpClientPart)["httpHostFn"];
    httpPortFn: (typeof urlwHttpClientPart)["httpPortFn"];
    httpPathFn: (typeof urlwHttpClientPart)["httpPathFn"];
    httpAuthFn: (typeof urlwHttpClientPart)["httpAuthFn"];
  }
}
