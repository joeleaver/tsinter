/* The static type of a dynamic receiver's method call (own-or-builtin.ts).
 *
 * `v.trim()` on an untyped `v` is a string when `v` holds one, and whatever
 * the object's own `trim` answers otherwise, so its result is dynamic. Some
 * constructs only lower over a static type (`rec[v.trim()]`,
 * `nums[v.search(re)]`, `f(...v.split(","))`). Which ones is decided all over
 * the lowering, so it is not predicted here: a construct that refuses, with
 * such results among its operands, is lowered once more with those calls
 * typed as the built-in's. A typed call checks an own method's result where
 * the call runs and stops by name when it is of another type. Everywhere
 * else the result stays dynamic, and an own method's is Node's.
 *
 * A call the refusing expression contains is retried at that expression
 * (retryTyped, from Lowerer.lowerExpr). One that reaches it through a
 * variable (`const n = v.search(re); nums[n]`, `for (const x of
 * v.split(","))`) is lowered again from the statement that makes the call:
 * the statement list holding it rewinds (OwnResultRewind, from lowerStmts).
 * Where the typed form refuses as well, the calls go back to dynamic. Each
 * construct asks for each call once, so the retries end. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";

interface OwnResults {
  /** The calls lowered with a dynamic result that has a built-in type. */
  sites: Set<ts.Node>;
  /** The calls typed as the built-in's, each with the constructs that asked. */
  typed: Map<ts.Node, Set<ts.Node>>;
  /** Every call a construct has asked for. */
  asked: Map<ts.Node, Set<ts.Node>>;
  /** Calls whose typing changed after they were lowered. */
  stale: Set<ts.Node>;
}

const states = new WeakMap<Lowerer, OwnResults>();

function stateOf(L: Lowerer): OwnResults {
  let s = states.get(L);
  if (s === undefined) states.set(L, (s = { sites: new Set(), typed: new Map(), asked: new Map(), stale: new Set() }));
  return s;
}

/** Does a construct need `call`'s static type? If not, its result is dynamic. */
export function ownResultTyped(L: Lowerer, call: ts.Node): boolean {
  const s = stateOf(L);
  s.sites.add(call);
  return s.typed.has(call);
}

/** The dynamic calls whose results can reach `node`: the ones written in it,
 * and the ones behind the variables it names. */
