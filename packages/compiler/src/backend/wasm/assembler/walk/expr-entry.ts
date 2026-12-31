/* Assembler part: the expression walk's entries (a condition, an
 * expression, a value) and its shared helpers: the reserved-key guard,
 * JSON's re-indenter, keyed reads that keep their receiver, a keyed
 * operation's key, and the isFinite check.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { keyedReadRecv } from "../../../../ir/nodes.js";
import { EARLY_KEY_KINDS } from "../../dynb/base.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { icCacheableKey } from "../../ic-read.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import type { WExpr } from "../../smb/wir.js";
import { FLAT_STRING_EXPRS } from "../consts/surfaces.js";
import { mayBeSlotUndef, canonicalBool } from "../ir-facts.js";
import { VIEW_PRODUCER_METHODS } from "../string-prescan.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const walkExprEntryPart = {
  /** After the key `k` was walked (top of stack): the reserved-prefix
   * check, unless the key is a literal or a symbol's own key. */
  guardDynKeyTop(this: Assembler, k: WExpr, code: Code = this.fn.code): void {
    if (!this.reservedKeysLive || k.kind === "strLit") return;
    if (k.kind === "libCall" && k.fn === "sym.keyStr") return;
    code.call(this.dyn.keyGuard());
  },

  /** A bool consumed as a CONDITION (if/while/for/ternary tests, `!`).
   * Unit U (SEMANTICS.md S119): a bool read from storage may be the bool
   * undefined (2), which is falsy — the condition reads it through `& 1`.
   * Producers that only ever answer 0/1 skip the mask. */
  walkCond(e: WExpr): void {
    this.walkExpr(e);
    if (this.undefSlots && e.type.kind === "bool" && !canonicalBool(e)) {
      this.fn.code.i32Const(1);
      this.fn.code.i32And();
    }
  },

  /** Emits the expression's value onto the wasm stack. On refusal (survey
   * path) the value is one `unreachable` and the operands stay unwalked.
   * A string-typed expression always leaves a FLAT `(ref null $chars)`
   * (emitFlat) whatever storage it was read from — the strings unit S1
   * boundary; a string binding reads through its flat shadow, and
   * producers that build a flat array themselves skip the (free, but
   * sized) cast. walkValue is the non-flattening twin for pure moves. */
  walkExpr(e: WExpr): void {
    if (e.kind === "varRef" && e.type.kind === "string" && this.readFlatShadow(e.localId, e.loc)) return;
    if (this.nodesLive && e.type.kind === "string" && e.kind === "ternary") {
      // Read flat: each arm flat (walkExprValue's value twin keeps nodes).
      this.walkCond(e.cond);
      this.openIfResult(this.strRef);
      this.walkExpr(e.then);
      this.fn.code.else_();
      this.walkExpr(e.else_);
      this.close();
      return;
    }
    if (this.nodesLive && e.type.kind === "string" && e.kind === "seqExpr") {
      this.walkBody(e.stmts);
      this.walkExpr(e.result);
      return;
    }
    if (e.kind === "strConcat") {
      // Read flat on the spot: one flat copy, never a node to flatten.
      if (e.undefNaN !== undefined) {
        this.emitConcatOperandsNaNFenced(e, true);
      } else {
        this.walkExpr(e.left);
        if (this.undefSlots && mayBeSlotUndef(e.left as WExpr)) this.emitStrUndefAsText(this.fn.code, true);
        this.walkExpr(e.right);
        if (this.undefSlots && mayBeSlotUndef(e.right as WExpr)) this.emitStrUndefAsText(this.fn.code, true);
      }
      this.fn.code.call(this.ropes.flatCat());
      this.emitPendingCheck(); // past the length limit: RangeError
      return;
    }
    if (this.strViewsLive && e.kind === "strIntrinsic" && VIEW_PRODUCER_METHODS.has(e.method)) {
      // Read flat on the spot (strings unit S3): the span copied out of
      // the receiver's window — never a view to materialise.
      this.emitMarkedRecvCheck(e);
      this.emitSliceOp(e, false);
      return;
    }
    this.walkExprValue(e);
    if (e.type.kind === "string" && !FLAT_STRING_EXPRS.has(e.kind)) this.emitFlat();
  },

  /** Walk an expression whose result only MOVES into string-value
   * storage (a local, global, box, parameter, result, record field,
   * array element or union payload — all typed `strVal`): no flatten,
   * since nothing reads its code units here. Every destination it feeds
   * must be value-typed, or validation fails. */
  walkValue(e: WExpr): void {
    this.walkExprValue(e);
  },

  /** The pretty-print wrap both stringify roots share: `space` arrived
   * here as the frontend's compile-time resolution of it, and the
   * re-indenter rewrites the compact text with Node's gap algorithm. A
   * root that produced a bare scalar — or the dyn root's dropped-value
   * text "undefined" — passes through unchanged, since the state machine
   * only reacts to structural characters. */
  emitJsonIndent(e: Extract<WExpr, { kind: "jsonStringify" }>): void {
    const indent = (e as { indent?: string }).indent;
    if (indent === undefined || indent === "") return;
    this.pushStrLit(indent);
    this.fn.code.call(this.json.indent());
  },

  /** GH #133: an element call's callee — the keyed read (`keyedReadRecv`'s
   * shapes, each exactly as its node emits) leaving the member on
   * the stack and its receiver, evaluated once, in local `recv` for the
   * call's `this`. */
  emitKeyedReadKeepRecv(read: WExpr, recv: number): void {
    const code = this.fn.code;
    if (read.kind === "jsOp" && read.op === "getIdx") {
      const key = read.args[1]!;
      if (key.kind === "jsMarshal" && key.value.type.kind === "f64") {
        this.loopNum.emitNumIndex(read.args[0]!, key.value, null, recv);
        return;
      }
      this.walkExpr(read.args[0]!);
      code.localTee(recv);
      this.emitRecvKey(key, "read");
      code.i32Const(0);
      code.call(this.dyn.keyGet());
      this.emitPendingCheck();
      return;
    }
    if (read.kind === "dynKeyGet" && read.optional !== true) {
      this.walkExpr(read.value);
      code.localTee(recv);
      if (read.key.kind === "strLit" && read.key.value === "constructor") {
        code.call(this.ctorGetHelper(this.ctorKeepsUndefined(read.loc), false, read.loc, true));
        this.emitPendingCheck();
        return;
      }
      if (read.key.kind === "strLit" && icCacheableKey(read.key.value)) {
        // U8e: a method's member read takes the read cache, as the same
        // read outside a call does (dynKeyGet's own arm).
        this.emitIcGet(code, read.key.value, false, this.scratchLocals());
        this.emitPendingCheck();
        return;
      }
      this.emitRecvKey(read.key, "call");
      code.i32Const(0);
      code.call(this.dyn.keyGet());
      this.emitPendingCheck();
      return;
    }
    if (read.kind === "call" && keyedReadRecv(read) !== null) {
      // The one-world TypeScript read, `%idx.inherited.<n>(o, k)` (S015's
      // U1a fence): the "call" node's own emission, keeping `o`.
      const callee = this.funcByName.get(read.callee);
      const index = this.funcIndexByName.get(read.callee);
      if (callee === undefined || index === undefined) throw new Error(`call to unknown function "${read.callee}"`);
      code.refNull(this.fnClosPair(callee).clos);
      this.walkValue(read.args[0]!);
      code.localTee(recv);
      this.walkValue(read.args[1]!);
      code.call(index);
      if (this.mayThrow.has(read.callee)) this.emitPendingCheck();
      return;
    }
    throw new Error(`emitter bug: recvThis over a ${read.kind} callee`);
  },

  /** A keyed operation's operands after its receiver, which is on the stack:
   * the key as the string keyGet/keySet want (canonIdx runs INSIDE them for
   * the ARR/BYTES arms), then `rhs`. Who converts the key is said by the
   * node: a jsval key (jsOp getIdx/setIdx) and a `lateKey` conversion are
   * the operation's to convert, in the two steps of dynb/base.ts (earlyKey
   * where the key stands, recvKey after `rhs` and the receiver's test). Any
   * other key is an operand like the rest and runs where it stands. */
  emitRecvKey(key: WExpr, op: "read" | "call" | "set" | "own", rhs?: WExpr): void {
    const code = this.fn.code;
    const late = key.kind === "toString" && key.lateKey === true;
    if (!late && key.type.kind !== "jsval") {
      this.walkExpr(key);
      if (op !== "call") this.guardDynKeyTop(key);
      if (rhs !== undefined) this.walkExpr(rhs);
      return;
    }
    const conv = late ? "toStrUser" : "toPropertyKey";
    const dynT = this.dyn.dynT();
    const dynRef = this.dyn.dynRef();
    const [recv, k, v] = [this.acquireScratch(dynRef), this.acquireScratch(dynRef), this.acquireScratch(dynRef)];
    code.localTee(recv);
    this.walkExpr(late ? (key.operand as WExpr) : key);
    code.localSet(k);
    if (rhs !== undefined) {
      code.localGet(k);
      code.structGet(dynT, DYN_KIND);
      code.i32Const(EARLY_KEY_KINDS);
      code.i32GeU();
      this.openIf();
      code.localGet(k);
      code.call(this.dyn.earlyKey(conv));
      code.localSet(k);
      this.emitPendingCheck();
      this.close();
      this.walkExpr(rhs);
      code.localSet(v);
    }
    if (!late) {
      // A string is its own key: the hot path, nothing to check or convert.
      code.localGet(k);
      code.structGet(dynT, DYN_KIND);
      code.i32Const(DK.STR);
      code.i32Eq();
      this.openIfResult(this.strRef);
      code.localGet(k);
      code.structGet(dynT, DYN_REF);
      emitFlatCast(code, this.strType);
      code.else_();
    }
    code.localGet(recv);
    code.localGet(k);
    code.call(this.dyn.recvKey(op === "call" ? "read" : op, conv));
    if (!late) this.close();
    this.emitPendingCheck();
    if (late && op !== "call") this.guardDynKeyTop(key);
    if (rhs !== undefined) code.localGet(v);
    for (const l of [v, k, recv]) this.releaseScratch(dynRef, l);
  },

  /** `isFinite(x)` with `x` already snapshotted into the scratch local
   * `xLocal`: not NaN (x==x) and not ±Infinity (abs(x)!=Infinity). Shared
   * by number.isFinite/isInteger/isSafeInteger (INC-25 P1) so the three
   * predicates' common half is written once. Leaves one i32 on the stack;
   * does not touch xLocal. */
  emitIsFiniteCheck(code: Code, xLocal: number): void {
    code.localGet(xLocal);
    code.localGet(xLocal);
    code.f64Eq(); // false iff NaN
    code.localGet(xLocal);
    code.f64Abs();
    code.f64Const(Infinity);
    code.f64Ne();
    code.i32And();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    guardDynKeyTop: (typeof walkExprEntryPart)["guardDynKeyTop"];
    walkCond: (typeof walkExprEntryPart)["walkCond"];
    walkExpr: (typeof walkExprEntryPart)["walkExpr"];
    walkValue: (typeof walkExprEntryPart)["walkValue"];
    emitJsonIndent: (typeof walkExprEntryPart)["emitJsonIndent"];
    emitKeyedReadKeepRecv: (typeof walkExprEntryPart)["emitKeyedReadKeepRecv"];
    emitRecvKey: (typeof walkExprEntryPart)["emitRecvKey"];
    emitIsFiniteCheck: (typeof walkExprEntryPart)["emitIsFiniteCheck"];
  }
}
