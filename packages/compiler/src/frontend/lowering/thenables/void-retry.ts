/* What void mode does when it refuses a program (SEMANTICS.md S083).
 *
 * In void mode a used void call's value is a kind of its own, voidResult,
 * and an operation that was never taught to read one refuses the program:
 * `xs.slice(f())`. Such a program may have had a build, and the right
 * answer, before void mode existed. So it is lowered again, from the start,
 * with only the reads its refusals point at not taking the value; every other
 * value stays kept. Such a read is
 *
 *   undefined     where the program builds with void mode off: what the read
 *                 was before void mode (`readsAsBefore`). It may be a wrong
 *                 answer, the one the program had. A stop would be worse:
 *                 whether the value makes a difference anyone sees is not
 *                 known at the read (`"a,b".split(",", f())` answers the same
 *                 for 5 as for undefined, and nothing may look at the answer),
 *                 so it would stop programs that were right
 *   checked       where it does not: the program had no answer. Undefined
 *                 goes on, anything else stops the program by name
 *
 *   a pass   collects all its refusals; the next one takes every read they
 *            point at, so the passes follow how deep the refusals lie, not
 *            how many there are
 *   the end  is reached because each pass takes at least one read more
 *
 * A program no pass refuses may have such reads too, in a place that holds
 * only undefined (void-kept.ts keptCheck, keptDrop): it is lowered once more
 * where it builds with void mode off.
 *
 * A refusal may instead come from a dynamic form made only to keep a value
 * (void-kept.ts): the program is then lowered without those forms. Such a
 * value still has an identity, which a copy of the object does not share, and
 * S125 refuses the copy where the program compares dynamic values: then it is
 * lowered with the copy, and every copy compares as its original (round S,
 * copy-origins.ts shareIdentity).
 *
 * Where neither builds the program, it is what it is with void mode off
 * (round L): the program it was before void mode, in which every void result
 * reads as undefined. So no program is refused that void mode off builds.
 *
 * A lowering whose module the validator finds a fault in is refused too, at
 * the fault: the operation got a void value where it takes another type.
 *
 * A program round L does not build was refused before void mode, and
 * says what it said then (`refusedAsBefore`), never what a retry ran into. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { VoidRetry } from "../lower-api.js";
import type { ArmOutcome } from "../arm-rounds.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import type { IrExpr, SrcLoc } from "../../../ir/nodes.js";
import { validateModule } from "../../../ir/validate/module.js";
import { iceDiag } from "../../../diagnostics/registry/process.js";
import { libHost } from "../../lib-host.js";
import { locOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { comparesOpaque } from "../width-uses.js";
import { formsTaken, madeForms, voidModeOn } from "./void-kept.js";
import { checkedVoid } from "./void-narrow.js";
import { typeBeforeVoidMode } from "./void-vars.js";

/** The part of a lowering's configuration a retry changes. */
export interface VoidRetryMode {
  /** The reads (`readKey`) that do not take the value. */
  checkedReads: ReadonlySet<string>;
  keptOpaque: boolean;
  /** Round S: with keptOpaque, a copy is made of an object only an opaque
   * view shows, and compares as its original (width-uses.ts seesIdentity). */
  sharesIdentity: boolean;
  /** Void mode is off, whatever the program does. */
  voidOff: boolean;
  /** The program builds with void mode off (void-kept.ts keptCheck). */
  readsAsBefore: boolean;
}

/** One lowering's void results. */
export interface VoidReads {
  /** The expressions that gave a voidResult, by `readKey`. */
  readonly nodes: Map<string, ts.Expression>;
  /** The refusals of a voidResult because it is one, those of attempts the
   * lowering gave up among them. */
  readonly refused: ScrDiagnostic[];
  /** Whether lost-void.ts refused the program: a promise may adopt what the
   * program dropped. */
  lost: boolean;
  /** Whether a check or a place that keeps no value may stop the program. */
  stops: boolean;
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
  const named = before.result.diagnostics.filter((d) => !isInternal(d));
  if (named.length === 0) return first.result.diagnostics.every(isInternal) ? before : first;
  const shared = named.filter((d) => last.result.diagnostics.some((l) => sameDiagnostic(d, l)));
  return { ...last, result: { ...last.result, module: null, diagnostics: shared.length > 0 ? shared : named } };
}

type Lowered = { outcome: ArmOutcome; voidRetry: VoidRetry | undefined };

/** The program lowered by `lower`, again as often as void mode's refusals
 * ask for. `voidRetry` says what the module that was built does not keep. */
