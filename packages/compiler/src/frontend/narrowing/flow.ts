/* The forward analysis over one unit (design §5.1): in evaluation order,
 * for every reference the unit reads or writes, a level —
 *   PROVEN     nothing may have replaced it since a read TypeScript did not
 *              narrow, or an assignment, or the unit's entry: a narrowed read
 *              now is true of its value;
 *   AFTER_STALE its last read was stale (TypeScript's narrowing there may
 *              come from before the replacement): a later narrowed read is
 *              fresh only once N3 re-asks the checker, so N1 does not assert
 *              it;
 *   REPLACED   something may have replaced it since.
 * Joins take the higher level; loops run to a fixed point; each read's
 * verdict is the worst over every visit. flow-expr.ts and flow-stmt.ts walk
 * expressions and statements; this file holds the state, effects, jumps
 * (break, continue, return, through `finally`) and exceptions. */
import * as ts from "../ts7/adapter.js";
import type { Effect } from "./effect.js";
import type { Local } from "./local.js";
import type { Reads } from "./reads.js";
import { elementWriteHits, type Ref, refOf } from "./refs.js";
import { noWrites, type Summaries, type Writes } from "./summaries.js";
import type { Unit } from "./units.js";

export const PROVEN = 0;
export const AFTER_STALE = 1;
export const REPLACED = 2;

export type Verdict = "proven" | "afterStale" | "stale";
const VERDICT_RANK: Record<Verdict, number> = { proven: 0, afterStale: 1, stale: 2 };

export type State = Uint8Array;

/** The analysis cannot follow this unit: its reads are all stale. */
export class GiveUp extends Error {}

/** Where a jump goes, and what it carries there. */
export interface JumpTarget {
  readonly kind: "loop" | "switch" | "label" | "finally" | "function";
  readonly labels: readonly string[];
  breaks: State | null;
  continues: State | null;
  /** A `for…of` over code of the program: leaving it calls `return()`. */
  readonly close: Effect | null;
  /** `finally`: jumps waiting for it to run, to go on afterwards. */
  readonly pending: { target: JumpTarget; isContinue: boolean }[];
  /** `finally`: the state jumps bring into it. */
  entry: State | null;
}

/** An exception's destination: the states a throw may leave with. */
interface Sink {
  state: State | null;
  /** The jump stack's depth when the `try` began. */
  readonly depth: number;
}

export class Flow {
  readonly keys: Ref[] = [];
  private readonly keyIndex = new Map<string, number>();
  /** For each key, the keys whose paths extend it. */
  private readonly descendants: number[][] = [];
  state: State | null;
  readonly verdicts = new Map<ts.Node, Verdict>();
  readonly jumps: JumpTarget[] = [];
  private readonly sinks: Sink[] = [];
  /** Optional chains being evaluated: the states their short circuits
   * leave with. */
  readonly chainExits: State[][] = [];
  depth = 0;
  private allVars: Set<number> | null = null;
  /** A derived class' field initializers' effects, applied at `super()`. */
  fieldEffects: Effect[] | null = null;
  /** Effects applied while recording (the field initializers). */
  recording: Effect[] | null = null;

