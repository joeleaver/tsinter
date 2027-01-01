/* Tests for a missing value that the lowering around them does not see
 * (GH #1199, SEMANTICS.md S119).
 *
 * Much of the lowering decides by the form a value has: a literal is folded, a
 * plain read may be dropped, repeated or read later, anything else is
 * held, kept for its effects, or refused. A test put around a plain read, or
 * ahead of a constant, would change those answers, and with them which
 * programs compile. So where a lowering makes a value that would be one of
 * these without its test, the value keeps the form it has without it, and
 * carries the test under a symbol. No check of a node's kind and no walk
 * over its keys meets that; `{ ...e }` copies it.
 *
 * What a place decides is so the same with and without tests. A place that
 * leaves a value out, or evaluates another one before it, has one thing to do
 * besides: hand the tests on (inPlaceOf, testedNow, testsInPlace).
 *
 * placeTests puts them into the program once every pass that decides by form
 * has run. The passes in between that rewrite each read of a variable, a
 * field or a tuple's length ask for them by name (childKeys).
 *
 * What is carried is a test of a plain read (withTest), and the condition a
 * test depends on, which could be dropped as well: a pass that looks for
 * calls or writes misses nothing by not seeing it. */
import type { IrExpr, IrFunction, IrStmt } from "../../../ir/nodes.js";
import { F64 } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { copyRead } from "./undef-values.js";

const AHEAD = Symbol("tests ahead");
const BEHIND = Symbol("test behind");

type Node = Record<string | symbol, unknown>;

/** The tests `e` itself carries, not its operands. */
const ownTests = (e: object): readonly IrStmt[] => ((e as Node)[AHEAD] as readonly IrStmt[] | undefined) ?? [];

/** The tests that run once a value is evaluated, which `localId` holds then. */
type Behind = { localId: string; tests: readonly IrStmt[] };
const testBehind = (e: object): Behind | undefined => (e as Node)[BEHIND] as Behind | undefined;

/** `e`, carrying `tests`, which run ahead of it. (The same node: what the
 * lowering has noted for it stays noted.) */
function withTests<T extends IrExpr>(e: T, tests: readonly IrStmt[]): T {
  return tests.length === 0 ? e : Object.assign(e, { [AHEAD]: [...tests, ...ownTests(e)] });
}

/** `e`, carrying `test`: a `present` around a plain read, whose value nothing uses. */
export function withTest<T extends IrExpr>(e: T, test: IrExpr): T {
  return test.kind === "present" ? withTests(e, [testStmt(test)]) : e;
}

/** (What it reads is a copy: it can be the very value that carries it.) */
const testStmt = (test: IrExpr & { kind: "present" }): IrStmt => ({ kind: "exprStmt", expr: { ...test, value: untested(copied(test.value)), only: "test" }, loc: test.loc });

/** `e`, which is no plain read, carrying what runs right after it: the test
 * `test` answers, given a read of its value, or the statements it does. */
export function withTestBehind(L: Lowerer, e: IrExpr, test: (read: IrExpr) => IrExpr | IrStmt[]): IrExpr {
  const localId = L.declareHiddenLocal("%tested", e.type).id;
  const made = test({ kind: "varRef", localId, type: e.type, loc: e.loc });
  const tests = Array.isArray(made) ? made : made.kind === "present" ? [testStmt(made)] : [];
  if (tests.length === 0) return e;
  const inner = testBehind(e) === undefined ? e : ({ kind: "seqExpr", stmts: [], result: e, type: e.type, loc: e.loc } satisfies IrExpr);
  return Object.assign(inner, { [BEHIND]: { localId, tests } satisfies Behind });
}

/** The keys that hold what evaluating `node` evaluates, for a walk over them. */
const parts = (node: object): string[] => Object.keys(node).filter((k) => k !== "type" && k !== "loc" && k !== "tupleOf");

/** Does evaluating `e` run a test it carries, or one its operands do? */
export function carriesTests(e: unknown): boolean {
  if (e === null || typeof e !== "object") return false;
  if (Array.isArray(e)) return e.some(carriesTests);
  return ownTests(e).length > 0 || testBehind(e) !== undefined || parts(e).some((k) => carriesTests((e as Node)[k]));
}

