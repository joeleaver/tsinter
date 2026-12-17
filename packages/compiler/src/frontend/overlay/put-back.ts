/* What still needs its narrowing (docs/design/narrowing-after-calls.md
 * §5.2): an error the overlay has and the original does not, outside the
 * inserted text, is a widened read the code needed narrowed; so is a
 * refusal of the lowering of the overlay's typing (unit N4,
 * putBackForRefusals). The read behind it is put back, or, where it is not
 * widened itself and lost its narrowing to one before it (lost-reads.ts),
 * asserted, in this order of preference:
 *
 *   1. the widened reads in the failing expression, else the lost ones
 *      (the smallest expression around the error, within its statement,
 *      that has some); a lost one that cannot be asserted puts back its
 *      variable's, as in 3;
 *   2. else those in the initializer of a binding the expression names
 *      (2 to 4 from the smallest expression around the error out, to the
 *      statement);
 *   3. else every widened read of a variable the expression names, in the
 *      outermost function around the error (a closure that lost a
 *      narrowing to an assignment the rewrite inserted after it), then in
 *      the program;
 *   4. else 2 and 3, for the bindings those bindings' values come from,
 *      nearest first: the way the type reached the expression;
 *   5. else every widened read.
 *
 * Every error of a round is answered for the same reads. Answered one after
 * another, a second error at a variable would find its reads gone, and take
 * another variable's.
 *
 * 3 to 5 also drop the assertions of the same reads, for good. Each round
 * puts a read back, asserts one, or drops an assertion, so the rounds end.
 * A read put back or asserted is checked at run time (§5.3), so a poor
 * choice costs a check, or a stop. Except where the narrowing is to a value
 * (`"a"`, `true`): put back, it has no check, and what is derived from it is
 * wrong when it was replaced. Those are put back last, and only where the
 * error needs them (checkedFirst, needed).
 *
 * Errors that mean only that fewer paths are impossible now (2366: not all
 * paths return; 7027: unreachable code; 7030: not all paths return a
 * value) are not the code needing a narrowing, and are ignored. */
import * as ts from "../ts7/adapter.js";
import { valueSymbolAt } from "../narrowing/syntax.js";
import { toOriginalPos, type FileOverlay } from "./rewrite.js";

const IGNORED = new Set([2366, 7027, 7030]);
const ERROR = 1;

/** What a round did with the reads, and which are lost. */
export interface RoundReads {
  readonly widened: ReadonlySet<ts.Node>;
  readonly asserted: ReadonlySet<ts.Node>;
  /** A read that lost its narrowing (LostReads.isLost; never one of
   * `widened` or `asserted`). */
  isLost(n: ts.Node): boolean;
  /** May the lost read `n` be asserted: an assertion can be written there,
   * and none was dropped? */
  mayAssert(n: ts.Node): boolean;
}

/** What the next round changes: reads to put back, to assert, and to
 * never assert again. */
export interface Change {
  readonly back: readonly ts.Node[];
  readonly assert: readonly ts.Node[];
  readonly drop: readonly ts.Node[];
}

const change = (c: Partial<Change>): Change => ({ back: [], assert: [], drop: [], ...c });

/** An error's place in the original program. */
export interface ErrorSite {
  readonly file: ts.SourceFile;
  readonly pos: number;
  readonly code: number;
}

/** The errors of `program`'s code files, as `code@path:pos` keys. */
export function errorKeys(program: ts.Program): Set<string> {
  const out = new Set<string>();
  for (const sf of codeFiles(program)) {
    for (const d of program.getSemanticDiagnostics(sf)) if (d.category === ERROR) out.add(`${d.code}@${sf.fileName}:${d.pos}`);
  }
  return out;
}

/** The overlay's errors that the original (`baseline`) does not have,
 * outside inserted text, at their original places. */
