/* INC-25 pass P6 — the `date.*` IR-key family (option D, design-number-v6.txt
 * §5.5/§6.6/§7.6/§8; CP1 cp1-plan-p6.txt e365032f + cp1-addendum-p6.txt
 * bd77f800, DELTA-1..5 folded in, CP1 ACK GO WITH DELTA). A structurally new
 * subsystem in `UriBuilder`'s own shape (its own `cached()` memo, its own
 * `%w.date.*` name prefix — the CACHED lesson, v6 §11.2: never a second
 * builder under an existing name).
 *
 * date.toISOString and date.utc are pure arithmetic (Howard Hinnant's
 * civil-from-days / days-from-civil, shared with `scr_lib.c`'s
 * scr_date_to_iso / scr_days_from_civil / scr_date_utc — 369c379d). Both
 * directions are kept in i32: the day count a millisecond time value can
 * ever produce is bounded by TimeClip to |days| <= 1e8 (scr_date_to_iso's
 * own comment), and date.utc's own pre-TimeClip safety bound (|ym| <= 1e6)
 * keeps every intermediate (era*146097 <= ~3.65e8, yoe*365 <= ~1.46e5,
 * doe <= ~1.46e5) comfortably inside i32 range too — measured, not
 * assumed (CP1 §(e) Class 2: Date.UTC(999999,0)/(500000,0)/(300000,0) are
 * all already NaN via TimeClip's own tighter ~275760-year reach, so the
 * 1e6 bound never actually distinguishes an output; it is kept purely so
 * `daysFromCivil`'s own arithmetic never sees a `ym` outside this margin).
 * f64 is used only for the FINAL millisecond assembly (day count * 86400000
 * plus the time-of-day parts), exactly where the C itself promotes to
 * `double` (scr_date_utc's `days*86400000.0 + h*3600000.0 + ...`).
 *
 * date.parseGetTime (CP1 §(h) D-3) is a STRUCTURAL DEPARTURE from
 * scr_date_parse_get_time's own control flow, not a port of it (CP1 §(e)
 * Class 3 Finding 1): the C commits to grammar 1 on a first-letter test and
 * `return NAN`s on ANY internal mismatch, never trying grammar 2 — which
 * would silently answer NaN for strings Node parses to a REAL time
 * ("Jan 1 2020", "bogus 2020"). Here, `tryGrammar1`/`tryGrammar2` each
 * answer (ok: i32, value: f64): ok=0 means "this grammar's shape did not
 * produce a disposition this tier can state" (a structural non-match, OR
 * one of the five measured reinterpretation classes below) — the caller
 * tries the next grammar, or fences if none is left. ok=1 means value IS
 * the answer, Node-exact, and value may itself legitimately be NaN
 * (a grammar-internal bound violation Node also answers NaN for).
 *
 * FIVE corrections beyond scr_date_parse_get_time's own text, each
 * measured this session or by rev-25's independent instrument (never
 * transcribed as the C has them — CP1 §(h), CP1-addendum, and the CP1 ACK's
 * five deltas):
 *   D-alpha (grammar 2): the ±HH:MM offset is BOUNDED (HH 00-23, MM 00-59),
 *     a check ABSENT from the C (board #133-alpha; 17,120/20,000 measured
 *     wrong without it).
 *   D-beta  (grammar 2): TimeClip applies ONCE, to the value AFTER the
 *     offset is subtracted — the C checks it on the PRE-offset value and
 *     never re-checks (board #133-beta; 23/78 measured wrong).
 *   D-gamma (grammar 2): a negative sign on an all-zero six-digit expanded
 *     year ("-000000...") is a STRUCTURAL NON-MATCH, checked before any
 *     bound check — Node's own answer for this shape varies by what
 *     follows it (NaN with a time part; a real, TZ-moving value for the
 *     date-only sub-case), so ok=0 (eventual fence) is the only choice
 *     safe for every measured variant (board #133-gamma).
 *   D-delta (grammar 2): month>12 / day==0 / day-out-of-range, on a BARE
 *     (non-expanded) 4-digit year in [0001,0012], is reinterpreted by V8's
 *     legacy parser as a LOCAL time (the year field read as the month) —
 *     ok=0 there, NODE-NaN (ok=1, NaN) at every other year (exhaustive,
 *     both this session's and rev's independent sweeps, board #134 is the
 *     NATIVE lanes' own miss of this, not this entry's class — S069, not
 *     yet registered here, is the class where NATIVE answers NaN and this
 *     tier fences instead).
 *   grammar-1's OWN analogous delta: day==0 / day>31, on the parsed 4-digit
 *     year in [0001,0031] (a DIFFERENT range from grammar 2's — the year
 *     FIELD itself gets reread as the DAY here, not the month), is the
 *     same reinterpretation class — ok=0 there. Stated as the conjunction
 *     WITH the day violation (CP1 addendum DELTA-2 — the P5 wording
 *     lesson: a measured rule and the sentence that states it are not the
 *     same thing, and the first draft's parenthesised guard omitted the
 *     day condition entirely).
 *   grammar-1's ADDITIONAL, SIXTH correction, found independently this
 *     session and reproduced by rev-25 (CP1 ACK DELTA-1, BLOCKING, board
 *     #134 — a WRONG VALUE, not a NaN-vs-value miss, so NOT S069's class
 *     and NOT #133's either, per the lead's own L-1 ruling): on a FULLY
 *     VALID grammar-1 string, Node applies its OWN two-digit-year rule to
 *     the parsed year — 0000-0049 -> 2000-2049, 0050-0099 -> 1950-1999 —
 *     which is NOT date.utc's ECMA MakeFullYear rule (always 1900+y; the
 *     two rules agree only on 0050-0099 and DISAGREE on the other half of
 *     the range). Modelled here as its OWN two-comparison-and-an-add,
 *     never by calling into date.utc's own year-normalisation, per the
 *     CP1 ACK's own naming of the trap.
 *   ss>59 in grammar 1 is UNCONDITIONALLY ok=0 (Node reinterprets the
 *     seconds field as a two-digit year at EVERY tested year, 10,000 of
 *     10,000 — never safely NaN-able, unlike hh/mi's own bound checks,
 *     which stay NODE-NaN at every year, also exhaustively confirmed).
 *
 * When neither grammar answers, a string with no ASCII digit is Node's NaN
 * (V8's parser has no number token to build a date from — SEMANTICS.md
 * S069's amendment); only a string with a digit reaches the fence.
 *
 * The fence (parseGetTime's own ok=0 exhaustion) is emitter-owned at the
 * call site, via `fencedFlag()` (see parseGetTimeHelper's own doc) —
 * this file NEVER touches the shared exception cell itself. This is a
 * DIFFERENT shape from P4's toFixed / P5's encodeUriComponent precedent
 * (where the HELPER sets the cell and the call site's generic
 * `emitPendingCheck()` reads it): here the call site checks its own
 * condition (a distinct flag, or — for toISOString's RangeError — the
 * bound check itself) and sets the cell/unwinds inline, using the SAME
 * underlying primitives (`openIf`/`close`/`emitSetCellErrorLit`/
 * `emitUnwind`) `emitPendingCheck()` is itself built from. */
