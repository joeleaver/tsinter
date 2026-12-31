/* TSINTER_TRACE_WALKS=1: one line on stderr for each walk of a refused program
 * (lowering-walks.ts), for whoever works on the lifts. Off, nothing is printed,
 * and nothing is asked that is not asked anyway. A line has
 *
 *   the walk's number (from 1 in every lowering of the program: the driver can
 *   make more than one), which whole build it is of, named by the lift that is
 *   on for it (driver/kept-defaults-build.ts), the lifts on in all of it, the
 *   outcome and the time;
 *   the rounds it lowered, by number, each with its refusals and its time (one
 *   that is missing was left out), and the time of what came after them, the
 *   step for the most part;
 *   the lifts it lacked (RefusalLifts.lacked) with the places, and those that
 *   were asked for without a refusal of a round there: not needed, or not known
 *   to be (asked for without a place, or by the step). */
import type * as ts from "../ts7/adapter.js";
import type { SrcLoc } from "../../ir/nodes.js";
import type { Switch } from "./lowering-rounds.js";
import type { RoundSeen } from "./lowering-walks.js";
import type { Lift } from "./refusal-lifts.js";

/** Told when a walk ends, how, with all that its lowerings asked for, those of
 * the step included. */
type EndOfWalk = (seen: readonly RoundSeen[], outcome: "built" | "refused" | "threw", asked: ReadonlySet<Switch>) => void;

const ms = (n: number): string => `${Math.round(n)} ms`;
const listed = (all: readonly string[]): string => all.join("; ") || "none";

/** The trace of one lowering of the program, in the whole build with `whole` or
 * in the first one, or null where it is off: called when a walk begins, with the
 * lifts on and the first round. */
export function walkTrace(program: ts.Program, whole: Lift | null): ((on: readonly Lift[], first: number) => EndOfWalk) | null {
  if (process.env.TSINTER_TRACE_WALKS !== "1") return null;
  const placed = ({ file, start }: SrcLoc): string => {
    const at = program.getSourceFile(file)?.getLineAndCharacterOfPosition(start);
    return at === undefined ? `${file}@${start}` : `${file}:${at.line + 1}:${at.character + 1}`;
  };
  let walks = 0;
  return (on, first) => {
    const number = ++walks;
    const start = performance.now();
    return (seen, outcome, asked) => {
      const time = performance.now() - start;
      const after = time - seen.reduce((sum, r) => sum + r.ms, 0);
      const lacked = new Map<string, Set<string>>();
      for (const [lift, at] of seen.flatMap((r) => [...r.lacked])) {
        const places = lacked.get(lift) ?? new Set();
        for (const place of at) places.add(placed(place));
        lacked.set(lift, places);
      }
      const others = new Set([...asked, ...seen.flatMap((r) => [...r.asked])].filter((s) => !lacked.has(s)));
      const rounds = seen.map((r) => `${r.round} ${r.end}${r.end === "refused" ? ` (${r.refusals})` : ""} ${ms(r.ms)}`);
      process.stderr.write(`[walks] walk ${number}${first > 1 ? ` from round ${first}` : ""}: ${outcome} in ${ms(time)} | whole build: ${whole ?? "first"} | on: ${listed([...on])} | rounds: ${listed(rounds)}; after them ${ms(after)}` +
        ` | lacked: ${listed([...lacked].map(([lift, at]) => `${lift} at ${[...at].join(", ")}`))} | asked for elsewhere: ${listed([...others])}\n`);
    };
  };
}
