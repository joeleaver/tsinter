/* UrlEngine part: the byte-level helpers the parser scans with:
 * percent-encoding and decoding (ada::character_sets, ada::unicode),
 * the small character checkers, tab and newline stripping, the scheme
 * type, the authority and host delimiters and the lowercase copy.
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { URL_PCT_SETS, urlTableBytes } from "../url-tables.js";
import { T_NOT_SPECIAL, SCHEMES, SET_USERINFO } from "./layout.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwScanPart = {
  /* ── percent-encoding (ada::character_sets, ada::unicode) ─────────── */

  setsGlobal(): number {
    if (this.setsG === null) {
      this.setsOff = this.mb.internData(urlTableBytes(URL_PCT_SETS));
      this.setsG = this.mb.addGlobal(this.bRef, true, (w) => {
        w.u8(0xd0);
        w.sleb(this.B8);
      });
    }
    return this.setsG;
  },

  /** The sets array, materialized on first use. */
  setsFn(): number {
    return this.fn("pctSets", [], [this.bRef], (_f, $) => {
      const g = this.setsGlobal();
      $.if($.isNull($.g(g)), () => {
        $.c.i32Const(this.setsOff);
        $.c.i32Const(32 * 6);
        $.c.arrayNewData(this.B8, 0);
        $.c.globalSet(g);
      });
      $.do($.g(g));
    });
  },

  /** character_sets::bit_at(set, b) */
  inSet($: A, sets: X, set: X, b: X): X {
    return $.and($.shrU(this.u8($, sets, $.add($.mul(set, $.i(32)), $.shrU(b, $.i(3)))), $.and(b, $.i(7))), $.i(1));
  },

  hexUpper($: A, n: X): X {
    return $.sel(I32, $.lt(n, $.i(10)), $.add(n, $.i(48)), $.add(n, $.i(55)));
  },

  /** ob += percent_encode(arr[from, to), set) */
  pctEncFn(): number {
    return this.fn("pctEnc", [this.obRef, this.bRef, I32, I32, I32], [], (f, $) => {
      const [O, ARR, FROM, TO, SET] = [0, 1, 2, 3, 4];
      const SETS = f.local(this.bRef);
      const I = f.local(I32);
      const B = f.local(I32);
      $.put(SETS, $.call(this.setsFn()));
      $.for(I, $.l(FROM), $.l(TO), () => {
        $.put(B, this.u8($, $.l(ARR), $.l(I)));
        $.if(this.inSet($, $.l(SETS), $.l(SET), $.l(B)), () => {
          this.push($, $.l(O), $.i(37));
          this.push($, $.l(O), this.hexUpper($, $.shrU($.l(B), $.i(4))));
          this.push($, $.l(O), this.hexUpper($, $.and($.l(B), $.i(15))));
        }, () => this.push($, $.l(O), $.l(B)));
      });
    });
  },

  pctEnc($: A, ob: X, arr: X, from: X, to: X, set: number | X): void {
    $.run(this.pctEncFn(), ob, arr, from, to, typeof set === "number" ? $.i(set) : set);
  },

  isHexDigit($: A, b: X): X {
    return $.or($.both($.ge(b, $.i(48)), $.le(b, $.i(57))), $.both($.ge($.or(b, $.i(0x20)), $.i(97)), $.le($.or(b, $.i(0x20)), $.i(102))));
  },

  hexVal($: A, b: X): X {
    return $.sel(I32, $.le(b, $.i(57)), $.sub(b, $.i(48)), $.sub($.or(b, $.i(0x20)), $.i(87)));
  },

  /** unicode::percent_decode(arr[from, to)) -> bytes */
  pctDecodeFn(): number {
    return this.fn("pctDecode", [this.bRef, I32, I32], [this.bRef], (f, $) => {
      const [ARR, FROM, TO] = [0, 1, 2];
      const O = f.local(this.obRef);
      const I = f.local(I32);
      const B = f.local(I32);
      $.put(O, this.obNew($));
      $.put(I, $.l(FROM));
      $.while($.lt($.l(I), $.l(TO)), () => {
        $.put(B, this.u8($, $.l(ARR), $.l(I)));
        $.if(
          $.andThen(
            $.both($.eq($.l(B), $.i(37)), $.ge($.sub($.sub($.l(TO), $.l(I)), $.i(1)), $.i(2))),
            $.both(this.isHexDigit($, this.u8($, $.l(ARR), $.add($.l(I), $.i(1)))), this.isHexDigit($, this.u8($, $.l(ARR), $.add($.l(I), $.i(2))))),
          ),
          () => {
            this.push($, $.l(O), $.add($.mul(this.hexVal($, this.u8($, $.l(ARR), $.add($.l(I), $.i(1)))), $.i(16)), this.hexVal($, this.u8($, $.l(ARR), $.add($.l(I), $.i(2))))));
            $.put(I, $.add($.l(I), $.i(3)));
          },
          () => {
            this.push($, $.l(O), $.l(B));
            $.put(I, $.add($.l(I), $.i(1)));
          },
        );
      });
      $.do($.call(this.obToBytesFn(), $.l(O)));
    });
  },

  /* ── small checkers ───────────────────────────────────────────────── */

  isAlpha($: A, b: X): X {
    return $.both($.ge($.or(b, $.i(0x20)), $.i(97)), $.le($.or(b, $.i(0x20)), $.i(122)));
  },

  isDigit($: A, b: X): X {
    return $.both($.ge(b, $.i(48)), $.le(b, $.i(57)));
  },

  isSlash($: A, b: X): X {
    return $.either($.eq(b, $.i(47)), $.eq(b, $.i(92)));
  },

  /** is_alnum_plus */
  isAlnumPlus($: A, b: X): X {
    return $.either($.either(this.isAlpha($, b), this.isDigit($, b)), $.either($.eq(b, $.i(43)), $.either($.eq(b, $.i(45)), $.eq(b, $.i(46)))));
  },

  /** One byte in a list. */
  isAny($: A, b: X, chars: string): X {
    let x = $.eq(b, $.i(chars.charCodeAt(0)));
    for (let i = 1; i < chars.length; i++) x = $.either(x, $.eq(b, $.i(chars.charCodeAt(i))));
    return x;
  },

  forbiddenHost($: A, b: X): X {
    return this.isAny($, b, "\x00\t\n\r #/:<>?@[\\]^|");
  },

  forbiddenDomain($: A, b: X): X {
    return $.either($.either(this.forbiddenHost($, b), $.eq(b, $.i(37))), $.either($.le(b, $.i(32)), $.ge(b, $.i(127))));
  },

  /** checkers::is_windows_drive_letter(arr[from, to)) */
  winDriveFn(): number {
    return this.fn("winDrive", [this.bRef, I32, I32], [I32], (_f, $) => {
      const [ARR, FROM, TO] = [0, 1, 2];
      const at = (k: number): X => this.u8($, $.l(ARR), $.add($.l(FROM), $.i(k)));
      $.if($.lt($.sub($.l(TO), $.l(FROM)), $.i(2)), () => $.ret($.i(0)));
      $.if($.not($.both(this.isAlpha($, at(0)), $.either($.eq(at(1), $.i(58)), $.eq(at(1), $.i(124))))), () => $.ret($.i(0)));
      $.if($.eq($.sub($.l(TO), $.l(FROM)), $.i(2)), () => $.ret($.i(1)));
      $.do(this.isAny($, at(2), "/\\?#"));
    });
  },

  /* ── the parser (ada::parser::parse_url_impl, base-less) ──────────── */

  /** Drop every TAB / LF / CR (remove_ascii_tab_or_newline). */
  stripTabsFn(): number {
    return this.fn("stripTabs", [this.bRef], [this.bRef], (f, $) => {
      const IN = 0;
      const O = f.local(this.obRef);
      const I = f.local(I32);
      const B = f.local(I32);
      $.put(O, this.obNew($));
      $.for(I, $.i(0), $.alen($.l(IN)), () => {
        $.put(B, this.u8($, $.l(IN), $.l(I)));
        $.if($.not(this.isAny($, $.l(B), "\t\n\r")), () => this.push($, $.l(O), $.l(B)));
      });
      $.do($.call(this.obToBytesFn(), $.l(O)));
    });
  },

  /** scheme::get_scheme_type over lowercase arr[from, to). */
  schemeTypeFn(): number {
    return this.fn("schemeType", [this.bRef, I32, I32], [I32], (_f, $) => {
      const [ARR, FROM, TO] = [0, 1, 2];
      for (const [name, t] of SCHEMES) {
        let cond = $.eq($.sub($.l(TO), $.l(FROM)), $.i(name.length));
        const chars: X[] = [];
        for (let k = 0; k < name.length; k++) chars.push($.eq(this.u8($, $.l(ARR), $.add($.l(FROM), $.i(k))), $.i(name.charCodeAt(k))));
        let all = chars[0]!;
        for (let k = 1; k < chars.length; k++) all = $.both(all, chars[k]!);
        cond = $.andThen(cond, all);
        $.if(cond, () => $.ret($.i(t)));
      }
      $.do($.i(T_NOT_SPECIAL));
    });
  },

  /** The AUTHORITY state's userinfo loop: answers the host's start, or -1
   * (an '@' followed by an empty host). */
  authorityFn(): number {
    return this.fn("authority", [this.bRef, I32, I32, I32, this.obRef, this.obRef], [I32], (f, $) => {
      const [IN, P0, E, SPECIAL, USER, PASS] = [0, 1, 2, 3, 4, 5];
      const P = f.local(I32);
      const L = f.local(I32);
      const C = f.local(I32);
      const AT = f.local(I32);
      const PW = f.local(I32);
      $.put(P, $.l(P0));
      $.while($.i(1), () => {
        $.put(L, $.call(this.authDelimFn(), $.l(IN), $.l(P), $.l(E), $.l(SPECIAL)));
        $.if($.andThen($.ne($.l(L), $.l(E)), $.eq(this.u8($, $.l(IN), $.l(L)), $.i(64))), () => {
          $.if($.l(AT), () => {
            $.if($.l(PW), () => this.pushLit($, $.l(PASS), "%40"), () => this.pushLit($, $.l(USER), "%40"));
          });
          $.put(AT, $.i(1));
          $.if($.not($.l(PW)), () => {
            $.put(C, this.find($, $.l(IN), $.l(P), $.l(L), 58));
            $.put(PW, $.lt($.l(C), $.l(L)));
            $.if($.not($.l(PW)), () => this.pctEnc($, $.l(USER), $.l(IN), $.l(P), $.l(L), SET_USERINFO), () => {
              this.pctEnc($, $.l(USER), $.l(IN), $.l(P), $.l(C), SET_USERINFO);
              this.pctEnc($, $.l(PASS), $.l(IN), $.add($.l(C), $.i(1)), $.l(L), SET_USERINFO);
            });
          }, () => this.pctEnc($, $.l(PASS), $.l(IN), $.l(P), $.l(L), SET_USERINFO));
          $.put(P, $.add($.l(L), $.i(1)));
        }, () => {
          $.if($.both($.l(AT), $.eq($.l(L), $.l(P))), () => $.ret($.i(-1)));
          $.ret($.l(P));
        });
      });
      $.do($.i(-1));
    });
  },

  /** find_authority_delimiter(_special): the first of @ / ? (and \ when
   * special) in [from, to), else `to`. */
  authDelimFn(): number {
    return this.fn("authDelim", [this.bRef, I32, I32, I32], [I32], (f, $) => {
      const [IN, FROM, TO, SPECIAL] = [0, 1, 2, 3];
      const I = f.local(I32);
      const B = f.local(I32);
      $.for(I, $.l(FROM), $.l(TO), () => {
        $.put(B, this.u8($, $.l(IN), $.l(I)));
        $.if($.either(this.isAny($, $.l(B), "@/?"), $.both($.l(SPECIAL), $.eq($.l(B), $.i(92)))), () => $.ret($.l(I)));
      });
      $.do($.l(TO));
    });
  },

  /** helpers::get_host_delimiter_location: the end of the host in
   * [from, to); the byte there is ':' exactly when found_colon. */
  hostDelimFn(): number {
    return this.fn("hostDelim", [this.bRef, I32, I32, I32], [I32], (f, $) => {
      const [IN, FROM, TO, SPECIAL] = [0, 1, 2, 3];
      const I = f.local(I32);
      const B = f.local(I32);
      const J = f.local(I32);
      $.put(I, $.l(FROM));
      $.while($.lt($.l(I), $.l(TO)), () => {
        $.put(B, this.u8($, $.l(IN), $.l(I)));
        $.if($.eq($.l(B), $.i(91)), () => {
          $.put(J, this.find($, $.l(IN), $.l(I), $.l(TO), 93));
          $.if($.eq($.l(J), $.l(TO)), () => $.ret($.l(TO)));
          $.put(I, $.l(J));
        }, () => {
          $.if($.either(this.isAny($, $.l(B), ":/?"), $.both($.l(SPECIAL), $.eq($.l(B), $.i(92)))), () => $.ret($.l(I)));
          $.put(I, $.add($.l(I), $.i(1)));
        });
      });
      $.do($.l(TO));
    });
  },

  /** ASCII-lowercase copy of arr[from, to). */
  lowerCopyFn(): number {
    return this.fn("lowerCopy", [this.bRef, I32, I32], [this.bRef], (f, $) => {
      const [ARR, FROM, TO] = [0, 1, 2];
      const R = f.local(this.bRef);
      const I = f.local(I32);
      const B = f.local(I32);
      $.put(R, $.anew(this.B8, $.sub($.l(TO), $.l(FROM))));
      $.for(I, $.l(FROM), $.l(TO), () => {
        $.put(B, this.u8($, $.l(ARR), $.l(I)));
        $.if($.both($.ge($.l(B), $.i(65)), $.le($.l(B), $.i(90))), () => $.put(B, $.add($.l(B), $.i(32))));
        $.aset(this.B8, $.l(R), $.sub($.l(I), $.l(FROM)), $.l(B));
      });
      $.do($.l(R));
    });
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    setsGlobal: (typeof urlwScanPart)["setsGlobal"];
    setsFn: (typeof urlwScanPart)["setsFn"];
    inSet: (typeof urlwScanPart)["inSet"];
    hexUpper: (typeof urlwScanPart)["hexUpper"];
    pctEncFn: (typeof urlwScanPart)["pctEncFn"];
    pctEnc: (typeof urlwScanPart)["pctEnc"];
    isHexDigit: (typeof urlwScanPart)["isHexDigit"];
    hexVal: (typeof urlwScanPart)["hexVal"];
    pctDecodeFn: (typeof urlwScanPart)["pctDecodeFn"];
    isAlpha: (typeof urlwScanPart)["isAlpha"];
    isDigit: (typeof urlwScanPart)["isDigit"];
    isSlash: (typeof urlwScanPart)["isSlash"];
    isAlnumPlus: (typeof urlwScanPart)["isAlnumPlus"];
    isAny: (typeof urlwScanPart)["isAny"];
    forbiddenHost: (typeof urlwScanPart)["forbiddenHost"];
    forbiddenDomain: (typeof urlwScanPart)["forbiddenDomain"];
    winDriveFn: (typeof urlwScanPart)["winDriveFn"];
    stripTabsFn: (typeof urlwScanPart)["stripTabsFn"];
    schemeTypeFn: (typeof urlwScanPart)["schemeTypeFn"];
    authorityFn: (typeof urlwScanPart)["authorityFn"];
    authDelimFn: (typeof urlwScanPart)["authDelimFn"];
    hostDelimFn: (typeof urlwScanPart)["hostDelimFn"];
    lowerCopyFn: (typeof urlwScanPart)["lowerCopyFn"];
  }
}