export function lowerVoidMode(lower: (mode: VoidRetryMode) => ArmOutcome): Lowered {
  let checkedReads: ReadonlySet<string> = new Set();
  let before: ArmOutcome | null | undefined;
  /** The program with void mode off, lowered once and only when asked for.
   * Null where that lowering breaks off without a refusal, as it did before
   * void mode (`const q: { r: any } = { r: g() }`): there is no build. */
  const plain = (): ArmOutcome | null => (before === undefined ? (before = attempt(new Set(), { voidOff: true })) : before);
  /** That lowering, where it is a build. */
  const plainBuild = (): ArmOutcome | null => (plain()?.result.module == null ? null : plain());
  const pass = (reads: ReadonlySet<string>, more: Partial<VoidRetryMode> = {}): ArmOutcome => {
    const readsAsBefore = more.voidOff !== true && reads.size > 0 && plainBuild() !== null;
    const outcome = lower({ checkedReads: reads, keptOpaque: false, sharesIdentity: false, voidOff: false, readsAsBefore, ...more });
    // (Outside void mode the driver alone validates, once.)
    return more.voidOff === true || voidModeOn(outcome.emit) ? validated(outcome) : outcome;
  };
  /** A pass, or null where it breaks off without a refusal. */
  const attempt = (reads: ReadonlySet<string>, more?: Partial<VoidRetryMode>): ArmOutcome | null => {
    try {
      return pass(reads, more);
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
      return null;
    }
  };
  const builtByL = (outcome: ArmOutcome): Lowered => ({ outcome, voidRetry: { round: "L", checkedReads: 0, opaque: false, formsTaken: 0 } });
  const said = ({ emit }: ArmOutcome, opaque: boolean, round?: "S"): VoidRetry | undefined => {
    const taken = formsTaken(emit);
    if (checkedReads.size === 0 && !opaque && taken === 0 && !emit.readsAsBefore) return undefined;
    return { ...(round === undefined ? {} : { round }), checkedReads: checkedReads.size, opaque, formsTaken: taken, ...(emit.readsAsBefore ? { asBefore: true as const } : {}) };
  };
  const built = (outcome: ArmOutcome, opaque = false, round?: "S"): Lowered => {
    const { emit, result } = outcome;
    // A JavaScript statement void mode refuses is a run-time stop, which
    // without void mode it may not have been.
    if (voidModeOn(emit) && result.runtimeFences.length > 0 && (emit.voidReads.refused.length > 0 || madeForms(emit))) {
      const other = plainBuild();
      if (other !== null && other.result.runtimeFences.length < result.runtimeFences.length) return builtByL(other);
    }
    // A place that holds only undefined stops the program where nothing was
    // refused, too: it may not where the program had a build.
    if (voidModeOn(emit) && emit.voidReads.stops && !emit.readsAsBefore) {
      const plainly = plainBuild();
      if (plainly === null) return { outcome, voidRetry: said(outcome, opaque, round) };
      const again = pass(checkedReads, { readsAsBefore: true, keptOpaque: opaque, sharesIdentity: round === "S" });
      return again.result.module === null ? builtByL(plainly) : { outcome: again, voidRetry: said(again, opaque, round) };
    }
    return { outcome, voidRetry: said(outcome, opaque, round) };
  };
  const first = pass(checkedReads);
  const refused = (last: ArmOutcome): Lowered => {
    const build = plainBuild(), none = plain();
    return build !== null ? builtByL(build) : { outcome: none === null ? first : refusedAsBefore(first, last, none), voidRetry: undefined };
  };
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
    // What lost-void.ts refuses in void mode no retry changes. Whether the
    // program had a build is asked of void mode off, as for any other: there
    // lost-void.ts looks again, at that lowering's own places, and a program
    // it refuses says what it said before.
    if (emit.voidReads.lost) return refused(outcome);
    let last = outcome;
    let behind = pointedAt(emit, voidRefusals(outcome));
    if (behind.size === 0) {
      // (Without the forms, what is still refused is not refused for them.)
      if (madeForms(emit)) last = pass(checkedReads, { keptOpaque: true });
      if (last.result.module !== null) return built(last, true);
      if (comparesOpaque(last.emit)) {
        last = pass(checkedReads, { keptOpaque: true, sharesIdentity: true });
        if (last.result.module !== null) return built(last, true, "S");
      }
      behind = pointedAt(last.emit, last.result.diagnostics);
    }
    if (behind.size === 0) return refused(last);
    checkedReads = new Set([...checkedReads, ...behind]);
    // (A read that is undefined again may break off as the program did.)
    const next = attempt(checkedReads);
    if (next === null) return refused(last);
    outcome = next;
  }
}
