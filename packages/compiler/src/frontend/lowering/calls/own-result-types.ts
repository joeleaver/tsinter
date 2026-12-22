/* The static type of a dynamic receiver's method call (own-or-builtin.ts).
 *
 * `v.trim()` on an untyped `v` is a string when `v` holds one, and whatever
 * the object's own `trim` answers otherwise, so its result is dynamic. Some
 * constructs only lower over a static type (`rec[v.trim()]`,
 * `nums[v.search(re)]`, `f(...v.split(","))`). Which ones is decided all over
 * the lowering, so it is not predicted here: a construct that refuses, with
 * such results among its operands, is recorded, and the program is lowered
 * again from the start with those calls typed as the built-in's
 * (lower-entry.ts, as for every other fact only a lowering finds). A typed
 * call checks an own method's result where the call runs and stops by name
 * when it is of another type. Everywhere else the result stays dynamic, and
 * an own method's is Node's.
 *
 * A pass never takes back what it lowered: declarations hoisted, closures
 * lifted and refusals counted belong to one Lowerer, which goes as a whole. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";

/** A construct's refusals in one pass, and the calls that reach it. */
interface Refusal {
  calls: Set<ts.Node>;
  times: number;
}

/** Which passes a refusal is counted in: discovery lowers fewer bodies and
 * instances than an emit pass, so their counts do not compare. */
export type PassKind = "discovery" | "emit" | "remainder";

/** What the passes over one program have found out, handed from each
 * Lowerer to the next. */
export class OwnResultTyping {
  /** The calls this pass types as the built-in's. */
  private typed: ReadonlySet<ts.Node> = new Set();
  /** This pass's calls with a built-in type, typed or dynamic. */
  private sites = new Set<ts.Node>();
  /** This pass's refusing constructs. */
  private refusals = new Map<ts.Node, Refusal>();
  /** Every construct that asked for its calls' types, with the refusals it
   * had made without them. */
  private readonly asked = new Map<ts.Node, Refusal & { kind: PassKind }>();
  /** The ones their calls' types did not help. */
  private readonly unhelped = new Set<ts.Node>();
  /** Errors whose construct has asked, and errors whose construct has
   * nothing more to ask for: the statement around it may (refusedIn). */
  private readonly settled = new WeakSet<object>();
  private readonly spent = new WeakSet<object>();

  /** Does a construct need `call`'s static type? If not, its result is dynamic. */
  site(call: ts.Node): boolean {
    this.sites.add(call);
    return this.typed.has(call);
  }

  isDynamic(call: ts.Node): boolean {
    return this.sites.has(call) && !this.typed.has(call);
  }

  isSite(call: ts.Node): boolean {
    return this.sites.has(call);
  }

  get none(): boolean {
    return this.sites.size === 0;
  }

  /** `node` refused with `e`, `calls` reaching it. */
  refused(node: ts.Node, e: object, calls: Set<ts.Node>): void {
    if (calls.size === 0) return;
    const now = this.refusals.get(node);
    if (now === undefined) this.refusals.set(node, { calls, times: 1 });
    else {
      now.times++;
      for (const c of calls) now.calls.add(c);
    }
    const before = this.asked.get(node);
    const asks = before === undefined || [...calls].some((c) => !before.calls.has(c));
    (asks ? this.settled : this.spent).add(e);
  }

  /** Has the construct that refused with `e` asked? `whole`: a statement
   * asks once more where typing one construct's calls did not help. */
  answered(e: object, whole: boolean): boolean {
    return this.settled.has(e) || (!whole && this.spent.has(e));
  }

  /** The pass is over. True when another has to run, with other calls typed.
   * What was asked for and what did not help only grow, so passes end. */
  next(kind: PassKind): boolean {
    for (const [node, r] of this.refusals) {
      const a = this.asked.get(node);
      if (a === undefined || [...r.calls].some((c) => !a.calls.has(c))) {
        this.asked.set(node, { calls: new Set([...(a?.calls ?? []), ...r.calls]), times: r.times, kind });
        this.unhelped.delete(node);
      } else if (a.kind === kind && r.times >= a.times) this.unhelped.add(node);
    }
    this.refusals = new Map();
    this.sites = new Set();
    const typed = new Set<ts.Node>();
    for (const [node, a] of this.asked) if (!this.unhelped.has(node)) for (const c of a.calls) typed.add(c);
    const same = typed.size === this.typed.size && [...typed].every((c) => this.typed.has(c));
    this.typed = typed;
    return !same;
  }
}

/** The calls of this pass whose results can reach `node`: the ones written
 * in it, and the ones behind the variables it names. */
function callsReaching(L: Lowerer, node: ts.Node, wanted: (call: ts.Node) => boolean): Set<ts.Node> {
  const out = new Set<ts.Node>();
  if (L.ownResults.none) return out;
  const seen = new Set<ts.Node>();
  const visit = (n: ts.Node): void => {
    if (seen.has(n)) return;
    seen.add(n);
    // Another statement list answers for its own constructs.
    if (ts.isBlock(n) && n !== node) return;
    if (wanted(n)) out.add(n);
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
  return callsReaching(L, node, (c) => L.ownResults.isDynamic(c)).size > 0;
}

/** `node` failed to lower with `e`, or stops at run time for a reason `e`
 * stands for: the calls behind it may need their static types. `whole`: a
 * statement of a list, the last to ask. */
export function noteRefusal(L: Lowerer, node: ts.Node, e: object, whole = false): void {
  if (L.ownResults.none || L.ownResults.answered(e, whole)) return;
  L.ownResults.refused(node, e, callsReaching(L, node, (c) => L.ownResults.isSite(c)));
}

/** Lowers `node`, noting a refusal. */
export function lowerNoted(L: Lowerer, node: ts.Expression, lower: () => IrExpr): IrExpr {
  try {
    return lower();
  } catch (e) {
    if (e instanceof PoisonError) noteRefusal(L, node, e);
    throw e;
  }
}
