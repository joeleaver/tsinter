/* Assembler part: the operators. The literal-operand float fold
 * (SEMANTICS.md S036), the binary operators, and ToBoolean.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { UNDEF_F64_BITS } from "../../undef.js";
import { foldFloatConst } from "../../../float-fold.js";
import { F64, I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { inInt32 } from "../../i32.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const opsBinaryPart = {
  /* ── operators ──────────────────────────────────────────────────────── */

  /** The literal-operand float fold (SEMANTICS.md S036) -- one rule for
   * every lane, float-fold.ts. */
  tryFoldFloatConst(e: IrExpr): number | undefined {
    return foldFloatConst(e);
  },

  emitBin(e: Extract<IrExpr, { kind: "bin" }>): void {
    const code = this.fn.code;
    // Conservative literal-operand constant folding (SEMANTICS.md S036).
    // Folding covers `**` too: a literal-literal exponentiation folds to
    // pow.ts's jsPowValue, the TypeScript transcription of the same helper
    // the non-literal case below calls at run time (SEMANTICS.md S079).
    if (e.op === "+" || e.op === "-" || e.op === "*" || e.op === "/" || e.op === "%" || e.op === "**") {
      const folded = this.tryFoldFloatConst(e);
      if (folded !== undefined) {
        // Non-NaN folds are value-identical to what wasm's own f64 ops
        // would compute (IEEE754 double arithmetic is exactly specified,
        // no fast-math relaxation in the base wasm spec), and a folded `**`
        // equals %w.jsPow's run-time value (jsPowValue uses only IEEE-754
        // binary64 + - * / and a correctly rounded Math.sqrt) — safe to fold
        // outright. A NaN result gets the CANONICAL bit pattern
        // explicitly (CANONICAL_NAN, not `folded`'s own bits) because
        // this fold runs inside the compiler's own host process, and
        // per S036 a genuinely-computed NaN there is not guaranteed
        // canonical either.
        code.f64Const(Number.isNaN(folded) ? CANONICAL_NAN : folded);
        return;
      }
    }
    if (
      (e.op === "<" || e.op === "<=" || e.op === ">" || e.op === ">=" || e.op === "===" || e.op === "!==") &&
      e.left.type.kind === "f64" && inInt32(this.rangeOf(e.left)) && inInt32(this.rangeOf(e.right))
    ) {
      // Perf unit P1: both sides proven int32 — compare as i32.
      this.walkI32Exact(e.left);
      this.walkI32Exact(e.right);
      if (e.op === "<") code.i32LtS();
      else if (e.op === "<=") code.i32LeS();
      else if (e.op === ">") code.i32GtS();
      else if (e.op === ">=") code.i32GeS();
      else if (e.op === "===") code.i32Eq();
      else code.i32Ne();
      return;
    }
    switch (e.op) {
      case "+":
      case "-":
      case "*":
      case "/":
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        if (e.op === "+") code.f64Add();
        else if (e.op === "-") code.f64Sub();
        else if (e.op === "*") code.f64Mul();
        else code.f64Div();
        return;
      case "%":
        // No f64 remainder instruction exists; the helper is a bit-exact
        // musl fmod port (JS % IS C fmod).
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        code.call(this.fmodHelper());
        return;
      case "**":
        // The general (at least one non-literal operand) case: %w.jsPow,
        // which cannot throw (SEMANTICS.md S079).
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        code.call(this.jsPowHelper());
        return;
      case "<":
      case "<=":
      case ">":
      case ">=":
        // IEEE compares are already JS-exact: NaN answers false everywhere.
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        if (e.op === "<") code.f64Lt();
        else if (e.op === "<=") code.f64Le();
        else if (e.op === ">") code.f64Gt();
        else code.f64Ge();
        return;
      case "===":
      case "!==": {
        const k = e.left.type.kind;
        if (k === "f64" && this.undefSlots && mayBeSlotUndef(e.left as WExpr) && mayBeSlotUndef(e.right as WExpr)) {
          // Unit U (SEMANTICS.md S119): the f64 undefined is a NaN, but
          // undefined === undefined — equal when f64.eq says so, or when
          // both hold exactly the undefined bits. (A literal side can
          // never be undefined, so `x === 5` keeps the bare f64.eq.)
          const a = this.acquireScratch(F64);
          const b = this.acquireScratch(F64);
          this.walkExpr(e.left);
          code.localSet(a);
          this.walkExpr(e.right);
          code.localTee(b);
          code.localGet(a);
          code.f64Eq();
          code.localGet(a);
          code.i64ReinterpretF64();
          code.localGet(b);
          code.i64ReinterpretF64();
          code.i64Eq();
          code.localGet(a);
          code.i64ReinterpretF64();
          code.i64Const(UNDEF_F64_BITS);
          code.i64Eq();
          code.i32And();
          code.i32Or();
          if (e.op === "!==") code.i32Eqz();
          this.releaseScratch(F64, b);
          this.releaseScratch(F64, a);
          return;
        }
        if (k === "f64") {
          this.walkExpr(e.left);
          this.walkExpr(e.right);
          if (e.op === "===") code.f64Eq();
          else code.f64Ne();
          return;
        }
        if (k === "bool") {
          this.walkExpr(e.left);
          this.walkExpr(e.right);
          if (e.op === "===") code.i32Eq();
          else code.i32Ne();
          return;
        }
        if (k === "func") {
          // Board #75's identity-transparency rule, EXTENDED by board #85:
          // a func-typed operand may be an adapter-wrapped listener()/
          // rawListeners() snapshot element (board #75 — see the "board
          // #75" section above for the full grounding, including WHY the
          // unwrap is the UNIVERSAL one, not a per-type lookup) OR a
          // pure-arity-drop widening's marker (board #85's arityWiden —
          // see finalizeListenerUnwrap's own header for the shared
          // marker family, the iterate-to-fixpoint loop that answers a
          // CHAINED widening's true original rather than an intermediate
          // marker, and the termination/nested-trampoline/cross-family
          // notes there). Unwrap BOTH operands through the ONE universal
          // function — every identity site in this backend calls the
          // same helper, a greppable invariant. This fix DOES make the
          // frontend's synthesized `%assert.deq.N` deep-equality helper
          // correct for both a direct `bin "==="` over two snapshot- or
          // widened-derived operands AND an array-of-functions comparison
          // where either side came from a listeners() snapshot or a pure
          // arity-drop (deepEqHelper's own `case "func"` lowers to
          // exactly this node, measured for these shapes) — it does NOT
          // cover funcCoerceAdapter's CONVERSION-BEARING or STRANDED
          // (trap-only) wrappers (real param/return value coercion, not
          // an invocation-arity fact — those still mint an ordinary
          // closure, never a marker); that residual is board #89, not
          // fixed here.
          if (this.mapType(e.left.type, e.loc) === null || this.mapType(e.right.type, e.loc) === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.left);
          code.call(this.universalUnwrapFn());
          this.walkExpr(e.right);
          code.call(this.universalUnwrapFn());
          code.refEq();
          if (e.op === "!==") code.i32Eqz();
          return;
        }
        if (
          k === "array" || k === "record" || k === "object" || k === "promise" ||
          k === "classval" || k === "map" || k === "set" || k === "bytes" || k === "symbol" ||
          // An ArrayBuffer is its storage array: identity is the array's.
          k === "arraybuffer" ||
          // INC-29 U1: a node:net Socket / Server is one GC struct per
          // handle; identity is the reference (`c.pause() === c`).
          k === "netSocket" || k === "netServer" ||
          // INC-29 U2: http's structs, the same.
          k === "httpReq" || k === "httpRes" || k === "httpClientReq" ||
          // INC-29 U3: a URL / URLSearchParams is one struct per object.
          k === "url" || k === "searchParams" ||
          // A RegExp is one struct per evaluation (board #301's fresh
          // literal copies, `new RegExp`'s own construction).
          k === "regex"
        ) {
          // Reference identity — JS object/function equality exactly.
          // Every one of these is a GC struct or array reference and
          // `ref.eq` compares references, which is what the C lane's `l ==
          // r` on the same operands does (one pointer compare for arrays,
          // closures, records, instances and promises alike). Records
          // included: recordLit allocates a fresh struct per evaluation,
          // so two structurally equal literals are correctly unequal, and
          // two refs of DIFFERENT shapes still compare (every struct ref
          // is an eqref) and correctly answer false. Zero-capture closures
          // intern, so `f === f` holds. Promises are ONE struct whatever
          // their inner type (promises.ts), so promise identity is the
          // same single comparison — and `p.then()` mints a fresh one, so
          // `p.then() === p` is false here exactly as in Node. Map/Set:
          // maps.ts's map struct is a plain GC ref like the others — `new
          // Map() === new Map()` is false (two fresh structs), and a
          // Set<T>/Map<T,number> pair that happen to share one MapInfo
          // (maps.ts's "ONE representation" collapse) are still each
          // their OWN struct instance at CONSTRUCTION time, so identity
          // stays honest even though their wasm TYPE is shared. Bytes:
          // typedarrays.ts's $bytes struct is a plain GC ref like the
          // others — a subarray() view is a FRESH struct (identity
          // distinct from its owner even though it shares storage), and
          // every elem kind shares the one struct type, so `Uint8Array ===
          // Uint32Array`-typed comparisons still validate (never reached
          // in practice — the checker types the operands apart — but the
          // representation is honestly one ref type either way).
          //
          // Symbol (INC-27 U1): `$sym` is a plain GC ref like the others
          // — every `sym.new`/`sym.newAnon` call mints a FRESH struct
          // (symbols.ts's monotone id counter is for maps.ts's third
          // Map/Set key kind to hash on, never for equality), so two
          // symbols with identical descriptions still compare unequal
          // exactly as `Symbol('a')
          // === Symbol('a')` does in Node. `bin:ref-eq` is lifted for
          // symbol ONLY — every other as-yet-unbuilt ref kind still
          // refuses by the fallback below, and any future row pinning
          // that refusal should assert the exact refusal name.
          //
          // The representation has to be REAL: an operand whose type the
          // tier cannot spell holds a placeholder i32, and `ref.eq` over
          // that is a validation error rather than a wrong answer. mapType
          // is the gate, and it names the missing representation.
          if (this.mapType(e.left.type, e.loc) === null || this.mapType(e.right.type, e.loc) === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.left);
          this.walkExpr(e.right);
          if (k === "bytes" && this.objectStreamsLive) code.call(this.bytesText.sameFn());
          else code.refEq();
          if (e.op === "!==") code.i32Eqz();
          return;
        }
        this.refuse("bin:ref-eq", e.loc);
        code.unreachable();
        return;
      }
      case "&":
      case "|":
      case "^":
      case "<<":
      case ">>":
      case ">>>": {
        // JS ToInt32/ToUint32 share one modular truncation (the helper);
        // only the result's signedness differs. Shift counts self-mask to
        // 5 bits in wasm, which IS the JS `& 31`. The interleaved
        // evaluate-left/coerce-left order is unobservable: operands are
        // statically f64 and ToInt32 on f64 has no effects.
        this.emitBitwiseI32(e);
        if (e.op === ">>>") code.f64ConvertI32U();
        else code.f64ConvertI32S();
        return;
      }
      default: {
        const rest: never = e.op;
        void rest;
      }
    }
  },

  /** Pushes the JS ToBoolean of the value in scratch local `s`. f64 is
   * false iff 0, -0, or NaN — (x != 0) & (x == x); string iff empty.
   * Unit U: the slot undefineds are falsy — the f64 one is a NaN (already
   * false), a null string is false, and a bool reads through `& 1` (its
   * undefined is 2). */
  emitTruthiness(k: "f64" | "string" | "bool", s: number): void {
    const code = this.fn.code;
    switch (k) {
      case "f64":
        code.localGet(s);
        code.f64Const(0);
        code.f64Ne();
        code.localGet(s);
        code.localGet(s);
        code.f64Eq();
        code.i32And();
        return;
      case "string":
        if (this.undefSlots) {
          code.localGet(s);
          code.refIsNull();
          code.ifResult(I32);
          code.i32Const(0);
          code.else_();
          code.localGet(s);
          code.arrayLen();
          code.i32Const(0);
          code.i32Ne();
          code.end();
          return;
        }
        code.localGet(s);
        code.arrayLen();
        code.i32Const(0);
        code.i32Ne();
        return;
      case "bool":
        code.localGet(s);
        if (this.undefSlots) {
          code.i32Const(1);
          code.i32And();
        }
        return;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    tryFoldFloatConst: (typeof opsBinaryPart)["tryFoldFloatConst"];
    emitBin: (typeof opsBinaryPart)["emitBin"];
    emitTruthiness: (typeof opsBinaryPart)["emitTruthiness"];
  }
}
