/* The build of a program in which a variable's type is what the code writes to
 * it: `let nearest = null`, then `nearest = box` (GH #1047).
 *
 * tsc gives each read the type of the writes before it. The lowering may hold
 * such a variable as a dynamic value all the same, for two reasons, and then
 * correct code around it can be refused:
 *
 * - The declaration's own type is `any`. A `let` can have the type of its
 *   writes instead (lowering/stmts/written-lets.ts, SEMANTICS.md S115).
 * - The project's folders have different tsconfig options. It is lowered from
 *   a program checked with noImplicitAny off, which types no read by the
 *   writes. Another program has the option on (S136).
 *
 * Both compile other code differently too, and some programs that build today
 * would then be refused, or stop where they run. So both are only for a build
 * that is refused without them, at any step: the lowering, a driver's check,
 * the backend. That build runs from the start, its own fallbacks included,
 * and is taken whole or not at all: a program refused both ways gets the
 * answer of the first. Every build mode asks here; analyze() goes by the same
 * rule. */
import { readFile, writeFile } from "node:fs/promises";
import type { CompileResult } from "./options.js";

/** What a build says of itself while it runs. */
export interface WrittenTypesBuild {
  /** Are such variables held as the types written to them? */
  readonly on: boolean;
  /** Set by the frontend of a build that is not `on`: that would change the
   * type of some variable. */
  possible: boolean;
}

/** The build without the written types, or, where that is refused, the one
 * with them if it succeeds. */
export async function buildWrittenTypes(build: (types: WrittenTypesBuild) => Promise<CompileResult>): Promise<CompileResult> {
  const types: WrittenTypesBuild = { on: false, possible: false };
  const built = await build(types);
  if (built.ok || !types.possible) return built;
  // A backend's refusal names its IR, which the second build writes over.
  const ir = built.irPath === undefined ? null : { path: built.irPath, text: await readFile(built.irPath, "utf8") };
  try {
    const typed = await build({ on: true, possible: false });
    if (typed.ok) return typed;
  } catch {
    // Whatever it died of, the program has the answer of the first.
  }
  if (ir !== null) await writeFile(ir.path, ir.text);
  return built;
}
