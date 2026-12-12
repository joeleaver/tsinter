/* UrlEngine part: the parser (ada::parser::parse_url_impl): path
 * shortening and dot segments, parse_prepared_path, the base-less and
 * base parsers, and the state machine both are built from.
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import { A, Fn, type X } from "../asm.js";
import { I32 } from "../module.js";
import {
  EQ_HEAP,
  T_NOT_SPECIAL,
  T_FILE,
  SET_C0,
  SET_SPECIAL_QUERY,
  SET_QUERY,
  SET_FRAGMENT,
  SET_PATH,
  U_SCHEME,
  U_TYPE,
  U_USER,
  U_PASS,
  U_HOST,
  U_PORT,
  U_PATH,
  U_OPAQUE,
  U_QUERY,
  OB_A,
  OB_N,
} from "./layout.js";
import {
  ST_FILE,
  ST_FILE_SLASH,
  ST_FILE_HOST,
  ST_SAS,
  ST_SAIS,
  ST_POA,
  ST_AUTHORITY,
  ST_HOST,
  ST_PORT,
  ST_PATH_START,
  ST_PATH,
  ST_OPAQUE,
  ST_QUERY,
  ST_NO_SCHEME,
  ST_SROA,
  ST_REL,
  ST_REL_SLASH,
} from "./states.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwParserPart = {
  /** helpers::shorten_path over the path buffer. */
  shortenFn(): number {
    return this.fn("shorten", [this.obRef, I32], [], (f, $) => {
      const [O, TYPE] = [0, 1];
      const I = f.local(I32);
      const N = f.local(I32);
      const SL = f.local(I32);
      $.put(N, this.obLen($, $.l(O)));
      $.put(SL, $.i(-1));
      $.for(I, $.i(0), $.l(N), () => $.if($.eq(this.obAt($, $.l(O), $.l(I)), $.i(47)), () => $.put(SL, $.l(I))));
      $.if($.both($.eq($.l(TYPE), $.i(T_FILE)), $.gt($.l(N), $.i(0))), () => {
        // no '/' at index >= 1, and path[1..] is a normalized drive letter
        $.if($.andThen($.le($.l(SL), $.i(0)), $.andThen($.ge($.sub($.l(N), $.i(1)), $.i(2)), $.both(this.isAlpha($, this.obAt($, $.l(O), $.i(1))), $.eq(this.obAt($, $.l(O), $.i(2)), $.i(58))))), () => $.ret());
      });
      $.if($.ge($.l(SL), $.i(0)), () => $.set(this.OB, OB_N, $.l(O), $.l(SL)));
    });
  },

  /** 0 = neither, 1 = a single-dot segment, 2 = a double-dot segment
   * (unicode::is_single/double_dot_path_segment). */
  dotKindFn(): number {
    return this.fn("dotKind", [this.obRef], [I32], (_f, $) => {
      const O = 0;
      const n = this.obLen($, $.l(O));
      const at = (k: number): X => this.obAt($, $.l(O), $.i(k));
      const pe = (k: number): X => $.both($.eq(at(k), $.i(37)), $.both($.eq(at(k + 1), $.i(50)), $.eq($.or(at(k + 2), $.i(0x20)), $.i(101))));
      const dot = (k: number): X => $.eq(at(k), $.i(46));
      $.if($.eq(n, $.i(1)), () => $.ret(dot(0)));
      $.if($.eq(n, $.i(3)), () => $.ret(pe(0)));
      $.if($.eq(n, $.i(2)), () => $.ret($.mul($.both(dot(0), dot(1)), $.i(2))));
      $.if($.eq(n, $.i(4)), () => $.ret($.mul($.either($.both(dot(0), pe(1)), $.both(pe(0), dot(3))), $.i(2))));
      $.if($.eq(n, $.i(6)), () => $.ret($.mul($.both(pe(0), pe(3)), $.i(2))));
      $.do($.i(0));
    });
  },

  /** helpers::parse_prepared_path (its general case) over in[from, to),
   * appending to the path buffer. */
  parsePathFn(): number {
    return this.fn("parsePath", [this.bRef, I32, I32, I32, this.obRef], [], (f, $) => {
      const [IN, F, T, TYPE, PATH] = [0, 1, 2, 3, 4];
      const P = f.local(I32);
      const L = f.local(I32);
      const B = f.local(I32);
      const SEG = f.local(this.obRef);
      const K = f.local(I32);
      const LAST = f.local(I32);
      const SEGB = f.local(this.bRef);
      $.put(P, $.l(F));
      $.while($.i(1), () => {
        // find '/' (or '\\' too when special)
        $.put(L, $.l(P));
        $.while($.andThen($.lt($.l(L), $.l(T)), $.not($.either($.eq($.tee(B, this.u8($, $.l(IN), $.l(L))), $.i(47)), $.both($.ne($.l(TYPE), $.i(T_NOT_SPECIAL)), $.eq($.l(B), $.i(92)))))), () => $.put(L, $.add($.l(L), $.i(1))));
        $.put(LAST, $.eq($.l(L), $.l(T)));
        $.put(SEG, this.obNew($));
        this.pctEnc($, $.l(SEG), $.l(IN), $.l(P), $.l(L), SET_PATH);
        $.put(K, $.call(this.dotKindFn(), $.l(SEG)));
        $.if($.eq($.l(K), $.i(2)), () => {
          $.run(this.shortenFn(), $.l(PATH), $.l(TYPE));
          $.if($.l(LAST), () => this.push($, $.l(PATH), $.i(47)));
        }, () => {
          $.if($.eq($.l(K), $.i(1)), () => {
            $.if($.l(LAST), () => this.push($, $.l(PATH), $.i(47)));
          }, () => {
            $.put(SEGB, $.get(this.OB, OB_A, $.l(SEG)));
            $.if($.andThen($.both($.eq($.l(TYPE), $.i(T_FILE)), $.not(this.obLen($, $.l(PATH)))), $.call(this.winDriveFn(), $.l(SEGB), $.i(0), this.obLen($, $.l(SEG)))), () => {
              this.push($, $.l(PATH), $.i(47));
              this.push($, $.l(PATH), this.u8($, $.l(SEGB), $.i(0)));
              this.push($, $.l(PATH), $.i(58));
              $.run(this.obAppendFn(), $.l(PATH), $.l(SEGB), $.i(2), this.obLen($, $.l(SEG)));
            }, () => {
              this.push($, $.l(PATH), $.i(47));
              $.run(this.obAppendFn(), $.l(PATH), $.l(SEGB), $.i(0), this.obLen($, $.l(SEG)));
            });
          });
        });
        $.if($.l(LAST), () => $.ret());
        $.put(P, $.add($.l(L), $.i(1)));
      });
    });
  },

  /** ada::parser::parse_url_impl over UTF-8 input (no base): the URL, or
   * null. */
  parseFn(): number {
    return this.fn("parse", [this.bRef], [this.urlRef()], (f, $) => this.parseBody(f, $, false));
  },

  /** parse_url_impl against a non-null base URL (already parsed — Node
   * parses the base first and throws on it before the input is read). */
  parseBaseFn(): number {
    return this.fn("parseBase", [this.bRef, this.urlRef()], [this.urlRef()], (f, $) => this.parseBody(f, $, true));
  },

  /** ob holding an ASCII string's bytes (a base component cloned into the
   * buffer the parser goes on appending to). */
  obFromStrFn(): number {
    return this.fn("obFromStr", [this.sRef], [this.obRef], (f, $) => {
      const O = f.local(this.obRef);
      $.put(O, this.obNew($));
      $.run(this.obAppendStrFn(), $.l(O), $.l(0));
      $.do($.l(O));
    });
  },

  /** The parser body; `withBase` adds param 1 (the base $url) and the
   * states only a base reaches. With `withBase` false the emitted code is
   * the base-less parser exactly. */
  parseBody(f: Fn, $: A, withBase: boolean): void {
    {
      const IN0 = 0;
      const IN = f.local(this.bRef);
      const S0 = f.local(I32);
      const E = f.local(I32);
      const H = f.local(I32);
      const FF = f.local(I32);
      const FT = f.local(I32);
      const P = f.local(I32);
      const ST = f.local(I32);
      const TYPE = f.local(I32);
      const SP = f.local(I32);
      const SCH = f.local(this.sRef);
      const USER = f.local(this.obRef);
      const PASS = f.local(this.obRef);
      const HOST = f.local(this.sRef);
      const PORT = f.local(I32);
      const PATH = f.local(this.obRef);
      const OPQ = f.local(I32);
      const QUERY = f.local(this.sRef);
      const FRAG = f.local(this.sRef);
      const L = f.local(I32);
      const Q = f.local(I32);
      const LB = f.local(this.bRef);
      const D = f.local(I32);
      const V = f.local(I32);
      const OVF = f.local(I32);
      const DP = f.local(I32);
      const O = f.local(this.obRef);
      const HS = f.local(this.sRef);
      // base-only locals (declared after every base-less one)
      const BASE = 1;
      const BK = withBase ? f.local(I32) : -1;
      const BI = withBase ? f.local(I32) : -1;
      const BP = withBase ? f.local(this.sRef) : -1;
      const bg = (i: number): X => $.get(this.urlType(), i, $.l(BASE));
      const obFrom = (s: X): X => $.call(this.obFromStrFn(), s);
      const at = (i: X): X => this.u8($, $.l(IN), i);
      const fail = (): void => $.ret($.nul(this.urlType()));
      const is = (s: number): X => $.eq($.l(ST), $.i(s));
      const go = (s: number): void => $.put(ST, $.i(s));
      const inc = (): void => $.put(P, $.add($.l(P), $.i(1)));
      const notEof = (): X => $.ne($.l(P), $.l(E));
      const cIs = (b: number): X => $.andThen(notEof(), $.eq(at($.l(P)), $.i(b)));
      const cSlash = (): X => $.andThen(notEof(), this.isSlash($, at($.l(P))));
      const parseHost = (from: X, to: X): X => $.call(this.parseHostFn(), $.l(IN), from, to, $.l(SP));
      const empty = (): X => $.anew(this.S, $.i(0));

      $.put(IN, $.call(this.stripTabsFn(), $.l(IN0)));
      $.put(E, $.alen($.l(IN)));
      $.while($.andThen($.lt($.l(S0), $.l(E)), $.le(at($.l(S0)), $.i(32))), () => $.put(S0, $.add($.l(S0), $.i(1))));
      $.while($.andThen($.gt($.l(E), $.l(S0)), $.le(at($.sub($.l(E), $.i(1))), $.i(32))), () => $.put(E, $.sub($.l(E), $.i(1))));
      // prune_hash
      $.put(FF, $.i(-1));
      $.put(H, this.find($, $.l(IN), $.l(S0), $.l(E), 35));
      $.if($.lt($.l(H), $.l(E)), () => {
        $.put(FF, $.add($.l(H), $.i(1)));
        $.put(FT, $.l(E));
        $.put(E, $.l(H));
      });
      // SCHEME_START / SCHEME (NO_SCHEME with no base is failure)
      $.put(P, $.l(S0));
      if (!withBase) {
        $.if($.not($.andThen(notEof(), this.isAlpha($, at($.l(P))))), fail);
        inc();
        $.while($.andThen(notEof(), this.isAlnumPlus($, at($.l(P)))), inc);
        $.if($.not(cIs(58)), fail);
        $.put(LB, $.call(this.lowerCopyFn(), $.l(IN), $.l(S0), $.l(P)));
        $.put(TYPE, $.call(this.schemeTypeFn(), $.l(LB), $.i(0), $.alen($.l(LB))));
        $.put(SP, $.ne($.l(TYPE), $.i(T_NOT_SPECIAL)));
        $.put(SCH, $.call(this.rangeStrFn(), $.l(LB), $.i(0), $.alen($.l(LB))));
        $.put(USER, this.obNew($));
        $.put(PASS, this.obNew($));
        $.put(PATH, this.obNew($));
        $.put(PORT, $.i(-1));
        $.if($.eq($.l(TYPE), $.i(T_FILE)), () => go(ST_FILE), () => {
          $.if($.l(SP), () => go(ST_SAS), () => {
            $.if($.andThen($.lt($.add($.l(P), $.i(1)), $.l(E)), $.eq(at($.add($.l(P), $.i(1))), $.i(47))), () => {
              go(ST_POA);
              inc();
            }, () => go(ST_OPAQUE));
          });
        });
        inc();
      } else {
        // SCHEME_START / SCHEME; no scheme starts over in NO_SCHEME
        $.if($.andThen(notEof(), this.isAlpha($, at($.l(P)))), () => {
          inc();
          $.while($.andThen(notEof(), this.isAlnumPlus($, at($.l(P)))), inc);
        });
        $.put(USER, this.obNew($));
        $.put(PASS, this.obNew($));
        $.put(PATH, this.obNew($));
        $.put(PORT, $.i(-1));
        $.if($.andThen($.gt($.l(P), $.l(S0)), cIs(58)), () => {
          $.put(LB, $.call(this.lowerCopyFn(), $.l(IN), $.l(S0), $.l(P)));
          $.put(TYPE, $.call(this.schemeTypeFn(), $.l(LB), $.i(0), $.alen($.l(LB))));
          $.put(SP, $.ne($.l(TYPE), $.i(T_NOT_SPECIAL)));
          $.put(SCH, $.call(this.rangeStrFn(), $.l(LB), $.i(0), $.alen($.l(LB))));
          $.if($.eq($.l(TYPE), $.i(T_FILE)), () => go(ST_FILE), () => {
            $.if($.both($.l(SP), $.eq(bg(U_TYPE), $.l(TYPE))), () => go(ST_SROA), () => {
              $.if($.l(SP), () => go(ST_SAS), () => {
                $.if($.andThen($.lt($.add($.l(P), $.i(1)), $.l(E)), $.eq(at($.add($.l(P), $.i(1))), $.i(47))), () => {
                  go(ST_POA);
                  inc();
                }, () => go(ST_OPAQUE));
              });
            });
          });
          inc();
        }, () => {
          $.put(P, $.l(S0));
          go(ST_NO_SCHEME);
        });
      }
      const copyScheme = (): void => {
        $.put(SCH, bg(U_SCHEME));
        $.put(TYPE, bg(U_TYPE));
        $.put(SP, $.ne($.l(TYPE), $.i(T_NOT_SPECIAL)));
      };
      const copyAuthority = (): void => {
        $.put(USER, obFrom(bg(U_USER)));
        $.put(PASS, obFrom(bg(U_PASS)));
        $.put(HOST, bg(U_HOST));
        $.put(PORT, bg(U_PORT));
      };
      const baseStates = (): [number, () => void][] => [
        [ST_NO_SCHEME, () => {
          // an opaque-path base admits only a bare "#fragment" (ada lets
          // any input with a fragment fall through to RELATIVE_SCHEME)
          $.if($.both(bg(U_OPAQUE), $.lt($.l(FF), $.i(0))), fail);
          copyScheme();
          $.if($.both(bg(U_OPAQUE), $.eq($.l(P), $.l(E))), () => {
            $.put(OPQ, $.i(1));
            $.put(PATH, obFrom(bg(U_PATH)));
            $.put(QUERY, bg(U_QUERY));
            $.put(P, $.add($.l(E), $.i(1)));
          }, () => {
            $.if($.ne($.l(TYPE), $.i(T_FILE)), () => go(ST_REL), () => go(ST_FILE));
          });
        }],
        [ST_SROA, () => {
          $.if($.andThen($.lt($.add($.l(P), $.i(1)), $.l(E)), $.both($.eq(at($.l(P)), $.i(47)), $.eq(at($.add($.l(P), $.i(1))), $.i(47)))), () => {
            $.put(P, $.add($.l(P), $.i(2)));
            go(ST_SAIS);
          }, () => go(ST_REL));
        }],
        [ST_REL, () => {
          copyScheme();
          $.if($.either(cIs(47), $.both($.l(SP), cIs(92))), () => {
            go(ST_REL_SLASH);
            inc();
          }, () => {
            copyAuthority();
            $.put(OPQ, bg(U_OPAQUE));
            $.put(PATH, obFrom(bg(U_PATH)));
            $.put(QUERY, bg(U_QUERY));
            $.if(cIs(63), () => {
              go(ST_QUERY);
              inc();
            }, () => {
              $.if(notEof(), () => {
                $.put(QUERY, $.nul(this.S));
                $.run(this.shortenFn(), $.l(PATH), $.l(TYPE));
                go(ST_PATH);
              }, inc);
            });
          });
        }],
        [ST_REL_SLASH, () => {
          $.if($.both($.l(SP), cSlash()), () => {
            go(ST_SAIS);
            inc();
          }, () => {
            $.if(cIs(47), () => {
              go(ST_AUTHORITY);
              inc();
            }, () => {
              copyAuthority();
              go(ST_PATH);
            });
          });
        }],
      ];
      const chain = (cases: [number, () => void][], last: () => void): void => {
        const [s, body] = cases[0]!;
        if (cases.length === 1) $.if(is(s), body, last);
        else $.if(is(s), body, () => chain(cases.slice(1), last));
      };
      $.while($.le($.l(P), $.l(E)), () => {
        chain([
          [ST_FILE, () => {
            $.put(HOST, empty());
            if (!withBase) {
              $.if(cSlash(), () => {
                go(ST_FILE_SLASH);
                inc();
              }, () => go(ST_PATH));
              return;
            }
            $.if(cSlash(), () => {
              go(ST_FILE_SLASH);
              inc();
            }, () => {
              // a file base: its host, path and query, then '?' replaces
              // the query, and any other input drops it and either empties
              // the path (a drive letter follows) or shortens it
              $.if($.eq(bg(U_TYPE), $.i(T_FILE)), () => {
                $.put(HOST, bg(U_HOST));
                $.put(PATH, obFrom(bg(U_PATH)));
                $.put(QUERY, bg(U_QUERY));
                $.put(OPQ, bg(U_OPAQUE));
                $.if(cIs(63), () => {
                  go(ST_QUERY);
                  inc();
                }, () => {
                  $.if(notEof(), () => {
                    $.put(QUERY, $.nul(this.S));
                    $.if($.call(this.winDriveFn(), $.l(IN), $.l(P), $.l(E)), () => $.put(PATH, this.obNew($)), () => {
                      $.run(this.shortenFn(), $.l(PATH), $.l(TYPE));
                    });
                    go(ST_PATH);
                  }, inc);
                });
              }, () => go(ST_PATH));
            });
          }],
          [ST_FILE_SLASH, () => {
            if (!withBase) {
              $.if(cSlash(), () => {
                go(ST_FILE_HOST);
                inc();
              }, () => go(ST_PATH));
              return;
            }
            $.if(cSlash(), () => {
              go(ST_FILE_HOST);
              inc();
            }, () => {
              // a file base: its host, and its first path segment when that
              // is a normalized drive letter (ada: two or more bytes, an
              // alpha then ':') and the rest does not start with one
              $.if($.eq(bg(U_TYPE), $.i(T_FILE)), () => {
                $.put(HOST, bg(U_HOST));
                $.put(BP, bg(U_PATH));
                $.if($.andThen($.gt($.alen($.l(BP)), $.i(0)), $.not($.call(this.winDriveFn(), $.l(IN), $.l(P), $.l(E)))), () => {
                  $.put(BK, $.i(1));
                  $.while($.andThen($.lt($.l(BK), $.alen($.l(BP))), $.ne($.agetU(this.S, $.l(BP), $.l(BK)), $.i(47))), () => $.put(BK, $.add($.l(BK), $.i(1))));
                  $.if($.andThen($.ge($.sub($.l(BK), $.i(1)), $.i(2)), $.both(this.isAlpha($, $.agetU(this.S, $.l(BP), $.i(1))), $.eq($.agetU(this.S, $.l(BP), $.i(2)), $.i(58)))), () => {
                    $.for(BI, $.i(0), $.l(BK), () => this.push($, $.l(PATH), $.and($.agetU(this.S, $.l(BP), $.l(BI)), $.i(0xff))));
                  });
                });
              });
              go(ST_PATH);
            });
          }],
          [ST_FILE_HOST, () => {
            $.put(L, $.l(P));
            $.while($.andThen($.lt($.l(L), $.l(E)), $.not(this.isAny($, at($.l(L)), "/\\?"))), () => $.put(L, $.add($.l(L), $.i(1))));
            $.if($.call(this.winDriveFn(), $.l(IN), $.l(P), $.l(L)), () => go(ST_PATH), () => {
              $.if($.eq($.l(L), $.l(P)), () => {
                $.put(HOST, empty());
                go(ST_PATH_START);
              }, () => {
                $.put(HS, parseHost($.l(P), $.l(L)));
                $.if($.isNull($.l(HS)), fail);
                $.if($.call(this.strIsFn(), $.l(HS), this.lit($, "localhost")), () => $.put(HS, empty()));
                $.put(HOST, $.l(HS));
                $.put(P, $.l(L));
                go(ST_PATH_START);
              });
            });
          }],
          [ST_SAS, () => {
            $.if($.andThen($.lt($.add($.l(P), $.i(1)), $.l(E)), $.both($.eq(at($.l(P)), $.i(47)), $.eq(at($.add($.l(P), $.i(1))), $.i(47)))), () => $.put(P, $.add($.l(P), $.i(2))));
            go(ST_SAIS);
          }],
          [ST_SAIS, () => {
            $.while(cSlash(), inc);
            go(ST_AUTHORITY);
          }],
          [ST_POA, () => {
            $.if(cIs(47), () => {
              go(ST_AUTHORITY);
              inc();
            }, () => go(ST_PATH));
          }],
          [ST_AUTHORITY, () => {
            $.if($.lt(this.find($, $.l(IN), $.l(P), $.l(E), 64), $.l(E)), () => {
              $.put(P, $.call(this.authorityFn(), $.l(IN), $.l(P), $.l(E), $.l(SP), $.l(USER), $.l(PASS)));
              $.if($.lt($.l(P), $.i(0)), fail);
            });
            go(ST_HOST);
          }],
          [ST_HOST, () => {
            $.put(L, $.call(this.hostDelimFn(), $.l(IN), $.l(P), $.l(E), $.l(SP)));
            $.if($.andThen($.lt($.l(L), $.l(E)), $.eq(at($.l(L)), $.i(58))), () => {
              $.put(HOST, parseHost($.l(P), $.l(L)));
              $.if($.isNull($.l(HOST)), fail);
              $.put(P, $.add($.l(L), $.i(1)));
              go(ST_PORT);
            }, () => {
              $.if($.eq($.l(L), $.l(P)), () => {
                $.if($.l(SP), fail);
                $.put(HOST, empty());
              }, () => {
                $.put(HOST, parseHost($.l(P), $.l(L)));
                $.if($.isNull($.l(HOST)), fail);
              });
              $.put(P, $.l(L));
              go(ST_PATH_START);
            });
          }],
          [ST_PORT, () => {
            // url::parse_port(view, true)
            $.if(cIs(45), fail);
            $.put(D, $.l(P));
            $.put(V, $.i(0));
            $.put(OVF, $.i(0));
            $.while($.andThen($.lt($.l(D), $.l(E)), this.isDigit($, at($.l(D)))), () => {
              $.put(V, $.add($.mul($.l(V), $.i(10)), $.sub(at($.l(D)), $.i(48))));
              $.if($.gt($.l(V), $.i(65535)), () => {
                $.put(OVF, $.i(1));
                $.put(V, $.i(70000));
              });
              $.put(D, $.add($.l(D), $.i(1)));
            });
            $.if($.l(OVF), fail);
            $.if($.not($.orElse($.eq($.l(D), $.l(E)), $.either(this.isAny($, at($.l(D)), "/?"), $.both($.l(SP), $.eq(at($.l(D)), $.i(92)))))), fail);
            $.if($.eq($.l(D), $.l(P)), () => $.put(PORT, $.i(-1)), () => {
              $.put(DP, $.call(this.defaultPortFn(), $.l(TYPE)));
              $.put(PORT, $.sel(I32, $.either($.both($.not($.l(DP)), $.not($.l(V))), $.ne($.l(DP), $.l(V))), $.l(V), $.i(-1)));
            });
            $.put(P, $.l(D));
            go(ST_PATH_START);
          }],
          [ST_PATH_START, () => {
            $.if($.l(SP), () => {
              go(ST_PATH);
              $.if($.not(notEof()), () => {
                this.push($, $.l(PATH), $.i(47));
                $.put(P, $.add($.l(E), $.i(1)));
              }, () => {
                $.if(this.isSlash($, at($.l(P))), inc);
              });
            }, () => {
              $.if(cIs(63), () => {
                go(ST_QUERY);
                inc();
              }, () => {
                $.if(notEof(), () => {
                  go(ST_PATH);
                  $.if($.eq(at($.l(P)), $.i(47)), inc);
                }, inc);
              });
            });
          }],
          [ST_PATH, () => {
            $.put(Q, this.find($, $.l(IN), $.l(P), $.l(E), 63));
            $.run(this.parsePathFn(), $.l(IN), $.l(P), $.l(Q), $.l(TYPE), $.l(PATH));
            $.if($.lt($.l(Q), $.l(E)), () => {
              go(ST_QUERY);
              $.put(P, $.add($.l(Q), $.i(1)));
            }, () => $.put(P, $.add($.l(E), $.i(1))));
          }],
          [ST_OPAQUE, () => {
            $.put(Q, this.find($, $.l(IN), $.l(P), $.l(E), 63));
            $.put(OPQ, $.i(1));
            $.if($.andThen($.gt($.l(Q), $.l(P)), $.eq(at($.sub($.l(Q), $.i(1))), $.i(32))), () => {
              this.pctEnc($, $.l(PATH), $.l(IN), $.l(P), $.sub($.l(Q), $.i(1)), SET_C0);
              this.pushLit($, $.l(PATH), "%20");
            }, () => this.pctEnc($, $.l(PATH), $.l(IN), $.l(P), $.l(Q), SET_C0));
            $.if($.lt($.l(Q), $.l(E)), () => {
              go(ST_QUERY);
              $.put(P, $.add($.l(Q), $.i(1)));
            }, () => $.put(P, $.add($.l(E), $.i(1))));
          }],
          ...(withBase ? baseStates() : []),
        ], () => {
          // QUERY
          $.put(O, this.obNew($));
          this.pctEnc($, $.l(O), $.l(IN), $.l(P), $.l(E), $.sel(I32, $.l(SP), $.i(SET_SPECIAL_QUERY), $.i(SET_QUERY)));
          $.put(QUERY, this.obStr($, $.l(O)));
          $.put(P, $.add($.l(E), $.i(1)));
        });
      });
      $.if($.ge($.l(FF), $.i(0)), () => {
        $.put(O, this.obNew($));
        this.pctEnc($, $.l(O), $.l(IN), $.l(FF), $.l(FT), SET_FRAGMENT);
        $.put(FRAG, this.obStr($, $.l(O)));
      });
      $.do($.new_(
        this.urlType(),
        $.l(SCH),
        $.l(TYPE),
        this.obStr($, $.l(USER)),
        this.obStr($, $.l(PASS)),
        $.l(HOST),
        $.l(PORT),
        this.obStr($, $.l(PATH)),
        $.l(OPQ),
        $.l(QUERY),
        $.l(FRAG),
        $.nul(EQ_HEAP),
      ));
    }
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    shortenFn: (typeof urlwParserPart)["shortenFn"];
    dotKindFn: (typeof urlwParserPart)["dotKindFn"];
    parsePathFn: (typeof urlwParserPart)["parsePathFn"];
    parseFn: (typeof urlwParserPart)["parseFn"];
    parseBaseFn: (typeof urlwParserPart)["parseBaseFn"];
    obFromStrFn: (typeof urlwParserPart)["obFromStrFn"];
    parseBody: (typeof urlwParserPart)["parseBody"];
  }
}
