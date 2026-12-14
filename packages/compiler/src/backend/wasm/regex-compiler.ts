/* Unit P1: the RegExp compiler — `%w.rec.compile(pattern, flags)` — and,
 * since unit E, the ONLY one. A `new RegExp(p, f)` whose arguments do not
 * fold at build time calls it in the program's module; a regex literal or
 * a folded `new RegExp` runs this same function at build time
 * (regex-buildtime.ts instantiates it in the compiler's own process), so
 * a constant pattern embeds exactly what the run-time call would build:
 * the %w.re.Regex struct (source, canonical flags, bytecode, capture
 * count, group names), or its SyntaxError, or its fence.
 * wasm-regex-runtime-compiler.test.ts holds it to Node (verdicts and
 * messages) and to libregexp's lre_compile (bytes) over the claim
 * patterns, the corpus literals, the regex test fixtures and seeded
 * mutations.
 *
 * SHAPE. One fused parse-and-emit pass in libregexp's own style
 * (re_parse_disjunction / re_parse_alternative / re_parse_term with
 * dbuf_insert splicing), not an AST. It was transcribed from the
 * TypeScript build-time pipeline that preceded it (regex-parser.ts,
 * regex-assembler.ts, regex-charclass.ts, regex-escape.ts,
 * regex-class-closure.ts, regex-disposition.ts — retired in unit E, see
 * git history; the comments below cite the libregexp.c / libunicode.c
 * function each piece mirrors), in the order that pipeline made its decisions (the
 * parser's acceptance rules, the assembler's emission, the disposition
 * layer's fences). Where that pipeline and lre_compile differed, this
 * follows the pipeline — the gate test lists those rows.
 *
 * OUTCOMES. Success returns the struct. Failure returns null and leaves an
 * id in a global the call site reads (errKind / errMessage / errCode):
 *   - a V8 SyntaxError reason (regex-compiler-tables.ts RX_SYNTAX_TEXT),
 *     reported only where the gate shows V8 agrees on reason and
 *     precedence. V8's own precedence is followed where it differs from
 *     libregexp's: a duplicate group name is checked when the group
 *     CLOSES (V8's CreateNamedCaptureAtIndex timing) with ES2025's
 *     alternatives rule, and an undefined \k<name> is reported after the
 *     whole pattern parsed;
 *   - a named fence (SEMANTICS.md S102) for a pattern or flags string
 *     outside this tier — the build-time refusal keys, word for word.
 *
 * CONTROL FLOW. Every structured construct goes through RA (rxc/control.ts), which
 * tracks block depth so a `br` names its target by label, never by a hand-
 * counted depth. Functions with results end in an explicit `ret`. */
import { Fn, I32, type X } from "./asm.js";
import type { ModuleBuilder, ValType } from "./module.js";
import { fenceId, RX_PATTERN_SIZE_LIMIT, i32Bytes, RX, RX_FENCE_KEY, RX_SYNTAX_TEXT, fenceMessage, fenceCode } from "./regex-compiler-tables.js";
import type { RegexBuilder } from "./regex-value.js";
import { RA } from "./rxc/control.js";
import {
  C,
  FM,
} from "./rxc/constants.js";
import { installPart } from "../../partial-class/install-part.js";
import { rxcInlinePart } from "./rxc/inline.js";
import { rxcPatternAccessPart } from "./rxc/pattern-access.js";
import { rxcBytecodePart } from "./rxc/bytecode.js";
import { rxcCharRangesPart } from "./rxc/char-ranges.js";
import { rxcUnicodePropertyPart } from "./rxc/unicode-property.js";
import { rxcEscapesClassesPart } from "./rxc/escapes-classes.js";
import { rxcCapturesPart } from "./rxc/captures.js";
import { rxcQuantifierPart } from "./rxc/quantifier.js";
import { rxcAtomsPart } from "./rxc/atoms.js";
import { rxcGroupsPart } from "./rxc/groups.js";
import { rxcParsePart } from "./rxc/parse.js";
import { rxcAnnexBPart } from "./rxc/annex-b.js";

