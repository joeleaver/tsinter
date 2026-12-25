/* Does a function build its result anew on every call, so that the caller
 * holds the only reference to it? For the adapters that copy a result
 * (adapter-copy-judge.ts; SEMANTICS.md S125 (Q)): the copy then takes the
 * place of an object nothing else can see. */
import type { IrExpr, IrFunction, IrStmt, IrType } from "../../ir/nodes.js";
import { closureOf, eachOperand } from "./copy-uses.js";
import type { Lowerer } from "./lowerer.js";
import { PASS_THROUGH, tkey } from "./width-copy-tables.js";

/** Array helpers that answer a new array. */
const NEW_ARRAY = /^%arr\.(map|filter|flatMap|filterNarrow|concat)\./;
const RETAG = /^%union\.retag\.\d+$/;

export class FreshResults {
  private readonly inside = new Map<string, ReadonlySet<string>>();

  constructor(private readonly L: Lowerer, private readonly byName: ReadonlyMap<string, IrFunction>) {}

  /** Is every value of a `copied` type (by key) that `fn` returns, itself or
   * inside another, one it built in the return? */
  builds(fn: string, copied: ReadonlySet<string>): boolean {
    return this.returnsNew(fn, copied, new Set());
  }

  private returnsNew(fn: string, copied: ReadonlySet<string>, open: Set<string>): boolean {
    if (open.has(fn)) return true; // (its other returns answer for it)
    open.add(fn);
    const f = this.byName.get(fn);
    if (f === undefined || f.async === true || f.generator !== undefined) return false;
    let all = true;
    eachOperand(f.body, () => {}, (n) => {
      const value = n["kind"] === "return" ? (n["value"] as IrExpr | null) : null;
      if (value !== null && !this.isNew(value, copied, open)) all = false;
    });
    return all;
  }

  private holds(t: IrType, copied: ReadonlySet<string>): boolean {
    const key = tkey(t);
    let types = this.inside.get(key);
    if (types === undefined) this.inside.set(key, (types = closureOf(this.L, [t])));
    for (const k of copied) if (types.has(k)) return true;
    return false;
  }

  private isNew(e: IrExpr, copied: ReadonlySet<string>, open: Set<string>): boolean {
    if (!this.holds(e.type, copied)) return true;
    const isNew = (x: IrExpr): boolean => this.isNew(x, copied, open);
    switch (e.kind) {
      case "slotUndef":
        return true;
      case "recordLit":
        // (One the lowering made may stand for an object JavaScript has.)
        return this.L.writtenRecords.has(e) && e.fields.every((f) => isNew(f.value));
      case "arrayLit":
        return e.elems.every((x, i) => (e.spreads?.includes(i) === true ? !this.elemsHold(x.type, copied) : isNew(x)));
      case "unionWrap":
      case "unionNarrow":
        return isNew(e.value);
      case "ternary":
        return isNew(e.then) && isNew(e.else_);
      case "nullish":
      case "logical":
      case "orDefault":
        return isNew(e.left) && isNew(e.right);
      case "seqExpr":
        return isNew(e.result) || this.heldLiteral(e.stmts, e.result, isNew);
      case "arrIntrinsic":
        return e.method === "slice" && !this.elemsHold(e.type, copied);
      case "call":
        if (NEW_ARRAY.test(e.callee)) return !this.elemsHold(e.type, copied);
        if (PASS_THROUGH.test(e.callee) || RETAG.test(e.callee)) return isNew(e.args[0]!);
        return !e.callee.startsWith("%") && this.returnsNew(e.callee, copied, open);
      default:
        return false;
    }
  }

  private elemsHold(t: IrType, copied: ReadonlySet<string>): boolean {
    return t.kind !== "array" || this.holds(t.elem, copied) || copied.has(tkey(t.elem));
  }

  /** A literal held in a local only while its key order is written down
   * (record-order/literals.ts). */
  private heldLiteral(stmts: readonly IrStmt[], result: IrExpr, isNew: (e: IrExpr) => boolean): boolean {
    if (result.kind !== "varRef") return false;
    const id = result.localId;
    let init: IrExpr | null = null;
    let alone = true;
    eachOperand(stmts, (at, up, key) => {
      if (at.kind === "varRef" && at.localId === id && !(up?.["kind"] === "recordOrderSet" && key === "obj")) alone = false;
      if (at.kind === "closure" && at.captures.includes(id)) alone = false;
    }, (n) => {
      if ((n["kind"] !== "varDecl" && n["kind"] !== "assign" && n["kind"] !== "assignExpr") || n["localId"] !== id) return;
      const value = (n["kind"] === "varDecl" ? n["init"] : n["value"]) as IrExpr | null;
      if (value === null) return;
      if (init !== null) alone = false;
      init = value;
    });
    return alone && init !== null && isNew(init);
  }
}
