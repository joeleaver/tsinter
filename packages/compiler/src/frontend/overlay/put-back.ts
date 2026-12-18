/* What still needs its narrowing (docs/design/narrowing-after-calls.md
 * §5.2): an error the overlay has and the original does not, outside the
 * inserted text, is a widened read the code needed narrowed; so is a
 * refusal of the lowering of the overlay's typing (unit N4,
 * putBackForRefusals). The read behind it is put back, in this order of
 * preference:
 *
 *   0. the reads whose assignment, written before them, widens the place of
 *      the error (placing.ts wideningAt);
 *   1. the widened reads in the failing expression (the smallest
 *      expression around the error, within its statement, that has some);
 *   2. else those in the initializer of a binding the statement names;
 *   3. else every widened read of a variable the statement names, in the
 *      outermost function around the error (a closure that lost a
 *      narrowing to an assignment the rewrite inserted after it), then in
 *      the program;
 *   4. else every widened read.
 *
 * Each round puts at least one read back, so the rounds end. A read put
 * back keeps its narrowing and is checked at run time where a class or a
 * union's tag tells its types apart (§5.3): there a poor choice costs a
 * check, or a stop. One narrowed to a literal has no such check, so a poor
 * choice of it can answer wrongly if the value was replaced. A read is owed
 * a check of its whole type (lowering/narrowing-owed.ts) only when the net
 * left it no place at all (index.ts, placing.without), or when its
 * assignment is written before it, with code in between, and that code is
 * or may be what needs the narrowing (placing.ts ownUse).
 *
 * Errors that mean only that fewer paths are impossible now (2366: not all
 * paths return; 7027: unreachable code; 7030: not all paths return a
 * value) are not the code needing a narrowing, and are ignored. */
import * as ts from "../ts7/adapter.js";
import { valueSymbolAt } from "../narrowing/syntax.js";
import type { Placing } from "./placing.js";
import { toOriginalPos, type FileOverlay } from "./rewrite.js";

const IGNORED = new Set([2366, 7027, 7030]);
const ERROR = 1;

/** An error's place in the original program. */
export interface ErrorSite {
  readonly file: ts.SourceFile;
  readonly pos: number;
  readonly code: number;
}

/** The reads to put back, each with whether it is owed a check of its whole
 * narrowed type. */
export type PutBack = ReadonlyMap<ts.Node, boolean>;

/** Adds what `more` puts back to `to`: owed a check if either says so. */
export function addPutBack(to: Map<ts.Node, boolean>, more: PutBack): void {
  for (const [r, owed] of more) to.set(r, owed || to.get(r) === true);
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

/** The widened reads to put back for the refusals of a lowering of the
 * overlay's typing (unit N4): the same choice as for a checker error, at
 * each refusal's place. The lowering walks the original program, so a
 * refusal's place is the original's. Never empty while any read is
 * widened and a refusal was made: a refusal the widening did not cause
 * (the original's lowering refuses it too) ends in every read put back,
 * which is the original's typing, refused the same. */
export function putBackForRefusals(
  refusals: readonly { readonly loc: { readonly file: string; readonly start: number } }[],
  program: ts.Program,
  widened: ReadonlySet<ts.Node>,
  checker: ts.TypeChecker,
  placing: Placing,
): PutBack {
  const out = new Map<ts.Node, boolean>();
  for (const d of refusals) {
    const file = program.getSourceFile(d.loc.file);
    const site = file === undefined ? null : { file, pos: d.loc.start, code: 0 };
    // (No position is any read's own use.)
    addPutBack(out, site === null ? new Map([...widened].map((r) => [r, !placing.ownUse(r, -1)])) : putBackFor(site, widened, checker, placing));
  }
  return out;
}

/** The widened reads to put back for one error (never empty while any
 * read is widened), asked of the original program's checker. */
export function putBackFor(site: ErrorSite, widened: ReadonlySet<ts.Node>, checker: ts.TypeChecker, placing: Placing): PutBack {
  const early = placing.wideningAt(site.file, site.pos, widened);
  if (early.length > 0) return new Map(early.map((r) => [r, true]));
  return new Map(readsBehind(site, widened, checker).map((r) => [r, !placing.ownUse(r, site.pos)]));
}

/** Rules 1 to 4. */
function readsBehind(
  site: ErrorSite,
  widened: ReadonlySet<ts.Node>,
  checker: ts.TypeChecker,
): ts.Node[] {
  const at = deepestAt(site.file, site.pos);
  const stmt = enclosingStatement(at);
  // 1. The failing expression.
  for (let a: ts.Node | undefined = at; a !== undefined; a = a.parent) {
    const inside = widenedIn(a, widened);
    if (inside.length > 0) return inside;
    if (a === stmt || ts.isFunctionLike(a)) break;
  }
  const named = stmt === null ? [] : namedSymbols(stmt, checker);
  // 2. A binding's initializer.
  const fromInit: ts.Node[] = [];
  for (const s of named) {
    for (const d of checker.declarationsOf(s)) {
      if ((ts.isVariableDeclaration(d) || ts.isBindingElement(d) || ts.isPropertyDeclaration(d)) && d.initializer !== undefined) {
        fromInit.push(...widenedIn(d.initializer, widened));
      }
    }
  }
  if (fromInit.length > 0) return fromInit;
  // 3. A variable's reads, in the outermost function, then anywhere.
  const roots = new Set(named);
  const ofRoots = (r: ts.Node): boolean => {
    const id = rootIdentifier(r);
    const s = id === null ? undefined : valueSymbolAt(checker, id);
    return s !== undefined && roots.has(s);
  };
  const outer = outermostFunction(at);
  if (outer !== null) {
    const inFn = widenedIn(outer, widened).filter(ofRoots);
    if (inFn.length > 0) return inFn;
  }
  const anywhere = [...widened].filter(ofRoots);
  if (anywhere.length > 0) return anywhere;
  // 4. Everything.
  return [...widened];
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

/** The value symbols the identifiers of `stmt` name, in source order. */
function namedSymbols(stmt: ts.Node, checker: ts.TypeChecker): ts.Symbol[] {
  const out: ts.Symbol[] = [];
  const seen = new Set<ts.Symbol>();
  ts.walkPreorder(stmt, (n) => {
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

/** `x` of `x.a.b`, `x[k]`, `x!.a`: the identifier a reference starts at. */
function rootIdentifier(e: ts.Node): ts.Identifier | null {
  let n = e;
  for (;;) {
    if (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
    else if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) n = n.expression;
    else break;
  }
  return ts.isIdentifier(n) ? n : null;
}
