/* The operands of a child_process call whose options are a literal, in
 * Node's order. The runtime call takes them in an order of its own and
 * reads some twice. Node evaluates every one once, as the source spells
 * them. What the `env` object holds it reads only then, in the call, which
 * shows if a later operand changed it: so it is here for process.env, by
 * whatever expression it comes. A program's own object is copied where that
 * has always been done (ChildEnv; SEMANTICS.md S168).
 *
 * An operand the call does not take is not evaluated (SEMANTICS.md S168):
 * one its type decides (`encoding`), one POSIX ignores (`windowsHide`), one
 * a later member overrides. */
import * as ts from "../../ts7/adapter.js";
import { notEvaluated } from "../exprs/not-evaluated.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { noteEnvRead } from "../builtins/env-live.js";
import { readableLater } from "../exprs/operand-hold.js";
import { programSpellsGetter } from "../exprs/operands.js";
import { mayWriteBindings } from "../stmts/expr-statement-helpers.js";
import { eachNode } from "../thenables/settle-points.js";
import { isCopyHelper } from "../width-copy-tables.js";
import { testedNow } from "../exprs/carried-tests.js";

export interface OperandOrder {
  /** What runs before the call: the held values and the effects. */
  readonly pre: IrStmt[];
  /** Whether `value` holds: false where no operand of the call can run
   * code, so that the order cannot be seen. */
  readonly inOrder: boolean;
  /** Evaluates `e` now, into a local; the result reads it. */
  hold(e: IrExpr): IrExpr;
  /** `e` held, where the call must keep the order (inOrder). */
  value(e: IrExpr): IrExpr;
  /** The call's `env` members. */
  readonly env: ChildEnv;
}

/** The order of `call`'s operands: each goes through value or env at its
 * place in the source. `execSync`: this is execSync or execFileSync, which
 * alone fall back on an earlier `env` member (ChildEnv). A program with a
 * getter has always held their operands (exec-sync.ts), overridden `env`
 * members and the conditions of overridden spreads included; that stays. */
export function operandOrder(L: Lowerer, call: ts.CallExpression, loc: SrcLoc, execSync = false): OperandOrder {
  const pre: IrStmt[] = [];
  const everyEnv = execSync && programSpellsGetter();
  const inOrder = programSpellsGetter() || call.arguments.some(mayWriteBindings);
  const hold = (e: IrExpr): IrExpr => holdIn(L, e, pre, loc);
  return {
    pre,
    inOrder,
    hold,
    value: (e) => (inOrder ? hold(e) : e),
    env: new ChildEnv(L, pre, inOrder, everyEnv, !execSync, loc),
  };
}

function holdIn(L: Lowerer, e: IrExpr, stmts: IrStmt[], loc: SrcLoc): IrExpr {
  if (e.kind === "strLit" || e.kind === "numLit" || e.kind === "boolLit") return testedNow(e, stmts);
  const t = L.declareHiddenLocal("%execopt", e.type);
  stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
  return { kind: "varRef", localId: t.id, type: e.type, loc };
}

/** One `env` member: `env: e`, or `...(c ? { env: e } : {})` either way
 * round (`when`). */
interface Member {
  when: { cond: IrExpr; is: boolean } | null;
  record: IrExpr;
  /** Where the source spells it. */
  node: ts.Expression;
  /** The pairs read off the object where the answer stands. */
  pairsOf: (record: IrExpr) => IrExpr;
  /** Its place: before `pre[at]`. */
  at: number;
}

/** The `env` members of one call. The last whose condition holds gives the
 * environment, and only that one's object is evaluated: from the last
 * member back, each asked where the later ones chose nothing. Calls other
 * than execSync and execFileSync have only ever known the last member
 * (`lastOnly`): where its condition fails, the child gets the parent's
 * environment, and the earlier members are not evaluated (SEMANTICS.md
 * S168).
 *
 * When the object's contents are copied. In a program with a getter,
 * execSync has always copied an `env` member at its place and a spread one
 * in the call. Any other call has always taken its operands in the runtime
 * call's order: the contents after those before `env` there (readFrom),
 * and here never before the member's own place. If the object turns out to
 * be process.env, no copy is made and the call reads the environment
 * (noteEnvRead). */
export class ChildEnv {
  /** From the last unconditional member on: it overrides those before.
   * With `lastOnly`, the last. */
  private members: Member[] = [];
  private readonly inserts: { at: number; stmts: IrStmt[] }[] = [];
  private from = 0;

  constructor(private readonly L: Lowerer, private readonly pre: IrStmt[], private readonly inOrder: boolean,
    private readonly everyEnv: boolean, private readonly lastOnly: boolean, private readonly loc: SrcLoc) {}

  /** The runtime call takes the operand just held before `env`. */
  readFrom(): void {
    this.from = this.pre.length;
  }

  /** `env: node`. */
  member(node: ts.Expression): void {
    const [first] = this.members;
    if (this.everyEnv && first !== undefined && first.when === null) {
      this.insert(first.at, [{ kind: "exprStmt", expr: first.pairsOf(first.record), loc: this.loc }]);
    }
    this.overridden();
    this.members = [this.memberOf(null, node)];
  }

