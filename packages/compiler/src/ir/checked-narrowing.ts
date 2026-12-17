/* The checked residual of docs/design/narrowing-after-calls.md (unit N2,
 * §5.3): a narrowed read that something may have replaced since its
 * narrowing, and whose use still needs the narrowed type, carries
 * `checked` on its bridge (`downcast`, `unionNarrow`). The WasmGC emitter
 * tests such a bridge exactly — the union's tag, the run-time class, never
 * the layout — and a value of anything else stops the program by name,
 * saying which reference, what the code assumed, and (in the stop's site
 * tag) the line. The slot's undefined passes as SEMANTICS.md S119 has it.
 *
 * The lowering (frontend/lowering/narrowing-checked.ts) decides what each
 * use needs; this module is the one answer both halves read for the stop.
 * Until N3 only narrowing assert mode builds a checked bridge (on the reads
 * the analysis calls stale), so its stop carries the mode's SC9004. */
import type { IrExpr, NarrowingAssertMark } from "./nodes.js";

/** What a checked bridge's stop names: the reference as written (`h`,
 * `this.s`) and the type the code assumed it holds (`D1`). */
export interface CheckedNarrowing {
  ref: string;
  assumed: string;
}

/** The stop of a narrowed read that holds another member, where no checked
 * bridge names the reference. */
export const OTHER_MEMBER =
  "a value narrowed to one member of a union holds another member (the member the type checker narrowed to is not the one the value holds: a dynamic value checked into the union carried a discriminant or shape its static type does not admit, a type predicate ('x is T') answered true for a value of another member, or a write the checker did not track, such as one inside a called function, replaced it — SEMANTICS.md S122)";

/** The stop of a narrowed read that may have been replaced, where nothing at
 * run time tells the narrowed member from one it leaves out. */
export const undecidedMember = (ref: string, assumed: string): string =>
  `'${ref}' was narrowed to '${assumed}', a write the checker did not track (such as one inside a called function) may have replaced it since, and no field tells '${assumed}' from the other members of its union at run time (SEMANTICS.md S122)`;

type Bridge = Extract<IrExpr, { kind: "downcast" | "unionNarrow" }>;

/** The stop a bridge the emitter checks makes, or null when nothing checks
 * it here (class unions decide that separately: ir/class-unions.ts).
 * `what` names the narrowed type for assert mode's own wording. */
export function bridgeStop(e: Bridge, what: string): { code: string; message: string } | null {
  const mark: NarrowingAssertMark | undefined = e.narrowingAssert;
  if (e.checked === undefined && mark === undefined) return null;
  const code = mark === "fresh" ? "SC9003" : mark === "stale" ? "SC9004" : "SC1100";
  if (e.checked !== undefined) {
    const { ref, assumed } = e.checked;
    return {
      code,
      message: `'${ref}' was narrowed to '${assumed}', and a write the checker did not track (such as one inside a called function) replaced it with a value this use cannot read as '${assumed}' (SEMANTICS.md S122)`,
    };
  }
  return {
    code,
    message:
      mark === "fresh"
        ? `narrowing assert: a read the narrowing analysis proved fresh is not ${what} (a write the analysis missed, or a narrowing that never held)`
        : `narrowing assert: a read the narrowing analysis called stale is not ${what} (replaced, as the analysis warned)`,
  };
}
