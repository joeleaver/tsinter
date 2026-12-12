/* A compiler for the small subset of C/C++ that V8's src/base/ieee754.cc is
 * written in (ieee754-src.ts holds that file verbatim), to WebAssembly function
 * bodies (SEMANTICS.md S100). It exists so the transcendental Math functions are
 * the upstream text itself, not a hand transcription of it: what this file must get
 * right is the C semantics of a few dozen constructs, each spelled out below, and
 * every one is exercised by the per-function bit-exact rows of
 * test/math-ieee754.test.ts against live Node.
 *
 * What it accepts, and what each construct means here (C11/C++17 on an LP64
 * target, which is what V8 is compiled as on Linux x86-64):
 *   - the preprocessor: line splicing, comments, #include (ignored), object- and
 *     function-like #define / #undef with rescanning, #if / #else / #endif over
 *     `defined(X)`, identifiers (an undefined one is 0), `!`, `&&`, `||`. The two
 *     V8 attribute macros the file uses are predefined empty (V8_INLINE,
 *     V8_WARN_UNUSED_RESULT); V8_USE_LIBM_TRIG_FUNCTIONS and V8_CC_MSVC are not
 *     defined, as in Node's build.
 *   - types: double; int / int32_t (i32, signed); uint32_t (i32, unsigned); long
 *     (i64, signed: only as the type of an unsuffixed hexadecimal literal);
 *     uint64_t (i64, unsigned); arrays and pointers of double / int32_t / int
 *     (a GC array reference, never pointer arithmetic). The usual arithmetic
 *     conversions, integer promotions and the signedness of / % >> < <= > >= follow
 *     C exactly over these types; integer arithmetic wraps (two's complement) where
 *     C leaves signed overflow undefined -- the file's own wraparound helpers say
 *     that is what it relies on.
 *   - double -> integer conversion truncates (i32.trunc_f64_s / _u); every such
 *     conversion in ieee754.cc is in range by the source's own guards, and an
 *     out-of-range one would TRAP here (loudly) rather than produce x86's
 *     0x80000000 silently.
 *   - floating-point arithmetic is IEEE-754 binary64, round to nearest, no
 *     contraction (WebAssembly has no fused multiply-add; V8's x86-64 build has
 *     none either). Nothing is folded at compile time except literal values and
 *     reads of `static const` scalars (exactly the stored value).
 *   - `static` / `static const` / `static volatile` scalars with literal
 *     initializers are compile-time constants, and such arrays are immutable module
 *     globals built by array.new_fixed (none is ever written; a write refuses);
 *     `volatile` only stops a C compiler folding, which this compiler never does.
 *     `*const_cast<volatile double*>(&a[i])` is a read of a[i].
 *   - std::numeric_limits<double>::signaling_NaN() is 0x7ff4000000000000 and
 *     quiet_NaN() 0x7ff8000000000000, the bits libstdc++ and libc++ give them on
 *     x86-64 (__builtin_nans / __builtin_nan) and the bits Node's Math.log(-1) /
 *     Math.log10(-1) measurably return; both are emitted as exact bit patterns
 *     (i64.const + f64.reinterpret_i64), never through a JavaScript NaN.
 *     infinity() is +Infinity.
 *   - statements: blocks with scoping, declarations, if/else, while, do/while,
 *     for (with comma expressions), switch (case/default, fall-through, break),
 *     break, return, and a `goto` to a label EARLIER in an enclosing block (the one
 *     use, __kernel_rem_pio2's `goto recompute`, becomes a wasm loop).
 *   - calls: the file's own functions (compiled on first use), fabs, sqrt and floor
 *     (the exact f64 instructions), scalbn (supplied as C by ieee754.ts), and the
 *     V8 helpers static_cast, base::bit_cast, NegateWithWraparound and
 *     SubWithWraparound.
 * Anything else throws a CSubsetError naming the construct and line, while the
 * module is being built -- an internal error, never a wrong answer. The input is
 * fixed text, so whether it throws does not depend on the program being compiled;
 * test/math-ieee754.test.ts compiles every function. */

import { Code } from "./code.js";
import { F64, I32, I64, type ModuleBuilder, type ValType } from "./module.js";
import { CSubsetError } from "./csubsetb/error.js";
import type { CT, CFunc, CConst, CUnit } from "./csubsetb/ast.js";
import type {
  Sym,
  Frame,
  CExt,
} from "./csubsetb/codegen-support.js";
import { installPart } from "../../partial-class/install-part.js";
import { fnGenScopePart } from "./csubsetb/scope.js";
import { fnGenStmtsPart } from "./csubsetb/stmts.js";
import { fnGenTypingPart } from "./csubsetb/typing.js";
import { fnGenExprsPart } from "./csubsetb/exprs.js";
import { fnGenOpsPart } from "./csubsetb/ops.js";
import { fnGenCallPart } from "./csubsetb/call.js";