  /** `...(cond ? { env: node } : {})`, or with the arms swapped. */
  spread(cond: IrExpr, whenTrue: boolean, node: ts.Expression): void {
    const held = this.everyEnv ? holdIn(this.L, cond, this.pre, this.loc) : cond;
    this.overridden();
    if (this.lastOnly) this.members = [];
    this.members.push(this.memberOf({ cond: held, is: whenTrue }, node));
  }

  /** A later member may leave those so far unevaluated: each with the
   * spread around it. */
  private overridden(): void {
    for (const { node } of this.members) {
      let source: ts.Node = node;
      while (!ts.isSpreadAssignment(source) && source.parent !== undefined && !ts.isCallExpression(source.parent)) source = source.parent;
      notEvaluated(this.L, ts.isSpreadAssignment(source) ? source : node);
    }
  }

  private memberOf(when: Member["when"], node: ts.Expression): Member {
    const { record, pairsOf } = this.L.envRecord(node);
    return { when, record, node, pairsOf, at: this.pre.length };
  }

  /** The call, once every operand is lowered: `given` over the chosen
   * member's pairs, `absent` where none is. What must run before it goes
   * into `pre`. */
  choose(absent: IrExpr, given: (pairs: IrExpr) => IrExpr): IrExpr {
    const { members, pre, everyEnv, loc } = this;
    const last = members.at(-1);
    if (last === undefined) return absent;
    const end = pre.length;
    const conds = members.map((m) => m.when?.cond ?? null);
    const objects: IrStmt[][] = members.map(() => []);
    const reads: IrStmt[][] = members.map(() => []);
    // (Where nothing runs after the last member, the call evaluates it.)
    const holds = this.inOrder && last.at < end;
    const readAt = everyEnv ? end : Math.max(last.at, this.from);
    const pairs = members.map((m, i): IrExpr => {
      if (everyEnv && m.when === null && (members.length > 1 || holds)) {
        const stmts: IrStmt[] = [];
        const read = this.read(m, m.record, stmts);
        this.insert(m.at, stmts);
        return read;
      }
      if (!holds) return m.pairsOf(m.record);
      const record = readAt > last.at ? this.object(m.record, objects[i]!) : m.record;
      return readAt < end ? this.read(m, record, reads[i]!) : m.pairsOf(record);
    });
    if (holds) {
      this.insert(last.at, this.chosen(objects, conds, !everyEnv));
      this.insert(readAt, this.chosen(reads, conds, false));
    }
    // (From the last place back; the later of two at one place goes in first.)
    for (const { at, stmts } of this.inserts.reverse().sort((a, b) => b.at - a.at)) pre.splice(at, 0, ...stmts);
    return members.reduce((without, { when }, i) => {
      const withEnv = given(pairs[i]!);
      if (when === null) return withEnv;
      return { kind: "ternary", cond: conds[i]!, then: when.is ? withEnv : without, else_: when.is ? without : withEnv, type: withEnv.type, loc };
    }, absent);
  }

  /** `own` of the member that gives the environment. `hold`: each
   * condition is evaluated here, and `conds` then reads it. */
  private chosen(own: IrStmt[][], conds: (IrExpr | null)[], hold: boolean): IrStmt[] {
    return this.members.reduce<IrStmt[]>((earlier, { when }, i) => {
      if (when === null) return own[i]!;
      const stmts: IrStmt[] = [];
      if (hold) conds[i] = holdIn(this.L, conds[i]!, stmts, this.loc);
      const [then, else_] = when.is ? [own[i]!, earlier] : [earlier, own[i]!];
      if (then.length + else_.length > 0) stmts.push({ kind: "if", cond: conds[i]!, then, else_: else_.length > 0 ? else_ : null, loc: this.loc });
      return stmts;
    }, []);
  }

  /** The object `e`, evaluated in `stmts`; its contents are read later. Not
   * held in a local, which S125 would count as one more holder of it: a
   * binding that keeps its value; and an object converted on the way,
   * since the conversion reads the contents. */
  private object(e: IrExpr, stmts: IrStmt[]): IrExpr {
    const checked = e.kind === "dynCheck" || e.kind === "jsExit";
    const object = checked ? e.value : e;
    if (readableLater(this.L, object)) return testedNow(e, stmts);
    let converts = false;
    eachNode(object, (n) => {
      converts ||= n["kind"] === "dynCheck" || n["kind"] === "jsExit" || (n["kind"] === "call" && isCopyHelper(n["callee"] as string));
    });
    if (converts) return e;
    const held = holdIn(this.L, object, stmts, this.loc);
    return checked ? { ...e, value: held } : held;
  }

  /** What `m`'s object holds, read in `stmts`. */
  private read(m: Member, record: IrExpr, stmts: IrStmt[]): IrExpr {
    const read = m.pairsOf(record);
    const pairs = holdIn(this.L, read, stmts, this.loc);
    noteEnvRead(read, pairs);
    return pairs;
  }

  private insert(at: number, stmts: IrStmt[]): void {
    this.inserts.push({ at, stmts });
  }
}
