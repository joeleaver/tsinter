/* The options of a stream constructor, evaluated as Node evaluates them:
 * the options literal's values once each, in source order, then the
 * checks the state constructors make, then the construction. The runtime
 * call takes the options in an order of its own, and a Duplex's one
 * highWaterMark twice, so where that differs observably (GH #833, #840),
 * where a check stands between the options and the call (SEMANTICS.md S162
 * item 8), or where the construction throws and never reads them, the
 * values go into hidden locals ahead of it. */
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import type { ArgGuard } from "../exprs/literal-arg.js";
import { readableLater } from "../exprs/operand-hold.js";
import { droppableStatic } from "../exprs/operands.js";

export class OptionOrder {
  /** What the literal evaluates, in source order: an option's lowered
   * value, or a guarded option's own evaluation. */
  private readonly steps: (IrExpr | ArgGuard)[] = [];

  /** Records `e`, the next option value of the literal, and answers it. */
  value(e: IrExpr): IrExpr {
    this.steps.push(e);
    return e;
  }

  /** Records a guarded option at its place in the literal. */
  guarded(g: ArgGuard | null): ArgGuard | null {
    if (g !== null) this.steps.push(g);
    return g;
  }

  /** The construction's operands `args` (every recorded value sits among
   * them by identity, unless a later member of the same name replaced it
   * or the construction throws: `args` empty), and the statements that
   * evaluate the options ahead of them; none where reading `args` in their
   * own order is Node's evaluation. */
  place(L: Lowerer, args: readonly IrExpr[], loc: SrcLoc): { stmts: IrStmt[]; args: IrExpr[] } {
    if (!this.steps.some((s) => !("kind" in s)) && this.inOrder(L, args)) return { stmts: [], args: [...args] };
    const evaluated = this.steps.flatMap((s) => ("kind" in s ? [s] : s.bind.flatMap((b) => (b.kind === "varDecl" && b.init !== null ? [b.init] : []))));
    const stmts: IrStmt[] = [];
    const held = new Map<IrExpr, IrExpr>();
    let at = 0;
    for (const s of this.steps) {
      if (!("kind" in s)) {
        stmts.push(...s.bind);
        at += s.bind.length;
        continue;
      }
      at++;
      if (readableLater(L, s, evaluated.slice(at))) continue;
      const t = L.declareHiddenLocal("%sopt", s.type);
      stmts.push({ kind: "varDecl", localId: t.id, init: s, loc });
      held.set(s, { kind: "varRef", localId: t.id, type: s.type, loc });
    }
    return { stmts, args: args.map((a) => held.get(a) ?? a) };
  }

  /** Does evaluating `args` left to right evaluate each option with an
   * effect once, and no option on the wrong side of one that may change
   * it? */
  private inOrder(L: Lowerer, args: readonly IrExpr[]): boolean {
    const vals = this.steps.filter((s): s is IrExpr => "kind" in s && !readableLater(L, s));
    const effect = vals.map((v) => !droppableStatic(v));
    return vals.every((v, i) => {
      if (effect[i] && args.filter((a) => a === v).length !== 1) return false;
      return vals.slice(i + 1).every((w, j) => !(effect[i] || effect[i + 1 + j]) || !args.includes(v) || !args.includes(w) || args.lastIndexOf(v) < args.indexOf(w));
    });
  }
}
