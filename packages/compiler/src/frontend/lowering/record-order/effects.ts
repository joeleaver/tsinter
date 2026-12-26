/* Which nodes do something the program can tell (held.ts, GH #1066): they
 * throw, end the program by name, or run its code. A lowering with fields
 * known early is kept only if it does no such thing at a new place and comes
 * to those both lowerings do in one order.
 *
 * A node is QUIET only for a reason: it computes, stores or makes a value and
 * does nothing else, whatever its parts give it. Every other counts, one
 * nobody has listed included, so a node added later can cost the improvement
 * but not the program. */
import { typeEquals, type IrExpr, type IrStmt, type IrType } from "../../../ir/nodes.js";
import type { Node } from "./held-state.js";
import type { RuntimeFacts } from "../lower-api.js";
import { NUMS, STRS } from "./ir.js";

const QUIET: ReadonlySet<string> = new Set<IrExpr["kind"] | IrStmt["kind"]>([
  // Values, and what tests or joins them. (varRef: but for `reads` below.)
  "varRef", "numLit", "strLit", "boolLit", "unitLit", "slotUndef", "closure", "selfRef", "classRef", "chainRecv",
  "unary", "bin", "logical", "ternary", "nullish", "orDefault", "optChain", "seqExpr", "assignExpr", "isUndef", "toBool", "strEq",
  "unionWrap", "unionIsTag", "unionNarrow", "upcast", "arrayLit", "recordLit",
  // Control flow and locals: their parts count for themselves.
  "varDecl", "assign", "exprStmt", "if", "while", "doWhile", "for", "switch", "block", "tryCatch", "break", "continue", "return",
]);

/** Runtime calls that build a printed text, or make an error no one has
 * thrown: the program can't tell when they run, if they cannot throw (one
 * that prints a dynamic value runs its getters). `undef.fieldAbsent` asks for
 * a mark: the table of throws rightly says that it does not throw, but it can
 * end the program by name, so it counts here. held.ts leaves it out for a
 * module where it cannot. */
const quietCall = (n: Node, at: Around): boolean => /^(insp\.|error\.new$)/.test(n["fn"] as string) && !at.throws(n);

const isA = (v: unknown, t: IrType): boolean => typeEquals((v as { type: IrType }).type, t);

/** What a helper of the compiler does to the key orders and marks it keeps,
 * which are number[]s, and to the lists of keys it made: they are there. */
const ofOrder = (n: Node, own: ReadonlySet<string>): boolean => {
  if (n.kind === "arrIntrinsic") return /^(length|push|pop|slice)$/.test(n["method"] as string) && isA(n["receiver"], NUMS);
  if (n.kind !== "arrayGet" && n.kind !== "arraySet") return false;
  const arr = n["arr"] as Node;
  return isA(arr, NUMS) || (n.kind === "arrayGet" && isA(arr, STRS) && arr.kind === "varRef" && own.has(arr["localId"] as string));
};

/** What decides beside the node. */
export interface Around {
  /** The code is a helper's of the compiler: its variables but for the
   * parameters. Null: the program's code. */
  readonly own: ReadonlySet<string> | null;
  /** The locals whose reads throw before they are initialized. */
  readonly checked: ReadonlySet<string>;
  readonly throws: RuntimeFacts["throws"];
}

/** Can the program tell that `n` itself runs, beside its parts? */
export function isEffect(n: Node, at: Around): boolean {
  if (typeof n["undefRecv"] === "string" || (n.kind === "varRef" && at.checked.has(n["localId"] as string))) return true;
  if (n.kind === "libCall") return !quietCall(n, at);
  return !QUIET.has(n.kind) && !(at.own !== null && ofOrder(n, at.own));
}
