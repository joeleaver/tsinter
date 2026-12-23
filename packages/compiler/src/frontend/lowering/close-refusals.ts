/* A return() that only the close of a for-of reaches, and whose code this
 * compiler refuses (GH #950, SEMANTICS.md S040).
 *
 * A loop that runs to its end never calls return(), so a construct with no
 * lowering in there must not fail the build of a program that otherwise
 * compiles. Most programs have none: they lower once, and nothing here
 * costs them anything. One that is refused lowers again:
 *
 *  1. with every such close replaced by a stop. Refused still, the program
 *     itself holds the blocker (a return() it also calls, for one), and
 *     that is the build error;
 *  2. with the closes back, and in the bodies nothing but a close reaches
 *     each refused statement a stop of its own, as in a JavaScript source
 *     (stmts/dispatch.ts): a return() runs up to the construct, and one
 *     that leaves before it works;
 *  3. where that is refused too (a parameter, a whole-program check, a
 *     statement whose error lies elsewhere), with a stop in place of just
 *     the closes that cannot be compiled, found by halving.
 *
 * Every answer is one lowering of the whole program, so whatever kind of
 * refusal it was, what is built here was accepted as a whole. */
import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { IrFunction, IrStmt, SrcLoc } from "../../ir/nodes.js";
import type { LowerResult } from "./lower-api.js";
import type { Lowerer } from "./lowerer.js";

/** What one lowering does with the closes that call a return()
 * (classes/iterator-close.ts). A close is named by its class
 * (closeKey). */
export class Closes {
  /** The closes the lowering met. */
  readonly used = new Set<string>();

  /** `live`: the closes that make their call, null for all. `reasons`: why
   * another stops. `defer`: a refused statement only a close reaches is a
   * stop. */
  constructor(
    readonly live: ReadonlySet<string> | null = null,
    readonly reasons: ReadonlyMap<string, string> = new Map(),
    readonly defer = false,
  ) {}

  stops(name: string): boolean {
    this.used.add(name);
    return this.live !== null && !this.live.has(name);
  }

  /** The stop in place of the close `name`, of the class `shown`. */
  stop(name: string, shown: string, loc: SrcLoc): IrStmt {
    const why = this.reasons.get(name) ?? "its code has no lowering";
    return {
      kind: "runtimeFence",
      code: "SC1090",
      message: `leaving a loop early calls its iterator's return(), and the one of '${shown}' cannot be compiled: ${why}`,
      loc,
    };
  }
}

const NO_CLOSE: ReadonlySet<string> = new Set();

/** `lower`, with the closes a refusal asks for (the header). */
export function lowerWithCloses(lower: (closes: Closes) => LowerResult): LowerResult {
  const first = new Closes();
  const whole = lower(first);
  if (whole.module !== null || first.used.size === 0) return whole;
  const without = lower(new Closes(NO_CLOSE));
  if (without.module === null) return without;

  const live = new Set<string>();
  const reasons = new Map<string, string>();
  let best = without;
  let stale = false;
  const pending: string[][] = [[...first.used]];
  while (pending.length > 0) {
    const group = pending.shift()!;
    const closes = new Closes(new Set([...live, ...group]), new Map(reasons), true);
    const r = lower(closes);
    if (r.module !== null) {
      for (const name of group) live.add(name);
      best = r;
      stale = false;
      // (A close can be met first in a body only another close reaches.)
      const met = [...closes.used].filter((n) => !live.has(n) && !reasons.has(n) && !pending.some((g) => g.includes(n)));
      if (met.length > 0) pending.push(met);
    } else if (group.length === 1) {
      reasons.set(group[0]!, reasonOf(r.diagnostics[0]));
      stale = true;
    } else {
      const half = group.length >> 1;
      pending.unshift(group.slice(0, half), group.slice(half));
    }
  }
  return stale ? lower(new Closes(live, reasons, true)) : best;
}

const lines = new WeakMap<ScrDiagnostic, number>();

const reasonOf = (d: ScrDiagnostic | undefined): string =>
  d === undefined ? "its code has no lowering" : `${d.message} [${d.code} at ${place(d)}]`;

const place = (d: ScrDiagnostic): string => (lines.has(d) ? `${d.loc.file}:${lines.get(d)}` : d.loc.file);

/** Notes the lines of a refused lowering's diagnostics while its program is
 * there to ask. */
export function notePlaces(program: ts.Program, diags: readonly ScrDiagnostic[]): void {
  for (const d of diags) {
    const sf = program.getSourceFile(d.loc.file);
    if (sf !== undefined) lines.set(d, ts.getLineAndCharacterOfPosition(sf, d.loc.start).line + 1);
  }
}

/* ── the bodies only a close reaches ──────────────────────────────────── */

/** What `L`, done with discovery, reaches: `names`, and each instance of a
 * generic function by its types (its number differs between lowerings). */
export function reachOf(L: Lowerer, names: ReadonlySet<string>): Set<string> {
  const out = new Set(names);
  for (const { info, inst } of L.instantiationQueue) {
    for (const [key, i] of info.instances) if (i === inst) out.add(instanceKey(info.qualifiedName, key));
  }
  return out;
}

export const instanceKey = (qualifiedName: string, key: string): string => `${qualifiedName}<${key}>`;

/** Lowers the body `name`: one that only a close reaches defers what it
 * refuses to the run. */
export function lowerBody<T extends IrFunction | null>(L: Lowerer, name: string, lower: () => T): T {
  const before = L.closeBody;
  L.closeBody = L.closeOnly.has(name);
  try {
    return lower();
  } finally {
    L.closeBody = before;
  }
}

/** Do the diagnostics of the refused `stmt`, in a body only a close
 * reaches, become a stop? Only its own: one that lies elsewhere belongs to a
 * declaration the rest of the program may use, and is reported once. */
export function defersInClose(L: Lowerer, stmt: ts.Statement, diags: readonly ScrDiagnostic[]): boolean {
  if (!L.closeBody || L.diagSink !== null) return false;
  const file = stmt.getSourceFile().fileName;
  return diags.every((d) => d.code !== "SC9001" && d.loc.file === file && stmt.getStart() <= d.loc.start && d.loc.start < stmt.end);
}

/** Added to such a stop's message. */
export const IN_CLOSE = ", in code that only an iterator's return() runs, which leaving a loop early calls";