  constructor(
    readonly unit: Unit,
    readonly local: Local,
    readonly summaries: Summaries,
    readonly reads: Reads,
    roots: readonly ts.Node[],
  ) {
    const cx = reads.cx;
    const sweep = (root: ts.Node): void => {
      ts.walkPreorder(root, (n) => {
        if (n !== root && isNested(n)) {
          // An object literal's method: its computed name runs here.
          const name = (n as { name?: ts.Node }).name;
          if (name !== undefined && ts.isComputedPropertyName(name) && ts.isObjectLiteralExpression(n.parent)) sweep(name);
          return "skip";
        }
        if (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || n.kind === ts.SyntaxKind.ThisKeyword) {
          const r = refOf(cx, n);
          if (r !== null) this.keyOf(r);
        }
        return undefined;
      });
    };
    for (const root of roots) sweep(root);
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i]!.key;
      const d: number[] = [];
      for (let j = 0; j < this.keys.length; j++) if (j !== i && this.keys[j]!.key.startsWith(`${k}.`)) d.push(j);
      this.descendants.push(d);
    }
    this.state = new Uint8Array(this.keys.length);
    for (let i = 0; i < this.keys.length; i++) this.state[i] = reads.entryLevel(unit, this.keys[i]!);
  }

  private keyOf(r: Ref): number {
    let i = this.keyIndex.get(r.key);
    if (i === undefined) {
      i = this.keys.length;
      this.keyIndex.set(r.key, i);
      this.keys.push(r);
    }
    return i;
  }

  /* ---- state ---- */

  snapshot(): State | null {
    return this.state === null ? null : this.state.slice();
  }

  static join(a: State | null, b: State | null): State | null {
    if (a === null) return b === null ? null : b.slice();
    if (b === null) return a.slice();
    const out = a.slice();
    for (let i = 0; i < out.length; i++) if (b[i]! > out[i]!) out[i] = b[i]!;
    return out;
  }

  joinIn(other: State | null): void {
    this.state = Flow.join(this.state, other);
  }

  static same(a: State | null, b: State | null): boolean {
    if (a === null || b === null) return a === b;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /* ---- reads and writes ---- */

  /** A read of a reference at `node` (parentheses skipped). */
  read(node: ts.Node): void {
    if (this.state === null) return;
    const r = refOf(this.reads.cx, node);
    if (r === null) return;
    const i = this.keyIndex.get(r.key);
    if (i === undefined) throw new GiveUp("a reference the key sweep did not see");
    let v: Verdict;
    if (this.reads.volatile(node, r)) v = "stale";
    else {
      const s = this.state[i]!;
      v = s === PROVEN ? "proven" : s === AFTER_STALE ? "afterStale" : "stale";
      this.state[i] = s === PROVEN || this.reads.unnarrowed(node) ? PROVEN : AFTER_STALE;
    }
    const old = this.verdicts.get(node);
    if (old === undefined || VERDICT_RANK[v] > VERDICT_RANK[old]) this.verdicts.set(node, v);
  }

  /** An assignment to the reference at `target` (when it is one): its value
   * and every path through it are now the assigned ones. `value` is the code
   * whose result is assigned (evaluated already): TypeScript narrows the
   * target to its type, so where that type came from a narrowed read not
   * proven fresh (`const c: T = x` after a call replaced x), the target's
   * narrowing never held either, and it is AFTER_STALE. */
  assign(target: ts.Node, value: readonly ts.Node[]): void {
    if (this.state === null) return;
    const r = refOf(this.reads.cx, target);
    if (r === null) return;
    const i = this.keyIndex.get(r.key);
    if (i === undefined) return;
    const level = value.some((v) => this.carriesStale(v)) ? AFTER_STALE : PROVEN;
    this.state[i] = level;
    for (const d of this.descendants[i]!) this.state[d] = level;
  }

  /** A comparison (`===`, `instanceof`, `in`, a switch's case) or a call
   * (a type predicate) just evaluated: TypeScript narrows each reference in
   * it by the other operands' types, so where one of those came from a
   * narrowed read not proven fresh (`u.k === tag` after a call replaced
   * tag), every reference read in it is AFTER_STALE at least. */
  compared(parts: readonly ts.Node[]): void {
    const state = this.state;
    if (state === null || !parts.some((p) => this.carriesStale(p))) return;
    for (const p of parts) {
      ts.walkPreorder(p, (n) => {
        if (isNested(n)) return "skip";
        if (!ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n) && !ts.isElementAccessExpression(n) && n.kind !== ts.SyntaxKind.ThisKeyword) return undefined;
        const r = refOf(this.reads.cx, n);
        const i = r === null ? undefined : this.keyIndex.get(r.key);
        if (i !== undefined && state[i]! < AFTER_STALE) state[i] = AFTER_STALE;
        return undefined;
      });
    }
  }

  /** Does this code read, in this unit, a narrowed reference whose verdict
   * (the worst over the visits so far, this one included) is not proven? */
  private carriesStale(value: ts.Node): boolean {
    let found = false;
    ts.walkPreorder(value, (n) => {
      if (found) return "stop";
      // A nested function's reads are its own unit's, run later.
      if (isNested(n)) return "skip";
      const v = this.verdicts.get(n);
      if (v !== undefined && v !== "proven" && !this.reads.unnarrowed(n)) found = true;
      return found ? "stop" : undefined;
    });
    return found;
  }

  /** Run a node's own effect (local.ts) here. */
  effectOf(n: ts.Node): void {
    this.apply(this.local.effect(n));
  }

  apply(e: Effect): void {
    if (this.recording !== null) this.recording.push(e);
    if (this.state === null) return;
    this.hit(this.state, e);
    this.toSink();
  }

  /** Set every reference an effect may replace. */
  hit(state: State, e: Effect): void {
    if (e.vars.length === 0 && e.names.length === 0 && !e.anyMember && !e.elements && e.targets.length === 0) return;
    const w = noWrites();
    this.summaries.resolve(e.targets, w);
    for (const v of e.vars) w.vars.add(v);
    for (const n of e.names) w.names.add(n);
    w.anyMember ||= e.anyMember;
    w.elements ||= e.elements;
    const all = w.all ? (this.allVars ??= this.summaries.allVars(this.unit)) : null;
    for (let i = 0; i < this.keys.length; i++) {
      if (state[i] === REPLACED) continue;
      if (hits(this.keys[i]!, w, all)) state[i] = REPLACED;
    }
  }

  /* ---- jumps ---- */

  /** `break`/`continue` (with an optional label) or `return`. */
  jump(kind: "break" | "continue" | "return", label: string | undefined): void {
    let target: JumpTarget | undefined;
    for (let i = this.jumps.length - 1; i >= 0 && target === undefined; i--) {
      const j = this.jumps[i]!;
      if (kind === "return") {
        if (j.kind === "function") target = j;
      } else if (label !== undefined) {
        if (j.labels.includes(label)) target = j;
      } else if (j.kind === "loop" || (kind === "break" && j.kind === "switch")) target = j;
    }
    if (target === undefined) throw new GiveUp(`a ${kind} with no target`);
    this.jumpTo(target, kind === "continue");
  }

  /** Carry the state to a jump target, through the `finally` blocks and
   * `for…of` closes between. */
  jumpTo(target: JumpTarget, isContinue: boolean): void {
    if (this.state === null) return;
    for (let i = this.jumps.length - 1; i >= 0; i--) {
      const j = this.jumps[i]!;
      if (j === target) {
        if (j.close !== null && !isContinue) this.hit(this.state, j.close);
        if (isContinue) j.continues = Flow.join(j.continues, this.state);
        else j.breaks = Flow.join(j.breaks, this.state);
        break;
      }
      if (j.close !== null) this.hit(this.state, j.close);
      if (j.kind === "finally") {
        j.entry = Flow.join(j.entry, this.state);
        j.pending.push({ target, isContinue });
        break;
      }
    }
    this.state = null;
  }

  pushTarget(kind: JumpTarget["kind"], labels: readonly string[] = [], close: Effect | null = null): JumpTarget {
    const t: JumpTarget = { kind, labels, breaks: null, continues: null, close, pending: [], entry: null };
    this.jumps.push(t);
    return t;
  }

  popTarget(t: JumpTarget): void {
    const top = this.jumps.pop();
    if (top !== t) throw new GiveUp("unbalanced jump targets");
  }

  /* ---- exceptions ---- */

  pushSink(): Sink {
    const s: Sink = { state: this.snapshot(), depth: this.jumps.length };
    this.sinks.push(s);
    return s;
  }

  popSink(s: Sink): void {
    const top = this.sinks.pop();
    if (top !== s) throw new GiveUp("unbalanced exception sinks");
  }

  /** The current state may be where an exception leaves from. */
  toSink(): void {
    const s = this.sinks[this.sinks.length - 1];
    if (s === undefined || this.state === null) return;
    let st = this.state;
    // Leaving a `for…of` over the program's iterator closes it.
    for (let i = this.jumps.length - 1; i >= s.depth; i--) {
      const c = this.jumps[i]!.close;
      if (c !== null) {
        if (st === this.state) st = st.slice();
        this.hit(st, c);
      }
    }
    s.state = Flow.join(s.state, st);
  }

  /** A `throw`: the state goes to the innermost handler. */
  throwHere(): void {
    this.toSink();
    this.state = null;
  }

  /* ---- results ---- */

  /** The reads' verdicts once the unit is done. */
  results(): Map<ts.Node, Verdict> {
    return this.verdicts;
  }
}

/** Code that is not the unit's own: a nested function or class body. */
export function isNested(n: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(n) ||
    ts.isFunctionExpression(n) ||
    ts.isArrowFunction(n) ||
    ts.isMethodDeclaration(n) ||
    ts.isGetAccessorDeclaration(n) ||
    ts.isSetAccessorDeclaration(n) ||
    ts.isConstructorDeclaration(n) ||
    ts.isClassDeclaration(n) ||
    ts.isClassExpression(n)
  );
}

function hits(r: Ref, w: Writes, all: Set<number> | null): boolean {
  if (r.rootVar !== null && (w.vars.has(r.rootVar) || (all !== null && all.has(r.rootVar)))) return true;
  if (r.steps.length === 0) return false;
  if (w.anyMember || all !== null) return true;
  if (w.elements && elementWriteHits(r)) return true;
  for (const s of r.steps) {
    if (s.keyVar !== undefined) {
      if (w.vars.has(s.keyVar) || w.names.size > 0) return true;
    } else if (w.names.has(s.name)) return true;
  }
  return false;
}
