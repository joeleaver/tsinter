/* child_process options whose literal TYPE decides the lowering (SEMANTICS.md
 * S162 item 8, GH #722): `stdio: "inherit"`, `encoding: "utf8"`,
 * `killSignal: "SIGTERM"`, `shell: false`. The literal paths of spawnSync,
 * spawn, execSync/execFileSync and the promisified execFile pick their modes
 * from the member's type. Where the program text proves every such member
 * (literalMembersProven) nothing changes. Where it does not, spawn, the
 * exec calls and execFile hand the options to their run-time readers
 * (child-options/), which read the value the program holds; where a reader
 * cannot take the call (spawnSync has none; a conditional spread; a piped
 * spawn slot; an execSync result the reader cannot type), the literal path
 * evaluates every member in property order and stops by name before the
 * call unless each guarded one holds a value it lowers the same
 * (OptionGuards). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { argGuard, literalArgOf } from "../exprs/literal-arg.js";
import { droppableStatic } from "../exprs/operands.js";
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";
import { optionMember } from "./args.js";
import { UTF8_SPELLINGS } from "../child-options/shared.js";

/** A guard's accepted values for an encoding member typed `typed` (a utf8
 * spelling): every spelling Node reads as utf8, the typed one first. */
export const utf8Accepted = (typed: string): [string, ...string[]] => [typed, ...UTF8_SPELLINGS.filter((w) => w !== typed)];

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

/** Does the options literal `obj` have any spread? A reader takes the
 * literal as a record value, which a conditional spread is not. */
export const hasSpread = (obj: ts.ObjectLiteralExpression): boolean => obj.properties.some(ts.isSpreadAssignment);

/** The guards of one literal-path call. Inactive (the text proves every
 * guarded member) it changes nothing: hold answers its operand, guard
 * answers null, wrap answers the call. Active, hold evaluates each
 * operand into a hidden local where it sits (the command, the arguments,
 * then each member in property order), guard evaluates an unproven member
 * the same way and queues its check, and wrap runs the evaluations, then
 * the checks, then the call, as Node validates the options inside it. */
export class OptionGuards {
  private readonly stmts: IrStmt[] = [];
  private readonly checks: IrStmt[] = [];

  constructor(private readonly L: Lowerer, readonly active: boolean) {}

  hold(e: IrExpr): IrExpr {
    if (!this.active || droppableStatic(e)) return e;
    const t = this.L.declareHiddenLocal("%cpopt", e.type);
    this.stmts.push({ kind: "varDecl", localId: t.id, init: e, loc: e.loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc: e.loc };
  }

  /** The member `node`, which the site lowers as `accepted[0]` (and the
   * rest of `accepted` the same): guarded unless proven. */
  guard(node: ts.Expression, accepted: Parameters<typeof argGuard>[2], what: string, set = false): void {
    if (!this.active) return;
    const g = argGuard(this.L, node, accepted, what, set);
    if (g === null) return;
    this.stmts.push(...g.bind);
    this.checks.push(...g.check);
  }

  /** A guarded member whose value the call also takes (spawnSync's
   * union-typed stdio): its evaluation, checked, for the call to pass. */
  guarded(node: ts.Expression, accepted: Parameters<typeof argGuard>[2], what: string, set = false): IrExpr | null {
    const g = argGuard(this.L, node, accepted, what, set);
    if (g === null) return null;
    this.stmts.push(...g.bind);
    this.checks.push(...g.check);
    return g.value;
  }

  wrap(call: IrExpr): IrExpr {
    if (this.stmts.length === 0 && this.checks.length === 0) return call;
    return { kind: "seqExpr", stmts: [...this.stmts, ...this.checks], result: call, type: call.type, loc: call.loc };
  }
}
