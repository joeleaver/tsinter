/* The `env` option of execSync and execFileSync in a program with a getter,
 * where every option is evaluated at its own place (exec-sync.ts). Node
 * takes the env OBJECT there and reads its contents only when it starts the
 * child, so what a later option writes to the object is in the child's
 * environment (GH #987). A literal or a spread is an object of its own:
 * what it copied is fixed where it stands. A conditional spread of the
 * option (`...(c ? { env } : {})`) is not held: its arm evaluates the
 * object at the call. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, UNDEFINED_T, isUnitType, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { readableLater } from "../exprs/operand-hold.js";
import { isCopyHelper } from "../width-copy-tables.js";

/** Takes the object of `pairs` (recordToEnvPairs's call, whose place is
 * before `pre[at]`) at that place, and answers the pairs to build at the
 * call. `unread`: the call may never read them (a conditional spread after
 * the member overrides it), and then only what `pre` holds is evaluated.
 *
 * A local that holds the object is one more holder to S125, which may refuse
 * a copy of it for that. L.envObjectHeld records that there is one:
 * lowerToIr then lowers the program again with L.envCopiedAtPlace, which
 * copies the contents at the member's place and holds only the copy. */
export function envAtCall(L: Lowerer, pairs: IrExpr, pre: IrStmt[], at: number, unread: boolean, loc: SrcLoc): IrExpr {
  if (at === pre.length && !unread) return pairs;
  if (pairs.kind !== "call") throw new Error("lowerer bug: env pairs that are no helper call");
  const object = new EnvObject(L, loc);
  if (object.mayHoldNull(pairs.args[0]!.type)) {
    const t = L.declareHiddenLocal("%execopt", pairs.type);
    pre.splice(at, 0, { kind: "varDecl", localId: t.id, init: pairs, loc });
    return { kind: "varRef", localId: t.id, type: pairs.type, loc };
  }
  const stmts: IrStmt[] = [];
  const record = object.atCall(pairs.args[0]!, stmts);
  if (stmts.length > 0) {
    pre.splice(at, 0, ...stmts);
    L.envObjectHeld = true;
  }
  return { ...pairs, args: [record] };
}

class EnvObject {
  constructor(private readonly L: Lowerer, private readonly loc: SrcLoc) {}

  /** May an env object of this type hold null? The pairs helper stops on a
   * null, which a later option may write: such an object is read at its
   * place. */
  mayHoldNull(t: IrType): boolean {
    return this.slots(t)?.types.some((s) => s.kind === "union" && this.L.unions.get(s.unionId)!.arms.some((a) => a.kind === "nullT")) ?? false;
  }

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
        return { ...e, value: this.atCall(e.value, stmts) };
      default:
        throw new Error(`lowerer bug: env object '${e.kind}' read at the call`);
    }
  }

  /** Does evaluating `e` read the contents of the object it answers, in a
   * way that can as well be done at the call? `process.env` is lowered as a
   * copy of the environment, and an object entering a slot of another shape
   * as a copy of the object. Not a copy that what a later option writes
   * could make stop (cannotStop), nor one checked out of a dynamic value,
   * which stops on any value that is no string: those are made at their
   * place. */
  private readsContents(e: IrExpr): boolean {
    switch (e.kind) {
      case "call":
        return isSnapshot(e) || (e.args.length === 1 &&
          ((isCopyHelper(e.callee) && this.cannotStop(e.args[0]!, e.type)) || (NARROW.test(e.callee) && this.readsContents(e.args[0]!))));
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
      default:
        return false;
    }
  }

  /** Does the copy of `from` into `to` succeed whatever the object holds by
   * then? Where both hold strings only, and a key the object can lose or
   * hold undefined under may be undefined in `to` too. (The environment
   * itself holds no undefined.) */
  private cannotStop(from: IrExpr, to: IrType): boolean {
    const source = this.slots(from.type);
    const target = this.slots(to);
    if (source === null || target === null) return false;
    const absent = (t: IrType): boolean => t.kind === "union" && this.L.armTag(t.unionId, UNDEFINED_T) >= 0;
    const text = (t: IrType): boolean =>
      t.kind === "string" || (t.kind === "union" && this.L.unions.get(t.unionId)!.arms.every((a) => a.kind === "string" || a.kind === "undefinedT"));
    if (![...source.types, ...target.types].every(text)) return false;
    return isSnapshot(from) || (!source.open && !source.types.some(absent)) || target.types.every(absent);
  }

  /** The types a record or a class instance holds its values under, and
   * whether it is keyed by an index signature. */
  private slots(t: IrType): { types: IrType[]; open: boolean } | null {
    if (t.kind === "object") {
      const c = this.L.classes.get(t.className);
      return c === undefined ? null : { types: c.def.fields.map((f) => f.type), open: false };
    }
    const shape = t.kind === "record" ? this.L.shapes.get(t.shapeId) : undefined;
    if (shape === undefined || shape.tuple) return null;
    const open = shape.indexValue !== undefined;
    return { types: [...shape.fields.map((f) => f.type), ...(shape.indexValue !== undefined ? [shape.indexValue] : [])], open };
  }

  /** `e` in a local, unless nothing can change its value before the call
   * and evaluating it does nothing. */
  private held(e: IrExpr, stmts: IrStmt[]): IrExpr {
    if (readableLater(this.L, e)) return e;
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

/** The copy `process.env` lowers to as a value (process-env.ts). */
const isSnapshot = (e: IrExpr): boolean => e.kind === "call" && e.callee.startsWith("%env.snapshot.");
const NARROW = /^%union\.narrow\.\d+$/;
