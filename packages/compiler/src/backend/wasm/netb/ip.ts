/* NetBuilder part: the IP literal tests (lib/internal/net.js's isIPv4
 * and isIPv6 regexes, as matchers over the string).
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { I32 } from "../module.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbIpPart = {
  /* ── IP literals (lib/internal/net.js's isIPv4 / isIPv6 regexes) ──── */

  /** `%w.net.isIPv4(s, from, to) -> i32` over s[from, to). */
  isIPv4Helper(): number {
    return this.fn("isIPv4", [this.strRef, I32, I32], [I32], (f) => {
      const c = f.c;
      const S = 0;
      const FROM = 1;
      const TO = 2;
      const I = f.local(I32);
      const SEG = f.local(I32); // segments seen
      const LEN = f.local(I32); // digits in this segment
      const V = f.local(I32); // value
      const FIRST = f.local(I32); // first digit
      const CH = f.local(I32);
      c.localGet(FROM);
      c.localSet(I);
      // Each segment: 1-3 digits, no leading zero unless the digit is "0"
      // alone, value <= 255; then "." (three times) or the end.
      c.block(); // fail
      c.block(); // ok
      c.loop();
      c.i32Const(0);
      c.localSet(LEN);
      c.i32Const(0);
      c.localSet(V);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(TO);
      c.i32GeU();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.localTee(CH);
      c.i32Const(48);
      c.i32LtU();
      c.localGet(CH);
      c.i32Const(57);
      c.i32GtU();
      c.i32Or();
      c.brIf(1);
      this.if_(c, () => {
        c.localGet(LEN);
        c.i32Eqz();
      }, () => {
        c.localGet(CH);
        c.localSet(FIRST);
      });
      c.localGet(V);
      c.i32Const(10);
      c.i32Mul();
      c.localGet(CH);
      c.i32Const(48);
      c.i32Sub();
      c.i32Add();
      c.localSet(V);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Add();
      c.localSet(LEN);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      // A segment: 1..3 digits, value <= 255, and "0" only alone.
      c.localGet(LEN);
      c.i32Eqz();
      c.localGet(LEN);
      c.i32Const(3);
      c.i32GtU();
      c.i32Or();
      c.localGet(V);
      c.i32Const(255);
      c.i32GtU();
      c.i32Or();
      c.localGet(LEN);
      c.i32Const(1);
      c.i32GtU();
      c.localGet(FIRST);
      c.i32Const(48);
      c.i32Eq();
      c.i32And();
      c.i32Or();
      c.brIf(2); // fail
      c.localGet(SEG);
      c.i32Const(1);
      c.i32Add();
      c.localSet(SEG);
      c.localGet(SEG);
      c.i32Const(4);
      c.i32Eq();
      c.ifVoid();
      // The fourth segment must end the text.
      c.localGet(I);
      c.localGet(TO);
      c.i32Eq();
      c.brIf(2); // ok
      c.br(3); // fail
      c.end();
      // Otherwise a "." follows.
      c.localGet(I);
      c.localGet(TO);
      c.i32GeU();
      c.brIf(2);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Const(46);
      c.i32Ne();
      c.brIf(2);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end(); // ok
      c.i32Const(1);
      c.return_();
      c.end(); // fail
      c.i32Const(0);
    });
  },

  /** `%w.net.hexGroup(s, from, to) -> i32` — 1..4 hex digits exactly. */
  hexGroupHelper(): number {
    return this.fn("hexGroup", [this.strRef, I32, I32], [I32], (f) => {
      const c = f.c;
      const I = f.local(I32);
      const CH = f.local(I32);
      this.if_(c, () => {
        c.localGet(2);
        c.localGet(1);
        c.i32Sub();
        c.localTee(I);
        c.i32Const(1);
        c.i32LtS();
        c.localGet(I);
        c.i32Const(4);
        c.i32GtS();
        c.i32Or();
      }, () => {
        c.i32Const(0);
        c.return_();
      });
      c.localGet(1);
      c.localSet(I);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(2);
        c.i32LtU();
      }, () => {
        c.localGet(0);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.localSet(CH);
        this.if_(c, () => {
          c.localGet(CH);
          c.i32Const(48);
          c.i32GeU();
          c.localGet(CH);
          c.i32Const(57);
          c.i32LeU();
          c.i32And();
          c.localGet(CH);
          c.i32Const(97);
          c.i32GeU();
          c.localGet(CH);
          c.i32Const(102);
          c.i32LeU();
          c.i32And();
          c.i32Or();
          c.localGet(CH);
          c.i32Const(65);
          c.i32GeU();
          c.localGet(CH);
          c.i32Const(70);
          c.i32LeU();
          c.i32And();
          c.i32Or();
          c.i32Eqz();
        }, () => {
          c.i32Const(0);
          c.return_();
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.i32Const(1);
    });
  },

  /** `%w.net.isIP(s) -> 0 | 4 | 6` — Node's isIP. The IPv6 test is the
   * regex's own language, restated: an optional zone ("%" and one or more
   * of [0-9a-zA-Z-.:]) after the address; at most one "::"; groups of 1-4
   * hex digits split by ":"; an IPv4 tail only as the last element; eight
   * 16-bit units without "::", at most seven with it. A host-free test
   * (wasm-net-u1.test.ts) checks this against Node's own regex. */
  isIPHelper(): number {
    return this.fn("isIP", [this.strRef], [I32], (f) => {
      const c = f.c;
      const S = 0;
      const END = f.local(I32); // the address part's end (before any zone)
      const I = f.local(I32);
      const CH = f.local(I32);
      const DC = f.local(I32); // the "::" position, -1 none
      const UNITS = f.local(I32);
      const START = f.local(I32); // the current element's start
      const LAST = f.local(I32); // the element is the last of the address
      const LEN = f.local(I32);
      c.localGet(S);
      c.arrayLen();
      c.localSet(LEN);
      this.if_(c, () => {
        c.localGet(S);
        c.i32Const(0);
        c.localGet(LEN);
        c.call(this.isIPv4Helper());
      }, () => {
        c.i32Const(4);
        c.return_();
      });
      // The zone.
      c.localGet(LEN);
      c.localSet(END);
      c.i32Const(0);
      c.localSet(I);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(LEN);
        c.i32LtU();
      }, () => {
        this.if_(c, () => {
          c.localGet(S);
          c.localGet(I);
          c.arrayGetU(this.deps.strType());
          c.i32Const(37);
          c.i32Eq();
          c.localGet(END);
          c.localGet(LEN);
          c.i32Eq();
          c.i32And();
        }, () => {
          c.localGet(I);
          c.localSet(END);
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      this.if_(c, () => {
        c.localGet(END);
        c.localGet(LEN);
        c.i32Ne();
      }, () => {
        this.if_(c, () => {
          c.localGet(END);
          c.i32Const(1);
          c.i32Add();
          c.localGet(LEN);
          c.i32Eq();
        }, () => {
          c.i32Const(0);
          c.return_();
        });
        c.localGet(END);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        this.while_(c, () => {
          c.localGet(I);
          c.localGet(LEN);
          c.i32LtU();
        }, () => {
          c.localGet(S);
          c.localGet(I);
          c.arrayGetU(this.deps.strType());
          c.localSet(CH);
          this.if_(c, () => {
            c.localGet(CH);
            c.i32Const(48);
            c.i32GeU();
            c.localGet(CH);
            c.i32Const(57);
            c.i32LeU();
            c.i32And();
            c.localGet(CH);
            c.i32Const(97);
            c.i32GeU();
            c.localGet(CH);
            c.i32Const(122);
            c.i32LeU();
            c.i32And();
            c.i32Or();
            c.localGet(CH);
            c.i32Const(65);
            c.i32GeU();
            c.localGet(CH);
            c.i32Const(90);
            c.i32LeU();
            c.i32And();
            c.i32Or();
            c.localGet(CH);
            c.i32Const(45);
            c.i32Eq();
            c.i32Or();
            c.localGet(CH);
            c.i32Const(46);
            c.i32Eq();
            c.i32Or();
            c.localGet(CH);
            c.i32Const(58);
            c.i32Eq();
            c.i32Or();
            c.i32Eqz();
          }, () => {
            c.i32Const(0);
            c.return_();
          });
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
        });
      });
      // The "::".
      c.i32Const(-1);
      c.localSet(DC);
      c.i32Const(0);
      c.localSet(I);
      this.while_(c, () => {
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localGet(END);
        c.i32LtU();
      }, () => {
        this.if_(c, () => {
          c.localGet(S);
          c.localGet(I);
          c.arrayGetU(this.deps.strType());
          c.i32Const(58);
          c.i32Eq();
          c.localGet(S);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.arrayGetU(this.deps.strType());
          c.i32Const(58);
          c.i32Eq();
          c.i32And();
        }, () => {
          // A second "::" (or ":::") is not an address.
          this.if_(c, () => {
            c.localGet(DC);
            c.i32Const(0);
            c.i32GeS();
          }, () => {
            c.i32Const(0);
            c.return_();
          });
          c.localGet(I);
          c.localSet(DC);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      // Walk the elements: [0, DC) and [DC + 2, END) when "::" is present,
      // else [0, END). An empty side contributes nothing; a non-empty side
      // is elements split by single ":".
      const side = (from: () => void, to: () => void, tailSide: boolean): void => {
        from();
        c.localSet(START);
        from();
        c.localSet(I);
        // An empty side.
        c.block();
        from();
        to();
        c.i32Eq();
        c.brIf(0);
        this.while_(c, () => c.i32Const(1), () => {
          // Find the element's end.
          c.localGet(START);
          c.localSet(I);
          c.block();
          c.loop();
          c.localGet(I);
          to();
          c.i32GeU();
          c.brIf(1);
          c.localGet(S);
          c.localGet(I);
          c.arrayGetU(this.deps.strType());
          c.i32Const(58);
          c.i32Eq();
          c.brIf(1);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
          c.localGet(I);
          to();
          c.i32Eq();
          c.localSet(LAST);
          // The element [START, I): a hex group, or (last element of the
          // tail side) an IPv4 address worth two units.
          c.localGet(S);
          c.localGet(START);
          c.localGet(I);
          c.call(this.hexGroupHelper());
          c.ifVoid();
          c.localGet(UNITS);
          c.i32Const(1);
          c.i32Add();
          c.localSet(UNITS);
          c.else_();
          if (tailSide) {
            c.localGet(LAST);
            c.localGet(S);
            c.localGet(START);
            c.localGet(I);
            c.call(this.isIPv4Helper());
            c.i32And();
            c.ifVoid();
            c.localGet(UNITS);
            c.i32Const(2);
            c.i32Add();
            c.localSet(UNITS);
            c.else_();
            c.i32Const(0);
            c.return_();
            c.end();
          } else {
            c.i32Const(0);
            c.return_();
          }
          c.end();
          // The end of the side, or ":" and the next element (which must
          // not be empty).
          c.localGet(LAST);
          c.brIf(2);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localTee(START);
          to();
          c.i32GeU();
          c.ifVoid();
          c.i32Const(0);
          c.return_();
          c.end();
        });
        c.end();
      };
      this.if_(c, () => {
        c.localGet(DC);
        c.i32Const(0);
        c.i32LtS();
      }, () => {
        side(() => c.i32Const(0), () => c.localGet(END), true);
        c.localGet(UNITS);
        c.i32Const(8);
        c.i32Eq();
        c.ifResult(I32);
        c.i32Const(6);
        c.else_();
        c.i32Const(0);
        c.end();
        c.return_();
      });
      side(() => c.i32Const(0), () => c.localGet(DC), false);
      side(() => {
        c.localGet(DC);
        c.i32Const(2);
        c.i32Add();
      }, () => c.localGet(END), true);
      c.localGet(UNITS);
      c.i32Const(7);
      c.i32LeU();
      c.ifResult(I32);
      c.i32Const(6);
      c.else_();
      c.i32Const(0);
      c.end();
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    isIPv4Helper: (typeof netbIpPart)["isIPv4Helper"];
    hexGroupHelper: (typeof netbIpPart)["hexGroupHelper"];
    isIPHelper: (typeof netbIpPart)["isIPHelper"];
  }
}