function callsReaching(L: Lowerer, node: ts.Node): Set<ts.Node> {
  const s = states.get(L);
  const out = new Set<ts.Node>();
  if (s === undefined || s.sites.size === 0) return out;
  const seen = new Set<ts.Node>();
  const visit = (n: ts.Node): void => {
    if (seen.has(n)) return;
    seen.add(n);
    // Another statement list answers for its own constructs.
    if (ts.isBlock(n) && n !== node) return;
    if (s.sites.has(n) && !s.typed.has(n)) out.add(n);
    if (ts.isIdentifier(n)) {
      const from = sourceOfVariable(L, n);
      if (from !== null) visit(from);
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/** The expression a variable takes its static type from: its initializer,
 * the iterable of its `for...of`, or the receiver of the call its callback
 * is handed to. */
function sourceOfVariable(L: Lowerer, id: ts.Identifier): ts.Expression | null {
  const p = id.parent;
  if (p !== undefined && ts.isPropertyAccessExpression(p) && p.name === id) return null;
  if (p !== undefined && ts.isPropertyAssignment(p) && p.name === id) return null;
  const sym = L.resolveValueSymbol(id);
  let d: ts.Node | undefined = sym !== null ? L.checker.valueDeclarationOf(sym) : undefined;
  while (d !== undefined && (ts.isBindingElement(d) || ts.isObjectBindingPattern(d) || ts.isArrayBindingPattern(d))) d = d.parent;
  if (d === undefined) return null;
  if (ts.isVariableDeclaration(d)) {
    if (d.initializer !== undefined) return d.initializer;
    const loop = d.parent?.parent;
    return loop !== undefined && ts.isForOfStatement(loop) ? loop.expression : null;
  }
  if (!ts.isParameter(d)) return null;
  const fn = d.parent;
  const call = fn.parent;
  if (call === undefined || !ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return null;
  return call.arguments.some((a) => a === (fn as ts.Node)) ? call.expression.expression : null;
}

/** Can `node`'s value come from a call whose result is dynamic only because
 * its receiver may have a method of its own? */
export function fromOwnResult(L: Lowerer, node: ts.Node): boolean {
  return callsReaching(L, node).size > 0;
}

/** `node` refused. True when that changed how a call it needs is typed: the
 * calls now typed for it, or back to dynamic when typing them did not help. */
function refused(L: Lowerer, node: ts.Node): boolean {
  const s = states.get(L);
  if (s === undefined || s.sites.size === 0) return false;
  // What it asked for has yet to be lowered again.
  if ([...(s.asked.get(node) ?? [])].some((c) => s.stale.has(c))) return false;
  const reaching = callsReaching(L, node);
  let asked = s.asked.get(node);
  const fresh = [...reaching].filter((c) => asked?.has(c) !== true);
  if (fresh.length > 0) {
    if (asked === undefined) s.asked.set(node, (asked = new Set()));
    for (const c of fresh) {
      asked.add(c);
      s.typed.set(c, new Set([node]));
      s.stale.add(c);
    }
    return true;
  }
  let changed = false;
  for (const c of asked ?? []) {
    const by = s.typed.get(c);
    if (by === undefined || !by.delete(node) || by.size > 0) continue;
    s.typed.delete(c);
    s.stale.add(c);
    changed = true;
  }
  return changed;
}

/** Asks for the static type of the calls behind `node`, which a lowering is
 * about to stop at run time for want of it. True when that changed one: the
 * caller refuses, and the retry lowers `node` again. */
export const askTyped = refused;

const within = (n: ts.Node, from: ts.Node, to: ts.Node = from): boolean =>
  from.pos <= n.pos && n.end <= to.end && n.getSourceFile() === from.getSourceFile();

/** What a lowering has reported, to take back when it runs again. */
interface Reported {
  diags: number;
  fences: number;
  counted: number;
}

const reported = (L: Lowerer): Reported => ({
  diags: (L.diagSink ?? L.diags).length,
  fences: L.runtimeFences.length,
  counted: L.runtimeFences.countedLength,
});

/** Takes back what lowering `from`..`to` reported about its own source since
 * `mark`. A declaration elsewhere reports once, so its report stays. */
function takeBack(L: Lowerer, mark: Reported, from: ts.Node, to: ts.Node): void {
  const sink = L.diagSink ?? L.diags;
  const file = from.getSourceFile().fileName;
  const here = (d: ScrDiagnostic): boolean => d.loc.file === file && from.pos <= d.loc.start && d.loc.start < to.end;
  sink.push(...sink.splice(mark.diags).filter((d) => !here(d)));
  L.runtimeFences.takeBack(mark, { file, start: from.pos, end: to.end });
}

/** Refusals waiting for a statement list to rewind: nothing around them asks. */
const waiting = new WeakSet<object>();
/** Refusals that typing the calls behind a variable did not help. The whole
 * statement asks once more; what is between does not (each asking lowers a
 * statement list again). */
const unhelped = new WeakSet<object>();

/** Lowers `node`, again when it refuses for want of a static type. */
export function retryTyped(L: Lowerer, node: ts.Expression, lower: () => IrExpr): IrExpr {
  for (;;) {
    const mark = reported(L);
    try {
      return lower();
    } catch (e) {
      if (!(e instanceof PoisonError) || waiting.has(e)) throw e;
      const s = states.get(L);
      if (s === undefined || s.sites.size === 0) throw e;
      const apart = [...callsReaching(L, node), ...(s.asked.get(node) ?? [])].some((c) => !within(c, node));
      if (apart && unhelped.has(e)) throw e;
      const changed = refused(L, node);
      if (apart) (changed ? waiting : unhelped).add(e);
      if (apart || !changed) throw e;
      // Every changed call is in `node`, which is lowered again whole.
      for (const c of s.stale) if (within(c, node)) s.stale.delete(c);
      takeBack(L, mark, node, node);
    }
  }
}

/** One statement list's retries: a call behind a variable is typed where the
 * list makes it, and the statements from there on lower again. */
export class OwnResultRewind {
  private readonly marks: (Reported & { out: number; names: number })[] = [];

  constructor(
    private readonly L: Lowerer,
    private readonly stmts: readonly ts.Statement[],
    private readonly out: IrStmt[],
    private readonly frame: Map<ts.Symbol, unknown>,
  ) {}

  /** The list is about to lower its statement `i`. */
  enter(i: number): void {
    this.marks[i] = { ...reported(this.L), out: this.out.length, names: this.frame.size };
  }

  /** Statement `i` failed with `e`. */
  failed(i: number, e: unknown): void {
    if (!waiting.has(e as object)) refused(this.L, this.stmts[i]!);
  }

  /** After statement `i`: the statement to go on with. The list rewinds
   * at its end, once for everything its statements asked for. */
  next(i: number): number {
    const s = states.get(this.L);
    if (i < this.stmts.length - 1 || s === undefined || s.stale.size === 0) return i + 1;
    let back = i + 1;
    for (const c of s.stale) {
      const j = this.stmts.findIndex((stmt) => within(c, stmt));
      if (j < 0 || j > i || this.marks[j] === undefined) continue;
      s.stale.delete(c);
      back = Math.min(back, j);
    }
    if (back > i) return back;
    const mark = this.marks[back]!;
    this.out.length = mark.out;
    // Names declared since are declared again.
    for (const name of [...this.frame.keys()].slice(mark.names)) this.frame.delete(name);
    takeBack(this.L, mark, this.stmts[back]!, this.stmts[i]!);
    return back;
  }
}
