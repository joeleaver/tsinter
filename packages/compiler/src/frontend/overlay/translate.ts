/* Node translation between the original program and the overlay
 * (docs/design/narrowing-after-calls.md §5.2). Lowering walks the original
 * tree; the overlay's checker answers. Each original node has exactly one
 * counterpart: the overlay's node of the same kind at the same place in the
 * same shape, and for a widened read's rewritten node the trailing copy of
 * `((x = x as any), x.k)` (rewrite.ts). The inserted text's nodes have
 * none.
 *
 * A widened shorthand `{ x }` is a property assignment in the overlay,
 * `{ x: ((x = x as any), x) }`. The two are counterparts, and so are their
 * names: the checker answers a shorthand's name, like a property's, for the
 * property (its symbol, its type, which is the value's, its contextual
 * type). What a shorthand has besides is its value's symbol, which the copy
 * answers (shorthandValueOf).
 *
 * An asserted read, `(x as N)`, pairs with the `x` inside, and its type is
 * asked of the whole (assertionOf).
 *
 * A file the overlay did not change is normally the same client object in
 * both programs (the client's source-file cache shares unchanged content),
 * and its nodes are their own counterparts. Any other pair of files is
 * paired by walking both trees in step, JSDoc included, once, on its first
 * question. A shape the walk does not expect is a ShapeMismatch naming the
 * original node where the two trees part, and the build is refused there
 * (index.ts) rather than a node translated to the wrong place. */
import * as ts from "../ts7/adapter.js";
import type { FileOverlay } from "./rewrite.js";

/** The two trees part at `at` (an original node). */
export class ShapeMismatch extends Error {
  constructor(
    readonly at: ts.Node,
    why: string,
  ) {
    super(`narrowing overlay: the overlay's tree parts from the original's at ${at.getSourceFile().fileName}:${at.pos} (${why})`);
  }
}

/** One path's two files, once paired: identical objects need no maps. */
interface PathPair {
  readonly original: ts.SourceFile;
  readonly overlay: ts.SourceFile;
}

export class NodeTranslation {
  private readonly toOverlay = new Map<ts.Node, ts.Node>();
  private readonly toOriginal = new Map<ts.Node, ts.Node>();
  /** The trailing copy of each widened shorthand, by the original
   * shorthand. */
  private readonly shorthandValues = new Map<ts.Node, ts.Node>();
  /** The assertion around each asserted read's counterpart, by the original
   * read, and by its name where it is a member access. */
  private readonly assertions = new Map<ts.Node, ts.Node>();
  /** Changed files' overlays, by path. */
  private readonly overlays = new Map<string, FileOverlay>();
  private readonly paired = new Map<string, PathPair>();

  constructor(
    overlays: readonly FileOverlay[],
    /** Each program's file at a path. */
    private readonly originalFileAt: (path: string) => ts.SourceFile | undefined,
    private readonly overlayFileAt: (path: string) => ts.SourceFile | undefined,
  ) {
    for (const fo of overlays) this.overlays.set(fo.file.fileName, fo);
  }

  /** Pairs every changed file now (the overlay's builder does, to find a
   * shape mismatch before anything is asked). */
  pairAll(): void {
    for (const path of [...this.overlays.keys()].sort()) this.pairPath(path);
  }

  /** The overlay's counterpart of an original node. A node that is
   * already the overlay's is itself. */
  overlayOf<N extends ts.Node>(node: N): N {
    const sf = node.getSourceFile();
    const pp = this.pairPath(sf.fileName);
    if (pp === null || pp.original === pp.overlay || sf !== pp.original) return node;
    const v = this.toOverlay.get(node);
    if (v === undefined) throw new Error(`narrowing overlay: no counterpart for a ${ts.SyntaxKind[node.kind]} at ${sf.fileName}:${node.pos}`);
    return v as N;
  }

  /** The original's counterpart of an overlay node (a declaration, a
   * signature's declaration). A node that is already the original's is
   * itself. Inserted text has no counterpart: an answer there is a bug,
   * and stops the build. */
  originalOf<N extends ts.Node>(node: N): N {
    const sf = node.getSourceFile();
    const pp = this.pairPath(sf.fileName);
    if (pp === null || pp.original === pp.overlay || sf !== pp.overlay) return node;
    const o = this.toOriginal.get(node);
    if (o === undefined) throw new Error(`narrowing overlay: an answer in inserted text (a ${ts.SyntaxKind[node.kind]} at ${sf.fileName}:${node.pos})`);
    return o as N;
  }

  /** The overlay node reading the value of a widened shorthand (an
   * original node), or undefined: any other shorthand is one in the
   * overlay, too. */
  shorthandValueOf(node: ts.Node): ts.Node | undefined {
    this.pairPath(node.getSourceFile().fileName);
    return this.shorthandValues.get(node);
  }

  /** The overlay's `(x as N)` of an asserted read (an original node, or the
   * name of one), or undefined. */
  assertionOf(node: ts.Node): ts.Node | undefined {
    this.pairPath(node.getSourceFile().fileName);
    return this.assertions.get(node);
  }

  /** The overlay's file at a path the original program holds. */
  overlayFile(path: string): ts.SourceFile | undefined {
    return this.pairPath(path)?.overlay;
  }

