/* child_process options whose literal TYPE decides the lowering (SEMANTICS.md
 * S162 item 8, GH #722): `stdio: "inherit"`, `encoding: "utf8"`,
 * `killSignal: "SIGTERM"`, `shell: false`. The literal paths of spawnSync,
 * spawn, execSync/execFileSync and the promisified execFile pick their modes
 * from the member's type. Where the program text proves every such member
 * (literalMembersProven) nothing changes. Where it does not, the same
 * literal path evaluates every operand in Node's order, then stops by name
 * before the call unless each unproven member holds a value the path lowers
 * the same (OptionGuards). It is the same path, so a call whose members hold
 * their literals does what it does with the literals written out. The
 * run-time readers (child-options/) are for options that are not such a
 * literal: they take fewer literals than this path does, so an unproven
 * member never sends one there. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { argGuard, literalArgOf } from "../exprs/literal-arg.js";
import { readableLater } from "../exprs/operand-hold.js";
import { droppableStatic } from "../exprs/operands.js";
import { STRING, arrayOf, type IrExpr, type IrStmt } from "../../../ir/nodes.js";
import { optionMember } from "./args.js";
import { CallGuards, utf8Spellings } from "./option-guards.js";

/** Does Node read the child_process encoding name `s` as utf8? */
export const isUtf8Spelling = (s: string): boolean => utf8Spellings(false).includes(s);

/** Does the program text prove every member of the options literal `obj`
 * named in `keys` whose type names one literal (each element of an array
 * literal, for a stdio tuple)? A member typed otherwise (a union, a
 * number fd) is not decided from its type here, so it needs no proof. */
export function literalMembersProven(L: Lowerer, obj: ts.ObjectLiteralExpression, keys: readonly string[]): boolean {
  const proven = (e: ts.Expression): boolean => {
    const a = literalArgOf(L, e);
    return a.value === null || a.proven;
  };
  for (const p of obj.properties) {
    const m = optionMember(p);
    if (m === null || !keys.includes(m.name)) continue;
    if (ts.isArrayLiteralExpression(m.value) ? !m.value.elements.every((el) => ts.isSpreadElement(el) || proven(el)) : !proven(m.value)) {
      return false;
    }
  }
  return true;
}

/** Is `node` an object literal (in parentheses or a cast): a record nothing
 * else in the program holds? */
function freshRecord(node: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression;
  return ts.isObjectLiteralExpression(node);
}

/** The guards of one literal-path call: CallGuards, and what only the
 * child_process options need. Inactive (the text proves every guarded
 * member), these change nothing either. */
export class OptionGuards extends CallGuards {
  private readonly lates: IrStmt[] = [];

  /** An operand the call does not take (`maxBuffer`, `windowsHide`): its
   * evaluation, where it sits. */
  effect(e: IrExpr): void {
    if (this.active && !droppableStatic(e)) this.stmts.push({ kind: "exprStmt", expr: e, loc: e.loc });
  }

  /** `e`, made of held operands, evaluated once after the checks, for a
   * call that reads it more than once. */
  late(e: IrExpr): IrExpr {
    if (!this.active) return e;
    const t = this.L.declareHiddenLocal("%cpopt", e.type);
    this.lates.push({ kind: "varDecl", localId: t.id, init: e, loc: e.loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc: e.loc };
  }

  /** The `env` member's [k, v, ...] pairs. Node evaluates the record at its
   * place and copies its entries inside the call, so a write into it by a
   * later operand counts: the record is held, and the pairs are taken at
   * the call. A record literal has no other holder; its pairs are taken at
   * its place. */
  env(node: ts.Expression): IrExpr {
    const pairs = this.L.recordToEnvPairs(node);
    if (!this.active) return pairs;
    return freshRecord(node) || pairs.kind !== "call" ? this.hold(pairs) : { ...pairs, args: pairs.args.map((a) => this.hold(a)) };
  }

  /** The same for an `env` a conditional spread carries, present where the
   * held `cond` is `whenTrue`: evaluated at its place, in its arm. The
   * pairs may be read only in that arm. */
  envWhere(cond: IrExpr, whenTrue: boolean, node: ts.Expression): IrExpr {
    const pairs = this.L.recordToEnvPairs(node);
    if (!this.active) return pairs;
    const loc = pairs.loc;
    if (freshRecord(node) || pairs.kind !== "call") {
      const none: IrExpr = { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc };
      return this.hold({ kind: "ternary", cond, then: whenTrue ? pairs : none, else_: whenTrue ? none : pairs, type: pairs.type, loc });
    }
    const record = pairs.args[0]!;
    if (readableLater(this.L, record)) return pairs;
    const t = this.L.declareHiddenMutableLocal("%cpopt", record.type);
    const set: IrStmt[] = [{ kind: "assign", localId: t.id, value: record, loc }];
    this.stmts.push(
      { kind: "varDecl", localId: t.id, init: null, loc },
      { kind: "if", cond, then: whenTrue ? set : [], else_: whenTrue ? null : set, loc },
    );
    return { ...pairs, args: [{ kind: "varRef", localId: t.id, type: record.type, loc }] };
  }

  /** The member `node`, typed as a union of exactly the strings `accepted`,
   * whose value the call takes: guarded unless proven, and the stop names
   * them all. */
  guardUnion(node: ts.Expression, accepted: readonly [string, ...string[]], what: string): IrExpr | null {
    return this.active ? this.take(argGuard(this.L, node, accepted, what, true)) : null;
  }

  override wrap(call: IrExpr): IrExpr {
    return super.wrap(this.lates.length === 0 ? call : { kind: "seqExpr", stmts: this.lates, result: call, type: call.type, loc: call.loc });
  }
}
