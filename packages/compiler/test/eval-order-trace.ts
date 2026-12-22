/* Checks the order in which the WasmGC emitter evaluates a program's tuple
 * lengths and the calls and writes around them, against the source.
 *
 * A tuple that shares its storage with an array has a length that a call
 * can change (SEMANTICS.md S164), so a length read ahead of an operand
 * that JavaScript evaluates first, or behind one it evaluates later, is a
 * wrong answer waiting for a program that shows it. Both the frontend
 * (a helper that binds some operands and not others) and the emitter (a
 * libCall that walks its operands in its own order) can cause it. What the
 * emitter walks is what runs, in that order: within one expression the
 * code is straight-line, arms apart. So the walk is recorded, and each
 * length compared with every call, `new`, assignment, `++`, `await` and
 * `yield` of the same statement.
 *
 * What it does not see: code a value's conversion runs (a `valueOf`), and
 * order across statements the lowering makes from one construct (a
 * constructor's defaults and field initializers). Rows cover those. */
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

function hasEffect(n: ts.Node): boolean {
  if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isAwaitExpression(n) || ts.isYieldExpression(n) || ts.isTaggedTemplateExpression(n)) return true;
  if (ts.isPostfixUnaryExpression(n)) return true;
  if (ts.isPrefixUnaryExpression(n)) return n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken;
  return ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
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

/** The events of each statement of `source`, together where the lowering
 * made several of one. A statement walked twice (a region emitted for a
 * closed and an open tuple, a `finally` copied to each way out, a function
 * emitted twice) is two. */
function perStatement(source: ts.SourceFile, trace: readonly Walk[]): Event[][] {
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
  const out: Event[][] = [];
  const last = new Map<Walk | null, { at: ts.Node; fn: object; walked: Set<Walked>; events: Event[] }>();
  for (const { stmt, outer, fn, events } of trace) {
    if (stmt.loc === undefined || stmt.loc.file !== source.fileName) continue;
    const at = statementAt(stmt.loc);
    let group = last.get(outer);
    if (group === undefined || group.at !== at || group.fn !== fn || at === source || group.walked.has(stmt)) {
      group = { at, fn, walked: new Set(), events: [] };
      last.set(outer, group);
      out.push(group.events);
    }
    group.walked.add(stmt);
    group.events.push(...events);
  }
  return out;
}

/** The lengths of `source` that `trace` evaluates on the wrong side of an
 * effect, one line each. */
export function lengthOrderFaults(source: ts.SourceFile, trace: readonly Walk[]): string[] {
  const effects = new Map<string, ts.Node>();
  const lengths = new Map<string, ts.Node>();
  const key = (start: number, end: number): string => `${start}:${end}`;
  const visit = (n: ts.Node): void => {
    const at = key(n.getStart(source), n.getEnd());
    if (hasEffect(n)) effects.set(at, n);
    if (ts.isPropertyAccessExpression(n) && n.name.text === "length") lengths.set(at, n);
    ts.forEachChild(n, visit);
  };
  visit(source);
  const faults = new Set<string>();
  const say = (n: ts.Node): string => `\`${n.getText(source)}\` (line ${source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1})`;
  for (const events of perStatement(source, trace)) {
    const first = new Map<ts.Node, number>();
    const reads: { at: number; node: ts.Node }[] = [];
    events.forEach(({ kind, loc }, at) => {
      if (loc.file !== source.fileName) return;
      const k = key(loc.start, loc.end);
      const effect = effects.get(k);
      if (effect !== undefined && !QUIET.has(kind) && !first.has(effect)) first.set(effect, at);
      const read = kind === "tupleLength" ? lengths.get(k) : undefined;
      if (read !== undefined) reads.push({ at, node: read });
    });
    for (const { at, node } of reads) {
      for (const [effect, done] of first) {
        if (functionOf(effect) !== functionOf(node)) continue;
        if (evaluatedFirst(node, effect) && at > done) faults.add(`${say(node)} is read after ${say(effect)}`);
        if (evaluatedFirst(effect, node) && at < done) faults.add(`${say(node)} is read before ${say(effect)}`);
      }
    }
  }
  return [...faults];
}
