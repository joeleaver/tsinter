/* UrlEngine part: URLSearchParams (lib/internal/url.js): the list, the
 * urlencoded parser and serializer, the URL's live view, append / set
 * / delete / get / getAll / has, the stable sort, size, iteration and
 * construction from pairs.
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { BUF, LEN } from "../vec/layout.js";
import { U_QUERY, U_SP, SP_LIST, SP_N, SP_URL } from "./layout.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwSearchParamsPart = {
  /* ── URLSearchParams (lib/internal/url.js) ────────────────────────── */

  spNewFn(): number {
    return this.fn("spNew", [], [this.spRef()], (_f, $) => {
      $.do($.new_(this.spType(), $.anew(this.listT, $.i(8)), $.i(0), $.nul(this.urlType())));
    });
  },

  /** list.push(s) */
  spPushFn(): number {
    return this.fn("spPush", [this.spRef(), this.sRef], [], (f, $) => {
      const [SP, V] = [0, 1];
      const N = f.local(I32);
      const NA = f.local(this.ref(this.listT));
      $.put(N, $.get(this.spType(), SP_N, $.l(SP)));
      $.if($.ge($.l(N), $.alen($.get(this.spType(), SP_LIST, $.l(SP)))), () => {
        $.put(NA, $.anew(this.listT, $.add($.mul($.l(N), $.i(2)), $.i(8))));
        $.do($.l(NA), $.i(0), $.get(this.spType(), SP_LIST, $.l(SP)), $.i(0), $.l(N));
        $.c.arrayCopy(this.listT, this.listT);
        $.set(this.spType(), SP_LIST, $.l(SP), $.l(NA));
      });
      $.aset(this.listT, $.get(this.spType(), SP_LIST, $.l(SP)), $.l(N), $.l(V));
      $.set(this.spType(), SP_N, $.l(SP), $.add($.l(N), $.i(1)));
    });
  },

  item($: A, sp: X, i: X): X {
    // The list is a string[] buffer: string VALUES, read flat.
    return $.flat(this.S, $.aget(this.listT, $.get(this.spType(), SP_LIST, sp), i));
  },

  setItem($: A, sp: X, i: X, v: X): void {
    $.aset(this.listT, $.get(this.spType(), SP_LIST, sp), i, v);
  },

  /** parseParams(qs) into a fresh list. */
  spParseFn(): number {
    return this.fn("spParse", [this.sRef], [this.spRef()], (f, $) => {
      const QS0 = 0;
      const QS = f.local(this.sRef);
      const SP = f.local(this.spRef());
      const N = f.local(I32);
      const I = f.local(I32);
      const C = f.local(I32);
      const SEEN = f.local(I32);
      const BUF = f.local(this.ubRef);
      const ENC = f.local(I32);
      const EC = f.local(I32);
      const PS = f.local(I32);
      const LP = f.local(I32);
      const S = f.local(this.sRef);
      $.put(QS, $.call(this.wellFormedFn(), $.l(QS0)));
      $.put(SP, $.call(this.spNewFn()));
      $.put(N, $.alen($.l(QS)));
      $.if($.not($.l(N)), () => $.ret($.l(SP)));
      $.put(BUF, this.ubNew($));
      $.put(I, $.sel(I32, $.eq($.agetU(this.S, $.l(QS), $.i(0)), $.i(63)), $.i(1), $.i(0)));
      $.put(PS, $.l(I));
      $.put(LP, $.l(I));
      const flush = (): void => {
        $.if($.lt($.l(LP), $.l(I)), () => $.run(this.ubAppendFn(), $.l(BUF), $.l(QS), $.l(LP), $.l(I)));
        $.put(S, $.call(this.ubToStrFn(), $.l(BUF)));
        $.if($.l(ENC), () => $.put(S, $.call(this.qsUnescapeFn(), $.l(S))));
        $.run(this.spPushFn(), $.l(SP), $.l(S));
      };
      const reset = (): void => {
        $.put(BUF, this.ubNew($));
        $.put(ENC, $.i(0));
        $.put(EC, $.i(0));
      };
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(C, $.agetU(this.S, $.l(QS), $.l(I)));
        $.if($.eq($.l(C), $.i(38)), () => {
          $.if($.eq($.l(PS), $.l(I)), () => {
            $.put(PS, $.add($.l(I), $.i(1)));
            $.put(LP, $.l(PS));
          }, () => {
            flush();
            $.if($.not($.l(SEEN)), () => $.run(this.spPushFn(), $.l(SP), $.anew(this.S, $.i(0))));
            $.put(SEEN, $.i(0));
            reset();
            $.put(PS, $.add($.l(I), $.i(1)));
            $.put(LP, $.l(PS));
          });
        }, () => {
          $.if($.both($.not($.l(SEEN)), $.eq($.l(C), $.i(61))), () => {
            flush();
            $.put(SEEN, $.i(1));
            reset();
            $.put(LP, $.add($.l(I), $.i(1)));
          }, () => {
            $.if($.eq($.l(C), $.i(43)), () => {
              $.if($.lt($.l(LP), $.l(I)), () => $.run(this.ubAppendFn(), $.l(BUF), $.l(QS), $.l(LP), $.l(I)));
              this.upush($, $.l(BUF), $.i(32));
              $.put(LP, $.add($.l(I), $.i(1)));
            }, () => {
              $.if($.not($.l(ENC)), () => {
                $.if($.eq($.l(C), $.i(37)), () => $.put(EC, $.i(1)), () => {
                  $.if($.gt($.l(EC), $.i(0)), () => {
                    $.if(this.isHex16($, $.l(C)), () => {
                      $.put(EC, $.add($.l(EC), $.i(1)));
                      $.if($.eq($.l(EC), $.i(3)), () => $.put(ENC, $.i(1)));
                    }, () => $.put(EC, $.i(0)));
                  });
                });
              });
            });
          });
        });
        $.put(I, $.add($.l(I), $.i(1)));
      });
      $.if($.eq($.l(PS), $.l(I)), () => $.ret($.l(SP)));
      flush();
      $.if($.not($.l(SEEN)), () => $.run(this.spPushFn(), $.l(SP), $.anew(this.S, $.i(0))));
      $.do($.l(SP));
    });
  },

  /** encodeStr(s, noEscape, paramHexTable) appended to ub */
  formEncodeFn(): number {
    return this.fn("formEncode", [this.ubRef, this.sRef], [], (f, $) => {
      const [O, STR] = [0, 1];
      const I = f.local(I32);
      const N = f.local(I32);
      const C = f.local(I32);
      const cu = (i: X): X => $.agetU(this.S, $.l(STR), i);
      const hex = (b: X): void => {
        this.upush($, $.l(O), $.i(37));
        this.upush($, $.l(O), this.hexUpper($, $.shrU(b, $.i(4))));
        this.upush($, $.l(O), this.hexUpper($, $.and(b, $.i(15))));
      };
      $.put(N, $.alen($.l(STR)));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(C, cu($.l(I)));
        $.if($.lt($.l(C), $.i(0x80)), () => {
          $.if($.either($.either(this.isAlpha($, $.l(C)), this.isDigit($, $.l(C))), this.isAny($, $.l(C), "*-._")), () => this.upush($, $.l(O), $.l(C)), () => {
            $.if($.eq($.l(C), $.i(32)), () => this.upush($, $.l(O), $.i(43)), () => hex($.l(C)));
          });
        }, () => {
          $.if($.lt($.l(C), $.i(0x800)), () => {
            hex($.or($.i(0xc0), $.shrU($.l(C), $.i(6))));
            hex($.or($.i(0x80), $.and($.l(C), $.i(0x3f))));
          }, () => {
            $.if($.either($.lt($.l(C), $.i(0xd800)), $.ge($.l(C), $.i(0xe000))), () => {
              hex($.or($.i(0xe0), $.shrU($.l(C), $.i(12))));
              hex($.or($.i(0x80), $.and($.shrU($.l(C), $.i(6)), $.i(0x3f))));
              hex($.or($.i(0x80), $.and($.l(C), $.i(0x3f))));
            }, () => {
              $.put(I, $.add($.l(I), $.i(1)));
              $.if($.ge($.l(I), $.l(N)), () => $.c.unreachable()); // never: the list is well-formed
              $.put(C, $.add($.i(0x10000), $.or($.shl($.and($.l(C), $.i(0x3ff)), $.i(10)), $.and(cu($.l(I)), $.i(0x3ff)))));
              hex($.or($.i(0xf0), $.shrU($.l(C), $.i(18))));
              hex($.or($.i(0x80), $.and($.shrU($.l(C), $.i(12)), $.i(0x3f))));
              hex($.or($.i(0x80), $.and($.shrU($.l(C), $.i(6)), $.i(0x3f))));
              hex($.or($.i(0x80), $.and($.l(C), $.i(0x3f))));
            });
          });
        });
        $.put(I, $.add($.l(I), $.i(1)));
      });
    });
  },

  /** serializeParams */
  spToStringFn(): number {
    return this.fn("spToString", [this.spRef()], [this.sRef], (f, $) => {
      const SP = 0;
      const O = f.local(this.ubRef);
      const I = f.local(I32);
      $.put(O, this.ubNew($));
      $.for(I, $.i(0), $.get(this.spType(), SP_N, $.l(SP)), () => {
        $.if($.gt($.l(I), $.i(0)), () => this.upush($, $.l(O), $.sel(I32, $.and($.l(I), $.i(1)), $.i(61), $.i(38))));
        $.run(this.formEncodeFn(), $.l(O), this.item($, $.l(SP), $.l(I)));
      });
      $.do($.call(this.ubToStrFn(), $.l(O)));
    });
  },

  /** After a mutation: a view writes its list into its URL's query
   * (set_search("?" + params), or a null query for an empty list). */
  spSyncFn(): number {
    return this.fn("spSync", [this.spRef()], [], (f, $) => {
      const SP = 0;
      const U = f.local(this.urlRef());
      $.put(U, $.get(this.spType(), SP_URL, $.l(SP)));
      $.if($.isNull($.l(U)), () => $.ret());
      $.if($.not($.get(this.spType(), SP_N, $.l(SP))), () => $.set(this.urlType(), U_QUERY, $.l(U), $.nul(this.S)), () => {
        $.set(this.urlType(), U_QUERY, $.l(U), $.call(this.spToStringFn(), $.l(SP)));
      });
    });
  },

  /** url.searchParams: the one cached view. */
  searchParamsFn(): number {
    return this.fn("searchParams", [this.urlRef()], [this.spRef()], (f, $) => {
      const U = 0;
      const SP = f.local(this.spRef());
      $.if($.notNull($.get(this.urlType(), U_SP, $.l(U))), () => $.ret($.cast(this.spType(), $.get(this.urlType(), U_SP, $.l(U)))));
      $.put(SP, $.call(this.spParseFn(), $.call(this.searchFn(), $.l(U))));
      $.set(this.spType(), SP_URL, $.l(SP), $.l(U));
      $.set(this.urlType(), U_SP, $.l(U), $.l(SP));
      $.do($.l(SP));
    });
  },

  spCopyFn(): number {
    return this.fn("spCopy", [this.spRef()], [this.spRef()], (f, $) => {
      const SRC = 0;
      const SP = f.local(this.spRef());
      const I = f.local(I32);
      $.put(SP, $.call(this.spNewFn()));
      $.for(I, $.i(0), $.get(this.spType(), SP_N, $.l(SRC)), () => $.run(this.spPushFn(), $.l(SP), this.item($, $.l(SRC), $.l(I))));
      $.do($.l(SP));
    });
  },

  /** append(name, value) (also the record-literal `with` step) */
  spAppendFn(): number {
    return this.fn("spAppend", [this.spRef(), this.sRef, this.sRef], [], (_f, $) => {
      const [SP, K, V] = [0, 1, 2];
      $.run(this.spPushFn(), $.l(SP), $.call(this.wellFormedFn(), $.l(K)));
      $.run(this.spPushFn(), $.l(SP), $.call(this.wellFormedFn(), $.l(V)));
      $.run(this.spSyncFn(), $.l(SP));
    });
  },

  /** set(name, value) */
  spSetFn(): number {
    return this.fn("spSet", [this.spRef(), this.sRef, this.sRef], [], (f, $) => {
      const [SP, K0, V0] = [0, 1, 2];
      const K = f.local(this.sRef);
      const V = f.local(this.sRef);
      const N = f.local(I32);
      const I = f.local(I32);
      const W = f.local(I32);
      const FOUND = f.local(I32);
      const KEEP = f.local(I32);
      const CUR = f.local(this.sRef);
      $.put(K, $.call(this.wellFormedFn(), $.l(K0)));
      $.put(V, $.call(this.wellFormedFn(), $.l(V0)));
      $.put(N, $.get(this.spType(), SP_N, $.l(SP)));
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(CUR, this.item($, $.l(SP), $.l(I)));
        $.put(KEEP, $.i(1));
        $.if($.call(this.strIsFn(), $.l(CUR), $.l(K)), () => {
          $.if($.not($.l(FOUND)), () => {
            this.setItem($, $.l(SP), $.l(W), $.l(CUR));
            this.setItem($, $.l(SP), $.add($.l(W), $.i(1)), $.l(V));
            $.put(FOUND, $.i(1));
          }, () => $.put(KEEP, $.i(0)));
        }, () => {
          $.if($.ne($.l(W), $.l(I)), () => {
            this.setItem($, $.l(SP), $.l(W), $.l(CUR));
            this.setItem($, $.l(SP), $.add($.l(W), $.i(1)), this.item($, $.l(SP), $.add($.l(I), $.i(1))));
          });
        });
        $.if($.l(KEEP), () => $.put(W, $.add($.l(W), $.i(2))));
        $.put(I, $.add($.l(I), $.i(2)));
      });
      $.if($.l(FOUND), () => $.set(this.spType(), SP_N, $.l(SP), $.l(W)), () => {
        $.run(this.spPushFn(), $.l(SP), $.l(K));
        $.run(this.spPushFn(), $.l(SP), $.l(V));
      });
      $.run(this.spSyncFn(), $.l(SP));
    });
  },

  /** delete(name[, value]) — `value` null for the one-argument form. */
  spDeleteFn(): number {
    return this.fn("spDelete", [this.spRef(), this.sRef, this.sRef], [], (f, $) => {
      const [SP, K0, V0] = [0, 1, 2];
      const K = f.local(this.sRef);
      const V = f.local(this.sRef);
      const N = f.local(I32);
      const I = f.local(I32);
      const W = f.local(I32);
      $.put(K, $.call(this.wellFormedFn(), $.l(K0)));
      $.if($.notNull($.l(V0)), () => $.put(V, $.call(this.wellFormedFn(), $.l(V0))));
      $.put(N, $.get(this.spType(), SP_N, $.l(SP)));
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.if($.not($.andThen($.call(this.strIsFn(), this.item($, $.l(SP), $.l(I)), $.l(K)), $.orElse($.isNull($.l(V)), $.call(this.strIsFn(), this.item($, $.l(SP), $.add($.l(I), $.i(1))), $.l(V))))), () => {
          $.if($.ne($.l(W), $.l(I)), () => {
            this.setItem($, $.l(SP), $.l(W), this.item($, $.l(SP), $.l(I)));
            this.setItem($, $.l(SP), $.add($.l(W), $.i(1)), this.item($, $.l(SP), $.add($.l(I), $.i(1))));
          });
          $.put(W, $.add($.l(W), $.i(2)));
        });
        $.put(I, $.add($.l(I), $.i(2)));
      });
      $.set(this.spType(), SP_N, $.l(SP), $.l(W));
      $.run(this.spSyncFn(), $.l(SP));
    });
  },

  /** The index of the first pair named `name` (and valued `value` unless
   * null), or -1. */
  spFindFn(): number {
    return this.fn("spFind", [this.spRef(), this.sRef, this.sRef], [I32], (f, $) => {
      const [SP, K0, V0] = [0, 1, 2];
      const K = f.local(this.sRef);
      const V = f.local(this.sRef);
      const I = f.local(I32);
      $.put(K, $.call(this.wellFormedFn(), $.l(K0)));
      $.if($.notNull($.l(V0)), () => $.put(V, $.call(this.wellFormedFn(), $.l(V0))));
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.get(this.spType(), SP_N, $.l(SP))), () => {
        $.if($.andThen($.call(this.strIsFn(), this.item($, $.l(SP), $.l(I)), $.l(K)), $.orElse($.isNull($.l(V)), $.call(this.strIsFn(), this.item($, $.l(SP), $.add($.l(I), $.i(1))), $.l(V)))), () => $.ret($.l(I)));
        $.put(I, $.add($.l(I), $.i(2)));
      });
      $.do($.i(-1));
    });
  },

  /** get(name): the value, or null */
  spGetFn(): number {
    return this.fn("spGet", [this.spRef(), this.sRef], [this.sRef], (f, $) => {
      const I = f.local(I32);
      $.put(I, $.call(this.spFindFn(), $.l(0), $.l(1), $.nul(this.S)));
      $.if($.lt($.l(I), $.i(0)), () => $.ret($.nul(this.S)));
      $.do(this.item($, $.l(0), $.add($.l(I), $.i(1))));
    });
  },

  /** getAll(name) as a string[] */
  spGetAllFn(): number {
    const vi = this.deps.strVec();
    return this.fn("spGetAll", [this.spRef(), this.sRef], [this.ref(vi.struct)], (f, $) => {
      const [SP, K0] = [0, 1];
      const K = f.local(this.sRef);
      const R = f.local(this.ref(this.listT));
      const I = f.local(I32);
      const C = f.local(I32);
      $.put(K, $.call(this.wellFormedFn(), $.l(K0)));
      $.put(R, $.anew(this.listT, $.get(this.spType(), SP_N, $.l(SP))));
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.get(this.spType(), SP_N, $.l(SP))), () => {
        $.if($.call(this.strIsFn(), this.item($, $.l(SP), $.l(I)), $.l(K)), () => {
          $.aset(this.listT, $.l(R), $.l(C), this.item($, $.l(SP), $.add($.l(I), $.i(1))));
          $.put(C, $.add($.l(C), $.i(1)));
        });
        $.put(I, $.add($.l(I), $.i(2)));
      });
      $.do($.new_(vi.struct, $.l(C), $.raw((c) => {
        c.localGet(R);
        c.refAsNonNull();
      })));
      void LEN;
      void BUF;
    });
  },

  /** a < b by UTF-16 code units: -1, 0, 1 */
  strCmpFn(): number {
    return this.fn("strCmp", [this.sRef, this.sRef], [I32], (f, $) => {
      const [A_, B_] = [0, 1];
      const I = f.local(I32);
      const N = f.local(I32);
      const X1 = f.local(I32);
      const Y1 = f.local(I32);
      $.put(N, $.sel(I32, $.lt($.alen($.l(A_)), $.alen($.l(B_))), $.alen($.l(A_)), $.alen($.l(B_))));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(X1, $.agetU(this.S, $.l(A_), $.l(I)));
        $.put(Y1, $.agetU(this.S, $.l(B_), $.l(I)));
        $.if($.ne($.l(X1), $.l(Y1)), () => $.ret($.sel(I32, $.lt($.l(X1), $.l(Y1)), $.i(-1), $.i(1))));
      });
      $.do($.sub($.gt($.alen($.l(A_)), $.l(N)), $.gt($.alen($.l(B_)), $.l(N))));
    });
  },

  /** sort(): lib/internal/url.js's own algorithm — nothing for at most
   * one pair, a stable in-place insertion sort below 100 list entries
   * (names and values counted together), a bottom-up stable merge sort
   * from 100 — comparing names by UTF-16 code units. */
  spSortFn(): number {
    return this.fn("spSort", [this.spRef()], [], (f, $) => {
      const SP = 0;
      const N = f.local(I32);
      const I = f.local(I32);
      const J = f.local(I32);
      const CK = f.local(this.sRef);
      const CV = f.local(this.sRef);
      const GO = f.local(I32);
      const STEP = f.local(I32);
      const START = f.local(I32);
      const MID = f.local(I32);
      const END = f.local(I32);
      const LB = f.local(this.ref(this.listT));
      const RB = f.local(this.ref(this.listT));
      $.put(N, $.get(this.spType(), SP_N, $.l(SP)));
      $.if($.le($.l(N), $.i(2)), () => {
        // Nothing needs to be done.
      }, () => $.if($.lt($.l(N), $.i(100)), () => {
        $.put(I, $.i(2));
        $.while($.lt($.l(I), $.l(N)), () => {
          $.put(CK, this.item($, $.l(SP), $.l(I)));
          $.put(CV, this.item($, $.l(SP), $.add($.l(I), $.i(1))));
          $.put(J, $.sub($.l(I), $.i(2)));
          $.put(GO, $.i(1));
          $.while($.both($.l(GO), $.ge($.l(J), $.i(0))), () => {
            $.if($.gt($.call(this.strCmpFn(), this.item($, $.l(SP), $.l(J)), $.l(CK)), $.i(0)), () => {
              this.setItem($, $.l(SP), $.add($.l(J), $.i(2)), this.item($, $.l(SP), $.l(J)));
              this.setItem($, $.l(SP), $.add($.l(J), $.i(3)), this.item($, $.l(SP), $.add($.l(J), $.i(1))));
              $.put(J, $.sub($.l(J), $.i(2)));
            }, () => $.put(GO, $.i(0)));
          });
          this.setItem($, $.l(SP), $.add($.l(J), $.i(2)), $.l(CK));
          this.setItem($, $.l(SP), $.add($.l(J), $.i(3)), $.l(CV));
          $.put(I, $.add($.l(I), $.i(2)));
        });
      }, () => {
        // Bottom-up iterative stable merge sort
        $.put(LB, $.anew(this.listT, $.l(N)));
        $.put(RB, $.anew(this.listT, $.l(N)));
        $.put(STEP, $.i(2));
        $.while($.lt($.l(STEP), $.l(N)), () => {
          $.put(START, $.i(0));
          $.while($.lt($.l(START), $.sub($.l(N), $.i(2))), () => {
            $.put(MID, $.add($.l(START), $.l(STEP)));
            $.put(END, $.add($.l(MID), $.l(STEP)));
            $.if($.ge($.l(END), $.l(N)), () => $.put(END, $.l(N)));
            $.if($.le($.l(MID), $.l(END)), () => {
              $.run(this.spMergeFn(), $.get(this.spType(), SP_LIST, $.l(SP)), $.l(START), $.l(MID), $.l(END), $.l(LB), $.l(RB));
            });
            $.put(START, $.add($.l(START), $.mul($.i(2), $.l(STEP))));
          });
          $.put(STEP, $.mul($.l(STEP), $.i(2)));
        });
      }));
      $.run(this.spSyncFn(), $.l(SP));
    });
  },

  /** lib/internal/url.js merge(out, start, mid, end, lBuffer, rBuffer) */
  spMergeFn(): number {
    const L = this.ref(this.listT);
    return this.fn("spMerge", [L, I32, I32, I32, L, L], [], (f, $) => {
      const [OUT, START, MID, END, LB, RB] = [0, 1, 2, 3, 4, 5];
      const SL = f.local(I32);
      const SR = f.local(I32);
      const LI = f.local(I32);
      const RI = f.local(I32);
      const O = f.local(I32);
      const T = this.listT;
      const take = (buf: number, idx: number): void => {
        $.aset(T, $.l(OUT), $.l(O), $.aget(T, $.l(buf), $.l(idx)));
        $.put(O, $.add($.l(O), $.i(1)));
        $.put(idx, $.add($.l(idx), $.i(1)));
      };
      $.put(SL, $.sub($.l(MID), $.l(START)));
      $.put(SR, $.sub($.l(END), $.l(MID)));
      $.do($.l(LB), $.i(0), $.l(OUT), $.l(START), $.l(SL));
      $.c.arrayCopy(T, T);
      $.do($.l(RB), $.i(0), $.l(OUT), $.l(MID), $.l(SR));
      $.c.arrayCopy(T, T);
      $.put(O, $.l(START));
      $.while($.both($.lt($.l(LI), $.l(SL)), $.lt($.l(RI), $.l(SR))), () => {
        $.if($.le($.call(this.strCmpFn(), $.flat(this.S, $.aget(T, $.l(LB), $.l(LI))), $.flat(this.S, $.aget(T, $.l(RB), $.l(RI)))), $.i(0)), () => {
          take(LB, LI);
          take(LB, LI);
        }, () => {
          take(RB, RI);
          take(RB, RI);
        });
      });
      $.while($.lt($.l(LI), $.l(SL)), () => take(LB, LI));
      $.while($.lt($.l(RI), $.l(SR)), () => take(RB, RI));
    });
  },

  spSizeFn(): number {
    return this.fn("spSize", [this.spRef()], [I32], (_f, $) => {
      $.do($.shrU($.get(this.spType(), SP_N, $.l(0)), $.i(1)));
    });
  },

  /** keyAt / valAt (the for-of / forEach index reads) */
  spAtFn(val: boolean): number {
    return this.fn(val ? "spValAt" : "spKeyAt", [this.spRef(), I32], [this.sRef], (_f, $) => {
      $.do(this.item($, $.l(0), $.add($.mul($.l(1), $.i(2)), $.i(val ? 1 : 0))));
    });
  },

  /** new URLSearchParams(string[][]). `tested`: the list, a row or a text may
   * be missing (SEMANTICS.md S119): no list is an empty one, a missing text
   * reads "undefined". */
  spFromPairsFn(tested: boolean): number {
    const outer = this.deps.strVecVec();
    const inner = this.deps.strVec();
    return this.fn(tested ? "spFromPairsTested" : "spFromPairs", [this.ref(outer.struct)], [this.spRef()], (f, $) => {
      const VV = 0;
      const SP = f.local(this.spRef());
      const I = f.local(I32);
      const ROW = f.local(this.ref(inner.struct));
      const notAPair = (): void => {
        this.throwType($, "Each query pair must be an iterable [name, value] tuple", "ERR_INVALID_TUPLE");
        $.ret($.nul(this.spType()));
      };
      const T = tested ? f.local(this.sRef) : 0;
      const push = (at: 0 | 1): void => {
        const text = $.aget(inner.bufType, $.get(inner.struct, BUF, $.l(ROW)), $.i(at));
        const flat = $.flat(this.S, text);
        if (tested) $.if($.isNull(text), () => $.put(T, this.lit($, "undefined")), () => $.put(T, flat));
        $.run(this.spPushFn(), $.l(SP), $.call(this.wellFormedFn(), tested ? $.l(T) : flat));
      };
      $.put(SP, $.call(this.spNewFn()));
      if (tested) $.if($.isNull($.l(VV)), () => $.ret($.l(SP)));
      $.for(I, $.i(0), $.get(outer.struct, LEN, $.l(VV)), () => {
        const row = $.aget(outer.bufType, $.get(outer.struct, BUF, $.l(VV)), $.l(I));
        if (tested) $.if($.isNull(row), notAPair);
        $.put(ROW, $.cast(inner.struct, row));
        $.if($.ne($.get(inner.struct, LEN, $.l(ROW)), $.i(2)), notAPair);
        push(0);
        push(1);
      });
      $.do($.l(SP));
    });
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    spNewFn: (typeof urlwSearchParamsPart)["spNewFn"];
    spPushFn: (typeof urlwSearchParamsPart)["spPushFn"];
    item: (typeof urlwSearchParamsPart)["item"];
    setItem: (typeof urlwSearchParamsPart)["setItem"];
    spParseFn: (typeof urlwSearchParamsPart)["spParseFn"];
    formEncodeFn: (typeof urlwSearchParamsPart)["formEncodeFn"];
    spToStringFn: (typeof urlwSearchParamsPart)["spToStringFn"];
    spSyncFn: (typeof urlwSearchParamsPart)["spSyncFn"];
    searchParamsFn: (typeof urlwSearchParamsPart)["searchParamsFn"];
    spCopyFn: (typeof urlwSearchParamsPart)["spCopyFn"];
    spAppendFn: (typeof urlwSearchParamsPart)["spAppendFn"];
    spSetFn: (typeof urlwSearchParamsPart)["spSetFn"];
    spDeleteFn: (typeof urlwSearchParamsPart)["spDeleteFn"];
    spFindFn: (typeof urlwSearchParamsPart)["spFindFn"];
    spGetFn: (typeof urlwSearchParamsPart)["spGetFn"];
    spGetAllFn: (typeof urlwSearchParamsPart)["spGetAllFn"];
    strCmpFn: (typeof urlwSearchParamsPart)["strCmpFn"];
    spSortFn: (typeof urlwSearchParamsPart)["spSortFn"];
    spMergeFn: (typeof urlwSearchParamsPart)["spMergeFn"];
    spSizeFn: (typeof urlwSearchParamsPart)["spSizeFn"];
    spAtFn: (typeof urlwSearchParamsPart)["spAtFn"];
    spFromPairsFn: (typeof urlwSearchParamsPart)["spFromPairsFn"];
  }
}
