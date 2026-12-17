/* The narrowing overlay (unit N3 of docs/design/narrowing-after-calls.md,
 * §5.2): the program asked again with every stale narrowed read widened,
 * so TypeScript re-derives whatever it computed from such a read — copies,
 * comparisons, inferred declarations, generic instantiations, callback
 * parameters, closures — from the reference's declared type.
 *
 * rewrite.ts    which reads can be widened, the overlay text, positions
 * place.ts      where a read's assignment can be written
 * placing.ts    where it is written: the first place that keeps the tree
 *               and widens the read
 * translate.ts  original node ↔ overlay node
 * checker.ts    the facade the lowering asks: original nodes, overlay answers
 * put-back.ts   the reads whose widening the checker, or the lowering,
 *               rejects
 *
 * A program with no stale narrowed read gets no overlay at all: its build
 * is the same as without the flag, byte for byte. Otherwise the rounds run
 * in a fixed order (files by path, reads by position), so the overlay —
 * and every type id the lowering sees — is the same every build (#223). */
import type * as ts from "../ts7/adapter.js";
import { installDtsBridge } from "../dts-bridge.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import { OverlayChecker } from "./checker.js";
import { errorKeys, newErrors, putBackFor } from "./put-back.js";
import { Placing } from "./placing.js";
import { readsOver, rewritableWhy, rewriteFile, type FileOverlay } from "./rewrite.js";
import { NodeTranslation, ShapeMismatch } from "./translate.js";

/** In OverlayStats.kept: every place for the read's assignment changed the
 * tree, or left the read narrowed (placing.ts). */
const NO_PLACE = "no place for its assignment";

/** What the overlay did, for the build's report and the put-back audit
 * (§7.8). */
export interface OverlayStats {
  /** Stale narrowed reads the analysis found. */
  stale: number;
  /** Of those, widened in the final overlay. */
  widened: number;
  /** Put back by the checker's errors (keeping their narrowing). */
  putBack: number;
  /** Put back because the lowering refused what their widening made of
   * the code (lowerToIr's rounds; counted in `putBack` too). */
  putBackByLowering: number;
  /** Left to their check, by reason: not widenable in place
   * (rewritableWhy), or on the access chain of a read that is widened. */
  kept: Record<string, number>;
  /** Overlay programs checked (0: no overlay). */
  rounds: number;
}

export interface BuiltOverlay {
  readonly overlay: Overlay | null;
  readonly stats: OverlayStats;
  /** The reads that had a place before their own, or none (placing.ts), in
   * this build or an earlier one. */
  readonly wide: ReadonlySet<ts.Node>;
  /** Those of them that are not widened: each keeps its narrowing, and is
   * owed a check of all of it. */
  readonly owed: ReadonlySet<ts.Node>;
}

export interface Overlay {
  /** The program the lowering takes: the original's files, the overlay's
   * answers. */
  readonly program: ts.Program;
  /** Is this read widened in the overlay (no narrowing to check)? */
  isWidened(node: ts.Node): boolean;
  /** The reads widened in the overlay, by position (put-back by the
   * lowering's refusals picks from them). */
  readonly widened: readonly ts.Node[];
  /** Of those, the ones that widen what stands at a place only because
   * their assignment is written before it. */
  wideningAt(file: ts.SourceFile, pos: number): readonly ts.Node[];
  readonly stats: OverlayStats;
  /** Releases the overlay program and gives the original back its own
   * declared-surface bridge. */
  dispose(): void;
}

/** The overlay of `program` for the facts' stale narrowed reads, or null
 * when there are none to widen. `kept` are reads an earlier build put back
 * because the lowering refused their widening (lowerToIr): they keep
 * their narrowing from the first round; `wide` is that build's. */
