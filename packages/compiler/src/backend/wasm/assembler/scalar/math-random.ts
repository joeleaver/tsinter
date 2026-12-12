/* Assembler part: Math.random. V8's xorshift128+ with MurmurHash3
 * seeding (SEMANTICS.md S068), and library mode's host-stream draw
 * (S141).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32, I64 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const mathRandomPart = {
  /** MurmurHash3's 64-bit finalizer, byte-exact (random-number-generator.
   * cc:228-234, vendored+hashed at impl-p1/vendor/random-number-generator.
   * cc sha256 71d1cac5bd0c040b0e5f88d0917e3f72a9efb63dbebd2f69bd575e3de07
   * 0109c): h^=h>>33; h*=0xFF51AFD7ED558CCD; h^=h>>33;
   * h*=0xC4CEB9FE1A85EC53; h^=h>>33. NOT the generator CLASS's own
   * SetSeed (random-number-generator.cc:218-223), which is a different
   * function that also calls this finalizer but on a different argument
   * (~state0_ rather than ~seed) — see randomHelper's seeding, and CP1's
   * negative control 4. Built once per module; called twice (the two
   * seeding calls) the first time a module draws. */
  murmur3Helper(): number {
    if (this.murmur3FuncIdx !== null) return this.murmur3FuncIdx;
    const idx = this.mb.declareFunc(this.mb.funcType([I64], [I64]), "%w.math.murmur3");
    this.murmur3FuncIdx = idx;
    const c = new Code();
    const H = 0;
    const xorShift33 = (): void => {
      c.localGet(H);
      c.localGet(H);
      c.i64Const(33n);
      c.i64ShrU();
      c.i64Xor();
      c.localSet(H);
    };
    const mulConst = (v: bigint): void => {
      c.localGet(H);
      c.i64Const(BigInt.asIntN(64, v));
      c.i64Mul();
      c.localSet(H);
    };
    xorShift33();
    mulConst(0xff51afd7ed558ccdn);
    xorShift33();
    mulConst(0xc4ceb9fe1a85ec53n);
    xorShift33();
    c.localGet(H);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%w.math.random` in library mode (SEMANTICS.md S141): one draw of the
   * host's stream per call, mapped exactly as Playweft's QuickJS guest maps
   * it: (x >>> 11) * 2^-53, x unsigned. */
  libRandomBody(idx: number): void {
    const c = new Code();
    c.call(this.libRandomFunc!);
    c.i64Const(11n);
    c.i64ShrU();
    c.f64ConvertI64U();
    c.f64Const(1 / 2 ** 53);
    c.f64Mul();
    this.mb.setBody(idx, [], c.bytes());
  },

  /** `Math.random()`'s wasm-tier body (design-number-v6.txt §2.3/§9.1 =
   * SEMANTICS.md S068): V8's xorshift128+, transcribed from
   * src/numbers/math-random.cc + src/base/utils/random-number-generator.
   * {h,cc} at Node v24.18.1's V8 13.6.233.17 (vendored+hashed under
   * impl-p1/vendor/). Lazily seeds from `this.seedFunc` on the FIRST
   * draw only (the ABI's "at most once" contract — CP1 ack R5's counting-
   * host control is what proves this, not a citation), MurmurHash3(seed)
   * / MurmurHash3(~seed) — math-random.cc's OWN seeding, not the
   * generator class's SetSeed (murmur3Helper's own doc) — into two i64
   * globals, then refills a 64-entry f64 cache FORWARD (index 0..63) and
   * consumes it in REVERSE (index set to 64, decremented per draw),
   * mirroring math.tq's MathRandom builtin exactly. The cache's nullness
   * doubles as the "not yet seeded" sentinel, so no separate flag global
   * is needed: allocated once, on the same branch that seeds. */
  randomHelper(): number {
    if (this.randomHelperFuncIdx !== null) return this.randomHelperFuncIdx;
    if (this.lib !== null) {
      if (this.libRandomFunc === null) throw new Error("emitter bug: Math.random in a library module with no role:random import");
      const idx = this.mb.declareFunc(this.mb.funcType([], [F64]), "%w.math.random");
      this.randomHelperFuncIdx = idx;
      this.libRandomBody(idx);
      return idx;
    }
    const seedFuncIdx = this.seedFunc;
    if (seedFuncIdx === null) {
      throw new Error(
        "emitter bug: Math.random was emitted but tsinter.seed was never imported (mathRandomReachable's prescan and the walk disagreed)",
      );
    }
    const idx = this.mb.declareFunc(this.mb.funcType([], [F64]), "%w.math.random");
    this.randomHelperFuncIdx = idx;

    const cacheType = this.mb.arrayType(F64, true);
    this.randCacheType = cacheType;
    const s0 = this.mb.addGlobal(I64, true, (w) => {
      w.u8(0x42); // i64.const
      w.sleb64(0n);
    });
    const s1 = this.mb.addGlobal(I64, true, (w) => {
      w.u8(0x42);
      w.sleb64(0n);
    });
    const idxG = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const
      w.sleb(0);
    });
    const cacheG = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: cacheType }, true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(cacheType);
    });
    this.randS0Global = s0;
    this.randS1Global = s1;
    this.randIndexGlobal = idxG;
    this.randCacheGlobal = cacheG;
    const murmur3 = this.murmur3Helper();

    const c = new Code();
    const SEED = 0,
      A = 1,
      B = 2,
      MIXED = 3,
      I = 4;

    c.globalGet(idxG);
    c.i32Eqz();
    c.ifVoid();
    c.globalGet(cacheG);
    c.refIsNull();
    c.ifVoid();
    // s0 = MurmurHash3(seed); s1 = MurmurHash3(~seed) — math-random.cc's
    // OWN seeding (NOT SetSeed's ~state0_).
    c.call(seedFuncIdx);
    c.localSet(SEED);
    c.localGet(SEED);
    c.call(murmur3);
    c.globalSet(s0);
    c.localGet(SEED);
    c.i64Const(-1n); // ~seed via XOR with all-ones
    c.i64Xor();
    c.call(murmur3);
    c.globalSet(s1);
    c.i32Const(64);
    c.arrayNewDefault(cacheType);
    c.globalSet(cacheG);
    c.end();
    // Refill: for (i = 0; i < 64; i++) { XorShift128(&s0,&s1); cache[i] =
    // ToDouble(s0) }. Runs on EVERY refill (not only the first-ever one):
    // once the 64-slot block is exhausted, the SAME (already-seeded) s0/
    // s1 state keeps advancing forward, exactly as V8's RefillCache does
    // on a second, third, ... call.
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.i32Const(64);
    c.i32GeS();
    c.brIf(1);
    // XorShift128: a=s0, b=s1; s0'=b; mixed=a; mixed^=mixed<<23;
    // mixed^=mixed>>17(u); mixed^=b; mixed^=b>>26(u); s1'=mixed.
    // (random-number-generator.h:121-130 — the source's own local names
    // are misleadingly swapped; renamed here to avoid propagating that.)
    c.globalGet(s0);
    c.localSet(A);
    c.globalGet(s1);
    c.localSet(B);
    c.localGet(B);
    c.globalSet(s0);
    c.localGet(A);
    c.localSet(MIXED);
    c.localGet(MIXED);
    c.localGet(MIXED);
    c.i64Const(23n);
    c.i64Shl();
    c.i64Xor();
    c.localSet(MIXED);
    c.localGet(MIXED);
    c.localGet(MIXED);
    c.i64Const(17n);
    c.i64ShrU();
    c.i64Xor();
    c.localSet(MIXED);
    c.localGet(MIXED);
    c.localGet(B);
    c.i64Xor();
    c.localSet(MIXED);
    c.localGet(MIXED);
    c.localGet(B);
    c.i64Const(26n);
    c.i64ShrU();
    c.i64Xor();
    c.localSet(MIXED);
    c.localGet(MIXED);
    c.globalSet(s1);
    // cache[i] = ToDouble(s0) = (f64)(s0 >>u 11) * 2^-53 — the POST-step
    // s0 (the prime V8's own header comment marks "load-bearing").
    c.globalGet(cacheG);
    c.localGet(I);
    c.globalGet(s0);
    c.i64Const(11n);
    c.i64ShrU();
    c.f64ConvertI64U();
    c.f64Const(Math.pow(2, -53));
    c.f64Mul();
    c.arraySet(cacheType);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end(); // loop
    c.end(); // block
    c.i32Const(64);
    c.globalSet(idxG);
    c.end(); // outer if (index==0)

    c.globalGet(idxG);
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(idxG);
    c.globalGet(cacheG);
    c.globalGet(idxG);
    c.arrayGet(cacheType);

    this.mb.setBody(idx, [I64, I64, I64, I64, I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    murmur3Helper: (typeof mathRandomPart)["murmur3Helper"];
    libRandomBody: (typeof mathRandomPart)["libRandomBody"];
    randomHelper: (typeof mathRandomPart)["randomHelper"];
  }
}
