/* Checks which operands of a program the WasmGC emitter evaluates, and in
 * which order, against the source.
 *
 * JavaScript evaluates every operand of an expression once, left to right.
 * The frontend (a helper that binds some operands and not others, a
 * lowering that decides an option from its type and forgets to run it) and
 * the emitter (a libCall that walks its operands in its own order) can each
 * break that. What the emitter walks is what runs, in that order: within
 * one expression the code is straight-line, arms apart. So the walk is
 * recorded, and each statement of the source compared with it:
 *   - effects (a call, `new`, an assignment, `++`, `await`, `yield`) run in
 *     the source's order;
 *   - a variable is read on the right side of an effect that writes it;
 *   - the length of a tuple that shares its storage with an array, which
 *     any call can change (SEMANTICS.md S164), is read on the right side
 *     of every effect;
 *   - an operand that runs code of the program's own is not dropped.
 *
 * What it cannot see:
 *   - WHEN the contents of a value are read. An operand evaluated at its
 *     place and copied there looks right, though Node reads the object at
 *     the call, after a later operand has changed it (GH #873: a child
 *     process's `env`).
 *   - code a value's conversion runs (a `valueOf`), or a getter's read.
 *   - order across the statements a lowering makes from one construct (a
 *     constructor's defaults and field initializers).
 *   - a dropped operand that Node evaluates only on a condition (an arm of
 *     `?:`, the right of `&&`): folding an arm that cannot run is right,
 *     and the walk does not say why the arm is missing. Nor one in a
 *     statement the emitter never reached, or beside a named stop.
 *   - a dropped call of anything but a function the file itself declares:
 *     the lowering answers some library calls (`promisify(f)`) with no code.
 *   - a lowering no row reaches.
 * Rows compared with Node cover those. */
import ts from "typescript5";
import { Assembler } from "../src/backend/wasm/emitter.js";
import type { SrcLoc } from "../src/ir/nodes.js";

interface Event {
  kind: string;
  loc: SrcLoc;
}

/** One statement the emitter walked, with the expressions evaluated in it
 * (not those of the statements nested in it) in the order they end. */
export interface Walk {
  stmt: Walked;
  /** The walk this statement is nested in. */
  outer: Walk | null;
  /** The emitter's state for the function it is in: one per emitted copy
   * of a function. */
  fn: object;
  events: Event[];
}

type Walked = { kind: string; loc?: SrcLoc };
type Walker = (this: Assembler, node: Walked) => void;

/** Runs `compile` and returns its result, with what the emitter evaluated,
 * per statement. Compilations that overlap would mix, so callers run one at
 * a time. */
export async function traceEvaluation<T>(compile: () => Promise<T>): Promise<{ result: T; trace: Walk[] }> {
  const proto = Assembler.prototype as unknown as Record<string, Walker>;
  const { walkExpr, walkExprValue, walkStmt } = proto as { walkExpr: Walker; walkExprValue: Walker; walkStmt: Walker };
  const trace: Walk[] = [];
  let open: Walk | null = null;
  let inExpr = 0;
  const note = (n: Walked): void => {
    if (n.loc !== undefined) open?.events.push({ kind: n.kind, loc: n.loc });
  };
  const expr = (walk: Walker): Walker => function (e) {
    inExpr++;
    try {
      walk.call(this, e);
    } finally {
      inExpr--;
    }
    note(e);
  };
  proto["walkExpr"] = expr(walkExpr);
  proto["walkExprValue"] = expr(walkExprValue);
  proto["walkStmt"] = function (s) {
    if (inExpr > 0) {
      walkStmt.call(this, s);
      note(s);
      return;
    }
    const outer = open;
    open = { stmt: s, outer, fn: (this as unknown as { fn: object }).fn, events: [] };
    trace.push(open);
    try {
      walkStmt.call(this, s);
      note(s);
    } finally {
      open = outer;
    }
  };
  try {
    return { result: await compile(), trace };
  } finally {
    Object.assign(proto, { walkExpr, walkExprValue, walkStmt });
  }
}

/** Nodes that only read or build: the ones a call's or a write's source
 * range may also carry without being its effect. */
const QUIET = new Set(["varRef", "numLit", "strLit", "boolLit", "unitLit", "selfRef", "classRef", "closure", "tupleLength", "recordGet", "fieldGet", "upcast", "tupleOpen"]);

/** The statement that ends the program by name: a construct with no
 * lowering stands behind it, its operands with it. */
const STOP = "runtimeFence";

const isAssignment = (n: ts.Node): n is ts.BinaryExpression =>
  ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