export function buildOverlay(
  program: ts.Program,
  facts: NarrowingFacts,
  keptByLowering: ReadonlySet<ts.Node> = new Set(),
  wide: ReadonlySet<ts.Node> = new Set(),
): BuiltOverlay {
  const checker = program.getTypeChecker();
  const stale = facts.staleNarrowedReads();
  const kept: Record<string, number> = {};
  const candidates: ts.Node[] = [];
  for (const r of stale) {
    const why = rewritableWhy(r, checker);
    if (why === null) candidates.push(r);
    else kept[why] = (kept[why] ?? 0) + 1;
  }
  const remaining = new Set(candidates);
  const stats: OverlayStats = { stale: stale.length, widened: 0, putBack: 0, putBackByLowering: 0, kept, rounds: 0 };
  for (const r of keptByLowering) {
    if (remaining.delete(r)) {
      stats.putBack++;
      stats.putBackByLowering++;
    }
  }
  const placing = new Placing(program, wide);
  const stillStale = new Set(candidates);
  let widened = toWiden(remaining);
  const none = (): BuiltOverlay => ({ overlay: null, stats, wide: placing.wide, owed: new Set([...placing.wide].filter((r) => !widened.has(r))) });
  if (widened.size === 0) return none();

  const baseline = errorKeys(program);
  let current: { q: ts.Program; overlays: Map<string, FileOverlay>; nodes: NodeTranslation } | null = null;
  for (;;) {
    // A read left out for one put back has its turn now.
    widened = toWiden(remaining);
    const unplaced = placing.without(widened);
    if (unplaced.length > 0) {
      for (const r of unplaced) remaining.delete(r);
      kept[NO_PLACE] = (kept[NO_PLACE] ?? 0) + unplaced.length;
      continue;
    }
    if (widened.size === 0) break;
    const overlays = rewriteAll(widened, placing);
    const q = program.overlay(new Map([...overlays].map(([path, fo]) => [path, fo.text])));
    stats.rounds++;
    // q is disposed on every way out of the round but the one that holds
    // it, a throw included (a tsgo panic in its diagnostics).
    let held = false;
    try {
      const nodes = new NodeTranslation([...overlays.values()], (p) => program.getSourceFile(p), (p) => q.getSourceFile(p));
      try {
        nodes.pairAll();
      } catch (e) {
        if (!(e instanceof ShapeMismatch)) throw e;
        const file = e.at.getSourceFile();
        placing.settle(file, readsIn(file, widened));
        continue;
      }
      if (placing.narrowedAgain(widened, stillStale, q.getTypeChecker(), nodes)) continue;
      const errors = newErrors(program, q, overlays, baseline);
      if (errors.length === 0) {
        current = { q, overlays, nodes };
        held = true;
        break;
      }
      for (const site of errors) {
        const early = placing.wideningAt(site.file, site.pos, widened);
        if (early.length === 0) for (const r of putBackFor(site, widened, checker)) putBack(r);
        else for (const r of early) if (!placing.narrow(r)) putBack(r);
      }
    } finally {
      if (!held) q.dispose();
    }
  }
  stats.widened = widened.size;
  if (remaining.size > widened.size) kept["on a widened read's chain"] = remaining.size - widened.size;
  if (current === null) return none();

  const { q, nodes } = current;
  let translated: ts.Program;
  try {
    translated = program.withChecker(new OverlayChecker(q.getTypeChecker(), nodes));
    // The declared-surface bridge (npm-static) maps symbols: the lowering's
    // are the overlay's now.
    installDtsBridge(translated);
  } catch (e) {
    q.dispose();
    installDtsBridge(program);
    throw e;
  }
  return {
    ...none(),
    overlay: {
      program: translated,
      isWidened: (n) => widened.has(n),
      widened: [...widened],
      wideningAt: (file, pos) => placing.wideningAt(file, pos, widened),
      stats,
      dispose: () => {
        q.dispose();
        installDtsBridge(program);
      },
    },
  };

  function putBack(r: ts.Node): void {
    if (remaining.delete(r)) stats.putBack++;
  }
}

/** The reads of `remaining` to widen: none inside another. Of the reads on
 * one access chain (`x` and `x.s`, `x` and `x?.n`), the one nearest the
 * root: assigning it forgets the narrowings of everything under it, and its
 * copy takes the chain, where widening `x.s` would leave `x` narrowed. So
 * for an index (`a[x]` and `x`): TypeScript matches an access by its key's
 * name, which the rewrite of `x` is not. Any other read inside a read to
 * widen is left out: the rewrite copies it as it is. */
function toWiden(remaining: ReadonlySet<ts.Node>): Set<ts.Node> {
  const out = new Set(remaining);
  for (const r of remaining) for (const over of readsOver(r)) out.delete(over);
  for (const r of [...out]) {
    for (let a = r.parent; a !== undefined; a = a.parent) if (out.has(a)) out.delete(r);
  }
  return out;
}

/** The reads of `widened` in `file`. */
function readsIn(file: ts.SourceFile, widened: ReadonlySet<ts.Node>): ts.Node[] {
  return [...widened].filter((r) => r.getSourceFile() === file);
}

/** Every changed file's overlay, by path. */
function rewriteAll(widened: ReadonlySet<ts.Node>, placing: Placing): Map<string, FileOverlay> {
  const files = new Set([...widened].map((r) => r.getSourceFile()));
  const out = new Map<string, FileOverlay>();
  for (const sf of [...files].sort((a, b) => (a.fileName < b.fileName ? -1 : 1))) {
    const reads = readsIn(sf, widened);
    out.set(sf.fileName, rewriteFile(sf, reads, placing.placesOf(reads)));
  }
  return out;
}
