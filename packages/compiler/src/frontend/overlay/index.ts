/* The narrowing overlay (unit N3 of docs/design/narrowing-after-calls.md,
 * §5.2): the program asked again with every stale narrowed read widened,
 * so TypeScript re-derives whatever it computed from such a read — copies,
 * comparisons, inferred declarations, generic instantiations, callback
 * parameters, closures — from the reference's declared type.
 *
 * rewrite.ts    which reads can be widened, the overlay text, positions
 * translate.ts  original node ↔ overlay node
 * checker.ts    the facade the lowering asks: original nodes, overlay answers
 * put-back.ts   the reads whose widening the checker, or the lowering,
 *               rejects
 * lost-reads.ts the reads that lose their narrowing to a widened one, and
 *               are asserted when they need it
 *
 * A program with no stale narrowed read gets no overlay at all: its build
 * is the same as without the flag, byte for byte. Otherwise the rounds run
 * in a fixed order (files by path, reads by position), so the overlay —
 * and every type id the lowering sees — is the same every build (#223). */
import type * as ts from "../ts7/adapter.js";
import { installDtsBridge } from "../dts-bridge.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import { OverlayChecker } from "./checker.js";
import { LostReads } from "./lost-reads.js";
import { errorKeys, needed, newErrors, putBackFor, type Change, type ErrorSite, type RoundReads } from "./put-back.js";
import { readsOver, rewritableWhy, rewriteFile, type FileOverlay } from "./rewrite.js";
import { NodeTranslation, ShapeMismatch } from "./translate.js";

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
  /** Asserted in the final overlay: read after a widened read of the same
   * reference, with the type the original gives them (lost-reads.ts). */
  asserted: number;
  /** Left to their check, by reason: not widenable in place
   * (rewritableWhy), or on the access chain of a read that is widened. */
  kept: Record<string, number>;
  /** Overlay programs checked (0: no overlay). */
  rounds: number;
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
  /** The asserted reads: the lowering owes each an exact check. */
  readonly asserted: ReadonlySet<ts.Node>;
  /** Of those, the ones whose asserted type an answer gave so far. */
  readonly askedAssertions: ReadonlySet<ts.Node>;
  /** What the last round did, for the put-back by the lowering's
   * refusals. */
  readonly reads: RoundReads;
  readonly stats: OverlayStats;
  /** Releases the overlay program and gives the original back its own
   * declared-surface bridge. */
  dispose(): void;
}

/** The overlay of `program` for the facts' stale narrowed reads, or null
 * when there are none to widen. `lowering` is what earlier lowerings of it
 * changed (lowerToIr): those reads are put back, asserted or never asserted
 * from the first round.
 *
 * `misplaced`: the text parses as another program at this node. place.ts
 * knows every place where that was found to happen, so it is a defect, and
 * the build must be refused: the reads under the node need not be the ones
 * at fault, and one put back may have nothing to check (a string narrowed
 * to `"a"` is a string still), which is a wrong answer, not a stop. */
