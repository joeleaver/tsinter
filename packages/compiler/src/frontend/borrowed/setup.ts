/* The slices of `[]` a compile claims (GH #961), decided once before the
 * program is lowered.
 *
 * `[].slice.call(x)` is Node's slice only if everything after it can hold
 * the list: the checker has to type it (overlay/lists.ts), and the places
 * its values go to have to take them (flow.ts). The second is not always
 * so. In `let a = [1, 2]; try { a = [].slice.call("ab") } catch {}` the
 * variable is a list of numbers, and the strings would stop the program
 * where the TypeError of SEMANTICS.md S015 is caught. Such a call is left
 * unclaimed and keeps that TypeError.
 *
 * `[].join.call(x)` is a string, and every call spelled with
 * `Array.prototype` had its type and its lowering's outcome already: those
 * are always claimed. */
import * as ts from "../ts7/adapter.js";
import { isJsSourceFile } from "../program.js";
import { programHoldsBigint } from "../lowering/big-widen.js";
import { ShapeMismatch } from "../overlay/translate.js";
import { type ListsByFile, typeLists } from "../overlay/lists.js";
import { type BorrowCx, spelledBorrow } from "./claims.js";
import { type FlowResult, flowOf, type Misfit } from "./flow.js";

export interface BorrowedCalls {
  /** The claimed slices of `[]`. */
  readonly calls: ReadonlySet<ts.Node>;
  /** The operators a borrowed slice's values reach. */
  readonly operators: ReadonlySet<ts.Node>;
}

export const NO_BORROWED: BorrowedCalls = { calls: new Set(), operators: new Set() };

export interface BorrowedSetup {
  /** The program to lower: the original's files, the lists typed. */
  readonly program: ts.Program;
  readonly calls: BorrowedCalls;
  readonly lists: ListsByFile;
  dispose(): void;
}

/** Rounds of typing further empty lists before their calls are given up. */
const ROUNDS = 4;

interface Slices {
  /** Each `[]` slices are read from, with the calls. */
  readonly byList: Map<ts.Node, ts.CallExpression[]>;
  readonly proto: ts.CallExpression[];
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
  const found: Slices = { byList: new Map(), proto: [] };
  const visit = (n: ts.Node): void => {
    ts.forEachChild(n, visit);
    if (!ts.isCallExpression(n)) return;
    const what = spelledBorrow(cx, n);
    if (what === null || what.method !== "slice") return;
    if (what.list === null) found.proto.push(n);
    else found.byList.set(what.list, [...(found.byList.get(what.list) ?? []), n]);
  };
  for (const f of files) {
    if (isJsSourceFile(f) && /\bslice\b/.test(f.text) && /\b(?:call|apply)\b/.test(f.text)) visit(f);
  }
  return found;
}

/** Does nothing catch the error of a call that fails? One that runs with
 * the entry module itself, outside any function and `try`, ends the
 * program. */
function endsProgram(call: ts.Node, entry: ts.SourceFile | undefined, files: readonly ts.SourceFile[]): boolean {
  if (call.getSourceFile() !== entry || files.some((f) => /\buncaughtException|setUncaughtException/.test(f.text))) return false;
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

export function setUpBorrowed(program: ts.Program, files: readonly ts.SourceFile[], entry?: ts.SourceFile): BorrowedSetup {
  const nothing: BorrowedSetup = { program, calls: NO_BORROWED, lists: new Map(), dispose: () => undefined };
  const { byList, proto } = findSlices(program, files);
  if (byList.size === 0 && proto.length === 0) return nothing;
  const alone = (): BorrowedSetup =>
    proto.length === 0 ? nothing : { ...nothing, calls: { calls: new Set(), operators: flowOf(program, files, new Set(proto)).operators } };

  /** Empty lists typed besides the slices' own. */
  const further = new Set<ts.Node>();
  const listOf = new Map([...byList].flatMap(([list, calls]) => calls.map((c) => [c, list] as const)));
  for (let round = 0; byList.size > 0; round++) {
    let typed;
    try {
      typed = typeLists(program, [...byList.keys(), ...further]);
    } catch (e) {
      if (!(e instanceof ShapeMismatch)) throw e;
      const file = e.at.getSourceFile();
      let left = 0;
      for (const n of [...byList.keys()]) if (n.getSourceFile() === file) left += Number(byList.delete(n));
      for (const n of [...further]) if (n.getSourceFile() === file) further.delete(n);
      if (left === 0) byList.clear();
      continue;
    }
    const claimed = [...byList.values()].flat();
    let settled = false;
    try {
      const flow = flowOf(typed.program, files, new Set([...claimed, ...proto]));
      settled = !judge(flow, typed.program.getTypeChecker(), programHoldsBigint(program, files), round < ROUNDS);
      if (settled) {
        return { program: typed.program, calls: { calls: new Set(claimed), operators: flow.operators }, lists: typed.byFile, dispose: typed.dispose };
      }
    } finally {
      if (!settled) typed.dispose();
    }
  }
  return alone();

  /** Types further lists or gives calls up for `flow`'s misfits; false when
   * there is nothing left to change. */
  function judge(flow: FlowResult, checker: ts.TypeChecker, bigint: boolean, mayType: boolean): boolean {
    let changed = false;
    const giveUp = new Set<ts.Node>();
    for (const m of misfitsOf(flow, bigint)) {
      const lists = [...m.from].flatMap((c) => listOf.get(c) ?? []).filter((l) => byList.has(l));
      if (lists.length === 0) continue;
      const fresh = !mayType ? [] : m.narrow.flatMap((e) => emptyLists(checker, e))
        .filter((l) => !further.has(l) && !byList.has(l) && isJsSourceFile(l.getSourceFile()));
      for (const l of fresh) further.add(l);
      if (fresh.length > 0) changed = true;
      else for (const l of lists) if (!byList.get(l)!.every((c) => endsProgram(c, entry, files))) giveUp.add(l);
    }
    // (A list typed now may make the other places fit.)
    if (changed) return true;
    for (const l of giveUp) byList.delete(l);
    if (giveUp.size > 0) further.clear();
    return giveUp.size > 0;
  }

  /** The flow's own, and with bigints the bitwise operators, whose operands
   * are checked to be numbers there. */
  function misfitsOf(flow: FlowResult, bigint: boolean): readonly Misfit[] {
    return bigint ? [...flow.misfits, ...flow.bitwise] : flow.misfits;
  }
}
