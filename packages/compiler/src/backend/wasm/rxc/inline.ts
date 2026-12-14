/* RegexCompilerBuilder part: the helper methods. Most emit their code
 * inline in the function being built (pattern reads, bytecode bytes,
 * CharRange ops, escape and atom pieces, the V8 parser state a group
 * saves); aliasLookup builds one alias-blob lookup function per blob.
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32, type X } from "../asm.js";
import type { ValType } from "../module.js";
import { REOP } from "../regex-opcodes.js";
import { RA } from "./control.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const rxcInlinePart = {
  ch($: RA, i: X): X {
    return $.call(this.fCh, i);
  },

  isDigit($: RA, c: X): X {
    return $.inR(c, 0x30, 0x39);
  },

  e8($: RA, v: X): void {
    $.run(this.fEmit8, v);
  },

  get8($: RA, p: X): X {
    return $.call(this.fGet8, p);
  },

  opSize($: RA, op: X): X {
    return $.agetU(this.bufT, this.gg($, "tOpSize"), op);
  },

  opClass($: RA, op: X): X {
    return $.agetU(this.bufT, this.gg($, "tOpClass"), op);
  },

  crRef(): ValType {
    return this.ref(this.crT);
  },

  crOp($: RA, a: X, b: X, op: number): X {
    return $.call(this.fCrOp, a, b, $.i(op));
  },

  /** [lo, hiExclusive) as a fresh CharRange. */
  crPair($: RA, lo: X, hiExcl: X): X {
    return () => {
      lo();
      hiExcl();
      $.c.arrayNewFixed(this.crT, 2);
    };
  },

  /** A lookup over one [len][bytes][value] alias blob global. */
  aliasLookup(name: string, blob: string): number {
    return this.fn(name, [I32, I32], [I32], ($) => {
      const S = 0;
      const E = 1;
      const P = $.local(I32);
      const L = $.local(I32);
      const K = $.local(I32);
      const OK = $.local(I32);
      const T = (x: X): X => $.agetU(this.bufT, this.gg($, blob), x);
      $.while($.lt($.l(P), $.alen(this.gg($, blob))), () => {
        $.put(L, T($.l(P)));
        $.if($.eq($.l(L), $.sub($.l(E), $.l(S))), () => {
          $.put(OK, $.i(1));
          $.for(K, $.i(0), $.l(L), () => {
            $.if($.ne(T($.add($.add($.l(P), $.i(1)), $.l(K))), this.ch($, $.add($.l(S), $.l(K)))), () => $.put(OK, $.i(0)));
          });
          $.if($.l(OK), () => $.ret(T($.add($.add($.l(P), $.i(1)), $.l(L)))));
        });
        $.put(P, $.add($.l(P), $.add($.l(L), $.i(2))));
      });
      $.ret($.i(-1));
    });
  },

  /** pattern[s..e) spells `word` exactly. */
  spells($: RA, s: number, e: number, word: string): X {
    let acc = $.eq($.sub($.l(e), $.l(s)), $.i(word.length));
    for (let k = 0; k < word.length; k++) acc = $.and(acc, $.eq(this.ch($, $.add($.l(s), $.i(k))), $.i(word.charCodeAt(k))));
    return acc;
  },

  hexVal($: RA, c: X): X {
    // -1 when not a hex digit
    return () => {
      const t = $.local(I32);
      const r = $.local(I32);
      $.put(t, c);
      $.put(r, $.i(-1));
      $.if($.inR($.l(t), 0x30, 0x39), () => $.put(r, $.sub($.l(t), $.i(0x30))));
      $.if($.inR($.l(t), 0x61, 0x66), () => $.put(r, $.sub($.l(t), $.i(0x61 - 10))));
      $.if($.inR($.l(t), 0x41, 0x46), () => $.put(r, $.sub($.l(t), $.i(0x41 - 10))));
      $.c.localGet(r);
    };
  },

  /** normal_char: sets an atom char at p. */
  normalChar($: RA, p: X): void {
    const P = $.local(I32);
    const CP = $.local(I32);
    $.put(P, p);
    this.gs($, "aKind", $.i(0));
    $.if(
      this.gg($, "uni"),
      () => {
        $.put(CP, $.call(this.fCpAt, $.l(P)));
        this.gs($, "aCp", $.l(CP));
        this.gs($, "aNext", $.add($.l(P), $.sel(I32, $.ge($.l(CP), $.i(0x10000)), $.i(2), $.i(1))));
      },
      () => {
        this.gs($, "aCp", this.ch($, $.l(P)));
        this.gs($, "aNext", $.add($.l(P), $.i(1)));
      },
    );
  },

  setChar($: RA, cp: X, next: X): void {
    this.gs($, "aKind", $.i(0));
    this.gs($, "aCp", cp);
    this.gs($, "aNext", next);
  },

  totalCaptures($: RA): X {
    return $.call(this.fTotalCaptures);
  },

  hasNamed($: RA): X {
    return () => {
      $.drop(this.totalCaptures($));
      this.gg($, "hasNamed")();
    };
  },

  prevIf($: RA, back: number): void {
    $.if($.l(back), () => this.e8($, $.i(REOP.prev)));
  },

  /** A flag-scoped atom whose encoding differs from what the top-level
   * flags would give marks the pattern as using a modifier group
   * (a tier policy, no libregexp counterpart). */
  modIf($: RA, differs: X): void {
    $.if(differs, () => this.gs($, "modUsed", $.i(1)));
  },

  emitBackrefOp($: RA, back: number): void {
    this.e8($, $.add($.add($.i(REOP.back_reference), $.mul($.l(back), $.i(2))), this.gg($, "ic")));
  },

  /** A group opens a V8 parser state: its capture index (its own index
   * for a capturing group, else the captures started so far) and the
   * enclosing state's non-participating interval, inherited. The caller
   * keeps the enclosing state in `saved` and restores it with stateClose. */
  stateOpen($: RA, saved: [number, number, number], capIdx: X): void {
    $.put(saved[0], this.gg($, "stFirst"));
    $.put(saved[1], this.gg($, "stSecond"));
    $.put(saved[2], this.gg($, "stCap"));
    this.gs($, "stCap", capIdx);
  },

  stateClose($: RA, saved: [number, number, number]): void {
    this.gs($, "stFirst", $.l(saved[0]));
    this.gs($, "stSecond", $.l(saved[1]));
    this.gs($, "stCap", $.l(saved[2]));
  },

  stateLocals($: RA): [number, number, number] {
    return [$.local(I32), $.local(I32), $.local(I32)];
  },
} satisfies ThisType<RegexCompilerBuilder> & PartMethods;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    ch: (typeof rxcInlinePart)["ch"];
    isDigit: (typeof rxcInlinePart)["isDigit"];
    e8: (typeof rxcInlinePart)["e8"];
    get8: (typeof rxcInlinePart)["get8"];
    opSize: (typeof rxcInlinePart)["opSize"];
    opClass: (typeof rxcInlinePart)["opClass"];
    crRef: (typeof rxcInlinePart)["crRef"];
    crOp: (typeof rxcInlinePart)["crOp"];
    crPair: (typeof rxcInlinePart)["crPair"];
    aliasLookup: (typeof rxcInlinePart)["aliasLookup"];
    spells: (typeof rxcInlinePart)["spells"];
    hexVal: (typeof rxcInlinePart)["hexVal"];
    normalChar: (typeof rxcInlinePart)["normalChar"];
    setChar: (typeof rxcInlinePart)["setChar"];
    totalCaptures: (typeof rxcInlinePart)["totalCaptures"];
    hasNamed: (typeof rxcInlinePart)["hasNamed"];
    prevIf: (typeof rxcInlinePart)["prevIf"];
    modIf: (typeof rxcInlinePart)["modIf"];
    emitBackrefOp: (typeof rxcInlinePart)["emitBackrefOp"];
    stateOpen: (typeof rxcInlinePart)["stateOpen"];
    stateClose: (typeof rxcInlinePart)["stateClose"];
    stateLocals: (typeof rxcInlinePart)["stateLocals"];
  }
}
