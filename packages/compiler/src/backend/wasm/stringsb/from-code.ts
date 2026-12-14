/* StrBuilder part: strings built from codes and pieces:
 * ToUint16 of an f64 code, String.fromCharCode (packed f64 codes and a
 * byte view's elements) and String.raw.
 *
 * Installed on StrBuilder.prototype by installPart (strings.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { BUF, LEN } from "../vec/layout.js";
import type { BytesElem } from "../typedarrays.js";
import { emitFlat } from "./flat.js";
import type { StrBuilder } from "../strings.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const strFromCodePart = {
  /** ECMA ToUint16 on the f64 in local X, leaving the i32 result in OUT
   * (INC-25 P5, string.fromCharCode — CP1 §9's own measurement: NaN/±0/
   * ±Infinity → 0, otherwise truncate toward zero then reduce modulo
   * 2^16 into an UNSIGNED 16-bit value). The reduction stays in the f64
   * domain until the very end — `i32.trunc_f64_s` TRAPS outside the i32
   * range (2^32+5 is already past it) and `i32.trunc_sat_f64_s`
   * SATURATES instead of wrapping (±Infinity would land on ±0x7FFFFFFF,
   * not the ToUint16 answer) — the CP1 addendum's M-5' mutation names
   * exactly this pair of wrong primitives, which is why neither is used
   * unconditionally here: the non-finite check happens FIRST (giving
   * ToUint16's own +0), and the floor-based mod-65536 (n - 65536*floor(n
   * /65536), which stays correct for negative n too — e.g. n=-1 gives
   * m=65535) always leaves a value in [0, 65535] before the ONE i32
   * conversion this function performs. */
  emitToUint16(c: Code, X: number, OUT: number): void {
    c.localGet(X);
    c.localGet(X);
    c.f64Ne(); // NaN
    c.localGet(X);
    c.f64Const(Number.POSITIVE_INFINITY);
    c.f64Eq();
    c.i32Or();
    c.localGet(X);
    c.f64Const(Number.NEGATIVE_INFINITY);
    c.f64Eq();
    c.i32Or();
    c.ifVoid();
    c.i32Const(0);
    c.localSet(OUT);
    c.else_();
    c.localGet(X);
    c.f64Trunc();
    c.localSet(X); // X now a finite whole number
    c.localGet(X);
    c.localGet(X);
    c.f64Const(65536);
    c.f64Div();
    c.f64Floor();
    c.f64Const(65536);
    c.f64Mul();
    c.f64Sub(); // m = X - 65536*floor(X/65536), in [0, 65535]
    c.i32TruncF64U();
    c.localSet(OUT);
    c.end();
  },

  /* ── INC-25 pass P5: string.fromCharCode / string.lastIndexOf /
   * string.raw (design-number-v6.txt §5.4/§7.6, CP1 §1/§9/§10) — the
   * "string.*" IR-key family's three siblings of matchAt/indexOf/etc.
   * above. The "str.*" family (the URI codecs, atob/btoa) is a
   * DIFFERENT, structurally new subsystem and lives in its own file,
   * uri.ts (CP1 §8's own reasoning: two throw-disposition UTF-8 walks
   * this tier never had, versus these three mechanical siblings). ── */

  /** %w.str.fromCharCode — (array<f64>) → str: String.fromCharCode's
   * PACKED-ARGUMENT form (plain args and the `[...codes]`/plain-array
   * spread both lower to `array<f64>` — lowering/builtins/string-statics.ts). Each element
   * takes ECMA ToUint16 (emitToUint16 above — CP1 §9's measured truth
   * table). A lone surrogate produced this way is NOT combined with
   * anything and NOT substituted: S002's storage keeps it verbatim,
   * exactly as any other code unit — ir/nodes.ts's own doc comment for
   * this key claims pairs "combine" and lone surrogates "become U+FFFD",
   * which is the C RUNTIME's contract and is WRONG for this tier (CP1
   * §15(a)/addendum §E — not fixed here, ir/* does not move this pass).
   * The `bytes<u8/u32/i32/f32>` spread form (validate.ts's OTHER arm for
   * this key, `String.fromCharCode(...someTypedArray)`) is NOT built by
   * this method — CP1 §10 enumerated all four elem kinds as needed, but
   * that wiring is deferred past this skeleton; a bytes-typed spread
   * still refuses by name until it lands. */
  fromCharCode(): number {
    return this.cached("fromCharCode", () => {
      const v = this.deps.vecF64();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: v.struct };
      const idx = this.mb.declareFunc(this.mb.funcType([vecRef], [this.strRef()]), "%w.str.fromCharCode");
      const c = new Code();
      const V = 0,
        L = 1,
        R = 2,
        I = 3,
        X = 4,
        OUT = 5;
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      // One code unit: the shared single-character string (#299).
      c.localGet(L);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.arrayGet(v.bufType);
      c.localSet(X);
      this.emitToUint16(c, X, OUT);
      c.localGet(OUT);
      c.call(this.unit());
      c.return_();
      c.end();
      c.localGet(L);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      c.arrayGet(v.bufType);
      c.localSet(X);
      this.emitToUint16(c, X, OUT);
      c.localGet(R);
      c.localGet(I);
      c.localGet(OUT);
      c.arraySet(this.strType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, this.strRef(), I32, F64, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.fromCharCode:bytes:<elem> — (bytes<elem>) → str: String.
   * fromCharCode's OTHER argument shape (validate.ts's own special check
   * — a typed-array/Buffer SPREAD, `String.fromCharCode(...someTyped
   * Array)`), one specialized function per elem kind (CP1 §10: all four
   * — u8/u32/i32/f32 — since validate.ts's bytes argtype is not narrowed
   * to u8; 1454's own corpus source exercises u8 via both Uint8Array.
   * slice and Buffer.from, and u32 via `new Uint32Array([...66376...])`
   * — a live ToUint16-wrap witness sourced from a u32 element; i32/f32
   * are unexercised by any corpus program but handled identically since
   * `bytesB.get(elem)` already returns the widened f64 VALUE regardless
   * of storage width, so this loop needs no elem-specific bit-twiddling
   * of its own). Same ToUint16 reduction (emitToUint16 above) as the
   * packed-f64-array sibling. */
  fromCharCodeBytes(elem: BytesElem): number {
    return this.cached(`fromCharCode:bytes:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.deps.bytesRef()], [this.strRef()]),
        `%w.str.fromCharCode:bytes:${elem}`,
      );
      const c = new Code();
      const B = 0,
        L = 1,
        R = 2,
        I = 3,
        X = 4,
        OUT = 5;
      c.localGet(B);
      c.call(this.deps.bytesLength());
      c.i32TruncF64S();
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(B);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.bytesGet(elem));
      c.localSet(X);
      this.emitToUint16(c, X, OUT);
      c.localGet(R);
      c.localGet(I);
      c.localGet(OUT);
      c.arraySet(this.strType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, this.strRef(), I32, F64, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.raw — (raw: array<string>, subs: array<string>) → str:
   * String.raw's own OBJECT-ARGUMENT call form (`String.raw({raw:[...]},
   * ...subs)` — validate.ts's two `arrayOf(STRING)` args). This is NOT
   * the tagged-template call (`` String.raw`...` ``), which folds
   * through an entirely different, already-existing frontend mechanism
   * and never reaches this libCall at all (CP1 addendum §B2 — 1563/1564
   * already claim at base via that other path; a mutation to THIS
   * function reddens neither of them, which is why, not a sign the edit
   * silently failed). Interleaves raw[i] with subs[i] for every SLOT
   * (there are raw.length-1 of them): extra substitutions (subs.length >
   * raw.length-1) are never read past the last slot and so drop; missing
   * ones (subs.length < raw.length-1) leave a slot with nothing appended
   * — skipped, never stringified as "undefined". Substitutions arrive
   * ALREADY ToString'd and type-fenced by the frontend (lower-
   * builtins.ts wraps non-string arguments in a `toString` IR node
   * before packing) — this helper performs no coercion of its own, only
   * concatenation (`%w.concat` — dyn.ts's toStr() precedent: "the only
   * string-building primitive the tier has"). Never throws. An empty
   * `raw` array (no template pieces at all) answers "" directly, before
   * the first read that would otherwise be out of bounds. */
  raw(): number {
    return this.cached("raw", () => {
      const { info } = this.deps.vecStr();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
      const idx = this.mb.declareFunc(this.mb.funcType([vecRef, vecRef], [this.strRef()]), "%w.str.raw");
      const c = new Code();
      const RAW = 0,
        SUBS = 1,
        RL = 2,
        SL = 3,
        I = 4,
        ACC = 5;
      c.localGet(RAW);
      c.structGet(info.struct, LEN);
      c.localSet(RL);
      c.localGet(RL);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(SUBS);
      c.structGet(info.struct, LEN);
      c.localSet(SL);
      c.localGet(RAW);
      c.structGet(info.struct, BUF);
      c.i32Const(0);
      c.arrayGet(info.bufType);
      c.refAsNonNull();
      emitFlat(c, this.strType);
      c.localSet(ACC);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(RL);
      c.i32Const(1);
      c.i32Sub();
      c.i32GeS(); // I >= RL-1: no slot follows this piece — nothing left to append
      c.brIf(1);
      c.localGet(I);
      c.localGet(SL);
      c.i32LtS();
      c.ifVoid();
      c.localGet(ACC);
      c.localGet(SUBS);
      c.structGet(info.struct, BUF);
      c.localGet(I);
      c.arrayGet(info.bufType);
      c.refAsNonNull();
      emitFlat(c, this.strType);
      c.call(this.deps.concat());
      c.localSet(ACC);
      c.end();
      c.localGet(ACC);
      c.localGet(RAW);
      c.structGet(info.struct, BUF);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGet(info.bufType);
      c.refAsNonNull();
      emitFlat(c, this.strType);
      c.call(this.deps.concat());
      c.localSet(ACC);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ACC);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StrBuilder> & PartMethods;

declare module "../strings.js" {
  interface StrBuilder {
    emitToUint16: (typeof strFromCodePart)["emitToUint16"];
    fromCharCode: (typeof strFromCodePart)["fromCharCode"];
    fromCharCodeBytes: (typeof strFromCodePart)["fromCharCodeBytes"];
    raw: (typeof strFromCodePart)["raw"];
  }
}
