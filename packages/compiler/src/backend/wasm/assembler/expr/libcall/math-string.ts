/* Assembler part: walkExprValue's libCall arms for Math, Number and the
 * numeric conversions, and the String statics and URI and base64 coding.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType } from "../../../../../ir/nodes.js";
import { BUF, LEN } from "../../../vec/layout.js";
import { DK, DYN_KIND, DYN_REF } from "../../../dynb/layout.js";
import { UNDEF_F64_BITS } from "../../../undef.js";
import { Code } from "../../../code.js";
import { F64, I32 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import { CANONICAL_NAN } from "../../consts/layout.js";
import { MATH_LIB_FNS } from "../../consts/surfaces.js";
import { mayBeSlotUndef } from "../../ir-facts.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallMathStringPart = {
  /** walkExprValue's libCall arms for Math, Number and the numeric
   * conversions, and the String statics and URI and base64 coding: a run
   * of its if-chain (unit E10b cut it into ordered segments). Returns
   * false when none of them matched, and walkExprValue tries the next
   * segment. */
  walkLibCallMathString(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        // ── INC-25 pass P1: the scalar unit (design-number-v6.txt §2.1-
        // §2.3/§2.6/§7.3) ─────────────────────────────────────────────
        // f64.abs/ceil/floor/trunc ARE the JS operations — no helper, one
        // instruction each (§2.1: "the instructions ARE the operations").
        if (MATH_LIB_FNS.has(e.fn)) {
          this.emitMath(e.fn.slice("math.".length), e.args);
          return;
        }
        if (e.fn === "dyn.toNumber") {
          // ToNumber over a dyn value (board #263): may run an own
          // valueOf/toString, whose throw propagates.
          this.walkExpr(e.args[0]!);
          if (this.bigModule) {
            // Number(5n) is 5 (the Number constructor converts a BigInt;
            // only ToNumber itself — unary +, arithmetic — throws)
            const d = this.acquireScratch(this.dyn.dynRef());
            code.localTee(d);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.BIGINT);
            code.i32Eq();
            this.openIfResult(F64);
            code.localGet(d);
            code.structGet(this.dyn.dynT(), DYN_REF);
            code.refCast(this.big.bigType);
            code.call(this.big.toF64());
            code.else_();
            code.localGet(d);
            code.call(this.dynToNumberFn());
            this.close();
            this.releaseScratch(this.dyn.dynRef(), d);
            this.emitPendingCheck();
            return;
          }
          code.call(this.dynToNumberFn());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "math.abs") {
          this.walkExpr(e.args[0]!);
          code.f64Abs();
          return;
        }
        if (e.fn === "math.ceil") {
          this.walkExpr(e.args[0]!);
          code.f64Ceil();
          return;
        }
        if (e.fn === "math.floor") {
          this.walkExpr(e.args[0]!);
          code.f64Floor();
          return;
        }
        if (e.fn === "math.trunc") {
          this.walkExpr(e.args[0]!);
          code.f64Trunc();
          return;
        }
        // f64.min/f64.max are ALSO direct — measured (§2.1, 198 rows) to
        // propagate NaN and order ±0 the JS way already, the OPPOSITE of
        // C's fmin/fmax (which drop NaN and leave ±0 unspecified — the
        // negative control this key's pin exists to redden). The
        // frontend already desugars n-ary Math.max/min into nested
        // BINARY math.max/math.min libCalls (lowering/island/method-calls.ts's fold, one
        // per pair, left to right), so this arm's only job is the two-
        // operand instruction; argument evaluation ORDER (args[0] before
        // args[1], the axis 2445's pin discriminates) is exactly the
        // order these two walkExpr calls run in.
        if (e.fn === "math.max") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.f64Max();
          return;
        }
        if (e.fn === "math.min") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.f64Min();
          return;
        }
        if (e.fn === "math.maxArr" || e.fn === "math.minArr") {
          // The runtime fold over a number[], seeded with -Infinity
          // (max) / +Infinity (min) UNCONDITIONALLY — never the first
          // element as a seed-avoiding "optimization": that shortcut is
          // wrong on the empty array, which is exactly the case the seed
          // exists to answer for free (1435's own empty-array pin).
          const isMax = e.fn === "math.maxArr";
          const arrType = e.args[0]!.type as IrType & { kind: "array" };
          const vecInfo = this.vecInfoFor(arrType, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const structRef = this.acquireScratch(this.vecs.vecRef(vecInfo));
          const bufRef = this.acquireScratch({ kind: "ref", nullable: false, typeIndex: vecInfo.bufType });
          const idxLocal = this.acquireScratch(I32);
          const lenLocal = this.acquireScratch(I32);
          const acc = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(structRef);
          code.localGet(structRef);
          code.structGet(vecInfo.struct, LEN);
          code.localSet(lenLocal);
          code.localGet(structRef);
          code.structGet(vecInfo.struct, BUF);
          code.localSet(bufRef);
          code.f64Const(isMax ? -Infinity : Infinity);
          code.localSet(acc);
          code.i32Const(0);
          code.localSet(idxLocal);
          code.block();
          code.loop();
          code.localGet(idxLocal);
          code.localGet(lenLocal);
          code.i32GeS();
          code.brIf(1);
          code.localGet(acc);
          code.localGet(bufRef);
          code.localGet(idxLocal);
          this.vecs.emitElemRead(code, vecInfo);
          if (isMax) code.f64Max();
          else code.f64Min();
          code.localSet(acc);
          code.localGet(idxLocal);
          code.i32Const(1);
          code.i32Add();
          code.localSet(idxLocal);
          code.br(0);
          code.end();
          code.end();
          code.localGet(acc);
          this.releaseScratch(this.vecs.vecRef(vecInfo), structRef);
          this.releaseScratch({ kind: "ref", nullable: false, typeIndex: vecInfo.bufType }, bufRef);
          this.releaseScratch(I32, idxLocal);
          this.releaseScratch(I32, lenLocal);
          this.releaseScratch(F64, acc);
          return;
        }
        if (e.fn === "math.round") {
          // Port of scr_math_round (packages/runtime/src/scr_lib.c:2505,
          // SEMANTICS.md S068's registered sibling text): NaN/Infinity/
          // zero pass through; f = floor(x); the fraction compare
          // `x - f < 0.5` decides the arm; results in (-0.5, 0] keep the
          // sign (Math.round(-0.3) is -0, pinned by the -0 row).
          // NOT "exact by Sterbenz" on x in (-0.5, 0) — rev-25's finding
          // (CP1 ack R3): at x = -0.49999999999999994 the TRUE fraction
          // x - f is 0.5 + 2^-54 (f = -1 there) while the STORED double
          // result of the subtraction rounds to exactly 0.5; the port is
          // still correct because BOTH values are compared against 0.5
          // with the same `<` and land in the SAME (else) arm — the
          // guard doesn't need the subtraction to be exact, only that
          // rounding error can't cross the 0.5 threshold it's compared
          // against, which holds because the true and stored fractions
          // differ by at most one ULP here and 0.5 is not on that ULP's
          // boundary for this magnitude.
          const x = this.acquireScratch(F64);
          const f = this.acquireScratch(F64);
          const r = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          // cond = isNaN(x) || x==+Inf || x==-Inf || x==0
          code.localGet(x);
          code.localGet(x);
          code.f64Ne();
          code.localGet(x);
          code.f64Const(Infinity);
          code.f64Eq();
          code.i32Or();
          code.localGet(x);
          code.f64Const(-Infinity);
          code.f64Eq();
          code.i32Or();
          code.localGet(x);
          code.f64Const(0);
          code.f64Eq();
          code.i32Or();
          code.ifResult(F64);
          // a NaN comes back quieted (x + x), as V8's Math.round answers a
          // signaling one in every tier (SEMANTICS.md S100); ±Infinity and
          // ±0 are themselves
          code.localGet(x);
          code.localGet(x);
          code.f64Ne();
          code.ifResult(F64);
          code.localGet(x);
          code.localGet(x);
          code.f64Add();
          code.else_();
          code.localGet(x);
          code.end();
          code.else_();
          code.localGet(x);
          code.f64Floor();
          code.localSet(f);
          code.localGet(x);
          code.localGet(f);
          code.f64Sub();
          code.f64Const(0.5);
          code.f64Lt();
          code.ifResult(F64);
          code.localGet(f);
          code.else_();
          code.localGet(f);
          code.f64Const(1);
          code.f64Add();
          code.end();
          code.localSet(r);
          code.localGet(r);
          code.f64Const(0);
          code.f64Eq();
          code.localGet(x);
          code.f64Const(0);
          code.f64Lt();
          code.i32And();
          code.ifResult(F64);
          code.f64Const(-0);
          code.else_();
          code.localGet(r);
          code.end();
          code.end();
          this.releaseScratch(F64, x);
          this.releaseScratch(F64, f);
          this.releaseScratch(F64, r);
          return;
        }
        if (e.fn === "math.random") {
          code.call(this.randomHelper());
          return;
        }
        if (e.fn === "num.isNaN" || e.fn === "number.isNaN") {
          // Already a number by construction (IR doc contract, ir/nodes.
          // ts): no ToNumber. NaN is the only f64 unequal to itself.
          this.walkExpr(e.args[0]!);
          const x = this.acquireScratch(F64);
          code.localSet(x);
          code.localGet(x);
          code.localGet(x);
          code.f64Ne();
          if (e.fn === "number.isNaN" && this.undefSlots && mayBeSlotUndef(e.args[0] as WExpr)) {
            // Unit U (SEMANTICS.md S119): Number.isNaN(undefined) is false
            // (no ToNumber); the global isNaN's ToNumber makes it NaN.
            code.localGet(x);
            code.i64ReinterpretF64();
            code.i64Const(UNDEF_F64_BITS);
            code.i64Ne();
            code.i32And();
          }
          this.releaseScratch(F64, x);
          return;
        }
        if (e.fn === "number.isFinite") {
          const x = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          this.emitIsFiniteCheck(code, x);
          this.releaseScratch(F64, x);
          return;
        }
        if (e.fn === "number.isInteger") {
          const x = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          this.emitIsFiniteCheck(code, x);
          code.localGet(x);
          code.f64Floor();
          code.localGet(x);
          code.f64Eq();
          code.i32And();
          this.releaseScratch(F64, x);
          return;
        }
        if (e.fn === "number.isSafeInteger") {
          const x = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          this.emitIsFiniteCheck(code, x);
          code.localGet(x);
          code.f64Floor();
          code.localGet(x);
          code.f64Eq();
          code.i32And();
          code.localGet(x);
          code.f64Abs();
          code.f64Const(9007199254740991); // 2^53 - 1
          code.f64Le();
          code.i32And();
          this.releaseScratch(F64, x);
          return;
        }
        // ── end INC-25 P1 ────────────────────────────────────────────
        // ── INC-25 pass P2: num.sameValue, the F64 SameValue (design-
        // number-v6.txt §2.6/§7.3) ───────────────────────────────────
        // A direct port of the existing, already-tested union-payload
        // SameValue shape (unions.ts's own "f64"+sameValue arm):
        // (x!=x && y!=y) | (bits(x)==bits(y)) — the NaN clause first
        // (NaN payloads can differ in bits, e.g. a folded 0/0's
        // canonical 0x7ff8... vs an unfolded Infinity-Infinity's
        // sign-bit 0xfff8... — SEMANTICS.md not touched, this key
        // closes the tier's last Object.is divergence, nothing to
        // register), bits second (splits +0 from -0, which compare
        // equal under f64.eq but differ under i64.reinterpret_f64).
        // Only ever reached for a statically-both-f64 pair
        // (lowering/calls/object-static-is.ts's lowerObjectIs, `lk==="f64" &&
        // rk==="f64"`); every other operand-kind pair is a DIFFERENT
        // IR node and never reaches here.
        if (e.fn === "num.sameValue") {
          const x = this.acquireScratch(F64);
          const y = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          this.walkExpr(e.args[1]!);
          code.localSet(y);
          code.localGet(x);
          code.localGet(x);
          code.f64Ne();
          code.localGet(y);
          code.localGet(y);
          code.f64Ne();
          code.i32And();
          if (this.undefSlots) {
            // Unit U (SEMANTICS.md S119): the f64 undefined is a NaN
            // pattern but not NaN — "both NaN" only when neither or both
            // are undefined (both undefined: equal bits, below).
            code.localGet(x);
            code.i64ReinterpretF64();
            code.i64Const(UNDEF_F64_BITS);
            code.i64Eq();
            code.localGet(y);
            code.i64ReinterpretF64();
            code.i64Const(UNDEF_F64_BITS);
            code.i64Eq();
            code.i32Or();
            code.i32Eqz();
            code.i32And();
          }
          code.localGet(x);
          code.i64ReinterpretF64();
          code.localGet(y);
          code.i64ReinterpretF64();
          code.i64Eq();
          code.i32Or();
          this.releaseScratch(F64, x);
          this.releaseScratch(F64, y);
          return;
        }
        // ── end INC-25 P2 ────────────────────────────────────────────
        // ── INC-25 pass P3: the parsers (design-number-v6.txt §2.4/
        // §7.4) — each arm calls the EXISTING helper the island path
        // already reaches, now fixed on every radix (board #123/#123b).
        // F-1 (the alphabet sweep's own transfer condition): these are
        // the ONLY three call sites, verified by this very source read. */
        if (e.fn === "num.parseInt") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.parseIntHelper());
          return;
        }
        if (e.fn === "num.parseFloat") {
          this.walkExpr(e.args[0]!);
          code.call(this.parseFloatHelper());
          return;
        }
        if (e.fn === "num.fromString") {
          this.walkExpr(e.args[0]!);
          if (this.undefSlots && mayBeSlotUndef(e.args[0] as WExpr)) {
            // Unit U (SEMANTICS.md S119): ToNumber(undefined) is NaN.
            const t = this.acquireScratch(this.strRef);
            code.localTee(t);
            code.refIsNull();
            this.openIfResult(F64);
            code.f64Const(CANONICAL_NAN);
            code.else_();
            code.localGet(t);
            code.call(this.strToNumHelper());
            this.close();
            this.releaseScratch(this.strRef, t);
            return;
          }
          code.call(this.strToNumHelper());
          return;
        }
        // ── end INC-25 P3 ────────────────────────────────────────────
        // ── INC-25 pass P4: the formatters (design-number-v6.txt §2.5/
        // §7.5) — toFixed/toFixed0 REUSE jsonb/'s exact sdc expansion
        // (ASSIGN+ROUND-AT(mode 1, ties away)+READER, CP1 §2); toExponential
        // is digit-free-only (v6 §7.8: `toExponential(d)` would widen the
        // key, not built) and reuses numfmt.ts's Ryū digits directly. ── */
        if (e.fn === "num.toFixed0") {
          // toFixed0(f=0) can still RangeError (it cannot here, in fact,
          // since 0 is always in [0,100] — but it calls the SAME shared
          // toFixed() that can, for f != 0, so the site owns the check
          // uniformly, exactly json.parse's own precedent above).
          this.walkExpr(e.args[0]!);
          code.call(this.json.toFixed0());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "num.toFixed") {
          // The digits RangeError sets the exception cell and returns
          // null (json.ts's own throwError shape) — the call site owns
          // the pending check, json.parse's own precedent above.
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.json.toFixed());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "num.toExponential") {
          this.walkExpr(e.args[0]!);
          code.call(this.toExponentialHelper());
          return;
        }
        if (e.fn === "num.toRadix") {
          // The dyn toString arm's own transcription of V8's
          // DoubleToRadixStringView; its preconditions (x finite and
          // nonzero, radix integral in [2, 36]) are the frontend's.
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.i32TruncF64S();
          code.call(this.toRadixHelper());
          return;
        }
        // ── end INC-25 P4 ────────────────────────────────────────────
        // ── INC-25 pass P5 (design-number-v6.txt §5.4/§7.6, CP1
        // §1/§5-§12; CP2 not yet reached). The "string.*" family's three
        // mechanical siblings of matchAt/indexOf/etc (strings.ts) below,
        // both of string.fromCharCode's argument shapes (validate.ts's
        // own special check — a packed `array<f64>` or a typed-array/
        // Buffer `bytes<u8/u32/i32/f32>` spread, CP1 §10's four elem
        // kinds), and the "str.*" URI-codec/base64 family (uri.ts, a
        // structurally new subsystem, CP1 §8) further below. */
        if (e.fn === "string.fromCharCode" && e.args[0]!.type.kind === "array") {
          this.walkExpr(e.args[0]!);
          code.call(this.strs.fromCharCode());
          return;
        }
        if (e.fn === "string.fromCharCode" && e.args[0]!.type.kind === "bytes") {
          this.walkExpr(e.args[0]!);
          code.call(this.strs.fromCharCodeBytes(e.args[0]!.type.elem));
          return;
        }
        if (e.fn === "string.lastIndexOf") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.strs.lastIndexOf());
          return;
        }
        if (e.fn === "string.raw") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.strs.raw());
          return;
        }
        // Both throw on a lone surrogate (CP1 §3.2's own headline
        // finding: URIError "URI malformed", identical both directions)
        // by setting the pending-exception cell inside percentEncode —
        // the call site owns the unwind uniformly, exactly as toFixed's
        // RangeError does (P4's own precedent above), regardless of
        // whether THIS call's own argument happens to contain one.
        if (e.fn === "str.encodeUriComponent") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.encodeUriComponentHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "str.encodeUri") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.encodeUriHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "str.decodeUriComponent") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.decodeUriComponentHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "str.atob") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.atobHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "str.btoa") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.btoaHelper());
          this.emitPendingCheck();
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallMathString: (typeof libCallMathStringPart)["walkLibCallMathString"];
  }
}
