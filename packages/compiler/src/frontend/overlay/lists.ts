/* Empty list literals the checker is to type `any[]` (GH #961).
 *
 * The checker types `[]` as `never[]`, and so everything computed from
 * `[].slice.call(x)` from `never`, which says "no value". `Array.prototype` is
 * `any[]`, and the same call spelled with it is typed right. So the checker
 * is asked about the program again with each such `[]` read as an `any[]`
 * (rewrite.ts), and derives every type that follows itself: elements,
 * callbacks, function results, promises. The lowering keeps walking the
 * original tree, whose text and positions are the program's own; only the
 * checker's answers come from the second program (checker.ts).
 *
 * The narrowing overlay goes on top (index.ts): its texts replace these, so
 * they repeat them. Dispose it first. */
import type * as ts from "../ts7/adapter.js";
import { installDtsBridge } from "../dts-bridge.js";
import { OverlayChecker } from "./checker.js";
import { newErrors, type ErrorSite } from "./put-back.js";
import { rewriteFile, type FileOverlay } from "./rewrite.js";
import { NodeTranslation } from "./translate.js";

/** The literals, by the (original) file they are in. */
export type ListsByFile = ReadonlyMap<ts.SourceFile, readonly ts.Node[]>;

export interface TypedLists {
  /** The original's files, with the types of the program asked again. */
  readonly program: ts.Program;
  readonly byFile: ListsByFile;
  dispose(): void;
}

export function listsByFile(lists: Iterable<ts.Node>): ListsByFile {
  const out = new Map<ts.SourceFile, ts.Node[]>();
  const inOrder = [...new Set(lists)].sort((a, b) => a.pos - b.pos);
  const files = [...new Set(inOrder.map((n) => n.getSourceFile()))].sort((a, b) => (a.fileName < b.fileName ? -1 : 1));
  for (const f of files) out.set(f, inOrder.filter((n) => n.getSourceFile() === f));
  return out;
}

function overlaysOf(byFile: ListsByFile): Map<string, FileOverlay> {
  return new Map([...byFile].map(([sf, lists]) => [sf.fileName, rewriteFile(sf, [], new Map(), lists)]));
}

/** `program` with `lists` typed `any[]`. Throws ShapeMismatch where a
 * file's text does not parse to its own tree with them. */
export function typeLists(program: ts.Program, lists: Iterable<ts.Node>): TypedLists {
  const byFile = listsByFile(lists);
  const overlays = overlaysOf(byFile);
  const q = program.overlay(new Map([...overlays].map(([path, fo]) => [path, fo.text])));
  const release = (): void => {
    q.dispose();
    installDtsBridge(program);
  };
  try {
    const nodes = new NodeTranslation([...overlays.values()], (p) => program.getSourceFile(p), (p) => q.getSourceFile(p));
    nodes.pairAll();
    const translated = program.withChecker(new OverlayChecker(q.getTypeChecker(), nodes));
    // The declared-surface bridge (npm-static) maps symbols: q's now.
    installDtsBridge(translated);
    return { program: translated, byFile, dispose: release };
  } catch (e) {
    release();
    throw e;
  }
}

/** The errors typing the lists makes of `program` by itself (a
 * `// @ts-check` file can have one): none is a widened read's. */
export function errorsOfLists(program: ts.Program, byFile: ListsByFile, baseline: ReadonlySet<string>): ErrorSite[] {
  const overlays = overlaysOf(byFile);
  const q = program.overlay(new Map([...overlays].map(([path, fo]) => [path, fo.text])));
  try {
    return newErrors(program, q, overlays, baseline);
  } finally {
    q.dispose();
  }
}
