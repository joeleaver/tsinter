/* The slices of `[]` a compile claims (GH #961), decided once before the
 * program is lowered.
 *
 * `[].slice.call(x)` is Node's slice only if everything after it can hold
 * the list: the checker has to type it (overlay/lists.ts), and the places
 * its values go to have to take them (flow.ts). The second is not always
 * so. In `let a = [1, 2]; try { a = [].slice.call("ab") } catch {}` the
 * variable is a list of numbers, and the strings would stop the program
 * where the TypeError of SEMANTICS.md S015 is caught. Such a call is left
 * unclaimed and keeps that TypeError. So is one whose values reach a
 * statement the lowering then refuses (`list[0] == 1`), which it only
 * learns by lowering: `without`.
 *
 * `[].join.call(x)` is a string, and every call spelled with
 * `Array.prototype` had its type and its lowering's outcome already: those
 * are claimed. The one exception is a slice whose list may lose a hole the
 * program makes in it (holes.ts), however it is spelled. */
import * as ts from "../ts7/adapter.js";
import { isJsSourceFile } from "../program.js";
import { programHoldsBigint } from "../lowering/big-widen.js";
import { ShapeMismatch } from "../overlay/translate.js";
import { type ListsByFile, typeLists, type TypedLists } from "../overlay/lists.js";
import { bodyReadsArguments } from "../lowering/calls/lambdas.js";
import { type BorrowCx, spelledBorrow } from "./claims.js";
import { type FlowResult, flowOf } from "./flow.js";

export interface BorrowedCalls {
  /** The claimed slices. */
  readonly calls: ReadonlySet<ts.Node>;
  /** The slices that keep their TypeError where the list would have a hole,
   * those of `Array.prototype` included (holes.ts). */
  readonly whole: ReadonlySet<ts.Node>;
  /** The operators a borrowed slice's values reach. */
  readonly operators: ReadonlySet<ts.Node>;
  /** Is one of the slices read from `Array.prototype`? Its list may hold
   * objects and functions; one of `[]` holds primitive values alone. */
  readonly objects: boolean;
  /** Whether `join` is claimed (every call, or none). */
  readonly joins: boolean;
}

export const NO_BORROWED: BorrowedCalls = { joins: true, objects: false, calls: new Set(), whole: new Set(), operators: new Set() };

export interface BorrowedSetup {
  /** The program to lower: the original's files, the lists typed. */
  readonly program: ts.Program;
  readonly calls: BorrowedCalls;
  readonly lists: ListsByFile;
  /** The set-up again, for a lowering that refused statements their values
   * are in; null where it stays as it is. Disposes this one. Where they
   * refused the build, no call is exempt, and if none of the values is in
   * one, every call is given up, joins included: a program must not fail to
   * build for what a borrowed call added to it (its argument enters untyped
   * code, say, where the program compares by identity: S125). */
  without(refusals: readonly Refusal[], refusedBuild?: boolean): BorrowedSetup | null;
  dispose(): void;
}

/** Rounds of typing further empty lists before their calls are given up. */
const ROUNDS = 4;

interface Slices {
  /** Each `[]` slices are read from, with the calls. */
  readonly byList: Map<ts.Node, ts.CallExpression[]>;
  readonly proto: ts.CallExpression[];
  /** Is there a borrowed join? */
  joins: boolean;
}

/** Is `n` in a function the lowering refuses whole: one that reads
 * `arguments` beside parameters of its own (calls/signatures.ts, lambdas.ts)?
 * It stops by name when called, so its slices never run; claimed, they
 * would have the program lowered a second time only to be given up. */
function inRefusedFunction(n: ts.Node, known: Map<ts.Node, boolean>): boolean {
  for (let f: ts.Node = n.parent; !ts.isSourceFile(f); f = f.parent) {
    if (!ts.isFunctionDeclaration(f) && !ts.isFunctionExpression(f)) continue;
    let refused = known.get(f);
    if (refused === undefined) {
      refused = f.parameters.length > 0 && !f.parameters.some((p) => p.dotDotDotToken !== undefined) && bodyReadsArguments(f);
      known.set(f, refused);
    }
    if (refused) return true;
  }
  return false;
}

function findSlices(program: ts.Program, files: readonly ts.SourceFile[]): Slices {
  const checker = program.getTypeChecker();
  const cx: BorrowCx = {
    checker,
    isStdlibGlobal: (e, name) => {
      if (!ts.isIdentifier(e) || e.text !== name) return false;
      const decls = checker.declarationsOf(checker.getSymbolAtLocation(e) ?? ({} as ts.Symbol));
      return decls.length > 0 && decls.every((d) => d.getSourceFile().isDeclarationFile);
    },
  };
  const found: Slices = { byList: new Map(), proto: [], joins: false };
  const refused = new Map<ts.Node, boolean>();
  const visit = (n: ts.Node): void => {
    ts.forEachChild(n, visit);
    if (!ts.isCallExpression(n)) return;
    const what = spelledBorrow(cx, n);
    if (what?.method === "join") found.joins = true;
    if (what?.method !== "slice") return;
    if (what.list === null) found.proto.push(n);
    else if (!inRefusedFunction(n, refused)) found.byList.set(what.list, [...(found.byList.get(what.list) ?? []), n]);
  };
  for (const f of files) {
    if (isJsSourceFile(f) && /\b(?:slice|join)\b/.test(f.text) && /\b(?:call|apply)\b/.test(f.text)) visit(f);
  }
  return found;
}

