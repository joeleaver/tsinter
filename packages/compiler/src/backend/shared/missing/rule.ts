/* What an operation does with a missing operand: the vocabulary of the
 * tables beside this file (SEMANTICS.md S119; GH #1199).
 *
 * Missing is a slot's undefined in a reference kind, which is null. A
 * throwing rule stands only where Node throws for every call with that
 * operand missing. */
import type { IrExpr, IrStmt, IrType, Missing, SrcLoc } from "../../../ir/nodes.js";

export type Rule =
  /** The operand's kinds have no null. */
  | "scalar"
  /** The operation tests for null itself and goes on as Node does. */
  | "answers"
  /** The operand is stored, passed or handed on, not used. */
  | "moves"
  /** The older S119 tests cover it (string, array and record receivers). */
  | "own"
  /** Only our own lowering makes the operation, over a value it tested. */
  | "made"
  /** Nobody has read it: as before. The count is pinned and only falls. */
  | "unreviewed"
  /** A bigint operator: one side missing is V8's TypeError for mixed types,
   * both a named stop; tested once both have run (`checked`). */
  | "mixed"
  /** TypeError with this message, once every operand has run (`checked`). */
  | { late: string }
  /** An element access: Node's TypeError naming the index, once every
   * operand has run (`checked`). */
  | { element: "read" | "set" }
  /** A record's access by a key: the same, naming the key. */
  | { key: "read" | "set" }
  /** The ArrayBuffer of a view: without one the view is a new empty typed
   * array, whatever the offset and the length say (`checked`). */
  | "view"
  /** What `d.set(source, offset)` and `buf.write(string, offset, length)` take
   * from: Node looks at the numbers first, then throws for a missing one
   * (`checked`). */
  | "source"
  /** The list of Buffer.concat: Node's TypeError where it, or an element of
   * it, is missing (`checked`). */
  | "list"
  /** The rows of `new URLSearchParams(rows)`: without them it is empty, and
   * a missing row is Node's TypeError (`checked`). */
  | "pairs"
  | Missing;

/** The rules tested once every operand has run: the operation's node lists
 * such operands (`checked`), and the operation tests them itself. */
export type LateRule = "mixed" | "view" | "source" | "list" | "pairs" | { late: string } | { element: "read" | "set" } | { key: "read" | "set" };

const LATE: ReadonlySet<Rule> = new Set<LateRule>(["mixed", "view", "source", "list", "pairs"]);

export const isLate = (rule: LateRule | Missing): rule is LateRule => typeof rule === "string" || "late" in rule || "element" in rule || "key" in rule;

/** The kinds whose missing value is null. The others hold it as a number
 * pattern (f64, bool) or a tagged value. */
export const NULL_IS_MISSING: Record<IrType["kind"], boolean> = {
  f64: false,
  bool: false,
  union: false,
  dyn: false,
  jsval: false,
  caught: false,
  undefinedT: false,
  nullT: false,
  void: false,
  string: true,
  array: true,
  map: true,
  set: true,
  regex: true,
  bytes: true,
  arraybuffer: true,
  url: true,
  searchParams: true,
  symbol: true,
  bigint: true,
  stats: true,
  spawnRes: true,
  child: true,
  netServer: true,
  netSocket: true,
  http2Session: true,
  http2Stream: true,
  dgramSocket: true,
  testCtx: true,
  httpReq: true,
  httpRes: true,
  httpClientReq: true,
  childStream: true,
  procStream: true,
  fsWatcher: true,
  fileHandle: true,
  secureCtx: true,
  func: true,
  object: true,
  classval: true,
  record: true,
  promise: true,
  generator: true,
};

type AnExpr = { kind: IrExpr["kind"]; type: IrType; loc: SrcLoc };
type AStmt = { kind: IrStmt["kind"]; loc: SrcLoc };

/** Whether a field's type T holds expressions of its own: one, a list, or
 * entries with one in a field. (Statements are nodes of their own.) */
type Holds<T> = T extends AnExpr
  ? true
  : T extends AStmt
    ? never
    : T extends readonly (infer U)[]
      ? Holds<U>
      : T extends object
        ? { [P in keyof T]-?: Extract<T[P], AnExpr> extends never ? never : true }[keyof T]
        : never;

type Slots<N> = N extends unknown ? { [P in keyof N]-?: true extends Holds<N[P]> ? P : never }[keyof N] : never;

/** One rule for each operand slot of a node type N; a function where it
 * depends on the operation the node names (`i`: the index in a list). */
export type SlotRules<N> = { [P in Slots<N>]: Rule | ((node: N, i: number) => Rule) };

/** The same rule for every key given. */
export function every<const K extends string>(rule: Rule, keys: readonly K[]): Record<K, Rule> {
  return Object.fromEntries(keys.map((k) => [k, rule])) as Record<K, Rule>;
}

/** Does the check have to act on this rule? */
export function acts(rule: Rule): rule is LateRule | Missing {
  return typeof rule === "object" || LATE.has(rule);
}