export function newErrors(
  original: ts.Program,
  overlay: ts.Program,
  overlays: ReadonlyMap<string, FileOverlay>,
  baseline: ReadonlySet<string>,
): ErrorSite[] {
  const out: ErrorSite[] = [];
  for (const sf of codeFiles(original)) {
    const ov = overlay.getSourceFile(sf.fileName);
    if (ov === undefined) continue;
    const fo = overlays.get(sf.fileName);
    for (const d of overlay.getSemanticDiagnostics(ov)) {
      if (d.category !== ERROR || IGNORED.has(d.code)) continue;
      const pos = fo === undefined ? d.pos : toOriginalPos(fo, d.pos);
      if (pos === null) continue;
      if (baseline.has(`${d.code}@${sf.fileName}:${pos}`)) continue;
      out.push({ file: sf, pos, code: d.code });
    }
  }
  return out;
}

function codeFiles(program: ts.Program): ts.SourceFile[] {
  return program
    .getSourceFiles()
    .filter((sf) => !sf.isDeclarationFile)
    .sort((a, b) => (a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0));
}

/** The changes for the refusals of a lowering of the
 * overlay's typing (unit N4): the same choice as for a checker error, at
 * each refusal's place. The lowering walks the original program, so a
 * refusal's place is the original's. Never empty while any read is
 * widened and a refusal was made: a refusal the widening did not cause
 * (the original's lowering refuses it too) ends in every read put back,
 * which is the original's typing, refused the same. */
export function putBackForRefusals(
  refusals: readonly { readonly loc: { readonly file: string; readonly start: number } }[],
  program: ts.Program,
  reads: RoundReads,
  checker: ts.TypeChecker,
): Change {
  return together(
    refusals.map((d) => {
      const file = program.getSourceFile(d.loc.file);
      return file === undefined ? everything(reads, checker) : putBackFor({ file, pos: d.loc.start, code: 0 }, reads, checker);
    }),
  );
}

/** Is `read` narrowed to values alone? Its representation is the declared
 * type's, so nothing checks it at run time when it is put back. */
function isUnchecked(read: ts.Node, checker: ts.TypeChecker): boolean {
  const t = checker.getTypeAtLocation(read);
  return (t.isUnionType() ? t.getTypes() : [t]).every((m) => (m.flags & ts.TypeFlags.Literal) !== 0);
}

/** `c` without the unchecked reads it puts back, if it changes anything
 * else: an error that stays comes back for them in the next round. */
function checkedFirst(c: Change, checker: ts.TypeChecker): Change {
  const back = c.back.filter((r) => !isUnchecked(r, checker));
  return back.length + c.assert.length + c.drop.length > 0 ? { ...c, back } : c;
}

/** The `changes` for the `errors` of a round as one, each with only those of
 * its unchecked reads that the error needs: one by one, a read is left
 * widened when its error is gone without it. `errorsWith` is asked for the
 * errors that remain with some reads put back; the errors are tried
 * together. */
export function needed(
  errors: readonly ErrorSite[],
  changes: readonly Change[],
  checker: ts.TypeChecker,
  errorsWith: (back: ReadonlySet<ts.Node>) => readonly ErrorSite[],
): Change {
  const tried = errors.map((site, k) => {
    const change = changes[k]!;
    const unchecked = change.back.length > 1 && change.back.every((r) => isUnchecked(r, checker)) ? [...change.back] : [];
    return { at: statementOf(site), change, unchecked, back: new Set(change.back) };
  });
  for (let i = 0; tried.some((t) => i < t.unchecked.length); i++) {
    const without = tried.map((t) => new Set([...t.back].filter((r) => r !== t.unchecked[i])));
    const left = new Set(errorsWith(new Set(without.flatMap((b) => [...b]))).map(statementOf));
    tried.forEach((t, k) => {
      if (i < t.unchecked.length && without[k]!.size > 0 && !left.has(t.at)) t.back = without[k]!;
    });
  }
  return together(tried.map((t) => ({ ...t.change, back: [...t.back] })));
}

function statementOf(site: ErrorSite): ts.Node {
  return enclosingStatement(deepestAt(site.file, site.pos)) ?? site.file;
}

/** Several errors' changes as one. A read one of them puts back or drops is
 * not asserted for another. */