/** What a source that may listen for the program's end mentions: a listener
 * runs after an error nothing caught, and not after a stop. */
const LISTENS = /\b(?:on|once|addListener|prependListener|prependOnceListener|setUncaughtExceptionCaptureCallback)\b/;

/** Does nothing see the error of a call that fails? One that runs with the
 * entry module itself, outside any function and `try`, ends the program. */
function endsProgram(call: ts.Node, entry: ts.SourceFile | undefined): boolean {
  if (call.getSourceFile() !== entry) return false;
  for (let n: ts.Node = call.parent; !ts.isSourceFile(n); n = n.parent) {
    if (ts.isFunctionLike(n) || ts.isTryStatement(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return false;
  }
  return true;
}

/** The empty list literals that make a place narrow: `[]` is a list of
 * `never`, and so is a variable that starts as one. */
function emptyLists(checker: ts.TypeChecker, e: ts.Expression, seen = new Set<ts.Node>()): ts.Node[] {
  if (seen.has(e)) return [];
  seen.add(e);
  if (ts.isArrayLiteralExpression(e)) return e.elements.length === 0 ? [e] : [];
  const into = (x: ts.Expression | undefined): ts.Node[] => (x === undefined ? [] : emptyLists(checker, x, seen));
  if (ts.isParenthesizedExpression(e)) return into(e.expression);
  if (ts.isConditionalExpression(e)) return [...into(e.whenTrue), ...into(e.whenFalse)];
  if (ts.isBinaryExpression(e)) return [...into(e.left), ...into(e.right)];
  if (ts.isCallExpression(e)) return ts.isPropertyAccessExpression(e.expression) ? into(e.expression.expression) : [];
  if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return [];
  const sym = checker.getSymbolAtLocation(ts.isIdentifier(e) ? e : e.name);
  return (sym === undefined ? [] : checker.declarationsOf(sym)).flatMap((d) => {
    if (ts.isVariableDeclaration(d) || ts.isPropertyDeclaration(d) || ts.isPropertyAssignment(d) || ts.isBindingElement(d)) return into(d.initializer);
    if (!ts.isParameterDeclaration(d)) return [];
    // A callback's parameter can be what the call was started with
    // (`reduce(f, [])`).
    const call = d.parent.parent;
    return [...into(d.initializer), ...(ts.isCallExpression(call) ? call.arguments.flatMap((a) => into(a)) : [])];
  });
}

/** The set-up in which no call is borrowed: every one lowers as it did
 * before there were any. */
const unborrowed = (program: ts.Program): BorrowedSetup =>
  ({ program, calls: { ...NO_BORROWED, joins: false }, lists: new Map(), without: () => null, dispose: () => undefined });

/** What stopped a statement from being lowered. */
interface Refusal {
  readonly loc: { readonly file: string; readonly start: number; readonly end: number };
}

const covers = (n: ts.Node, { loc }: Refusal): boolean => n.end >= loc.end && n.pos <= loc.start && n.getStart() <= loc.start;

/** Does a statement inside `n` hold all that `refusal` names? */
function heldFurtherIn(n: ts.Node, refusal: Refusal): boolean {
  let held = false;
  ts.forEachChild(n, (c) => {
    if (!held && covers(c, refusal)) held = (ts.isStatement(c) && !ts.isBlock(c)) || heldFurtherIn(c, refusal);
  });
  return held;
}

/** Is `at` in what `refusal` stopped: the innermost statement that holds what
 * it names? That can be a part of the statement that says nothing about the
 * value (`Array` in `v instanceof Array`, a `case`). The body of a function it
 * is not in is lowered by itself. */
function isRefusedWith(at: ts.Node, refusal: Refusal): boolean {
  const { loc } = refusal;
  if (at.getSourceFile().fileName !== loc.file) return false;
  if (at.end <= loc.end && at.getStart() >= loc.start) return true;
  for (let n: ts.Node = at; !ts.isSourceFile(n); n = n.parent) {
    const held = covers(n, refusal);
    if (held && ts.isStatement(n) && !ts.isBlock(n)) return !heldFurtherIn(n, refusal);
    if (!held && ts.isFunctionLike(n)) return false;
  }
  return false;
}

export function setUpBorrowed(program: ts.Program, files: readonly ts.SourceFile[], entry?: ts.SourceFile): BorrowedSetup {
  const { byList, proto, joins } = findSlices(program, files);
  if (byList.size === 0 && proto.length === 0) {
    const without = (_: readonly Refusal[], refusedBuild = false): BorrowedSetup | null => (joins && refusedBuild ? unborrowed(program) : null);
    return { program, calls: NO_BORROWED, lists: new Map(), without, dispose: () => undefined };
  }
  return new Settling(program, files, entry, byList, proto).settle();
}

/** The set-up's search: each round types lists, follows their values, and
 * types further lists or gives calls up, until the values fit. */
class Settling {
  /** Empty lists typed besides the slices' own. */
  private readonly further = new Set<ts.Node>();
  private readonly listOf: ReadonlyMap<ts.CallExpression, ts.Node>;

  /** May the program listen for its own end? */
  private readonly listens: boolean;

  constructor(
    private readonly program: ts.Program,
    private readonly files: readonly ts.SourceFile[],
    private readonly entry: ts.SourceFile | undefined,
    /** The lists still claimed. */
    private readonly byList: Map<ts.Node, ts.CallExpression[]>,
    private proto: readonly ts.CallExpression[],
  ) {
    this.listens = files.some((f) => LISTENS.test(f.text));
    this.listOf = new Map([...byList].flatMap(([list, calls]) => calls.map((c) => [c, list] as const)));
  }

  settle(): BorrowedSetup {
    for (let round = 0; ; round++) {
      const typed = this.typed();
      let settled = false;
      try {
        const claimed = [...this.byList.values()].flat();
        const calls = new Set([...claimed, ...this.proto]);
        const flow = flowOf(typed.program, this.files, calls);
        settled = !this.changes(flow, typed.program.getTypeChecker(), round < ROUNDS);
        if (settled) {
          return {
            program: typed.program,
            calls: { joins: true, objects: this.proto.length > 0, calls, whole: flow.mapped, operators: flow.operators },
            lists: typed.byFile,
            without: (refusals, refusedBuild = false) => this.without(flow, typed, refusals, refusedBuild),
            dispose: typed.dispose,
          };
        }
      } finally {
        if (!settled) typed.dispose();
      }
    }
  }

  /** The program with the lists typed; without those of a file whose text
   * cannot say so. */
  private typed(): TypedLists {
    for (;;) {
      const lists = [...this.byList.keys(), ...this.further];
      if (lists.length === 0) return { program: this.program, byFile: new Map(), dispose: () => undefined };
      try {
        return typeLists(this.program, lists);
      } catch (e) {
        if (!(e instanceof ShapeMismatch)) throw e;
        const there = lists.filter((n) => n.getSourceFile() === e.at.getSourceFile());
        if (there.length === 0) throw e;
        for (const n of there) {
          this.byList.delete(n);
          this.further.delete(n);
        }
      }
    }
  }

  private listsOf(from: ReadonlySet<ts.CallExpression>): ts.Node[] {
    return [...from].flatMap((c) => this.listOf.get(c) ?? []).filter((l) => this.byList.has(l));
  }

  /** The claimed lists of `from` whose TypeError something could catch. */
  private caught(from: ReadonlySet<ts.CallExpression>): ts.Node[] {
    return this.listsOf(from).filter((l) => this.byList.get(l)?.every((c) => !this.listens && endsProgram(c, this.entry)) === false);
  }

  private giveUp(lists: ReadonlySet<ts.Node>): boolean {
    for (const l of lists) this.byList.delete(l);
    // (The others were typed for these, perhaps.)
    if (lists.size > 0) this.further.clear();
    return lists.size > 0;
  }

  /** Types further lists, or gives calls up, for `flow`'s misfits; false
   * when there is nothing left to change. */
  private changes(flow: FlowResult, checker: ts.TypeChecker, mayType: boolean): boolean {
    // (Whether or not the error could be caught: the answer would be wrong.)
    const given = new Set<ts.Node>(this.listsOf(flow.gaps));
    const kept = this.proto.filter((c) => !flow.gaps.has(c));
    const dropped = kept.length < this.proto.length;
    this.proto = kept;
    let typing = false;
    // With bigints the bitwise operators check their operands to be numbers.
    const misfits = programHoldsBigint(this.program, this.files) ? [...flow.misfits, ...flow.bitwise] : flow.misfits;
    for (const m of misfits) {
      const fresh = !mayType ? [] : m.narrow.flatMap((e) => emptyLists(checker, e))
        .filter((l) => !this.further.has(l) && !this.byList.has(l) && isJsSourceFile(l.getSourceFile()));
      for (const l of fresh) this.further.add(l);
      if (fresh.length > 0) typing = true;
      else for (const l of this.caught(m.from)) given.add(l);
    }
    // (A list typed now may make the other places fit.)
    return typing || this.giveUp(given) || dropped;
  }

  /** The set-up without the calls whose values are in a statement that
   * could not be lowered, or null when there are none. The statement stops
   * the program by name, where the call's TypeError could be caught. */
  private without(flow: FlowResult, typed: TypedLists, refusals: readonly Refusal[], refusedBuild: boolean): BorrowedSetup | null {
    const given = new Set<ts.Node>();
    for (const refusal of refusals) {
      for (const [at, from] of flow.touched) {
        if (!isRefusedWith(at, refusal)) continue;
        for (const l of refusedBuild ? this.listsOf(from) : this.caught(from)) given.add(l);
      }
    }
    const fewer = this.giveUp(given);
    if (!fewer && !refusedBuild) return null;
    typed.dispose();
    return fewer ? this.settle() : unborrowed(this.program);
  }
}