/** Compiles a CUnit's functions into a ModuleBuilder on demand. */
export class CCompiler {
  private readonly idx = new Map<string, number>();
  private readonly tabGlobals = new Map<CConst, number>();
  readonly fa: number;
  readonly ia: number;
  private readonly pending: string[] = [];

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly unit: CUnit,
    private readonly prefix: string,
    readonly ext?: CExt,
  ) {
    this.fa = mb.arrayType(F64, true);
    this.ia = mb.arrayType(I32, true);
  }

  valType(t: CT): ValType {
    switch (t) {
      case "double":
        return F64;
      case "int":
      case "uint":
        return I32;
      case "i64":
      case "u64":
        return I64;
      case "fa":
        return { kind: "ref", nullable: true, typeIndex: this.fa };
      case "ia":
        return { kind: "ref", nullable: true, typeIndex: this.ia };
      case "el":
        return this.need().elem;
      case "ea":
        return { kind: "ref", nullable: true, typeIndex: this.need().arrayType };
      case "ctx":
        return this.need().ctx;
    }
  }

  need(): CExt {
    if (this.ext === undefined) throw new CSubsetError("elem_t / ctx_t outside an instantiated unit");
    return this.ext;
  }

  /** The wasm function index of C function `name`, declared on first use; its
   * body (and the bodies of everything it calls) is compiled before this returns. */
  fn(name: string): number {
    const got = this.idx.get(name);
    if (got !== undefined) return got;
    const idx = this.declare(name);
    while (this.pending.length > 0) this.compile(this.pending.shift()!);
    return idx;
  }

  private declare(name: string): number {
    const got = this.idx.get(name);
    if (got !== undefined) return got;
    const f = this.unit.funcs.get(name);
    if (f === undefined) throw new CSubsetError(`no C function ${name}`);
    const ty = this.mb.funcType(f.params.map((p) => this.valType(p.t)), [this.valType(f.ret)]);
    const idx = this.mb.declareFunc(ty, `${this.prefix}${name}`);
    this.idx.set(name, idx);
    this.pending.push(name);
    return idx;
  }

  /** A `static const` table as an immutable module global (array.new_fixed). */
  tableGlobal(c: CConst): number {
    const got = this.tabGlobals.get(c);
    if (got !== undefined) return got;
    const T = c.t === "double" ? this.fa : this.ia;
    const vals = c.vals!;
    const g = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: T }, false, (w) => {
      for (const v of vals) {
        if (c.t === "double") {
          w.u8(0x44);
          w.f64(v as number);
        } else {
          w.u8(0x41);
          w.sleb(Number(v) | 0);
        }
      }
      w.u8(0xfb);
      w.uleb(0x08);
      w.uleb(T);
      w.uleb(vals.length);
    });
    this.tabGlobals.set(c, g);
    return g;
  }

  private compile(name: string): void {
    const f = this.unit.funcs.get(name)!;
    const g = new FnGen(this, this.unit, f, (n) => this.declare(n));
    this.mb.setBody(this.idx.get(name)!, g.locals, g.code.bytes());
  }
}

export class FnGen {
  readonly code = new Code();
  readonly locals: ValType[] = [];
  readonly scopes: Map<string, Sym>[] = [];
  readonly frames: Frame[] = [];
  readonly nparams: number;

  constructor(
    readonly cc: CCompiler,
    readonly unit: CUnit,
    readonly f: CFunc,
    readonly callee: (name: string) => number,
  ) {
    this.nparams = f.params.length;
    const top = new Map<string, Sym>();
    f.params.forEach((p, i) => top.set(p.name, { kind: "local", idx: i, t: p.t }));
    this.scopes.push(top);
    this.block(f.body, false);
    // every path of a value-returning function returns; falling off its end is
    // undefined behaviour in C and a trap here
    this.code.unreachable(); // (the module writer appends the body's final end)
  }
}

/* FnGen's methods that live in part files (csubsetb/, partial-class/install-part.ts). */
installPart(FnGen, fnGenScopePart);
installPart(FnGen, fnGenStmtsPart);
installPart(FnGen, fnGenTypingPart);
installPart(FnGen, fnGenExprsPart);
installPart(FnGen, fnGenOpsPart);
installPart(FnGen, fnGenCallPart);