const isStep = (n: ts.Node): n is ts.PrefixUnaryExpression | ts.PostfixUnaryExpression =>
  (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
  (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken);

function hasEffect(n: ts.Node): boolean {
  return ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isAwaitExpression(n) || ts.isYieldExpression(n) ||
    ts.isTaggedTemplateExpression(n) || isStep(n) || isAssignment(n);
}

/** Does JavaScript evaluate `a` before `b`, neither inside the other? In
 * source order, but for a pattern's defaults and keys, which come after
 * the value it takes apart. */
function evaluatedFirst(a: ts.Node, b: ts.Node): boolean {
  const inPattern = (n: ts.Node, other: ts.Node): boolean => {
    for (let at = n; at.parent !== undefined; at = at.parent) {
      const p = at.parent;
      const holds = (e: ts.Node | undefined): boolean => e !== undefined && ts.findAncestor(other, (x) => x === e) !== undefined;
      if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) && at === p.name && !ts.isIdentifier(at) && holds(p.initializer)) return true;
      if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && at === p.left &&
        (ts.isArrayLiteralExpression(at) || ts.isObjectLiteralExpression(at)) && holds(p.right)) return true;
    }
    return false;
  };
  if (inPattern(a, b)) return false;
  return a.getEnd() <= b.getStart() || inPattern(b, a);
}

const functionOf = (n: ts.Node): ts.Node | undefined => ts.findAncestor(n.parent, ts.isFunctionLike);

/** The statement `n` is evaluated in (never a block). */
const statementOf = (n: ts.Node): ts.Node | undefined => ts.findAncestor(n, (x) => ts.isStatement(x) && !ts.isBlock(x));

/** What the source says, once per file: its effects by range, the
 * functions it declares by name, and the variables each effect writes. */
class SourceEffects {
  readonly effects = new Map<string, ts.Node>();
  readonly reads = new Map<string, ts.Identifier>();
  readonly lengths = new Map<string, ts.PropertyAccessExpression>();
  private readonly functions = new Map<string, ts.Node>();
  private readonly written = new Set<string>();

  constructor(readonly source: ts.SourceFile) {
    const visit = (n: ts.Node): void => {
      if (ts.isTypeNode(n)) return;
      if (hasEffect(n)) this.effects.set(key(n.getStart(source), n.getEnd()), n);
      if (ts.isPropertyAccessExpression(n) && n.name.text === "length") this.lengths.set(key(n.getStart(source), n.getEnd()), n);
      if (ts.isFunctionDeclaration(n) && n.name !== undefined && n.body !== undefined) this.functions.set(n.name.text, n);
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer !== undefined &&
        (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) this.functions.set(n.name.text, n.initializer);
      const target = isStep(n) ? n.operand : isAssignment(n) ? n.left : undefined;
      if (target !== undefined && ts.isIdentifier(target)) this.written.add(target.text);
      ts.forEachChild(n, visit);
    };
    visit(source);
    const readsOf = (n: ts.Node): void => {
      if (ts.isTypeNode(n)) return;
      if (ts.isIdentifier(n) && this.written.has(n.text) && isRead(n)) this.reads.set(key(n.getStart(source), n.getEnd()), n);
      ts.forEachChild(n, readsOf);
    };
    readsOf(source);
  }

  /** May running `effect` write the variable `name`: in itself, or in a
   * function of the file it calls? */
  writes(effect: ts.Node, name: string): boolean {
    const seen = new Set<ts.Node>();
    const scan = (n: ts.Node, inside: boolean): boolean => {
      if (ts.isTypeNode(n)) return false;
      if (!inside && ts.isFunctionLike(n)) return false;
      const target = isStep(n) ? n.operand : isAssignment(n) ? n.left : undefined;
      if (target !== undefined && ts.isIdentifier(target) && target.text === name) return true;
      const callee = ts.isCallExpression(n) && ts.isIdentifier(n.expression) ? this.functions.get(n.expression.text) : undefined;
      if (callee !== undefined && !seen.has(callee)) {
        seen.add(callee);
        if (ts.forEachChild(callee, (c) => scan(c, false) || undefined) === true) return true;
      }
      return ts.forEachChild(n, (c) => scan(c, false) || undefined) === true;
    };
    return scan(effect, true);
  }

  /** Does `n` always run the program's own code where its statement runs:
   * a write, or a call of a function the file declares, on no condition? */
  mustRun(n: ts.Node): boolean {
    if (ts.isCallExpression(n) ? !(ts.isIdentifier(n.expression) && this.functions.has(n.expression.text)) : !isStep(n) && !isAssignment(n)) return false;
    for (let at = n; at.parent !== undefined && !ts.isStatement(at); at = at.parent) {
      const p = at.parent;
      if (ts.isFunctionLike(p) || ts.isClassLike(p)) return false;
      if (ts.isConditionalExpression(p) && at !== p.condition) return false;
      if (ts.isBinaryExpression(p) && at === p.right && CONDITIONAL.has(p.operatorToken.kind)) return false;
      if ((ts.isBindingElement(p) || ts.isParameter(p)) && at === p.initializer) return false;
      if (ts.isOptionalChain(p)) return false;
      if (ts.isEnumMember(p) || ts.isForStatement(p) || ts.isIterationStatement(p, false)) return false;
    }
    return true;
  }
}

const CONDITIONAL = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

const key = (start: number, end: number): string => `${start}:${end}`;

/** Is the identifier `n` a variable's plain read (not a name, a key or a
 * write's target)? */
