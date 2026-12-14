/* UrlEngine part: the plumbing every builder uses: declare-then-build
 * (fn), the ref type, the $url and $sp struct types, string literals,
 * the TypeError and the pending check, the $ob byte buffer (a growable
 * byte array) and the UTF-8 encoder (V8's Utf8Value).
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import { A, Fn, type X } from "../asm.js";
import { I32, type ValType } from "../module.js";
import { EQ_REF, OB_A, OB_N } from "./layout.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwPlumbingPart = {
  /* ── plumbing ─────────────────────────────────────────────────────── */

  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.url.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f, new A(f));
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  },

  ref(t: number): ValType {
    return { kind: "ref", nullable: true, typeIndex: t };
  },

  urlType(): number {
    this.urlT_ ??= this.mb.openStructType("url:URL", [
      { storage: this.sRef, mutable: false }, // scheme
      { storage: I32, mutable: false }, // type
      { storage: this.sRef, mutable: false }, // username
      { storage: this.sRef, mutable: false }, // password
      { storage: this.sRef, mutable: false }, // host (null = none)
      { storage: I32, mutable: false }, // port (-1 = none)
      { storage: this.sRef, mutable: false }, // path
      { storage: I32, mutable: false }, // opaque path
      { storage: this.sRef, mutable: true }, // query (null = none)
      { storage: this.sRef, mutable: false }, // fragment (null = none)
      { storage: EQ_REF, mutable: true }, // the searchParams view
    ]);
    return this.urlT_;
  },

  urlRef(): ValType {
    return this.ref(this.urlType());
  },

  spType(): number {
    this.spT_ ??= this.mb.openStructType("url:URLSearchParams", [
      { storage: this.ref(this.listT), mutable: true },
      { storage: I32, mutable: true },
      { storage: this.urlRef(), mutable: true },
    ]);
    return this.spT_;
  },

  spRef(): ValType {
    return this.ref(this.spType());
  },

  lit($: A, s: string): X {
    return () => this.deps.lit($.c, s);
  },

  u8($: A, arr: X, i: X): X {
    return $.agetU(this.B8, arr, i);
  },

  throwType($: A, msg: string, code: string): void {
    this.deps.setCellError($.c, "%TypeError", "TypeError", (c) => this.deps.lit(c, msg), code);
  },

  pending($: A): X {
    return $.g(this.deps.excKind());
  },

  /* ── byte buffers ─────────────────────────────────────────────────── */

  obNew($: A): X {
    return $.new_(this.OB, $.anew(this.B8, $.i(16)), $.i(0));
  },

  /** ob.push(byte) */
  obPushFn(): number {
    return this.fn("obPush", [this.obRef, I32], [], (f, $) => {
      const [O, V] = [0, 1];
      const N = f.local(I32);
      const NA = f.local(this.bRef);
      $.put(N, $.get(this.OB, OB_N, $.l(O)));
      $.if($.ge($.l(N), $.alen($.get(this.OB, OB_A, $.l(O)))), () => {
        $.put(NA, $.anew(this.B8, $.add($.mul($.l(N), $.i(2)), $.i(8))));
        $.do($.l(NA), $.i(0), $.get(this.OB, OB_A, $.l(O)), $.i(0), $.l(N));
        $.c.arrayCopy(this.B8, this.B8);
        $.set(this.OB, OB_A, $.l(O), $.l(NA));
      });
      $.aset(this.B8, $.get(this.OB, OB_A, $.l(O)), $.l(N), $.l(V));
      $.set(this.OB, OB_N, $.l(O), $.add($.l(N), $.i(1)));
    });
  },

  push($: A, ob: X, b: X): void {
    $.run(this.obPushFn(), ob, b);
  },

  pushLit($: A, ob: X, s: string): void {
    for (let i = 0; i < s.length; i++) this.push($, ob, $.i(s.charCodeAt(i)));
  },

  /** ob.append(arr[from, to)) */
  obAppendFn(): number {
    return this.fn("obAppend", [this.obRef, this.bRef, I32, I32], [], (f, $) => {
      const [O, ARR, FROM, TO] = [0, 1, 2, 3];
      const I = f.local(I32);
      $.for(I, $.l(FROM), $.l(TO), () => this.push($, $.l(O), this.u8($, $.l(ARR), $.l(I))));
    });
  },

  /** ob.append(ASCII string) */
  obAppendStrFn(): number {
    return this.fn("obAppendStr", [this.obRef, this.sRef], [], (f, $) => {
      const [O, STR] = [0, 1];
      const I = f.local(I32);
      $.for(I, $.i(0), $.alen($.l(STR)), () => this.push($, $.l(O), $.and($.agetU(this.S, $.l(STR), $.l(I)), $.i(0xff))));
    });
  },

  /** ob -> string (zero-extended bytes) */
  obToStrFn(): number {
    return this.fn("obToStr", [this.obRef], [this.sRef], (f, $) => {
      const O = 0;
      const R = f.local(this.sRef);
      const I = f.local(I32);
      $.put(R, $.anew(this.S, $.get(this.OB, OB_N, $.l(O))));
      $.for(I, $.i(0), $.get(this.OB, OB_N, $.l(O)), () => {
        $.aset(this.S, $.l(R), $.l(I), this.u8($, $.get(this.OB, OB_A, $.l(O)), $.l(I)));
      });
      $.do($.l(R));
    });
  },

  /** ob -> exact-length bytes */
  obToBytesFn(): number {
    return this.fn("obToBytes", [this.obRef], [this.bRef], (f, $) => {
      const O = 0;
      const R = f.local(this.bRef);
      $.put(R, $.anew(this.B8, $.get(this.OB, OB_N, $.l(O))));
      $.do($.l(R), $.i(0), $.get(this.OB, OB_A, $.l(O)), $.i(0), $.get(this.OB, OB_N, $.l(O)));
      $.c.arrayCopy(this.B8, this.B8);
      $.do($.l(R));
    });
  },

  obStr($: A, ob: X): X {
    return $.call(this.obToStrFn(), ob);
  },

  obAt($: A, ob: X, i: X): X {
    return this.u8($, $.get(this.OB, OB_A, ob), i);
  },

  obLen($: A, ob: X): X {
    return $.get(this.OB, OB_N, ob);
  },

  /** bytes[from, to) -> string */
  rangeStrFn(): number {
    return this.fn("rangeStr", [this.bRef, I32, I32], [this.sRef], (f, $) => {
      const [ARR, FROM, TO] = [0, 1, 2];
      const R = f.local(this.sRef);
      const I = f.local(I32);
      $.put(R, $.anew(this.S, $.sub($.l(TO), $.l(FROM))));
      $.for(I, $.l(FROM), $.l(TO), () => $.aset(this.S, $.l(R), $.sub($.l(I), $.l(FROM)), this.u8($, $.l(ARR), $.l(I))));
      $.do($.l(R));
    });
  },

  /** The first index in [from, to) holding `b`, else `to`. */
  findFn(): number {
    return this.fn("find", [this.bRef, I32, I32, I32], [I32], (f, $) => {
      const [ARR, FROM, TO, B] = [0, 1, 2, 3];
      const I = f.local(I32);
      $.for(I, $.l(FROM), $.l(TO), () => {
        $.if($.eq(this.u8($, $.l(ARR), $.l(I)), $.l(B)), () => $.ret($.l(I)));
      });
      $.do($.l(TO));
    });
  },

  find($: A, arr: X, from: X, to: X, b: number): X {
    return $.call(this.findFn(), arr, from, to, $.i(b));
  },

  /* ── UTF-8 (V8's Utf8Value: a lone surrogate writes U+FFFD) ─────────── */

  utf8Fn(): number {
    return this.fn("utf8", [this.sRef], [this.bRef], (f, $) => {
      const STR = 0;
      const N = f.local(I32);
      const I = f.local(I32);
      const C = f.local(I32);
      const D = f.local(I32);
      const LEN = f.local(I32);
      const R = f.local(this.bRef);
      const O = f.local(I32);
      const cu = (i: X): X => $.agetU(this.S, $.l(STR), i);
      // Pass 1 sizes, pass 2 writes; a pair is one 4-byte code point.
      for (const pass of [1, 2]) {
        $.put(I, $.i(0));
        $.put(N, $.alen($.l(STR)));
        if (pass === 1) $.put(LEN, $.i(0));
        else {
          $.put(R, $.anew(this.B8, $.l(LEN)));
          $.put(O, $.i(0));
        }
        $.while($.lt($.l(I), $.l(N)), () => {
          $.put(C, cu($.l(I)));
          $.put(I, $.add($.l(I), $.i(1)));
          // combine a valid surrogate pair; a lone half becomes U+FFFD
          $.if($.eq($.and($.l(C), $.i(0xfc00)), $.i(0xd800)), () => {
            $.if(
              $.andThen($.lt($.l(I), $.l(N)), $.eq($.and(cu($.l(I)), $.i(0xfc00)), $.i(0xdc00))),
              () => {
                $.put(D, cu($.l(I)));
                $.put(I, $.add($.l(I), $.i(1)));
                $.put(C, $.add($.i(0x10000), $.add($.shl($.sub($.l(C), $.i(0xd800)), $.i(10)), $.sub($.l(D), $.i(0xdc00)))));
              },
              () => $.put(C, $.i(0xfffd)),
            );
          }, () => {
            $.if($.eq($.and($.l(C), $.i(0xfc00)), $.i(0xdc00)), () => $.put(C, $.i(0xfffd)));
          });
          const len = $.sel(I32, $.lt($.l(C), $.i(0x80)), $.i(1), $.sel(I32, $.lt($.l(C), $.i(0x800)), $.i(2), $.sel(I32, $.lt($.l(C), $.i(0x10000)), $.i(3), $.i(4))));
          if (pass === 1) {
            $.put(LEN, $.add($.l(LEN), len));
          } else {
            const put = (v: X): void => {
              $.aset(this.B8, $.l(R), $.l(O), v);
              $.put(O, $.add($.l(O), $.i(1)));
            };
            $.if($.lt($.l(C), $.i(0x80)), () => put($.l(C)), () => {
              $.if($.lt($.l(C), $.i(0x800)), () => {
                put($.or($.i(0xc0), $.shrU($.l(C), $.i(6))));
              }, () => {
                $.if($.lt($.l(C), $.i(0x10000)), () => {
                  put($.or($.i(0xe0), $.shrU($.l(C), $.i(12))));
                }, () => {
                  put($.or($.i(0xf0), $.shrU($.l(C), $.i(18))));
                  put($.or($.i(0x80), $.and($.shrU($.l(C), $.i(12)), $.i(0x3f))));
                });
                put($.or($.i(0x80), $.and($.shrU($.l(C), $.i(6)), $.i(0x3f))));
              });
              put($.or($.i(0x80), $.and($.l(C), $.i(0x3f))));
            });
          }
        });
      }
      $.do($.l(R));
    });
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    fn: (typeof urlwPlumbingPart)["fn"];
    ref: (typeof urlwPlumbingPart)["ref"];
    urlType: (typeof urlwPlumbingPart)["urlType"];
    urlRef: (typeof urlwPlumbingPart)["urlRef"];
    spType: (typeof urlwPlumbingPart)["spType"];
    spRef: (typeof urlwPlumbingPart)["spRef"];
    lit: (typeof urlwPlumbingPart)["lit"];
    u8: (typeof urlwPlumbingPart)["u8"];
    throwType: (typeof urlwPlumbingPart)["throwType"];
    pending: (typeof urlwPlumbingPart)["pending"];
    obNew: (typeof urlwPlumbingPart)["obNew"];
    obPushFn: (typeof urlwPlumbingPart)["obPushFn"];
    push: (typeof urlwPlumbingPart)["push"];
    pushLit: (typeof urlwPlumbingPart)["pushLit"];
    obAppendFn: (typeof urlwPlumbingPart)["obAppendFn"];
    obAppendStrFn: (typeof urlwPlumbingPart)["obAppendStrFn"];
    obToStrFn: (typeof urlwPlumbingPart)["obToStrFn"];
    obToBytesFn: (typeof urlwPlumbingPart)["obToBytesFn"];
    obStr: (typeof urlwPlumbingPart)["obStr"];
    obAt: (typeof urlwPlumbingPart)["obAt"];
    obLen: (typeof urlwPlumbingPart)["obLen"];
    rangeStrFn: (typeof urlwPlumbingPart)["rangeStrFn"];
    findFn: (typeof urlwPlumbingPart)["findFn"];
    find: (typeof urlwPlumbingPart)["find"];
    utf8Fn: (typeof urlwPlumbingPart)["utf8Fn"];
  }
}