export function together(changes: readonly Change[]): Change {
  const back = new Set(changes.flatMap((c) => c.back));
  const drop = new Set(changes.flatMap((c) => c.drop));
  const assert = new Set(changes.flatMap((c) => c.assert).filter((r) => !back.has(r) && !drop.has(r)));
  return { back: [...back], assert: [...assert], drop: [...drop] };
}

function everything(reads: RoundReads, checker: ts.TypeChecker): Change {
  return checkedFirst(change({ back: [...reads.widened], drop: [...reads.asserted] }), checker);
}

/** The change for one error (never empty while any read is widened),
 * asked of the original program's checker. */
export function putBackFor(site: ErrorSite, reads: RoundReads, checker: ts.TypeChecker): Change {
  const at = deepestAt(site.file, site.pos);
  const variables = new VariableReads(reads, checker, outermostFunction(at));
  const around = expressionsAround(at);
  // 1. The failing expression.
  for (const a of around) {
    const inside = needing([a], reads, variables);
    if (inside !== null) return checkedFirst(inside, checker);
  }
  const seen = new Set<ts.Symbol>();
  for (const a of around) {
    for (let named = namedSymbols(a, checker).filter((s) => !seen.has(s)); named.length > 0; ) {
      for (const s of named) seen.add(s);
      // 2. A binding's value.
      const values = named.flatMap((s) => checker.declarationsOf(s).flatMap(valuesOf));
      // 3. A variable's reads.
      const c = needing(values, reads, variables) ?? variables.of(new Set(named));
      if (c !== null) return checkedFirst(c, checker);
      // 4. The bindings the values name.
      named = [...new Set(values.flatMap((v) => namedSymbols(v, checker)))].filter((s) => !seen.has(s));
    }
  }
  // 5. Everything.
  return everything(reads, checker);
}

/** `at` and the nodes around it, to its statement; those between a function
 * and the statement left out, as the function is a value there. */
function expressionsAround(at: ts.Node): ts.Node[] {
  const stmt = enclosingStatement(at);
  const out: ts.Node[] = [];
  for (let a: ts.Node | undefined = at; a !== undefined; a = a.parent) {
    out.push(a);
    if (a === stmt) return out;
    if (ts.isFunctionLike(a)) break;
  }
  return stmt === null ? out : [...out, stmt];
}

/** The change that puts back every read of some variables: the widened ones
 * back, the assertions dropped. */
class VariableReads {
  constructor(
    private readonly reads: RoundReads,
    private readonly checker: ts.TypeChecker,
    /** The outermost function around the error. */
    private readonly outer: ts.Node | null,
  ) {}

  /** Of the variables (or properties of `this`) `roots`, in the outermost
   * function, then anywhere; null when they have none. */
  of(roots: ReadonlySet<ts.Symbol>): Change | null {
    const of = (r: ts.Node): boolean => {
      const s = this.root(r);
      return s !== undefined && roots.has(s);
    };
    return (this.outer === null ? null : this.where((r) => of(r) && this.inOuter(r))) ?? this.where(of);
  }

  /** The symbol a reference starts at. */
  root(r: ts.Node): ts.Symbol | undefined {
    const name = rootName(r);
    return name === null ? undefined : valueSymbolAt(this.checker, name);
  }

  private where(test: (r: ts.Node) => boolean): Change | null {
    const c = change({ back: [...this.reads.widened].filter(test), drop: [...this.reads.asserted].filter(test) });
    return c.back.length + c.drop.length > 0 ? c : null;
  }

  private inOuter(n: ts.Node): boolean {
    for (let a: ts.Node | undefined = n; a !== undefined; a = a.parent) if (a === this.outer) return true;
    return false;
  }
}

/** Where the type of the binding `d` declares may come from: its
 * initializer, the value it is taken out of, or a function's body. */
