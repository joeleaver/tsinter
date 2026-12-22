/* What void mode does when it refuses a program (SEMANTICS.md S083).
 *
 * In void mode a used void call's value is a kind of its own, voidResult,
 * and an operation that was never taught to read one refuses the program:
 * `xs.slice(f())`. Such a program may have had a build, and the right
 * answer, before void mode existed. So it is lowered again, from the start,
 * with only the reads its refusals point at checked where they are read:
 * undefined goes on as the plain void value every operation knew before,
 * anything else stops the program by name. Every other value stays kept.
 *
 *   a pass   collects all its refusals; the next one checks every read they
 *            point at, so the passes follow how deep the refusals lie, not
 *            how many there are
 *   the end  is reached because each pass checks at least one read more
 *
 * A refusal may instead come from a dynamic form made only to keep a value
 * (void-kept.ts): the program is then lowered without those forms. One that
 * points at no read is left to a lowering that checks every used void call
 * (void-checked.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { LowerResult } from "../lower-api.js";
import type { ArmOutcome } from "../arm-rounds.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import type { IrExpr, SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { madeForms, voidModeOn } from "./void-kept.js";
import { checkedVoid } from "./void-narrow.js";

/** The part of a lowering's configuration a retry changes. */
export interface VoidRetryMode {
  /** The reads (`readKey`) that are checked to be undefined. */
  checkedReads: ReadonlySet<string>;
  keptOpaque: boolean;
  voidChecked: boolean;
}

/** One lowering's void results. */
export interface VoidReads {
  /** The expressions that gave a voidResult, by `readKey`. */
  readonly nodes: Map<string, ts.Expression>;
  /** The refusals of a voidResult because it is one, those of attempts the
   * lowering gave up among them. */
  readonly refused: ScrDiagnostic[];
  /** Whether lost-void.ts refused the program: a promise may adopt what the
   * program dropped. That is no fault of void mode, and stays refused. */
  lost: boolean;
}

const readKey = (loc: SrcLoc): string => `${loc.file}:${loc.start}:${loc.end}`;

/** `e`, lowered from `node`: a voidResult is noted, or checked here where an
 * earlier lowering was refused for it. */
export function readOfVoid(L: Lowerer, node: ts.Expression, e: IrExpr): IrExpr {
  if (e.type.kind !== "voidResult") return e;
  const key = readKey(locOf(node));
  if (L.checkedReads.has(key)) return checkedVoid(L, e);
  L.voidReads.nodes.set(key, node);
  return e;
}

/** Whether `inner`, inside `outer`, is part of the same function body. */
function sameBody(inner: ts.Node, outer: SrcLoc): boolean {
  for (let n = inner.parent; n !== undefined; n = n.parent) {
    const at = locOf(n);
    if (at.start < outer.start || at.end > outer.end) return true;
    if (ts.isFunctionLike(n)) return false;
  }
  return true;
}

/** Whether `at` lies in `outer` and in no function inside it. */
function directlyIn(at: SrcLoc, outer: ts.Node): boolean {
  let n: ts.Node = outer;
  for (;;) {
    if (ts.isFunctionLike(n)) return false;
    let next: ts.Node | undefined;
    ts.forEachChild(n, (c) => {
      const loc = locOf(c);
      if (next === undefined && loc.start <= at.start && at.end <= loc.end) next = c;
    });
    if (next === undefined) return true;
    n = next;
  }
}

/** The reads that a refusal at `at` points at: the read there, else those
 * the refused code contains, else the smallest one around it. */
function readsAt(reads: VoidReads, at: SrcLoc): string[] {
  const exact = readKey(at);
  if (reads.nodes.has(exact)) return [exact];
  const inside: string[] = [];
  let around: { key: string; size: number } | null = null;
  for (const [key, node] of reads.nodes) {
    const loc = locOf(node);
    if (loc.file !== at.file) continue;
    if (at.start <= loc.start && loc.end <= at.end) {
      if (sameBody(node, at)) inside.push(key);
    } else if (loc.start <= at.start && at.end <= loc.end) {
      const size = loc.end - loc.start;
      if ((around === null || size < around.size) && directlyIn(at, node)) around = { key, size };
    }
  }
  return inside.length > 0 || around === null ? inside : [around.key];
}

