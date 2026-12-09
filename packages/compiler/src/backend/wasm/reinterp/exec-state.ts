/* The backtrack-entry type tags of RegexInterpreterBuilder's matcher
 * (libregexp.c's REExecStateEnum). */

/** REExecStateEnum (libregexp.c:2714-2718) — tags on each backtrack-
 * point stack entry recording WHICH construct pushed it, read back by
 * no_match to decide whether to keep unwinding (a LOOKAHEAD entry is
 * always skipped over — its own REOP_lookahead_match/negative_
 * lookahead_match opcodes handle it, not a plain match failure) or
 * stop (any other type is a genuine backtrack point). Values match the
 * C enum's declaration order exactly (0,1,2, the default for an
 * unspecified C enum). */
export const RE_EXEC_STATE_SPLIT = 0;
export const RE_EXEC_STATE_LOOKAHEAD = 1;
export const RE_EXEC_STATE_NEGATIVE_LOOKAHEAD = 2;
