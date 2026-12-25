/* The further lowerings of a refused program (lower-entry.ts lowerToIr).
 *
 * Two rules lower code that the first lowering refuses, and would change the
 * code of a program that builds: the tuples of tuple-arms.ts are shared
 * (SEMANTICS.md S164), and a generic interface member one literal implements
 * has a closed slot (S173, sole-literal-gate.ts). So they are on only here.
 * A program can need both.
 *
 * WHICH LOWERINGS. A program that builds with its tuples shared alone keeps
 * that very module: closed slots would change its code, and rest on a check
 * that refuses more (S172). Else both rules are on at once:
 *
 *   1. shared tuples alone, unless a refusal at a covered member says that
 *      they cannot be enough;
 *   2. both rules;
 *   3. closed slots alone, if 2 failed and sharing had changed anything in
 *      it. Not where a guard of sharing had spoken (a comparison by a
 *      union's arms, a lost default): the program would be wrong without
 *      sharing too (GH #1025, #1026, #672), and it is not one that builds.
 *
 * Most programs come to one of these; one that needs both rules, to 2.
 *
 * WHAT IS ACCEPTED. With both rules on, every refusal must belong to one of
 * them: it lies at a covered member, or at a tuple that sharing lowers.
 * Where another is left, 1 is asked too, and has to have lifted it. The
 * module must pass what each rule asks of its own: no shared tuple lost and
 * no new stop, no generic member left out. Closed slots alone need every
 * refusal at a covered member.
 *
 * VOID (S172). The check for a value lost to void is asked of every module
 * with closed slots on, shared tuples or not, and never of 1: there it
 * would refuse programs that build today, where the loss is a known gap
 * (GH #686).
 *
 * A program refused all the same has the first lowering's diagnostics, also
 * when it is refused later, by the backend (LowerResult.refusedAs). A
 * lowering that is not used leaves nothing behind (lowerAgain).
 *
 * Another option of the lowering is a field of LowerRules; another try is a
 * line in lowerRefused. */
import type * as ts from "../ts7/adapter.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { isJsSourceFile } from "../program.js";
import { lowerAgain } from "../lib-host.js";
import { GenericLowering } from "./calls/generic-lowering.js";
import type { LowerResult } from "./lower-api.js";
import { passValid } from "./pass-valid.js";
import { closedSlotSites, INHERITED } from "./sole-literal-gate.js";
import { atKey, newStops, TupleArms } from "./tuple-arms.js";
import { voidLoss, type VoidLoss } from "./void-loss/void-loss.js";

/** What differs between two lowerings of one program. */
export interface LowerRules {
  generics: GenericLowering;
  tupleArms: TupleArms;
}

export interface Lowerings {
  /** One lowering, and where it builds the one with generic functions in
   * `any` slots, as a program that is not refused has it. */
  withValues(rules: LowerRules): LowerResult;
  /** One lowering. */
  lower(rules: LowerRules): LowerResult;
}

/** What becomes of the program that `base`, the first lowering, refused;
 * `copies` is what that lowering found of its tuples. */
export function lowerRefused(program: ts.Program, base: LowerResult, copies: TupleArms, lowerings: Lowerings): LowerResult {
  const checker = program.getTypeChecker();
  const files = program.getSourceFiles().filter((sf) => !sf.isDeclarationFile && !isJsSourceFile(sf));
  const slots = closedSlotSites(checker, (sf) => program.isSourceFileDefaultLibrary(sf), files);
  const isTuple = (d: ScrDiagnostic): boolean => copies.places.has(atKey(d.loc));
  const refusals = (r: LowerResult): ScrDiagnostic[] => r.diagnostics.filter((d) => d.code !== INHERITED);

  const seen: {
    /** Where a module with closed slots, else whole, loses a value to void. */
    loss: string | null;
    /** What is left to refuse with the tuples shared; null where that was
     * not asked, or gave a module. */
    shared: ScrDiagnostic[] | null;
  } = { loss: null, shared: null };
  /** `lower`'s module, if it is `whole`. */
  const attempt = (lower: () => LowerResult, whole: (r: LowerResult) => boolean): LowerResult | null =>
    lowerAgain(() => {
      const result = lower();
      return whole(result) ? { ...result, refusedAs: base.diagnostics } : null;
    });

  const sharedAlone = (): LowerResult | null => {
    const tupleArms = new TupleArms(true);
    return attempt(() => lowerings.withValues({ generics: new GenericLowering(false), tupleArms }), (r) => {
      if (r.module === null) seen.shared = refusals(r);
      return tupleArms.isWhole(r, base);
    });
  };
  const closed = (tupleArms: TupleArms): LowerResult | null => {
    const generics = new GenericLowering(false, true);
    return attempt(() => lowerings.lower({ generics, tupleArms }), (r) => {
      // A generic member the rule does not cover is still left out of its
      // record, and something may miss it.
      if (r.module === null || generics.losesAny() || !passValid(r)) return false;
      // (A stop in a covered function is in code that is lowered only now.)
      if (tupleArms.acted && (tupleArms.lost || !newStops(r, base).every((d) => slots.holds(d)))) return false;
      seen.loss = lossHint(files, voidLoss(files, checker, r.module));
      return seen.loss === null;
    });
  };

  const result = ((): LowerResult | null => {
    const all = refusals(base);
    const needsSlot = all.some((d) => slots.refuses(d) && !isTuple(d));
    const foreign = all.some((d) => !slots.holds(d) && !isTuple(d));
    if (copies.found && (!needsSlot || foreign)) {
      const alone = sharedAlone();
      if (alone !== null) return alone;
    }
    const left = seen.shared ?? all;
    if (!left.some((d) => slots.holds(d)) || !left.every((d) => slots.holds(d) || (seen.shared === null && isTuple(d)))) return null;
    const tupleArms = new TupleArms(true);
    const both = closed(tupleArms);
    if (both !== null || seen.loss !== null || !tupleArms.acted || tupleArms.guarded || !all.every((d) => slots.holds(d))) return both;
    return closed(new TupleArms(false));
  })();
  return result ?? (seen.loss === null ? base : withHint(base, seen.loss));
}

/** `base` with `hint` added to the first diagnostic's own. */
function withHint(base: LowerResult, hint: string): LowerResult {
  return { ...base, diagnostics: base.diagnostics.map((d, i) => (i === 0 ? { ...d, hint: d.hint === undefined ? hint : `${d.hint}; ${hint}` } : d)) };
}

function lossHint(files: readonly ts.SourceFile[], loss: VoidLoss | null): string | null {
  if (loss === null) return null;
  const { file, start } = loss.loc;
  const line = files.find((f) => f.fileName === file)?.text.slice(0, start).split("\n").length ?? 1;
  return `the generic member could compile, but at ${file.slice(file.lastIndexOf("/") + 1)}:${line} ${loss.reason}`;
}
