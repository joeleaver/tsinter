/* MapBuilder part: key hashing and SameValueZero key equality, and the
 * key-kind questions the helpers' local declarations ask.
 *
 * Installed on MapBuilder.prototype by installPart (maps.ts). */
import { UNDEF_F64_BITS } from "../undef.js";
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { HASH_MIX } from "./layout.js";
import type { MapBuilder, MapKeyKind, MapInfo } from "../maps.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** Pushes the i32 hash of the number in f64 local `F`, which the caller has
 * made uniform (one NaN, +0 for -0). The one formula for number keys.
 * The table takes the hash's low bits, and a product's low bits come only
 * from its operands' low bits, which are zeros in a small whole number's
 * pattern (#1206). So the upper half is folded into the lower before the
 * multiplication, and a second multiplication spreads what the first left
 * in steps. */
export function emitF64Mix(c: Code, F: number): void {
  c.localGet(F);
  c.i64ReinterpretF64();
  c.localGet(F);
  c.i64ReinterpretF64();
  c.i64Const(32n);
  c.i64ShrU();
  c.i64Xor();
  c.i64Const(HASH_MIX);
  c.i64Mul();
  c.i64Const(29n);
  c.i64ShrU();
  c.i64Const(HASH_MIX);
  c.i64Mul();
  c.i64Const(32n);
  c.i64ShrU();
  c.i32WrapI64();
}

export const mapHashPart = {
  /** Pushes the i32 hash of the key value in local KL — NEVER mutates KL
   * (unlike an earlier draft: KL may be `set`'s about-to-be-STORED key,
   * whose exact NaN payload bits Node preserves — see maps.ts's header —
   * so hashing must canonicalize into its OWN scratch, not the caller's
   * value). f64 kind: NaN collapses to a fixed sentinel and -0 to +0 in
   * TMP (hash-consistency requires this: equal keys — any two NaNs, or
   * -0/+0 — must hash identically, or a probe from the "wrong" bucket
   * would never find an existing entry), then `emitF64Mix`.
   * String kind: a polynomial rolling hash over code units, using L/SI/ACC as scratch. Symbol kind (INC-27 U1):
   * no equal-but-differently-shaped-bits case exists to canonicalize
   * (unlike f64's NaN/-0) — the struct's own monotone id, once minted,
   * never changes for a given symbol — so this arm is STACK-ONLY:
   * struct.get id, widen to i64, multiply by HASH_MIX and take the upper
   * half (a small integer id spreads well as it is), needing none of TMP/L/
   * SI/ACC — every caller's own local-decl fork stays the ORIGINAL
   * two-way split (f64 gets TMP; every other kind gets L/SI/ACC), which
   * is still correct with a third kind present: TMP/L/SI/ACC are each
   * unused, and safe to pass as any allocated placeholder, on the arm
   * that doesn't read them (MapBuilder's own long-standing invariant,
   * unchanged) — a sym key call simply never touches the L/SI/ACC
   * locals it's handed. A fourth MapKeyKind member with no case HERE
   * falls through to `never` and fails to compile — never silently
   * takes another arm's hash. */
  emitHashKey(c: Code, m: MapInfo, KL: number, TMP: number, L: number, SI: number, ACC: number): void {
    if (m.keyKind === "f64") {
      c.localGet(KL);
      c.localSet(TMP);
      c.localGet(TMP);
      c.localGet(TMP);
      c.f64Ne();
      c.ifVoid();
      c.f64Const(NaN);
      c.localSet(TMP);
      c.end();
      c.localGet(TMP);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.f64Const(0);
      c.localSet(TMP);
      c.end();
      emitF64Mix(c, TMP);
      return;
    }
    if (m.keyKind === "str") {
      // Unit U (SEMANTICS.md S119): an undefined key (null) hashes as 0
      // (strEq tells it from "", which shares the bucket).
      c.localGet(KL);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(KL);
      c.arrayLen();
      c.end();
      c.localSet(L);
      c.i32Const(0);
      c.localSet(ACC);
      c.i32Const(0);
      c.localSet(SI);
      c.block();
      c.loop();
      c.localGet(SI);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(ACC);
      c.i32Const(31);
      c.i32Mul();
      c.localGet(KL);
      c.localGet(SI);
      c.arrayGetU(this.deps.strType());
      c.i32Add();
      c.localSet(ACC);
      c.localGet(SI);
      c.i32Const(1);
      c.i32Add();
      c.localSet(SI);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ACC);
      return;
    }
    if (m.keyKind === "sym") {
      // Unit U (SEMANTICS.md S119): an undefined key (null) hashes as 0.
      if (this.deps.symMayMiss) {
        c.localGet(KL);
        c.refIsNull();
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
      }
      c.localGet(KL);
      this.deps.readSymId(c);
      if (this.deps.symMayMiss) c.end();
      c.i64ExtendI32U();
      c.i64Const(HASH_MIX);
      c.i64Mul();
      c.i64Const(32n);
      c.i64ShrU();
      c.i32WrapI64();
      return;
    }
    if (m.keyKind === "ref") {
      c.i32Const(0);
      return;
    }
    if (m.keyKind === "custom") {
      c.localGet(KL);
      c.call(m.keyFns!().hash);
      return;
    }
    const rest: never = m.keyKind;
    throw new Error(`emitHashKey: unhandled key kind ${rest as string}`);
  },

  /** Pushes an i32 SameValueZero comparison of locals A and B (both
   * `m.keyVal`-typed). f64: `f64Eq(a,b) | (isNaN(a) & isNaN(b))` — f64Eq
   * alone already treats -0 == +0 (IEEE), the OR-clause makes any two
   * NaNs equal regardless of payload. String: exact content equality
   * (strEq) — S005's collation order is a different predicate. Symbol
   * (INC-27 U1): ref.eq — every `sym.new`/`sym.newAnon`/`Symbol.for`-miss
   * call mints (or interns) its OWN struct, so pointer identity IS
   * SameValueZero for a symbol, exactly as `bin:===`'s own symbol arm
   * (emitter.ts) already treats it. A fourth MapKeyKind member with no
   * case here falls through to `never` and fails to compile. */
  emitKeyEq(c: Code, m: MapInfo, A: number, B: number): void {
    if (m.keyKind === "f64") {
      c.localGet(A);
      c.localGet(B);
      c.f64Eq();
      c.localGet(A);
      c.localGet(A);
      c.f64Ne();
      c.localGet(B);
      c.localGet(B);
      c.f64Ne();
      c.i32And();
      // Unit U (SEMANTICS.md S119): the f64 undefined is a NaN pattern but
      // a different key from NaN — two "NaNs" are one key only when both
      // or neither are undefined.
      c.localGet(A);
      c.i64ReinterpretF64();
      c.i64Const(UNDEF_F64_BITS);
      c.i64Eq();
      c.localGet(B);
      c.i64ReinterpretF64();
      c.i64Const(UNDEF_F64_BITS);
      c.i64Eq();
      c.i32Eq();
      c.i32And();
      c.i32Or();
      return;
    }
    if (m.keyKind === "str") {
      c.localGet(A);
      c.localGet(B);
      c.call(this.deps.strEq());
      return;
    }
    if (m.keyKind === "sym") {
      c.localGet(A);
      c.localGet(B);
      c.refEq();
      return;
    }
    if (m.keyKind === "ref") {
      c.localGet(A);
      c.localGet(B);
      c.refEq();
      return;
    }
    if (m.keyKind === "custom") {
      c.localGet(A);
      c.localGet(B);
      c.call(m.keyFns!().eq);
      return;
    }
    const rest: never = m.keyKind;
    throw new Error(`emitKeyEq: unhandled key kind ${rest as string}`);
  },

  /** Is this key kind a REF type that needs null-out-on-delete/clear
   * (GC hygiene: a dead slot must not hold a live reference forever)?
   * str and sym both answer yes (their `keyVal` is a nullable ref type);
   * f64 answers no. ONE shared predicate for what was previously
   * separate `keyKind === "str"` literals (deleteM, clear) — a
   * str-only check would silently miss sym at each site the same
   * way an un-widened `if (kind === "f64") {...} else {...}` misses a
   * third arm elsewhere in MapBuilder. A boolean-returning switch with NO
   * default: `k === "str" || k === "sym"` stays SILENT when a fourth
   * MapKeyKind member is added (measured — a plain `||`-chain never
   * fails to compile no matter how many members exist), while a switch
   * with every member given its own `return` and no default arm fails
   * to compile on a fourth (TS2366, "not all code paths return a
   * value") — the same exhaustiveness class emitHashKey/emitKeyEq's own
   * `const rest: never` chains enforce, in the shape that suits a
   * boolean answer rather than an emitted arm. */
  isRefKeyKind(k: MapKeyKind, m?: MapInfo): boolean {
    switch (k) {
      case "custom":
        return m!.keyVal.kind === "ref";
      case "str":
        return true;
      case "sym":
        return true;
      case "ref":
        return true;
      case "f64":
        return false;
    }
  },

  /** Which scratch the hash arm needs, for the three forks that declare
   * find/rebuildBuckets/set's own local-decl locals (TMP for f64, L/SI/
   * ACC otherwise) — the SAME no-default boolean-switch shape as
   * `isRefKeyKind` just above, so a fourth MapKeyKind member fails to
   * compile here too instead of silently taking the "else" (L/SI/ACC)
   * branch. TODAY every non-f64 kind (str, sym) answers false and gets
   * L/SI/ACC as unread placeholders (harmless: emitHashKey's own doc
   * states neither arm touches a local it doesn't need) — the clause
   * exists for whatever FOURTH kind arrives next, whose hash arm may
   * genuinely need an f64 scratch of its own and would otherwise
   * silently get the wrong trio. */
  hashNeedsF64Scratch(k: MapKeyKind): boolean {
    switch (k) {
      case "custom":
        return false;
      case "f64":
        return true;
      case "str":
        return false;
      case "sym":
        return false;
      case "ref":
        return false;
    }
  },
} satisfies ThisType<MapBuilder> & PartMethods;

declare module "../maps.js" {
  interface MapBuilder {
    emitHashKey: (typeof mapHashPart)["emitHashKey"];
    emitKeyEq: (typeof mapHashPart)["emitKeyEq"];
    isRefKeyKind: (typeof mapHashPart)["isRefKeyKind"];
    hashNeedsF64Scratch: (typeof mapHashPart)["hashNeedsF64Scratch"];
  }
}