  /** The two files at `path`, paired (null when either program lacks it:
   * nothing there to translate). */
  private pairPath(path: string): PathPair | null {
    const done = this.paired.get(path);
    if (done !== undefined) return done;
    const original = this.originalFileAt(path);
    const overlay = this.overlayFileAt(path);
    if (original === undefined || overlay === undefined) return null;
    const fo = this.overlays.get(path);
    const want = fo?.text ?? original.text;
    if (overlay.text !== want) throw new Error(`narrowing overlay: ${path} does not read as its overlay text`);
    const pp = { original, overlay };
    if (original !== overlay) {
      const widened = new Set(fo?.edits.map((e) => e.node) ?? []);
      pairTrees(original, overlay, { widened, asserted: fo?.asserted ?? new Set() }, {
        pair: (o, v) => {
          this.toOverlay.set(o, v);
          this.toOriginal.set(v, o);
        },
        shorthandValue: (o, v) => {
          this.shorthandValues.set(o, v);
          this.toOriginal.set(v, o.name);
        },
        assertion: (o, v) => {
          this.assertions.set(o, v);
          if (ts.isPropertyAccessExpression(o)) this.assertions.set(o.name, v);
        },
      });
    }
    this.paired.set(path, pp);
    return pp;
  }
}

/** Every child of a node but its JSDoc (the client's forEachChild leaves
 * that out). */
function children(n: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  n.forEachChild((c) => {
    out.push(c);
  });
  return out;
}

/** Puts the JSDoc of two counterparts on the stack. A comment right before
 * a rewrite belongs to the rewrite's `(` in the overlay, whatever it
 * belongs to in the original (the statement the read starts, its own
 * parenthesis): those comments have no counterpart. Nothing asks the
 * checker about a comment, and originalOf and overlayOf throw for one. */
function pairDocs(a: ts.Node, b: ts.Node, stack: [ts.Node, ts.Node][]): void {
  const da = (a as { jsDoc?: readonly ts.Node[] }).jsDoc ?? [];
  const db = (b as { jsDoc?: readonly ts.Node[] }).jsDoc ?? [];
  if (da.length === db.length) da.forEach((d, i) => stack.push([d, db[i]!]));
}

/** The trailing copy of a rewritten node's overlay text,
 * `((x = x as any), x.k)`. */
function trailingCopy(v: ts.Node): ts.Node | null {
  if (!ts.isParenthesizedExpression(v)) return null;
  const b = v.expression;
  if (!ts.isBinaryExpression(b) || b.operatorToken.kind !== ts.SyntaxKind.CommaToken) return null;
  return b.right;
}

/** The read in an asserted read's overlay text, `(x as N)`. */
function assertedRead(v: ts.Node): ts.Node | null {
  return ts.isParenthesizedExpression(v) && ts.isAsExpression(v.expression) ? v.expression.expression : null;
}

/** The original nodes the rewrite replaced: those with a widened read's
 * copy, and the asserted reads. */
export interface Rewritten {
  readonly widened: ReadonlySet<ts.Node>;
  readonly asserted: ReadonlySet<ts.Node>;
}

/** What pairTrees finds: each counterpart, the read in each rewritten
 * shorthand's value, and the assertion around each asserted read. */
export interface Pairing {
  pair(o: ts.Node, v: ts.Node): void;
  shorthandValue(o: ts.ShorthandPropertyAssignment, v: ts.Node): void;
  assertion(o: ts.Node, v: ts.Node): void;
}

/** Walks `o` and `v` in step (iteratively: trees can be deep), telling
 * `to` each counterpart. */
export function pairTrees(o: ts.Node, v: ts.Node, rewritten: Rewritten, to: Pairing): void {
  const { widened, asserted } = rewritten;
  const stack: [ts.Node, ts.Node][] = [[o, v]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    if (ts.isShorthandPropertyAssignment(a) && (widened.has(a.name) || asserted.has(a.name))) {
      pairShorthand(a, b, asserted.has(a.name), stack, to);
      continue;
    }
    if (a.kind !== b.kind) throw new ShapeMismatch(a, `${ts.SyntaxKind[a.kind]} against ${ts.SyntaxKind[b.kind]}`);
    to.pair(a, b);
    pairDocs(a, b, stack);
    const ca = children(a);
    const cb = children(b);
    if (ca.length !== cb.length) throw new ShapeMismatch(a, `${ca.length} children against ${cb.length}`);
    for (let i = 0; i < ca.length; i++) {
      const x = ca[i]!;
      let y = cb[i]!;
      if (widened.has(x)) {
        const copy = trailingCopy(y);
        if (copy === null) throw new ShapeMismatch(x, "a widened read without its rewrite");
        y = copy;
      }
      if (asserted.has(x)) {
        const read = assertedRead(y);
        if (read === null) throw new ShapeMismatch(x, "an asserted read without its assertion");
        to.assertion(x, y);
        y = read;
      }
      stack.push([x, y]);
    }
  }
}

/** A widened or asserted shorthand and its rewrite: the same children (the
 * name), then the rewrite's value. */
function pairShorthand(a: ts.ShorthandPropertyAssignment, b: ts.Node, asserted: boolean, stack: [ts.Node, ts.Node][], to: Pairing): void {
  const ca = children(a);
  const cb = children(b);
  const value = cb.pop();
  const copy = ts.isPropertyAssignment(b) && value === b.initializer ? (asserted ? assertedRead(value) : trailingCopy(value)) : null;
  if (copy === null || copy.kind !== a.name.kind || ca.length !== cb.length) throw new ShapeMismatch(a, "a rewritten shorthand without its rewrite");
  if (asserted) to.assertion(a.name, value!);
  to.pair(a, b);
  pairDocs(a, b, stack);
  to.shorthandValue(a, copy);
  for (let i = 0; i < ca.length; i++) stack.push([ca[i]!, cb[i]!]);
}
