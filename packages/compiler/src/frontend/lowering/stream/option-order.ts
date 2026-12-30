/* The options of a stream constructor written in place, evaluated as Node
 * evaluates them: once each, in the literal's order (GH #833, #840). The
 * runtime call takes them in an order of its own, and a Duplex's one
 * highWaterMark twice. Where that differs observably, the values go into
 * hidden locals ahead of the call. */
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { readableLater, readLater } from "../exprs/operand-hold.js";
import { droppableStatic } from "../exprs/operands.js";
import { testsInPlace } from "../exprs/carried-tests.js";

/** The operands `args` of a construction, and the statements that evaluate
 * `options` (the literal's values, in source order, each among `args` by
 * identity) ahead of them; none where reading `args` left to right is
 * Node's evaluation. An option that is no operand (a highWaterMark another
 * one overwrites, a Readable's allowHalfOpen) is not evaluated: the
 * construction has no use for it (SEMANTICS.md S162 item 8). */
export function inSourceOrder(L: Lowerer, args: readonly IrExpr[], options: readonly IrExpr[], loc: SrcLoc): { stmts: IrStmt[]; args: IrExpr[] } {
  const given = options.filter((o) => args.includes(o));
  // The tests of one with no effect run ahead of the next that has some.
  const used = testsInPlace(given, (o) => !droppableStatic(o));
  args = args.map((a) => used[given.indexOf(a)] ?? a);
  if (alreadyInOrder(L, args, used)) return { stmts: [], args: [...args] };
  const stmts: IrStmt[] = [];
  const held = new Map<IrExpr, IrExpr>();
  used.forEach((o, i) => {
    const now = readLater(L, o, stmts, loc, used.slice(i + 1));
    if (now !== null) {
      held.set(o, now);
      return;
    }
    const t = L.declareHiddenLocal("%sopt", o.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: o, loc });
    held.set(o, { kind: "varRef", localId: t.id, type: o.type, loc });
  });
  return { stmts, args: args.map((a) => held.get(a) ?? a) };
}

/** Does evaluating `args` left to right evaluate each of `used` with an
 * effect once, and none on the wrong side of one that may change it? */
function alreadyInOrder(L: Lowerer, args: readonly IrExpr[], used: readonly IrExpr[]): boolean {
  const vals = used.filter((o) => !readableLater(L, o));
  const effect = vals.map((v) => !droppableStatic(v));
  return vals.every((v, i) =>
    (!effect[i] || args.indexOf(v) === args.lastIndexOf(v)) &&
    vals.slice(i + 1).every((w, j) => !(effect[i] || effect[i + 1 + j]) || args.lastIndexOf(v) < args.indexOf(w)));
}
