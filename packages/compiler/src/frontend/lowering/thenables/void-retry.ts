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
 * (void-kept.ts): the program is then lowered without those forms.
 *
 * A lowering whose module the validator finds a fault in is refused too, at
 * the fault: the operation got a void value where it takes another type.
 *
 * A program that stays refused says what it said before void mode
 * (`refusedAsBefore`), never what a retry ran into. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { LowerResult } from "../lower-api.js";
import type { ArmOutcome } from "../arm-rounds.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import type { IrExpr, SrcLoc } from "../../../ir/nodes.js";
import { validateModule } from "../../../ir/validate/module.js";
import { iceDiag } from "../../../diagnostics/registry/process.js";
import { libHost } from "../../lib-host.js";
import { locOf } from "../../program.js";
import { madeForms, voidModeOn } from "./void-kept.js";
import { checkedVoid } from "./void-narrow.js";
import { typeBeforeVoidMode } from "./void-vars.js";

/** The part of a lowering's configuration a retry changes. */
export interface VoidRetryMode {
  /** The reads (`readKey`) that are checked to be undefined. */
  checkedReads: ReadonlySet<string>;
  keptOpaque: boolean;
  /** Void mode is off, whatever the program does. */
  voidOff: boolean;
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
  if (L.checkedReads.has(key)) return checkedVoid(L, e, typeBeforeVoidMode(L, node));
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

/** The nodes around `at`, from `outer` inwards. */
function pathTo(outer: ts.Node, at: SrcLoc): ts.Node[] {
  const path = [outer];
  for (;;) {
    let next: ts.Node | undefined;
    ts.forEachChild(path.at(-1)!, (c) => {
      const loc = locOf(c);
      if (next === undefined && loc.start <= at.start && at.end <= loc.end) next = c;
    });
    if (next === undefined) return path;
    path.push(next);
  }
}

/** The reads whose value the read `node` passes on: the branches of a
 * ternary, the operand of a cast, the last of a sequence. Checked there,
 * each has the type it had before void mode. */
function sourcesOf(reads: VoidReads, node: ts.Expression): string[] {
  const inner = ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertion(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) ? [node.expression]
    : ts.isConditionalExpression(node) ? [node.whenTrue, node.whenFalse]
    : ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken ? [node.right] : [];
  const from = inner.flatMap((n) => sourcesOf(reads, n));
  if (from.length > 0) return from;
  const key = readKey(locOf(node));
  return reads.nodes.has(key) ? [key] : [];
}

/** The reads in the smallest expression around `at` that has one: the
 * refusal of a method for its argument is reported at the method's name. */
function readsBeside(L: Lowerer, at: SrcLoc): string[] {
  const file = L.program.getSourceFile(at.file);
  if (file === undefined) return [];
  for (const outer of pathTo(file, at).reverse()) {
    if (ts.isFunctionLike(outer) || ts.isClassDeclaration(outer) || ts.isClassExpression(outer)) return [];
    if (!ts.isExpression(outer) && !ts.isVariableDeclaration(outer)) continue;
    const found = readsIn(L.voidReads, locOf(outer));
    if (found.length > 0) return found;
  }
  return [];
}

/** The reads in the code at `at`, those in a function inside it left out. */
function readsIn(reads: VoidReads, at: SrcLoc): string[] {
  const found: string[] = [];
  for (const node of reads.nodes.values()) {
    const loc = locOf(node);
    if (loc.file === at.file && at.start <= loc.start && loc.end <= at.end && sameBody(node, at)) found.push(...sourcesOf(reads, node));
  }
  return found;
}

/** The reads that a refusal at `at` points at: the read there, else those
 * the refused code contains, else the smallest one around it, else those
 * beside it. */
function readsAt(L: Lowerer, at: SrcLoc): string[] {
  const reads = L.voidReads;
  const exact = reads.nodes.get(readKey(at));
  if (exact !== undefined) return sourcesOf(reads, exact);
  const inside = readsIn(reads, at);
  if (inside.length > 0) return inside;
  let around: { node: ts.Expression; size: number } | null = null;
  for (const node of reads.nodes.values()) {
    const loc = locOf(node);
    if (loc.file !== at.file || loc.start > at.start || at.end > loc.end) continue;
    const size = loc.end - loc.start;
    if ((around === null || size < around.size) && !pathTo(node, at).some((n) => ts.isFunctionLike(n))) around = { node, size };
  }
  return around === null ? readsBeside(L, at) : sourcesOf(reads, around.node);
}

const pointedAt = (L: Lowerer, refusals: readonly ScrDiagnostic[]): Set<string> => new Set(refusals.flatMap((d) => readsAt(L, d.loc)));

/** The program's refusals of a voidResult because it is one. (A diagnostic
 * of a generic instance says which: its message is longer there.) */
const voidRefusals = ({ emit, result }: ArmOutcome): ScrDiagnostic[] =>
  result.diagnostics.filter((d) => emit.voidReads.refused.some((r) => r.code === d.code && readKey(r.loc) === readKey(d.loc) && d.message.startsWith(r.message)));

const sameDiagnostic = (a: ScrDiagnostic, b: ScrDiagnostic): boolean => a.code === b.code && a.message === b.message && readKey(a.loc) === readKey(b.loc);

const isInternal = (d: ScrDiagnostic): boolean => d.code === "SC9001";

/** `outcome`, refused where its module is not valid, with the internal errors
 * the driver reports for one. */
function validated(outcome: ArmOutcome): ArmOutcome {
  const { module } = outcome.result;
  if (module === null) return outcome;
  const faults = validateModule(module, libHost()?.imports());
  if (faults.length === 0) return outcome;
  return { ...outcome, result: { ...outcome.result, module: null, diagnostics: faults.map((f) => iceDiag(f.message, f.loc)) } };
}

/** The refusal of a program no retry built, in the words it had before void
 * mode: what it is refused for with void mode off (`before`), without what
 * void mode compiles, which the last retry (`last`) no longer met. What only
 * `last` says came of a retry, and is not shown. Where the two have nothing in
 * common, all that `before` names; where that names nothing (an internal
 * error is no refusal by name), void mode's own refusal, `first`, unless that
 * is an internal error as well. */
function refusedAsBefore(first: ArmOutcome, last: ArmOutcome, before: ArmOutcome): ArmOutcome {
  const named = before.result.module !== null ? [] : before.result.diagnostics.filter((d) => !isInternal(d));
  if (named.length === 0) return before.result.module === null && first.result.diagnostics.every(isInternal) ? before : first;
  const shared = named.filter((d) => last.result.diagnostics.some((l) => sameDiagnostic(d, l)));
  return { ...last, result: { ...last.result, module: null, diagnostics: shared.length > 0 ? shared : named } };
}

/** The program lowered by `lower`, again as often as void mode's refusals
 * ask for. `voidRetry` says which retry built it. */
export function lowerVoidMode(lower: (mode: VoidRetryMode) => ArmOutcome): { outcome: ArmOutcome; voidRetry: LowerResult["voidRetry"] } {
  let checkedReads: ReadonlySet<string> = new Set();
  const pass = (reads: ReadonlySet<string>, more: Partial<VoidRetryMode> = {}): ArmOutcome => {
    const outcome = lower({ checkedReads: reads, keptOpaque: false, voidOff: false, ...more });
    // (Outside void mode the driver alone validates, once.)
    return more.voidOff === true || voidModeOn(outcome.emit) ? validated(outcome) : outcome;
  };
  const built = (outcome: ArmOutcome, opaque = false): ReturnType<typeof lowerVoidMode> => ({
    outcome,
    voidRetry: checkedReads.size === 0 && !opaque ? undefined : { checkedReads: checkedReads.size, opaque },
  });
  const first = pass(checkedReads);
  const refused = (last: ArmOutcome): ReturnType<typeof lowerVoidMode> =>
    ({ outcome: refusedAsBefore(first, last, pass(new Set(), { voidOff: true })), voidRetry: undefined });
  let outcome = first;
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
    // (Refused before void mode too, for good.)
    if (emit.voidReads.lost) return refused(outcome);
    let last = outcome;
    let behind = pointedAt(emit, voidRefusals(outcome));
    if (behind.size === 0) {
      // (Without the forms, what is still refused is not refused for them.)
      if (madeForms(emit)) last = pass(checkedReads, { keptOpaque: true });
      if (last.result.module !== null) return built(last, true);
      behind = pointedAt(last.emit, last.result.diagnostics);
    }
    if (behind.size === 0) return refused(last);
    checkedReads = new Set([...checkedReads, ...behind]);
    outcome = pass(checkedReads);
  }
}
