/* The narrowing invalidation analysis (docs/design/narrowing-after-calls.md
 * §5.1): for every read of a reference TypeScript can narrow, whether a
 * narrowing there is certainly true of the value read. Unit N1 runs it
 * only in assert mode, where the lowering checks at run time every
 * narrowed read it calls proven; nothing else consults it yet.
 *
 * context.ts   the program's symbols, scopes and type questions
 * refs.ts      references: a root and a path
 * units.ts     the call graph's nodes (functions, constructions, files)
 * program.ts   what the whole program stores and defines, by name
 * calls.ts     what a call or `new` may run, the library's table
 * local.ts     one node's own effect
 * summaries.ts what calling a unit may write, closed over the call graph
 * reads.ts     volatile references, narrowed reads, a unit's entry
 * flow*.ts     the forward analysis over one unit */
import type * as ts from "../ts7/adapter.js";
import { Calls } from "./calls.js";
import { Cx } from "./context.js";
import { Flow, GiveUp, type Verdict } from "./flow.js";
import { runUnit } from "./flow-stmt.js";
import { Local } from "./local.js";
import { ProgramIndex } from "./program.js";
import { Reads, skipParens } from "./reads.js";
import { Summaries } from "./summaries.js";
import { unitRoots, Units } from "./units.js";

export type { Verdict } from "./flow.js";

export interface NarrowingFacts {
  /** The verdict of a reference read (parentheses looked through); reads
   * the analysis did not reach are stale. */
  verdictOf(node: ts.Node): Verdict;
  /** Why the whole program is stale, or null. */
  readonly gaveUp: string | null;
  /** Units the flow could not follow (their reads are all stale), with
   * the reason: for the report. */
  readonly unitsGivenUp: readonly string[];
}

export function analyzeNarrowing(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): NarrowingFacts {
  const code = files.filter((f) => !f.isDeclarationFile);
  const cx = new Cx(checker, code);
  const units = new Units(code);
  const ix = new ProgramIndex(cx, units, files.filter((f) => f.isDeclarationFile));
  if (ix.giveUp !== null) return stale(ix.giveUp);
  const calls = new Calls(ix);
  const local = new Local(ix, calls);
  const summaries = new Summaries(ix, local, calls);
  const reads = new Reads(cx, ix, summaries);
  const verdicts = new Map<ts.Node, Verdict>();
  const givenUp: string[] = [];
  for (const u of units.all) {
    if (u.unknown) {
      givenUp.push(`${where(u.node)}: code the analysis does not know (${u.unknownWhy ?? "a callee"})`);
      continue;
    }
    const f = new Flow(u, local, summaries, reads, unitRoots(u));
    try {
      runUnit(f, u);
    } catch (e) {
      if (!(e instanceof GiveUp)) throw e;
      givenUp.push(`${where(u.node)}: ${e.message}`);
      continue;
    }
    for (const [n, v] of f.results()) verdicts.set(n, v);
  }
  return {
    verdictOf: (node) => verdicts.get(skipParens(node)) ?? "stale",
    gaveUp: null,
    unitsGivenUp: givenUp,
  };
}

function stale(reason: string): NarrowingFacts {
  return { verdictOf: () => "stale", gaveUp: reason, unitsGivenUp: [] };
}

function where(n: ts.Node): string {
  const sf = n.getSourceFile();
  const { line } = sf.getLineAndCharacterOfPosition(n.pos);
  return `${sf.fileName}:${line + 1}`;
}