export function buildOverlay(
  program: ts.Program,
  facts: NarrowingFacts,
  lowering: Change = { back: [], assert: [], drop: [] },
): { overlay: Overlay | null; stats: OverlayStats; misplaced?: ts.Node } {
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
  const stats: OverlayStats = { stale: stale.length, widened: 0, putBack: 0, putBackByLowering: 0, asserted: 0, kept, rounds: 0 };
  // No read is both asserted and to widen: one that is asserted is put back.
  const asserted = new Set<ts.Node>();
  const dropped = new Set<ts.Node>();
  const apply = (c: Change): void => {
    for (const r of c.drop) {
      dropped.add(r);
      asserted.delete(r);
    }
    for (const r of c.back) putBack(r);
    for (const r of c.assert) {
      if (dropped.has(r)) continue;
      asserted.add(r);
      putBack(r);
    }
  };
  apply(lowering);
  stats.putBackByLowering = stats.putBack;
  let widened = toWiden(remaining);
  if (widened.size === 0) return { overlay: null, stats };

  const baseline = errorKeys(program);
  const lost = new LostReads(checker, facts);
  let current: { q: ts.Program; nodes: NodeTranslation; reads: RoundReads } | null = null;
  for (;;) {
    // A read left out for one put back has its turn now.
    widened = toWiden(remaining);
    if (widened.size === 0) break;
    const overlays = rewriteAll(widened, assertions());
    const q = program.overlay(new Map([...overlays].map(([path, fo]) => [path, fo.text])));
    stats.rounds++;
    // q is disposed on every way out of the round but the one that holds
    // it, a throw included (a tsgo panic in its diagnostics).
    let held = false;
    let errors: ErrorSite[];
    let changes: Change[];
    try {
      const nodes = new NodeTranslation([...overlays.values()], (p) => program.getSourceFile(p), (p) => q.getSourceFile(p));
      try {
        nodes.pairAll();
      } catch (e) {
        if (!(e instanceof ShapeMismatch)) throw e;
        return { overlay: null, stats, misplaced: e.at };
      }
      const qc = q.getTypeChecker();
      const wrong = [...asserted].filter((r) => !lost.holds(r, qc, nodes));
      if (wrong.length > 0) {
        apply({ back: [], assert: [], drop: wrong });
        continue;
      }
      const now = { widened, asserted: new Set(asserted) };
      const reads: RoundReads = {
        ...now,
        isLost: (n) => !now.widened.has(n) && !now.asserted.has(n) && lost.isLost(n, qc, nodes),
        mayAssert: (n) => !dropped.has(n) && lost.mayAssert(n),
      };
      errors = newErrors(program, q, overlays, baseline);
      if (errors.length === 0) {
        current = { q, nodes, reads };
        held = true;
        break;
      }
      changes = errors.map((site) => putBackFor(site, reads, checker));
    } finally {
      if (!held) q.dispose();
    }
    // With q gone: one overlay is alive at a time (Ts7Host).
    apply(needed(errors, changes, checker, errorsWith));
  }
  stats.widened = widened.size;
  if (remaining.size > widened.size) kept["on a widened read's chain"] = remaining.size - widened.size;
  if (current === null) return { overlay: null, stats };

  stats.asserted = asserted.size;

  const { q, nodes, reads } = current;
  let translated: ts.Program;
  let answers: OverlayChecker;
  try {
    answers = new OverlayChecker(q.getTypeChecker(), nodes, asserted);
    translated = program.withChecker(answers);
    // The declared-surface bridge (npm-static) maps symbols: the lowering's
    // are the overlay's now.
    installDtsBridge(translated);
  } catch (e) {
    q.dispose();
    installDtsBridge(program);
    throw e;
  }
  return {
    stats,
    overlay: {
      program: translated,
      isWidened: (n) => widened.has(n),
      widened: [...widened],
      asserted,
      askedAssertions: answers.askedAssertions,
      reads,
      stats,
      dispose: () => {
        q.dispose();
        installDtsBridge(program);
      },
    },
  };

  /** The errors of the overlay with `back` put back as well. */
  function errorsWith(back: ReadonlySet<ts.Node>): ErrorSite[] {
    const overlays = rewriteAll(toWiden(new Set([...remaining].filter((r) => !back.has(r)))), assertions());
    const q = program.overlay(new Map([...overlays].map(([path, fo]) => [path, fo.text])));
    stats.rounds++;
    try {
      return newErrors(program, q, overlays, baseline);
    } finally {
      q.dispose();
    }
  }

  function assertions(): Map<ts.Node, string> {
    return new Map([...asserted].map((r) => [r, lost.assertedText(r)]));
  }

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

/** Every changed file's overlay, by path. */
function rewriteAll(widened: ReadonlySet<ts.Node>, asserted: ReadonlyMap<ts.Node, string>): Map<string, FileOverlay> {
  const files = new Set([...widened, ...asserted.keys()].map((r) => r.getSourceFile()));
  const out = new Map<string, FileOverlay>();
  for (const sf of [...files].sort((a, b) => (a.fileName < b.fileName ? -1 : 1))) {
    out.set(sf.fileName, rewriteFile(sf, [...widened].filter((r) => r.getSourceFile() === sf), new Map([...asserted].filter(([r]) => r.getSourceFile() === sf))));
  }
  return out;
}