const zeroAt = (loc: IrExpr["loc"]): IrExpr => ({ kind: "numLit", value: 0, type: F64, loc });

/** The tests of `then`, run where `cond` holds, and those of `else_` where not. */
export function testsWhere(cond: IrExpr, then: IrExpr | null, else_: IrExpr | null): IrStmt[] {
  const { loc } = cond;
  const [yes, no] = [then, else_].map((side) => withTests(zeroAt(loc), side === null ? [] : testsOf(side))) as [IrExpr, IrExpr];
  if (!carriesTests(yes) && !carriesTests(no)) return testsOf(cond);
  return [{ kind: "exprStmt", expr: { kind: "ternary", cond: copied(cond), then: yes, else_: no, type: F64, loc }, loc }];
}

/** The tests evaluating `e` runs, in their order, and nothing else of it but
 * the conditions some depend on. */
function testsOf(e: IrExpr): IrStmt[] {
  if (!carriesTests(e)) return [];
  const inner = (): IrStmt[] => {
    if (e.kind === "logical") return e.op === "&&" ? testsWhere(e.left, e.right, null) : testsWhere(e.left, null, e.right);
    if (e.kind === "ternary") return testsWhere(e.cond, e.then, e.else_);
    const found: IrStmt[] = [];
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) n.forEach(visit);
      else if (typeof (n as Node)["kind"] === "string") found.push(...testsOf(n as IrExpr));
      else parts(n).forEach((k) => visit((n as Node)[k]));
    };
    parts(e).forEach((k) => visit((e as unknown as Node)[k]));
    return found;
  };
  const behind = testBehind(e);
  if (behind === undefined) return [...ownTests(e), ...inner()];
  // (They may read the value.)
  return [...ownTests(e), { kind: "varDecl", localId: behind.localId, init: bare(copied(e)), loc: e.loc }, ...behind.tests];
}

/** A copy of `e` and all it evaluates, tests included: `e` stays where it is. */
function copied<T>(e: T): T {
  if (e === null || typeof e !== "object") return e;
  if (Array.isArray(e)) return e.map(copied) as T;
  const out = copyRead(e as unknown as IrExpr) as unknown as Node;
  for (const k of parts(out)) out[k] = copied(out[k]);
  return out as T;
}

/** `e` without the tests it carries itself. */
function bare(e: IrExpr): IrExpr {
  const out = copyRead(e) as unknown as Node;
  delete out[AHEAD];
  delete out[BEHIND];
  return out as unknown as IrExpr;
}

/** The tests of `e` as a statement, for a place that leaves `e` out or
 * evaluates it later; none where it has none. Its number carries them: a
 * pass over the statement meets no read. */
export function runTests(e: IrExpr): IrStmt[] {
  const tests = testsOf(e);
  return tests.length === 0 ? [] : [{ kind: "exprStmt", expr: withTests(zeroAt(e.loc), tests), loc: e.loc }];
}

/** What a statement of runTests runs; null for any other. */
const testsRun = (s: unknown): readonly IrStmt[] | null => {
  const x = s as IrStmt | null;
  return x?.kind === "exprStmt" && x.expr.kind === "numLit" && ownTests(x.expr).length > 0 ? ownTests(x.expr) : null;
};
export const runsTestsOnly = (s: IrStmt): boolean => testsRun(s) !== null;

/** `e`, for a place that reads it later than Node: its tests run now, in `stmts`. */
export function testedNow(e: IrExpr, stmts: IrStmt[]): IrExpr {
  stmts.push(...runTests(e));
  return untested(e);
}

/** `result` after `stmts`. Where those only run tests it carries them, and is
 * what it is without them. */
export function afterStmts(stmts: IrStmt[], result: IrExpr, loc: IrExpr["loc"]): IrExpr {
  return stmts.every(runsTestsOnly)
    ? withTests(result, stmts.flatMap((s) => testsRun(s)!))
    : { kind: "seqExpr", stmts, result, type: result.type, loc };
}

