/* BigInt on the WasmGC lanes: the value's representation and every helper
 * the emitter calls for it. A module with no bigint pays nothing (the
 * emitter's lazy `big` accessor, the symbols.ts convention).
 *
 * THE VALUE is one immutable struct `$big { v: i64, mag: (ref null $ia) }`:
 *   - mag null: the value IS v (the i64 fast path, every value in
 *     [-2^63, 2^63));
 *   - mag set: the value is bigint-src.ts's sign-magnitude int array (sign
 *     in mag[0], 32-bit limbs after it), and v is 0.
 * The form is CANONICAL: a value that fits in an i64 is always the fast
 * form, so two values are equal exactly when both are small with equal v
 * or both are heap with equal arrays. That is what lets `===`, Map/Set keys
 * (SameValueZero) and hashing compare by value without normalizing first.
 * Values are never mutated after struct.new, so sharing one (a literal's
 * global, an operand handed back unchanged) is unobservable, as in JS.
 *
 * THE ARITHMETIC: add, sub, mul, the bitwise operators, negation, shifts,
 * comparison and equality run inline on the fast form when the result is
 * known to fit (overflow-checked); everything else converts the operands to
 * the array form and calls the C (bigint-src.ts, compiled by csubset.ts),
 * then canonicalizes the result. Both paths are exact; the fast path only
 * saves allocation.
 *
 * THROWS follow the tier's pending-cell convention: a helper that throws
 * sets the exception cell (deps.throwError) and returns a null/zero
 * placeholder, and the emitter's call site runs its pending check. The
 * messages are V8's, byte for byte (measured against Node v24.18.1). The
 * size limit is V8's 2^30 bits ("Maximum BigInt size exceeded"), checked
 * exactly for shifts and products; `**` estimates within two bits
 * (bn_pow_limited), which no program observes short of a result of about
 * 128 MB (SEMANTICS.md S137). */
import { Code } from "./code.js";
import { BIGINT_C } from "./bigint-src.js";
import { CCompiler } from "./csubset.js";
import { parseC } from "./csubsetb/parse.js";
import { I64, type ModuleBuilder, type ValType } from "./module.js";
import type { BigDeps } from "./bigintb/deps.js";
import { V, MAG } from "./bigintb/layout.js";
import { installPart } from "../../partial-class/install-part.js";
import { bigFormsPart } from "./bigintb/forms.js";
import { bigArithPart } from "./bigintb/arith.js";
import { bigBitwisePart } from "./bigintb/bitwise.js";
import { bigComparePart } from "./bigintb/compare.js";
import { bigStringsPart } from "./bigintb/strings.js";
import { bigFixedWidthPart } from "./bigintb/fixed-width.js";

let unitCache: ReturnType<typeof parseC> | null = null;
function unit(): ReturnType<typeof parseC> {
  unitCache ??= parseC(BIGINT_C, {});
  return unitCache;
}

export class BigBuilder {
  readonly cc: CCompiler;
  readonly bigType: number;
  readonly fns = new Map<string, number>();
  readonly lits = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: BigDeps,
  ) {
    this.cc = new CCompiler(mb, unit(), "%w.big.c.");
    // A keyed (open) struct, so no other struct of the same layout can ever
    // share its runtime type.
    this.bigType = mb.openStructType("%big", [
      { storage: I64, mutable: false },
      { storage: this.iaRef(), mutable: false },
    ]);
  }

  bigRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bigType };
  }

  iaRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.cc.ia };
  }

  c(name: string): number {
    return this.cc.fn(name);
  }

  /** Declare-once helper: the index is registered before the body is built,
   * so a body may call itself (or a helper that calls back). */
  def(name: string, params: ValType[], results: ValType[], locals: ValType[], build: (c: Code) => void): number {
    const got = this.fns.get(name);
    if (got !== undefined) return got;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.big.${name}`);
    this.fns.set(name, idx);
    const c = new Code();
    build(c);
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  }

  /** [i64] -> a fast-form value. */
  small(c: Code): void {
    c.refNull(this.cc.ia);
    c.structNew(this.bigType);
  }

  v(c: Code): void {
    c.structGet(this.bigType, V);
  }

  isSmall(c: Code, local: number): void {
    c.localGet(local);
    c.structGet(this.bigType, MAG);
    c.refIsNull();
  }

  bothSmall(c: Code, a: number, b: number): void {
    this.isSmall(c, a);
    this.isSmall(c, b);
    c.i32And();
  }

  throwType(c: Code, msg: string): void {
    this.deps.throwError(c, "%TypeError", "TypeError", (c2) => this.deps.lit(c2, msg));
  }

  throwRange(c: Code, msg: string): void {
    this.deps.throwError(c, "%RangeError", "RangeError", (c2) => this.deps.lit(c2, msg));
  }
}

/* BigBuilder's methods that live in part files (bigintb/, partial-class/install-part.ts). */
installPart(BigBuilder, bigFormsPart);
installPart(BigBuilder, bigArithPart);
installPart(BigBuilder, bigBitwisePart);
installPart(BigBuilder, bigComparePart);
installPart(BigBuilder, bigStringsPart);
installPart(BigBuilder, bigFixedWidthPart);