function isRead(n: ts.Identifier): boolean {
  const p = n.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === n) return false;
  if (ts.isPropertyAssignment(p) && p.name === n) return false;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionLike(p)) && p.name === n) return false;
  if (isStep(p)) return false;
  return !(isAssignment(p) && p.left === n);
}

interface Group {
  at: ts.Node;
  events: Event[];
}

/** The events of each statement of `source` (a helper's carry the location
 * of the code it was made for, which may be another's), together where the lowering
 * made several of one. A statement walked twice (a region emitted for a
 * closed and an open tuple, a `finally` copied to each way out, a function
 * emitted twice) is two. */
function perStatement(source: ts.SourceFile, trace: readonly Walk[]): Group[] {
  const statementAt = (loc: SrcLoc): ts.Node => {
    let found: ts.Node = source;
    const visit = (n: ts.Node): void => {
      if (n.getStart(source) > loc.start || n.getEnd() < loc.end) return;
      if (ts.isStatement(n) && !ts.isBlock(n)) found = n;
      ts.forEachChild(n, visit);
    };
    visit(source);
    return found;
  };
  const out: Group[] = [];
  const last = new Map<Walk | null, { at: ts.Node; fn: object; walked: Set<Walked>; events: Event[] }>();
  const sourceOf = (w: Walk): ts.Node | null =>
    w.stmt.loc === undefined || w.stmt.loc.file !== source.fileName ? null : statementAt(w.stmt.loc);
  for (const walk of trace) {
    const { stmt, fn, events } = walk;
    const at = sourceOf(walk);
    if (at === null) continue;
    // A block or an `if` the lowering put around part of the statement is
    // no place of its own.
    let outer = walk.outer;
    while (outer !== null && outer.fn === fn && sourceOf(outer) === at) outer = outer.outer;
    let group = last.get(outer);
    if (group === undefined || group.at !== at || group.fn !== fn || at === source || group.walked.has(stmt)) {
      group = { at, fn, walked: new Set(), events: [] };
      last.set(outer, group);
      out.push(group);
    }
    group.walked.add(stmt);
    group.events.push(...events);
  }
  return out;
}

/** Where `trace` evaluates an operand of `source` out of the source's
 * order, or never, one line each. */
export function evalOrderFaults(source: ts.SourceFile, trace: readonly Walk[]): string[] {
  const facts = new SourceEffects(source);
  const faults = new Set<string>();
  const say = (n: ts.Node): string => `\`${n.getText(source)}\` (line ${source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1})`;
  // Every effect the emitter reached, by range, wherever it filed it.
  const ran = new Set<string>();
  const reached = new Set<ts.Node>();
  const stopped = new Set<ts.Node>();
  for (const { at, events } of perStatement(source, trace)) {
    if (at !== source) reached.add(at);
    const first = new Map<ts.Node, number>();
    const reads = new Map<ts.Identifier, number>();
    const lengths: { node: ts.Node; at: number }[] = [];
    events.forEach(({ kind, loc }, i) => {
      if (kind === STOP) stopped.add(at);
      if (loc.file !== source.fileName) return;
      const k = key(loc.start, loc.end);
      const effect = facts.effects.get(k);
      if (effect !== undefined && !QUIET.has(kind)) {
        ran.add(k);
        if (!first.has(effect)) first.set(effect, i);
      }
      const read = kind === "varRef" ? facts.reads.get(k) : undefined;
      if (read !== undefined && !reads.has(read)) reads.set(read, i);
      const length = kind === "tupleLength" ? facts.lengths.get(k) : undefined;
      if (length !== undefined) lengths.push({ node: length, at: i });
    });
    const apart = (a: ts.Node, b: ts.Node): boolean => functionOf(a) !== functionOf(b) || statementOf(a) !== statementOf(b);
    for (const [a, i] of first) {
      for (const [b, j] of first) {
        if (i > j && !apart(a, b) && evaluatedFirst(a, b)) faults.add(`${say(a)} runs after ${say(b)}`);
      }
      for (const [read, j] of reads) {
        if (apart(a, read) || !facts.writes(a, read.text)) continue;
        if (evaluatedFirst(read, a) && j > i) faults.add(`${say(read)} is read after ${say(a)}`);
        if (evaluatedFirst(a, read) && j < i) faults.add(`${say(read)} is read before ${say(a)}`);
      }
      for (const { node, at: j } of lengths) {
        if (functionOf(a) !== functionOf(node)) continue;
        if (evaluatedFirst(node, a) && j > i) faults.add(`${say(node)} is read after ${say(a)}`);
        if (evaluatedFirst(a, node) && j < i) faults.add(`${say(node)} is read before ${say(a)}`);
      }
    }
  }
  for (const [k, n] of facts.effects) {
    if (ran.has(k) || !facts.mustRun(n)) continue;
    const at = statementOf(n);
    if (at !== undefined && reached.has(at) && !stopped.has(at)) faults.add(`${say(n)} never runs`);
  }
  return [...faults];
}
