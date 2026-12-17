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
 *      that has some);
 *   2. else those in the initializer of a binding the statement names;
 *   3. else every widened read of a variable the statement names, in the
 *      outermost function around the error (a closure that lost a
 *      narrowing to an assignment the rewrite inserted after it), then in
 *      the program;
 *   4. else every widened read.
 *
 * 3 and 4 also drop the assertions of the same reads, for good. Each round
 * puts a read back, asserts one, or drops an assertion, so the rounds end.
 * Soundness never rests on this choice: a read put back or asserted is
 * checked at run time (§5.3). A poor choice costs a check, or a stop.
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
  /** A read that lost its narrowing and may be asserted (LostReads.isLost;
   * never one of `asserted`, or one whose assertion was dropped). */
  isLost(n: ts.Node): boolean;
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
      return file === undefined ? everything(reads) : putBackFor({ file, pos: d.loc.start, code: 0 }, reads, checker);
    }),
  );
}

/** Several errors' changes as one. A read one of them puts back or drops is
 * not asserted for another. */
export function together(changes: readonly Change[]): Change {
  const back = new Set(changes.flatMap((c) => c.back));
  const drop = new Set(changes.flatMap((c) => c.drop));
  const assert = new Set(changes.flatMap((c) => c.assert).filter((r) => !back.has(r) && !drop.has(r)));
  return { back: [...back], assert: [...assert], drop: [...drop] };
}

function everything(reads: RoundReads): Change {
  return change({ back: [...reads.widened], drop: [...reads.asserted] });
}

/** The change for one error (never empty while any read is widened),
 * asked of the original program's checker. */
export function putBackFor(site: ErrorSite, reads: RoundReads, checker: ts.TypeChecker): Change {
  const { widened, asserted } = reads;
  const at = deepestAt(site.file, site.pos);
  const stmt = enclosingStatement(at);
  // 1. The failing expression.
  for (let a: ts.Node | undefined = at; a !== undefined; a = a.parent) {
    const inside = needing([a], reads);
    if (inside !== null) return inside;
    if (a === stmt || ts.isFunctionLike(a)) break;
  }
  const named = stmt === null ? [] : namedSymbols(stmt, checker);
  // 2. A binding's initializer.
  const inits: ts.Node[] = [];
  for (const s of named) {
    for (const d of checker.declarationsOf(s)) {
      if ((ts.isVariableDeclaration(d) || ts.isBindingElement(d) || ts.isPropertyDeclaration(d)) && d.initializer !== undefined) {
        inits.push(d.initializer);
      }
    }
  }
  const fromInit = needing(inits, reads);
  if (fromInit !== null) return fromInit;
  // 3. A variable's reads, in the outermost function, then anywhere.
  const roots = new Set(named);
  const ofRoots = (r: ts.Node): boolean => {
    const id = rootIdentifier(r);
    const s = id === null ? undefined : valueSymbolAt(checker, id);
    return s !== undefined && roots.has(s);
  };
  const outer = outermostFunction(at);
  const within = (n: ts.Node): boolean => {
    for (let a: ts.Node | undefined = n; a !== undefined; a = a.parent) if (a === outer) return true;
    return false;
  };
  const wide = (of: (r: ts.Node) => boolean): Change | null => {
    const c = change({ back: [...widened].filter(of), drop: [...asserted].filter(of) });
    return c.back.length + c.drop.length > 0 ? c : null;
  };
  // 4. Everything.
  return (outer === null ? null : wide((r) => ofRoots(r) && within(r))) ?? wide(ofRoots) ?? everything(reads);
}

/** The widened reads under `nodes` to put back, else the lost ones to
 * assert, else null. */
function needing(nodes: readonly ts.Node[], reads: RoundReads): Change | null {
  const back = nodes.flatMap((n) => widenedIn(n, reads.widened));
  if (back.length > 0) return change({ back });
  const assert: ts.Node[] = [];
  for (const n of nodes) {
    ts.walkPreorder(n, (c) => {
      if (reads.isLost(c)) assert.push(c);
      return undefined;
    });
  }
  return assert.length > 0 ? change({ assert }) : null;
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
