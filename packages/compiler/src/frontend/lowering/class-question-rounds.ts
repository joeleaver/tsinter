/* Class questions of values that are no plain class instance: `v instanceof
 * C`, `#x in v` and `"k" in v` over a record, an interface of plain fields
 * or a union mixing those with classes, and narrowing such a union to a
 * subclass (lower-class-unions.ts, exprs/private-in.ts,
 * exprs/in-class-arm.ts, exprs/narrowing.ts).
 *
 * Answering one changes the program around it: a class instance copied into
 * a record whose class is asked now refuses (S125), and an interface that
 * becomes its one class (S157) takes no other value. No list of the ways a
 * value can enter an interface would be complete, so none is needed to keep
 * a working program working. The rounds do that:
 *
 * 1. Every question unanswered, each one met noted. A program that builds
 *    this way is done: the lowering is the one without this file.
 * 2. The program did not build and met a question. It lowers again with
 *    them answered, every data interface still its record.
 * 3. Where round 2 asked a data interface's record for its one class, it
 *    lowers again with those interfaces as their classes, until no other
 *    one is asked. The build that succeeds wins, this one first: its
 *    interfaces hold the instances themselves.
 *
 * Rounds 2 and 3 only ever decide how a program that did not build does. */
import type { LowerResult } from "./lower-api.js";

/** One round's answers (LowererMode.classQuestions). */
export class ClassQuestions {
  /** Round 1 met a question it left unanswered. */
  met = false;
  /** The data interfaces (sole-class.ts ifaceKey) whose record was asked for
   * their one class. */
  readonly asked = new Set<string>();

  constructor(
    /** Are the questions answered (rounds 2 and 3)? */
    readonly answered: boolean,
    /** The data interfaces that are their one class (round 3). */
    readonly soleClass: ReadonlySet<string> = new Set(),
  ) {}

  /** May a question the lowering can answer be answered in this round?
   * Asked only once there is an answer, so `met` means one was withheld. */
  mayAnswer(): boolean {
    if (!this.answered) this.met = true;
    return this.answered;
  }
}

/** Runs `lower` in rounds (the file header). */
export function runClassQuestionRounds(lower: (questions: ClassQuestions) => LowerResult): LowerResult {
  const unanswered = new ClassQuestions(false);
  const first = lower(unanswered);
  if (first.module !== null || !unanswered.met) return first;
  let questions = new ClassQuestions(true);
  // Fewer diagnostics, then the earlier round: what is left to fix. Round 1
  // is out: an unanswered question hides what its statement holds.
  let best = lower(questions);
  const soleClass = new Set<string>();
  for (;;) {
    const before = soleClass.size;
    for (const key of questions.asked) soleClass.add(key);
    if (soleClass.size === before) return best;
    questions = new ClassQuestions(true, new Set(soleClass));
    const next = lower(questions);
    if (next.module !== null || (best.module === null && next.diagnostics.length < best.diagnostics.length)) best = next;
  }
}