/** `e`, which carries no test any more, nor do its operands: they run elsewhere. */
export function untested<T>(e: T): T {
  if (e === null || typeof e !== "object" || !carriesTests(e)) return e;
  if (Array.isArray(e)) e.forEach(untested);
  else {
    delete (e as Node)[AHEAD];
    delete (e as Node)[BEHIND];
    for (const k of parts(e)) untested((e as Node)[k]);
  }
  return e;
}

/** `result`, which stands where the values `leftOut` would be evaluated, one
 * after the other: with their tests. */
export function inPlaceOf<T extends IrExpr>(leftOut: IrExpr | readonly IrExpr[], result: T): T {
  return withTests(result, (Array.isArray(leftOut) ? leftOut : [leftOut as IrExpr]).flatMap(testsOf));
}

/** The operands of one operation, in Node's order, for a place that evaluates
 * some of them ahead of others (`ahead`: which) and reads the rest later.
 * The tests of a value read later run at its place: ahead of the next value
 * that is evaluated there. */
export function testsInPlace(operands: readonly IrExpr[], ahead: (e: IrExpr, i: number) => boolean): IrExpr[] {
  let last = -1;
  operands.forEach((e, i) => {
    if (ahead(e, i)) last = i;
  });
  if (last < 0 || !operands.slice(0, last).some(carriesTests)) return [...operands];
  let waiting: IrStmt[] = [];
  return operands.map((e, i) => {
    if (i > last) return e;
    if (ahead(e, i)) {
      const now = withTests(e, waiting);
      waiting = [];
      return now;
    }
    waiting.push(...testsOf(e));
    return untested(e);
  });
}

/** The tests that run ahead of anything in `e`, which its operands don't
 * carry (for a place that takes `e` apart). */
export const testsAhead = (e: IrExpr): IrStmt[] => (ownTests(e).length === 0 ? [] : runTests(withTests(zeroAt(e.loc), ownTests(e))));

/** `node`'s keys, for a pass that rewrites what it evaluates in place: with
 * those its tests are under. */
export function childKeys(node: Record<string, unknown>): string[] {
  // (Typed as the names they are used like.)
  const own = [AHEAD, BEHIND].filter((k) => k in node) as unknown as string[];
  return own.length > 0 ? [...own, ...Object.keys(node)] : Object.keys(node);
}

/** `now`, which a pass puts in the place of `was`: with the tests `was`
 * itself carries, not those of its operands. */
export function standingFor<T extends IrExpr>(was: object, now: T): T {
  const out = withTests(now, ownTests(was));
  const behind = testBehind(was);
  return behind === undefined ? out : Object.assign(out, { [BEHIND]: behind });
}

/** Puts every test carried in `functions` into the program: ahead of its value. */
export function placeTests(functions: readonly IrFunction[]): void {
  /** What stands in a node's place. */
  const done = new Map<object, unknown>();
  const place = (n: unknown): unknown => {
    if (n === null || typeof n !== "object") return n;
    if (done.has(n)) return done.get(n);
    done.set(n, n);
    if (Array.isArray(n)) {
      for (let i = 0; i < n.length; i++) {
        const tests = testsRun(n[i]);
        if (tests !== null) n.splice(i--, 1, ...tests);
        else n[i] = place(n[i]);
      }
      return n;
    }
    const node = n as Node;
    const ahead = [...ownTests(n)];
    const behind = testBehind(n);
    delete node[AHEAD];
    delete node[BEHIND];
    for (const k of Object.keys(node)) if (k !== "type" && k !== "loc") node[k] = place(node[k]);
    if (ahead.length === 0 && behind === undefined) return n;
    let result = n as IrExpr;
    const { type, loc } = result;
    const stmts = place(ahead) as IrStmt[];
    if (behind !== undefined) {
      stmts.push({ kind: "varDecl", localId: behind.localId, init: result, loc }, ...(place([...behind.tests]) as IrStmt[]));
      result = { kind: "varRef", localId: behind.localId, type, loc };
    }
    const now: IrExpr = { kind: "seqExpr", stmts, result, type, loc };
    done.set(n, now);
    return now;
  };
  for (const fn of functions) place(fn.body);
}