function valuesOf(d: ts.Node): ts.Node[] {
  if (ts.isBindingElement(d)) {
    const of: ts.Node | undefined = d.parent.parent;
    return [...(d.initializer === undefined ? [] : [d.initializer]), ...(of === undefined ? [] : valuesOf(of))];
  }
  if (ts.isVariableDeclaration(d)) {
    if (d.initializer !== undefined) return [d.initializer];
    const loop = d.parent.parent;
    return loop !== undefined && (ts.isForOfStatement(loop) || ts.isForInStatement(loop)) ? [loop.expression] : [];
  }
  if (ts.isPropertyDeclaration(d) || ts.isPropertyAssignment(d) || ts.isParameter(d)) return d.initializer === undefined ? [] : [d.initializer];
  // An annotated function's body is checked against its own type.
  if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isGetAccessorDeclaration(d)) return d.body === undefined || d.type !== undefined ? [] : [d.body];
  return [];
}

/** For the reads under `nodes`: the widened ones to put back, else the lost
 * ones to assert, else, for the lost ones that may not be, their variables'
 * reads; null when there is nothing to change. */
function needing(nodes: readonly ts.Node[], reads: RoundReads, variables: VariableReads): Change | null {
  const back = nodes.flatMap((n) => widenedIn(n, reads.widened));
  if (back.length > 0) return change({ back });
  const lost: ts.Node[] = [];
  for (const n of nodes) {
    ts.walkPreorder(n, (c) => {
      if (reads.isLost(c)) lost.push(c);
      return undefined;
    });
  }
  const assert = lost.filter((r) => reads.mayAssert(r));
  if (assert.length > 0) return change({ assert });
  return variables.of(new Set(lost.map((r) => variables.root(r)).filter((s) => s !== undefined)));
}

/** The widened reads under `n`, `n` included. */
function widenedIn(n: ts.Node, widened: ReadonlySet<ts.Node>): ts.Node[] {
  const out: ts.Node[] = [];
  ts.walkPreorder(n, (c) => {
    if (widened.has(c)) {
      out.push(c);
      return "skip";
    }
    return undefined;
  });
  return out;
}

/** The deepest node of `sf` whose span (from its first token) holds `pos`. */
export function deepestAt(sf: ts.SourceFile, pos: number): ts.Node {
  let best: ts.Node = sf;
  ts.walkPreorder(sf, (n) => {
    if (n === sf) return undefined;
    if (pos < n.pos || pos >= n.end) return "skip";
    if (pos >= n.getStart(sf)) best = n;
    return undefined;
  });
  return best;
}

function enclosingStatement(n: ts.Node): ts.Node | null {
  for (let a: ts.Node | undefined = n; a !== undefined; a = a.parent) {
    if (ts.isStatement(a) || ts.isPropertyDeclaration(a)) return a;
  }
  return null;
}

function outermostFunction(n: ts.Node): ts.Node | null {
  let out: ts.Node | null = null;
  for (let a: ts.Node | undefined = n.parent; a !== undefined; a = a.parent) if (ts.isFunctionLike(a)) out = a;
  return out;
}

/** The value symbols the identifiers under `at` name, in source order. */
function namedSymbols(at: ts.Node, checker: ts.TypeChecker): ts.Symbol[] {
  const out: ts.Symbol[] = [];
  const seen = new Set<ts.Symbol>();
  ts.walkPreorder(at, (n) => {
    if (!ts.isIdentifier(n)) return undefined;
    const s = valueSymbolAt(checker, n);
    if (s !== undefined && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
    return undefined;
  });
  return out;
}

/** The name a reference starts at: `x` of `x.a.b`, `x[k]`, `x!.a`, and `f`
 * of `this.f.a`, whose statement names the property, not `this`. */
function rootName(e: ts.Node): ts.Node | null {
  let n = e;
  let member: ts.Node | null = null;
  for (;;) {
    if (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
    else if (ts.isPropertyAccessExpression(n)) {
      member = n.name;
      n = n.expression;
    } else if (ts.isElementAccessExpression(n)) {
      member = null;
      n = n.expression;
    } else break;
  }
  return ts.isIdentifier(n) ? n : member;
}