import { ModuleBuilder } from "./module.js";
import type { DateDeps } from "./dateb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { dateSupportPart } from "./dateb/support.js";
import { dateCivilPart } from "./dateb/civil.js";
import { dateIsoPart } from "./dateb/iso.js";
import { dateUtcPart } from "./dateb/utc.js";
import { dateScanPart } from "./dateb/scan.js";
import { dateGrammar1Part } from "./dateb/grammar1.js";
import { dateGrammar2Part } from "./dateb/grammar2.js";
import { dateZonePart } from "./dateb/zone.js";
import { dateParsePart } from "./dateb/parse.js";

/** The fence sentinel `%w.date.parseGetTime` returns when NEITHER grammar
 * produced a disposition: NaN's own bit pattern is a legitimate MODELLED
 * answer (a grammar-internal bound violation), so the call site cannot
 * test the RESULT to learn whether to fence — it needs a SEPARATE signal.
 * This builder exposes `lastParseFenced()` (a global the emitted body sets
 * immediately before returning the sentinel) for exactly that; the call
 * site reads it right after the call, before anything else can run. */
export class DateBuilder {
  readonly fns = new Map<string, number>();
  fencedGlobal: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: DateDeps,
  ) {}
}

/* DateBuilder's methods that live in part files (dateb/, partial-class/install-part.ts). */
installPart(DateBuilder, dateSupportPart);
installPart(DateBuilder, dateCivilPart);
installPart(DateBuilder, dateIsoPart);
installPart(DateBuilder, dateUtcPart);
installPart(DateBuilder, dateScanPart);
installPart(DateBuilder, dateGrammar1Part);
installPart(DateBuilder, dateGrammar2Part);
installPart(DateBuilder, dateZonePart);
installPart(DateBuilder, dateParsePart);