const pointedAt = (L: Lowerer, refusals: readonly ScrDiagnostic[]): Set<string> => new Set(refusals.flatMap((d) => readsAt(L.voidReads, d.loc)));

/** The program's refusals of a voidResult because it is one. (A diagnostic
 * of a generic instance says which: its message is longer there.) */
const voidRefusals = ({ emit, result }: ArmOutcome): ScrDiagnostic[] =>
  result.diagnostics.filter((d) => emit.voidReads.refused.some((r) => r.code === d.code && readKey(r.loc) === readKey(d.loc) && d.message.startsWith(r.message)));

/** `outcome`, refused for another cause than its void results, without what
 * those were refused for. */
function withoutVoidRefusals(outcome: ArmOutcome): ArmOutcome {
  const ours = voidRefusals(outcome);
  const diagnostics = outcome.result.diagnostics.filter((d) => !ours.includes(d));
  return diagnostics.length === 0 ? outcome : { ...outcome, result: { ...outcome.result, diagnostics } };
}

/** The program lowered by `lower`, again as often as void mode's refusals
 * ask for. `voidRetry` says which retry built it. */
export function lowerVoidMode(lower: (mode: VoidRetryMode) => ArmOutcome): { outcome: ArmOutcome; voidRetry: LowerResult["voidRetry"] } {
  let checkedReads: ReadonlySet<string> = new Set();
  const pass = (reads: ReadonlySet<string>, more: Partial<VoidRetryMode> = {}): ArmOutcome =>
    lower({ checkedReads: reads, keptOpaque: false, voidChecked: false, ...more });
  const built = (outcome: ArmOutcome, more: { opaque?: true; everyCall?: true } = {}): ReturnType<typeof lowerVoidMode> => ({
    outcome,
    voidRetry: checkedReads.size === 0 && Object.keys(more).length === 0 ? undefined : { checkedReads: checkedReads.size, opaque: more.opaque === true, everyCall: more.everyCall === true },
  });
  let outcome = pass(checkedReads);
  for (;;) {
    const { emit, result } = outcome;
    if (!voidModeOn(emit)) return built(outcome);
    if (result.module !== null) {
      // A JavaScript statement's refusal is a run-time stop in a module
      // that builds (stmts/dispatch.ts).
      const behind = pointedAt(emit, result.runtimeFences);
      if (behind.size === 0) return built(outcome);
      const reads = new Set([...checkedReads, ...behind]);
      const again = pass(reads);
      if (again.result.module === null || again.result.runtimeFences.length >= result.runtimeFences.length) return built(outcome);
      [outcome, checkedReads] = [again, reads];
      continue;
    }
    if (emit.voidReads.lost) return { outcome: withoutVoidRefusals(outcome), voidRetry: undefined };
    let behind = pointedAt(emit, voidRefusals(outcome));
    if (behind.size === 0) {
      // (Without the forms, what is still refused is not refused for them.)
      const bare = madeForms(emit) ? pass(checkedReads, { keptOpaque: true }) : outcome;
      if (bare.result.module !== null) return built(bare, { opaque: true });
      behind = pointedAt(bare.emit, bare.result.diagnostics);
    }
    if (behind.size === 0) {
      // Refused this way too, the program is refused for something else,
      // and these are the diagnostics it had before void mode.
      const all = pass(new Set(), { voidChecked: true });
      checkedReads = new Set();
      return all.result.module === null ? { outcome: all, voidRetry: undefined } : built(all, { everyCall: true });
    }
    checkedReads = new Set([...checkedReads, ...behind]);
    outcome = pass(checkedReads);
  }
}