export class RegexCompilerBuilder {
  readonly fns = new Map<string, number>();
  readonly strT: number;
  readonly bufT: number;
  readonly crT: number;
  readonly nameArrT: number;
  g: Record<string, number> | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    strType: number,
    readonly re: RegexBuilder,
    /** %w.re.canonicalize's function index (the interpreter's, shared). */
    readonly canonFn: () => number,
  ) {
    this.strT = strType;
    this.bufT = re.bcType;
    this.crT = mb.arrayType(I32, true);
    this.nameArrT = mb.arrayType(this.ref(strType), true);
  }

  ref(t: number): ValType {
    return { kind: "ref", nullable: true, typeIndex: t };
  }

  /* ── globals ────────────────────────────────────────────────────── */

  get G(): Record<string, number> {
    if (this.g !== null) return this.g;
    const i32 = (): number =>
      this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(0);
      });
    const nul = (t: number): number =>
      this.mb.addGlobal(this.ref(t), true, (w) => {
        w.u8(0xd0);
        w.sleb(t);
      });
    const g: Record<string, number> = {};
    for (const n of [
      "len", "pos", "uni", "ic", "ml", "da", "topIc", "topMl", "topDa", "sticky", "flagMask",
      "capCount", "scope", "bcSize", "stFirst", "stSecond", "stCap", "totalCap", "hasNamed",
      "modUsed", "qLook", "deferredK", "depth", "err", "creSeen", "uniIcMod",
      "aKind", "aCp", "aNext", "aDsw", "escNext", "nameNext", "scanHasNamed", "matchCount", "digNext",
      "qPresent", "qMin", "qMax", "qInf", "qGreedy", "termKind", "tablesReady",
    ])
      g[n] = i32();
    g["pat"] = nul(this.strT);
    g["flags"] = nul(this.strT);
    g["nameStr"] = nul(this.strT);
    g["nbuf"] = nul(this.strT);
    g["bc"] = nul(this.bufT);
    g["aCr"] = nul(this.crT);
    g["names"] = nul(this.nameArrT);
    for (const n of ["nameScope", "closed", "match", "tIdFirst", "tIdNext", "tCanon", "tCanonNF", "tGcMask", "tProp", "tPropOff"]) g[n] = nul(this.crT);
    for (const n of ["tGc", "tAlias", "tScAlias", "tBinAlias", "tOpSize", "tOpClass"]) g[n] = nul(this.bufT);
    this.g = g;
    return g;
  }

  gg($: RA, n: string): X {
    return $.g(this.G[n]!);
  }
  gs($: RA, n: string, v: X): void {
    $.gput(this.G[n]!, v);
  }

  /* ── function plumbing ──────────────────────────────────────────── */

  fn(name: string, params: ValType[], results: ValType[], body: ($: RA) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.rec.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    const $ = new RA(f);
    body($);
    if (results.length > 0) $.c.unreachable();
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  /** Pushes a string literal (UTF-16 code units, array.new_data). */
  lit($: RA, s: string): X {
    return () => {
      const units = new Uint8Array(s.length * 2);
      for (let i = 0; i < s.length; i++) {
        units[i * 2] = s.charCodeAt(i) & 0xff;
        units[i * 2 + 1] = s.charCodeAt(i) >> 8;
      }
      $.c.i32Const(this.mb.internData(units));
      $.c.i32Const(s.length);
      $.c.arrayNewData(this.strT, 0);
    };
  }

  dataI32($: RA, vals: readonly number[]): X {
    return () => {
      $.c.i32Const(this.mb.internData(i32Bytes(vals)));
      $.c.i32Const(vals.length);
      $.c.arrayNewData(this.crT, 0);
    };
  }

  dataU8($: RA, bytes: Uint8Array): X {
    return () => {
      $.c.i32Const(this.mb.internData(bytes));
      $.c.i32Const(bytes.length);
      $.c.arrayNewData(this.bufT, 0);
    };
  }

  /** Early-return the status of a call when it is non-zero. */
  chk($: RA, st: number, call: X): void {
    $.if($.ne($.tee(st, call), $.i(0)), () => $.ret($.l(st)));
  }

  /* ── the value ──────────────────────────────────────────────────── */

  /** EscapeRegExpPattern as V8 writes it (regexp.cc
   * WriteEscapedRegExpSource): `/` outside a class gets a backslash, a
   * line terminator becomes its escape, a backslash before a line
   * terminator is dropped; the empty pattern is `(?:)`. */
  get fEscapeSource(): number {
    return this.fn("escapeSource", [], [this.ref(this.strT)], ($) => {
      const L = $.local(I32);
      const OUT = $.local(this.ref(this.strT));
      const N = $.local(I32);
      const S = $.local(I32);
      const INC = $.local(I32);
      const CC = $.local(I32);
      const RES = $.local(this.ref(this.strT));
      const isLT = (x: X): X => $.anyEq(x, [0x0a, 0x0d, 0x2028, 0x2029]);
      const put = (v: X): void => {
        $.aset(this.strT, $.l(OUT), $.l(N), v);
        $.bump(N);
      };
      const putStr = (s: string): void => {
        for (const ch of s) put($.i(ch.charCodeAt(0)));
      };
      $.put(L, this.gg($, "len"));
      $.if($.not($.l(L)), () => $.ret(this.lit($, "(?:)")));
      $.put(OUT, $.anew(this.strT, $.mul($.l(L), $.i(6))));
      $.whileL($.lt($.l(S), $.l(L)), (brk, cont) => {
        $.put(CC, this.ch($, $.l(S)));
        $.if($.eq($.l(CC), $.i(0x5c)), () => {
          $.if($.both($.lt($.add($.l(S), $.i(1)), $.l(L)), isLT(this.ch($, $.add($.l(S), $.i(1))))), () => {
            $.bump(S);
            $.br(cont);
          });
          put($.l(CC));
          $.bump(S);
          $.if($.eq($.l(S), $.l(L)), () => $.br(brk));
          put(this.ch($, $.l(S)));
          $.bump(S);
          $.br(cont);
        });
        $.if($.both($.eq($.l(CC), $.i(C("/"))), $.not($.l(INC))), () => put($.i(0x5c)));
        $.if($.eq($.l(CC), $.i(C("["))), () => $.put(INC, $.i(1)));
        $.if($.eq($.l(CC), $.i(C("]"))), () => $.put(INC, $.i(0)));
        for (const [code, text] of [[0x0a, "\\n"], [0x0d, "\\r"], [0x2028, "\\u2028"], [0x2029, "\\u2029"]] as const) {
          $.if($.eq($.l(CC), $.i(code)), () => {
            putStr(text);
            $.bump(S);
            $.br(cont);
          });
        }
        put($.l(CC));
        $.bump(S);
      });
      $.put(RES, $.anew(this.strT, $.l(N)));
      $.do($.l(RES), $.i(0), $.l(OUT), $.i(0), $.l(N));
      $.c.arrayCopy(this.strT, this.strT);
      $.ret($.l(RES));
    });
  }

  /** The canonical flags text (the flags getter's order) of the mask. */
  get fCanonFlags(): number {
    return this.fn("canonFlags", [], [this.ref(this.strT)], ($) => {
      const OUT = $.local(this.ref(this.strT));
      const N = $.local(I32);
      const RES = $.local(this.ref(this.strT));
      $.put(OUT, $.anew(this.strT, $.i(8)));
      for (const ch of "dgimsuvy") {
        $.if($.and(this.gg($, "flagMask"), $.i(FM[ch as keyof typeof FM])), () => {
          $.aset(this.strT, $.l(OUT), $.l(N), $.i(ch.charCodeAt(0)));
          $.bump(N);
        });
      }
      $.put(RES, $.anew(this.strT, $.l(N)));
      $.do($.l(RES), $.i(0), $.l(OUT), $.i(0), $.l(N));
      $.c.arrayCopy(this.strT, this.strT);
      $.ret($.l(RES));
    });
  }

  regexRef(): ValType {
    return this.ref(this.re.regexType);
  }

  /** `%w.rec.compile(pattern, flags)`: the %w.re.Regex, or null with the
   * outcome id left for errKind / errMessage / errCode. */
  compileFn(): number {
    return this.fn("compile", [this.ref(this.strT), this.ref(this.strT)], [this.regexRef()], ($) => {
      const PAT = 0;
      const FLAGS = 1;
      const I = $.local(I32);
      const BIT = $.local(I32);
      const MASK = $.local(I32);
      const CC = $.local(I32);
      const ST = $.local(I32);
      const QL = $.local(I32);
      const CRE = $.local(I32);
      const BYTES = $.local(this.ref(this.bufT));
      const NAMES = $.local(this.ref(this.re.strArrType));
      const NM = $.local(this.ref(this.strT));
      const R = $.local(this.regexRef());
      const fail = (id: X): void => {
        this.gs($, "err", id);
        $.ret($.nul(this.re.regexType));
      };
      $.run(this.fInitTables);
      this.gs($, "pat", $.l(PAT));
      this.gs($, "flags", $.l(FLAGS));
      this.gs($, "len", $.alen($.l(PAT)));
      this.gs($, "err", $.i(0));
      $.for(I, $.i(0), $.alen($.l(FLAGS)), () => {
        $.put(CC, $.agetU(this.strT, $.l(FLAGS), $.l(I)));
        $.put(BIT, $.i(0));
        for (const ch of "dgimsuvy") $.if($.eq($.l(CC), $.i(ch.charCodeAt(0))), () => $.put(BIT, $.i(FM[ch as keyof typeof FM])));
        $.if($.or($.not($.l(BIT)), $.and($.l(MASK), $.l(BIT))), () => fail($.i(RX.BAD_FLAGS)));
        $.put(MASK, $.or($.l(MASK), $.l(BIT)));
      });
      this.gs($, "flagMask", $.l(MASK));
      // u with v is an invalid flags string, before the /v fence (V8).
      $.if($.eq($.and($.l(MASK), $.i(FM.u | FM.v)), $.i(FM.u | FM.v)), () => fail($.i(RX.BAD_FLAGS)));
      $.if($.and($.l(MASK), $.i(FM.v)), () => fail($.i(fenceId("unicode-sets-flag"))));
      const has = (b: number): X => $.ne($.and($.l(MASK), $.i(b)), $.i(0));
      this.gs($, "uni", has(FM.u));
      this.gs($, "ic", has(FM.i));
      this.gs($, "ml", has(FM.m));
      this.gs($, "da", has(FM.s));
      this.gs($, "sticky", has(FM.y));
      $.if($.both(this.gg($, "ic"), this.gg($, "uni")), () => {
        // /iu is fenced, but a syntax error wins as in Node: the grammar
        // does not depend on /i, so the /u parse alone decides it.
        this.gs($, "ic", $.i(0));
        this.gs($, "topIc", $.i(0));
        this.gs($, "topMl", this.gg($, "ml"));
        this.gs($, "topDa", this.gg($, "da"));
        $.put(ST, $.call(this.fCore, $.i(1)));
        $.if($.both($.ne($.l(ST), $.i(0)), $.lt($.l(ST), $.i(RX.FENCE_BASE))), () => fail($.l(ST)));
        fail($.i(fenceId("unicode-casefold")));
      });
      this.gs($, "topIc", this.gg($, "ic"));
      this.gs($, "topMl", this.gg($, "ml"));
      this.gs($, "topDa", this.gg($, "da"));
      $.put(ST, $.call(this.fCore, $.i(0)));
      $.if($.l(ST), () => fail($.l(ST)));
      // the pending modifiers fence: only now, so a syntax error anywhere
      // in the pattern wins (a modifier group is valid V8 syntax)
      $.if($.or(this.gg($, "modUsed"), this.gg($, "uniIcMod")), () => fail($.i(fenceId("modifiers"))));
      $.put(CRE, this.gg($, "creSeen"));
      $.put(BYTES, $.anew(this.bufT, this.gg($, "bcSize")));
      $.do($.l(BYTES), $.i(0), this.gg($, "bc"), $.i(0), this.gg($, "bcSize"));
      $.c.arrayCopy(this.bufT, this.bufT);
      $.put(NAMES, $.nul(this.re.strArrType));
      $.for(I, $.i(1), this.gg($, "capCount"), () => {
        $.if($.notNull($.aget(this.nameArrT, this.gg($, "names"), $.l(I))), () => {
          $.if($.isNull($.l(NAMES)), () => $.put(NAMES, $.anew(this.re.strArrType, $.sub(this.gg($, "capCount"), $.i(1)))));
        });
      });
      $.if($.notNull($.l(NAMES)), () => {
        $.for(I, $.i(1), this.gg($, "capCount"), () => {
          $.put(NM, $.aget(this.nameArrT, this.gg($, "names"), $.l(I)));
          $.if($.isNull($.l(NM)), () => $.put(NM, $.anew(this.strT, $.i(0))));
          $.aset(this.re.strArrType, $.l(NAMES), $.sub($.l(I), $.i(1)), $.l(NM));
        });
      });
      $.put(R, $.new_(this.re.regexType, $.call(this.fEscapeSource), $.call(this.fCanonFlags), $.l(BYTES), this.gg($, "capCount"), $.l(NAMES), ...(this.re.hasLastIndex ? [$.d(0), $.nul(-0x13)] : [])));
      $.if($.not(this.gg($, "uni")), () => {
        // Annex B (a tier policy): a pattern that
        // fails to parse with /u forced on relies on a legacy production.
        $.put(QL, this.gg($, "qLook"));
        this.gs($, "uni", $.i(1));
        this.gs($, "ic", $.i(0));
        $.put(ST, $.call(this.fCore, $.i(1)));
        // A modifier group turning /i on under the forced /u counts as not
        // parsing strictly, as it always has (it used to abort the parse
        // there; it now only marks modUsed): the family scan decides.
        $.if(this.gg($, "uniIcMod"), () => $.put(ST, $.i(1)));
        this.gs($, "uni", $.i(0));
        this.gs($, "ic", this.gg($, "topIc"));
        $.if($.l(ST), () => {
          $.put(ST, $.call(this.fAnnexBFamily, $.l(QL)));
          $.if($.l(ST), () => fail($.l(ST)));
        });
        // a class-range escape the family scan did not name
        $.if($.l(CRE), () => fail($.i(fenceId("annexb-class-range-escape"))));
      });
      // a valid pattern past the size V8 is sure to compile (S102)
      $.if($.gt(this.gg($, "len"), $.i(RX_PATTERN_SIZE_LIMIT)), () => fail($.i(fenceId("pattern-too-large"))));
      $.ret($.l(R));
    });
  }

  /** 0 none, 1 SyntaxError, 2 named fence. */
  errKindFn(): number {
    return this.fn("errKind", [], [I32], ($) => {
      $.if($.not(this.gg($, "err")), () => $.ret($.i(0)));
      $.ret($.sel(I32, $.lt(this.gg($, "err"), $.i(RX.FENCE_BASE)), $.i(1), $.i(2)));
    });
  }

  get fConcat(): number {
    return this.fn("concat", [this.ref(this.strT), this.ref(this.strT)], [this.ref(this.strT)], ($) => {
      const A_ = 0;
      const B_ = 1;
      const R = $.local(this.ref(this.strT));
      $.put(R, $.anew(this.strT, $.add($.alen($.l(A_)), $.alen($.l(B_)))));
      $.do($.l(R), $.i(0), $.l(A_), $.i(0), $.alen($.l(A_)));
      $.c.arrayCopy(this.strT, this.strT);
      $.do($.l(R), $.alen($.l(A_)), $.l(B_), $.i(0), $.alen($.l(B_)));
      $.c.arrayCopy(this.strT, this.strT);
      $.ret($.l(R));
    });
  }

  cat($: RA, ...xs: X[]): X {
    let acc = xs[0]!;
    for (const x of xs.slice(1)) acc = $.call(this.fConcat, acc, x);
    return acc;
  }

  /** The thrown error's message. */
  errMessageFn(): number {
    return this.fn("errMessage", [], [this.ref(this.strT)], ($) => {
      const ERR = $.local(I32);
      $.put(ERR, this.gg($, "err"));
      $.if($.eq($.l(ERR), $.i(RX.BAD_FLAGS)), () =>
        $.ret(this.cat($, this.lit($, "Invalid flags supplied to RegExp constructor '"), this.gg($, "flags"), this.lit($, "'"))),
      );
      for (let id = 1; id < RX_SYNTAX_TEXT.length; id++) {
        $.if($.eq($.l(ERR), $.i(id)), () =>
          $.ret(this.cat($, this.lit($, "Invalid regular expression: /"), this.gg($, "pat"), this.lit($, "/"), $.call(this.fCanonFlags), this.lit($, `: ${RX_SYNTAX_TEXT[id]}`))),
        );
      }
      RX_FENCE_KEY.forEach((key, i) => {
        $.if($.eq($.l(ERR), $.i(RX.FENCE_BASE + i)), () => $.ret(this.lit($, fenceMessage(key))));
      });
      $.ret(this.lit($, ""));
    });
  }

  /** A fence's `code` (the refusal key). */
  errCodeFn(): number {
    return this.fn("errCode", [], [this.ref(this.strT)], ($) => {
      RX_FENCE_KEY.forEach((key, i) => {
        $.if($.eq(this.gg($, "err"), $.i(RX.FENCE_BASE + i)), () => $.ret(this.lit($, fenceCode(key))));
      });
      $.ret(this.lit($, ""));
    });
  }

  /** TEST SUPPORT: the outcome id itself. */
  errIdFn(): number {
    return this.fn("errId", [], [I32], ($) => {
      $.ret(this.gg($, "err"));
    });
  }
}

/* RegexCompilerBuilder's methods that live in part files (rxc/, partial-class/install-part.ts). */
installPart(RegexCompilerBuilder, rxcInlinePart);
installPart(RegexCompilerBuilder, rxcPatternAccessPart);
installPart(RegexCompilerBuilder, rxcBytecodePart);
installPart(RegexCompilerBuilder, rxcCharRangesPart);
installPart(RegexCompilerBuilder, rxcUnicodePropertyPart);
installPart(RegexCompilerBuilder, rxcEscapesClassesPart);
installPart(RegexCompilerBuilder, rxcCapturesPart);
installPart(RegexCompilerBuilder, rxcQuantifierPart);
installPart(RegexCompilerBuilder, rxcAtomsPart);
installPart(RegexCompilerBuilder, rxcGroupsPart);
installPart(RegexCompilerBuilder, rxcParsePart);
installPart(RegexCompilerBuilder, rxcAnnexBPart);
