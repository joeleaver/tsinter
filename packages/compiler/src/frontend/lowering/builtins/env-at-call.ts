/* The `env` option of execSync and execFileSync in a program with a getter,
 * where every option is evaluated at its own place (exec-sync.ts). Node
 * takes the env OBJECT there and reads its contents only when it starts the
 * child, so what a later option writes to the object is in the child's
 * environment (GH #987). A literal or a spread is an object of its own:
 * what it copied is fixed where it stands. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, isUnitType, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { droppableStatic } from "../exprs/operands.js";
import { readableLater } from "../exprs/operand-hold.js";
import { isCopyHelper } from "../width-copy-tables.js";

/** Takes the object of `pairs` (recordToEnvPairs's call, whose place is
 * before `pre[at]`) at that place, and answers the pairs to build at the
 * call. `when`: the object is evaluated only where `cond`, already held,
 * is `is`. */
export function envAtCall(L: Lowerer, pairs: IrExpr, pre: IrStmt[], at: number, loc: SrcLoc, when?: { cond: IrExpr; is: boolean }): IrExpr {
  const later = pre.slice(at);
  if (later.length === 0) return pairs;
  if (pairs.kind !== "call") throw new Error("lowerer bug: env pairs that are no helper call");
  const inert = later.every((s) => s.kind === "varDecl" && s.init !== null && droppableStatic(s.init));
  const stmts: IrStmt[] = [];
  const record = new EnvObject(L, inert, loc).atCall(pairs.args[0]!, stmts);
  if (stmts.length > 0) {
    pre.splice(at, 0, ...(when === undefined ? stmts : [{ kind: "if" as const, cond: when.cond, then: when.is ? stmts : [], else_: when.is ? null : stmts, loc }]));
  }
  return { ...pairs, args: [record] };
}

class EnvObject {
  constructor(private readonly L: Lowerer, private readonly inert: boolean, private readonly loc: SrcLoc) {}

  /** What to read at the call for `e`, evaluated by `stmts` at its place. */
  atCall(e: IrExpr, stmts: IrStmt[]): IrExpr {
    if (!this.readsContents(e)) return this.held(e, stmts);
    const { loc } = this;
    switch (e.kind) {
      case "ternary": {
        const cond = this.held(e.cond, stmts);
        const then: IrStmt[] = [];
        const else_: IrStmt[] = [];
        const out = { ...e, cond, then: this.atCall(e.then, then), else_: this.atCall(e.else_, else_) };
        if (then.length + else_.length > 0) stmts.push({ kind: "if", cond, then, else_: else_.length > 0 ? else_ : null, loc });
        return out;
      }
      case "nullish":
      case "orDefault":
      case "logical": {
        const left = this.atCall(e.left, stmts);
        const right: IrStmt[] = [];
        const out = { ...e, left, right: this.atCall(e.right, right) };
        if (right.length > 0) stmts.push({ kind: "if", cond: this.takesRight(e, left), then: right, else_: null, loc });
        return out;
      }
      case "seqExpr":
        stmts.push(...e.stmts);
        return this.atCall(e.result, stmts);
      case "call":
        // (process.env takes no argument, a copy or a narrowing one)
        return { ...e, args: e.args.map((a) => this.atCall(a, stmts)) };
      case "unionNarrow":
      case "unionWrap":
      case "dynCheck":
      case "jsExit":
        return { ...e, value: this.atCall(e.value, stmts) };
      default:
        throw new Error(`lowerer bug: env object '${e.kind}' read at the call`);
    }
  }

  /** Does evaluating `e` read the contents of the object it answers?
   * `process.env` is lowered as a copy of the environment, and an object
   * entering a slot of another shape as a copy of the object; either is
   * made at the call. */
  private readsContents(e: IrExpr): boolean {
    switch (e.kind) {
      case "call":
        return e.callee.startsWith("%env.snapshot.") || (e.args.length === 1 && (isCopyHelper(e.callee) || (NARROW.test(e.callee) && this.readsContents(e.args[0]!))));
      case "ternary":
        return this.readsContents(e.then) || this.readsContents(e.else_);
      case "nullish":
      case "orDefault":
      case "logical":
        return e.left.type.kind === "union" && (this.readsContents(e.left) || this.readsContents(e.right));
      case "seqExpr":
        return this.readsContents(e.result);
      case "unionNarrow":
      case "unionWrap":
        return this.readsContents(e.value);
      case "dynCheck":
      case "jsExit":
        return true;
      default:
        return false;
    }
  }

  /** `e` in a local, unless it may as well be read at the call: S125 counts
   * a local as one more holder of the object. */
  private held(e: IrExpr, stmts: IrStmt[]): IrExpr {
    if (readableLater(this.L, e, this.inert ? [] : undefined)) return e;
    const t = this.L.declareHiddenLocal("%execenv", e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc: this.loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc: this.loc };
  }

  /** Is the right side of `e` (`??`, `||`, `&&`) the answer, where `left`
   * is its left, a union that may be read again? */
  private takesRight(e: IrExpr & { kind: "nullish" | "orDefault" | "logical" }, left: IrExpr): IrExpr {
    const { loc } = this;
    const { type } = left;
    if (type.kind !== "union") throw new Error("lowerer bug: a choice of env objects by a value that is no union");
    if (e.kind === "nullish") {
      const units = this.L.unions.get(type.unionId)!.arms.flatMap((arm, tag): IrExpr[] =>
        isUnitType(arm) ? [{ kind: "unionIsTag", unionId: type.unionId, tag, negated: false, value: left, type: BOOL, loc }] : []);
      return units.reduce((a, b) => ({ kind: "logical", op: "||", left: a, right: b, type: BOOL, loc }));
    }
    const truthy: IrExpr = { kind: "toBool", operand: left, type: BOOL, loc };
    return e.kind === "logical" && e.op === "&&" ? truthy : { kind: "unary", op: "!", operand: truthy, type: BOOL, loc };
  }
}

const NARROW = /^%union\.narrow\.\d+$/;
