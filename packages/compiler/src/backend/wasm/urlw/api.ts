/* UrlEngine part: the URL class's surface (lib/internal/url.js): the
 * default ports, `new URL`, URL.parse and URL.canParse (with and
 * without a base), and the getters over ada's href.
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import {
  T_HTTP,
  T_NOT_SPECIAL,
  T_HTTPS,
  T_FILE,
  DEFAULT_PORTS,
  U_SCHEME,
  U_TYPE,
  U_USER,
  U_PASS,
  U_HOST,
  U_PORT,
  U_PATH,
  U_OPAQUE,
  U_QUERY,
  U_FRAG,
} from "./layout.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwApiPart = {
  /** scheme default port by type */
  defaultPortFn(): number {
    return this.fn("defaultPort", [I32], [I32], (_f, $) => {
      for (let t = 0; t < DEFAULT_PORTS.length; t++) {
        if (DEFAULT_PORTS[t] !== 0) $.if($.eq($.l(0), $.i(t)), () => $.ret($.i(DEFAULT_PORTS[t]!)));
      }
      $.do($.i(0));
    });
  },

  /** (a, b) string equality */
  strIsFn(): number {
    return this.fn("strIs", [this.sRef, this.sRef], [I32], (f, $) => {
      const [A_, B_] = [0, 1];
      const I = f.local(I32);
      $.if($.ne($.alen($.l(A_)), $.alen($.l(B_))), () => $.ret($.i(0)));
      $.for(I, $.i(0), $.alen($.l(A_)), () => $.if($.ne($.agetU(this.S, $.l(A_), $.l(I)), $.agetU(this.S, $.l(B_), $.l(I))), () => $.ret($.i(0))));
      $.do($.i(1));
    });
  },

  /** `new URL(str)`: the URL, or Node's "Invalid URL" TypeError pending
   * (and null). */
  newFn(): number {
    return this.fn("new", [this.sRef], [this.urlRef()], (f, $) => {
      const U = f.local(this.urlRef());
      $.put(U, $.call(this.parseFn(), $.call(this.utf8Fn(), $.l(0))));
      $.if($.isNull($.l(U)), () => this.throwType($, "Invalid URL", "ERR_INVALID_URL"));
      $.do($.l(U));
    });
  },

  /** `new URL(str, base)` with a defined base (both already strings):
   * Node parses the base first — a bad one is "Invalid URL" before the
   * input is read — then the input against it. */
  newBaseFn(): number {
    return this.fn("newBase", [this.sRef, this.sRef], [this.urlRef()], (f, $) => {
      const B = f.local(this.urlRef());
      const U = f.local(this.urlRef());
      $.put(B, $.call(this.parseFn(), $.call(this.utf8Fn(), $.l(1))));
      $.if($.isNull($.l(B)), () => {
        this.throwType($, "Invalid URL", "ERR_INVALID_URL");
        $.ret($.l(B));
      });
      $.put(U, $.call(this.parseBaseFn(), $.call(this.utf8Fn(), $.l(0)), $.l(B)));
      $.if($.isNull($.l(U)), () => this.throwType($, "Invalid URL", "ERR_INVALID_URL"));
      $.do($.l(U));
    });
  },

  /** `URL.parse(str)`: the URL, or null. */
  parseOrNullFn(): number {
    return this.fn("parseOrNull", [this.sRef], [this.urlRef()], (_f, $) => {
      $.do($.call(this.parseFn(), $.call(this.utf8Fn(), $.l(0))));
    });
  },

  /** `URL.parse(str, base)`: null when the base or the input fails. */
  parseBaseOrNullFn(): number {
    return this.fn("parseBaseOrNull", [this.sRef, this.sRef], [this.urlRef()], (f, $) => {
      const B = f.local(this.urlRef());
      $.put(B, $.call(this.parseFn(), $.call(this.utf8Fn(), $.l(1))));
      $.if($.isNull($.l(B)), () => $.ret($.l(B)));
      $.do($.call(this.parseBaseFn(), $.call(this.utf8Fn(), $.l(0)), $.l(B)));
    });
  },

  /** `URL.canParse(str)` */
  canParseFn(): number {
    return this.fn("canParse", [this.sRef], [I32], (_f, $) => {
      $.do($.notNull($.call(this.parseOrNullFn(), $.l(0))));
    });
  },

  /** `URL.canParse(str, base)` */
  canParseBaseFn(): number {
    return this.fn("canParseBase", [this.sRef, this.sRef], [I32], (_f, $) => {
      $.do($.notNull($.call(this.parseBaseOrNullFn(), $.l(0), $.l(1))));
    });
  },

  /* ── getters (lib/internal/url.js over ada's href) ────────────────── */

  /** url::get_href */
  hrefFn(): number {
    return this.fn("href", [this.urlRef()], [this.sRef], (f, $) => {
      const U = 0;
      const O = f.local(this.obRef);
      const g = (i: number): X => $.get(this.urlType(), i, $.l(U));
      const app = (s: X): void => $.run(this.obAppendStrFn(), $.l(O), s);
      $.put(O, this.obNew($));
      app(g(U_SCHEME));
      this.push($, $.l(O), $.i(58));
      $.if($.notNull(g(U_HOST)), () => {
        this.pushLit($, $.l(O), "//");
        $.if($.either($.gt($.alen(g(U_USER)), $.i(0)), $.gt($.alen(g(U_PASS)), $.i(0))), () => {
          app(g(U_USER));
          $.if($.gt($.alen(g(U_PASS)), $.i(0)), () => {
            this.push($, $.l(O), $.i(58));
            app(g(U_PASS));
          });
          this.push($, $.l(O), $.i(64));
        });
        app(g(U_HOST));
        $.if($.ge(g(U_PORT), $.i(0)), () => {
          this.push($, $.l(O), $.i(58));
          $.run(this.itoaFn(), $.l(O), g(U_PORT));
        });
      }, () => {
        $.if($.andThen($.not(g(U_OPAQUE)), $.andThen($.ge($.alen(g(U_PATH)), $.i(2)), $.both($.eq($.agetU(this.S, g(U_PATH), $.i(0)), $.i(47)), $.eq($.agetU(this.S, g(U_PATH), $.i(1)), $.i(47))))), () => this.pushLit($, $.l(O), "/."));
      });
      app(g(U_PATH));
      $.if($.notNull(g(U_QUERY)), () => {
        this.push($, $.l(O), $.i(63));
        app(g(U_QUERY));
      });
      $.if($.notNull(g(U_FRAG)), () => {
        this.push($, $.l(O), $.i(35));
        app(g(U_FRAG));
      });
      $.do(this.obStr($, $.l(O)));
    });
  },

  protocolFn(): number {
    return this.fn("protocol", [this.urlRef()], [this.sRef], (f, $) => {
      const O = f.local(this.obRef);
      $.put(O, this.obNew($));
      $.run(this.obAppendStrFn(), $.l(O), $.get(this.urlType(), U_SCHEME, $.l(0)));
      this.push($, $.l(O), $.i(58));
      $.do(this.obStr($, $.l(O)));
    });
  },

  hostFn(): number {
    return this.fn("host", [this.urlRef()], [this.sRef], (f, $) => {
      const O = f.local(this.obRef);
      const g = (i: number): X => $.get(this.urlType(), i, $.l(0));
      $.if($.isNull(g(U_HOST)), () => $.ret($.anew(this.S, $.i(0))));
      $.if($.lt(g(U_PORT), $.i(0)), () => $.ret(g(U_HOST)));
      $.put(O, this.obNew($));
      $.run(this.obAppendStrFn(), $.l(O), g(U_HOST));
      this.push($, $.l(O), $.i(58));
      $.run(this.itoaFn(), $.l(O), g(U_PORT));
      $.do(this.obStr($, $.l(O)));
    });
  },

  hostnameFn(): number {
    return this.fn("hostname", [this.urlRef()], [this.sRef], (_f, $) => {
      const h = $.get(this.urlType(), U_HOST, $.l(0));
      $.do($.sel(this.sRef, $.isNull(h), $.anew(this.S, $.i(0)), h));
    });
  },

  /** WHATWG's username / password getters: the stored (already
   * percent-encoded) userinfo field, "" when absent. */
  usernameFn(): number {
    return this.fn("username", [this.urlRef()], [this.sRef], (_f, $) => {
      const u = $.get(this.urlType(), U_USER, $.l(0));
      $.do($.sel(this.sRef, $.isNull(u), $.anew(this.S, $.i(0)), u));
    });
  },

  passwordFn(): number {
    return this.fn("password", [this.urlRef()], [this.sRef], (_f, $) => {
      const p = $.get(this.urlType(), U_PASS, $.l(0));
      $.do($.sel(this.sRef, $.isNull(p), $.anew(this.S, $.i(0)), p));
    });
  },

  /** url.port: the port's digits, "" when absent (a default port is
   * stored absent, as WHATWG's parser drops it). */
  portFn(): number {
    return this.fn("port", [this.urlRef()], [this.sRef], (f, $) => {
      const O = f.local(this.obRef);
      const p = $.get(this.urlType(), U_PORT, $.l(0));
      $.if($.lt(p, $.i(0)), () => $.ret($.anew(this.S, $.i(0))));
      $.put(O, this.obNew($));
      $.run(this.itoaFn(), $.l(O), p);
      $.do(this.obStr($, $.l(O)));
    });
  },

  /** url.origin (ada's url_aggregator::get_origin): a special non-file
   * URL's scheme "://" host[:port]; a blob: URL's is its path's, parsed
   * as a URL, when that is http or https; "null" otherwise. */
  originFn(): number {
    return this.fn("origin", [this.urlRef()], [this.sRef], (f, $) => {
      const O = f.local(this.obRef);
      const IN = f.local(this.urlRef());
      const g = (i: number): X => $.get(this.urlType(), i, $.l(0));
      const nul = (): void => {
        $.put(O, this.obNew($));
        this.pushLit($, $.l(O), "null");
        $.ret(this.obStr($, $.l(O)));
      };
      const t = g(U_TYPE);
      $.if($.both($.ne(t, $.i(T_NOT_SPECIAL)), $.ne(t, $.i(T_FILE))), () => {
        $.put(O, this.obNew($));
        $.run(this.obAppendStrFn(), $.l(O), g(U_SCHEME));
        this.pushLit($, $.l(O), "://");
        $.run(this.obAppendStrFn(), $.l(O), $.call(this.hostFn(), $.l(0)));
        $.ret(this.obStr($, $.l(O)));
      });
      const sch = g(U_SCHEME);
      const isBlob = $.andThen(
        $.eq($.alen(sch), $.i(4)),
        $.andThen(
          $.eq($.agetU(this.S, sch, $.i(0)), $.i(98)),
          $.andThen($.eq($.agetU(this.S, sch, $.i(1)), $.i(108)), $.both($.eq($.agetU(this.S, sch, $.i(2)), $.i(111)), $.eq($.agetU(this.S, sch, $.i(3)), $.i(98)))),
        ),
      );
      $.if($.not(isBlob), () => nul());
      $.put(IN, $.call(this.parseOrNullFn(), g(U_PATH)));
      $.if($.isNull($.l(IN)), () => nul());
      const it = $.get(this.urlType(), U_TYPE, $.l(IN));
      $.if($.both($.ne(it, $.i(T_HTTP)), $.ne(it, $.i(T_HTTPS))), () => nul());
      $.do($.call(this.originFn(), $.l(IN)));
    });
  },

  pathnameFn(): number {
    return this.fn("pathname", [this.urlRef()], [this.sRef], (_f, $) => {
      $.do($.get(this.urlType(), U_PATH, $.l(0)));
    });
  },

  /** url.search: "" for no query and for an empty one. */
  searchFn(): number {
    return this.fn("search", [this.urlRef()], [this.sRef], (f, $) => {
      const Q = f.local(this.sRef);
      const O = f.local(this.obRef);
      $.put(Q, $.get(this.urlType(), U_QUERY, $.l(0)));
      $.if($.orElse($.isNull($.l(Q)), $.not($.alen($.l(Q)))), () => $.ret($.anew(this.S, $.i(0))));
      $.put(O, this.obNew($));
      this.push($, $.l(O), $.i(63));
      $.run(this.obAppendStrFn(), $.l(O), $.l(Q));
      $.do(this.obStr($, $.l(O)));
    });
  },

  /** url.hash: "" for no fragment and for an empty one, else "#" and
   * the (already percent-encoded) fragment: WHATWG's hash getter. */
  hashFn(): number {
    return this.fn("hash", [this.urlRef()], [this.sRef], (f, $) => {
      const F = f.local(this.sRef);
      const O = f.local(this.obRef);
      $.put(F, $.get(this.urlType(), U_FRAG, $.l(0)));
      $.if($.orElse($.isNull($.l(F)), $.not($.alen($.l(F)))), () => $.ret($.anew(this.S, $.i(0))));
      $.put(O, this.obNew($));
      this.push($, $.l(O), $.i(35));
      $.run(this.obAppendStrFn(), $.l(O), $.l(F));
      $.do(this.obStr($, $.l(O)));
    });
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    defaultPortFn: (typeof urlwApiPart)["defaultPortFn"];
    strIsFn: (typeof urlwApiPart)["strIsFn"];
    newFn: (typeof urlwApiPart)["newFn"];
    newBaseFn: (typeof urlwApiPart)["newBaseFn"];
    parseOrNullFn: (typeof urlwApiPart)["parseOrNullFn"];
    parseBaseOrNullFn: (typeof urlwApiPart)["parseBaseOrNullFn"];
    canParseFn: (typeof urlwApiPart)["canParseFn"];
    canParseBaseFn: (typeof urlwApiPart)["canParseBaseFn"];
    hrefFn: (typeof urlwApiPart)["hrefFn"];
    protocolFn: (typeof urlwApiPart)["protocolFn"];
    hostFn: (typeof urlwApiPart)["hostFn"];
    hostnameFn: (typeof urlwApiPart)["hostnameFn"];
    usernameFn: (typeof urlwApiPart)["usernameFn"];
    passwordFn: (typeof urlwApiPart)["passwordFn"];
    portFn: (typeof urlwApiPart)["portFn"];
    originFn: (typeof urlwApiPart)["originFn"];
    pathnameFn: (typeof urlwApiPart)["pathnameFn"];
    searchFn: (typeof urlwApiPart)["searchFn"];
    hashFn: (typeof urlwApiPart)["hashFn"];
  }
}
