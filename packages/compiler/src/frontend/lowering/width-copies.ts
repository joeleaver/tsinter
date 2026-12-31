/* GH #109: width copies (SEMANTICS.md S125).
 *
 * Records are monomorphic structs and classes are their own structs, so a
 * value whose representation differs from its typed slot's — a class
 * instance into a record type, a wider record into a narrower one, `P[]`
 * into `{ n: number }[]`, a tuple into an array, a record into an
 * index-signature record — enters the slot as a COPY that an interned
 * width helper builds. JavaScript shares the object. (A direct call of a
 * plain function avoids the copy altogether: widthSpecializedCall binds
 * the parameter to the argument's own type.) A copy is exact only while
 * nothing could tell the two apart, so this post-pass, over the finished
 * function list, finds every copy and refuses by name (SC1090) each one
 * the program could observe:
 *
 *   - a WRITE to a copied field (or an array's elements) through the copy,
 *     which would not reach the original, or through the original after
 *     the copy, which the copy would not see;
 *   - an IDENTITY test (`===`, `includes`, `indexOf`, ...);
 *   - a KEY or PRINT observer (printing, JSON, Object.keys/values/entries,
 *     for-in, `in`, spread, a dynamic crossing, ...) on the copy, when its
 *     own keys or class differ from the original's.
 *
 * Two precisions, both sound:
 *
 *   BY BINDING. When the copy lands in a local (or a global, or a
 *   parameter of a directly called function) that nothing else assigns
 *   and nothing captures, the uses of that binding are the uses of the
 *   copy, so they are checked one by one. When the original is a binding
 *   assigned once from a fresh value (a literal, a `new` whose constructor
 *   keeps `this` to itself) and only ever read, nothing else holds it and
 *   nothing writes it.
 *
 *   BY TYPE, otherwise: a write to a value of the type counts, field by
 *   field (every field and element for an array or index-signature copy).
 *   Every use of a composite value outside the transparent positions below
 *   (field and element reads and writes, storing into locals/fields/
 *   elements, passing to the program's own functions, union wraps, null
 *   tests) is an observer of every type the value can reach, and a writer
 *   too unless it is a known read-only one (printing, JSON, key listing).
 *
 *   ORDER, cheaply: a write in a module initializer's top-level statement
 *   BEFORE the copy's has already happened. A copy handed to a parameter
 *   that never lets it go dies when the call returns, so only a write in a
 *   function that call can run (and the call must not suspend) can meet
 *   it. Nothing else is ordered: loops, other calls and closures count
 *   wherever they are.
 *
 *   A constructor's writes to its OWN instance are construction, unless the
 *   constructor hands `this` away (a call, a closure capturing it). It
 *   over-refuses; it never
 *   under-refuses.
 *
 * Where it lives. This file is the entry, widthCopyPass, which runs the
 * phases in order over one shared state (width-cx.ts's WidthCx):
 *
 *   width-collect.ts      the collection walk over every function body,
 *                         with width-uses.ts's notes and use classifiers;
 *   width-unseen.ts       the two uses a refusal lift leaves out of the
 *                         count, and the programs it does so in (#1330);
 *   width-reach.ts        the reach sets, ctor leaks, value functions and
 *                         what a call can run (callReach, pairsOf);
 *   judge-width-sites.ts  S125 (b)'s judgement, asking width-copy-fresh.ts
 *                         (writes, keys, freshness, bindings);
 *   judge-dyn-sites.ts    S125 (c)'s judgement of the dynamic crossings,
 *                         asking dyn-alias-classes.ts (the unification),
 *                         dyn-copy-fresh.ts (ownership) and
 *                         dyn-copy-written.ts (writes and lifetimes).
 *   across-records.ts     the records compared across two unions, judged
 *                         first and for every program: a closed list of
 *                         the sources that hand over a reference.
 *   copy-list.ts, copy-facts.ts, copy-proof.ts
 *                         every copy and whether it is proven; printed
 *                         with TSINTER_COPY_PROOF=1, and nothing else.
 *   class-rest-judge.ts   GH #307's judgement of the object rests over a
 *                         class instance a subclass may widen.
 *   closed-slot-keys.ts   the keys a call through a closed slot would add
 *                         (S173), judged after the copies.
 *
 * width-copy-tables.ts holds the fixed helper and node-kind tables. */
import type { IrFunction, IrStmt } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { judgeClosedSlotKeys } from "./closed-slot-keys.js";
import { judgeRecordsAcross } from "./across-records.js";
import { newCopyNotes } from "./copy-list.js";
import { copyProofOn, proveCopies } from "./copy-proof.js";
import { isUndef } from "./record-order/ir.js";
import { hasWidenedRest, judgeClassRests } from "./class-rest-judge.js";
import { judgeDynSites } from "./judge-dyn-sites.js";
import { judgeWidthSites, reportRefusedSite } from "./judge-width-sites.js";
import { collectUses } from "./width-collect.js";
import { hasDynCrossing, isCopyHelper } from "./width-copy-tables.js";
import { newWidthCx, type WidthCx } from "./width-cx.js";
import { askForLift } from "./width-unseen.js";
import { buildReachSets, collectValueFns, findCtorLeaks, noteFoldedObservers } from "./width-reach.js";

export { isCopyHelper } from "./width-copy-tables.js";

/** Finds every width copy and dynamic crossing in the finished function
 * list and refuses by name (SC1090) each one the program could observe. */
export function widthCopyPass(L: Lowerer, functions: IrFunction[]): void {
  judgeRecordsAcross(L, functions);
  const proofOn = copyProofOn();
  const byName = new Map<string, IrFunction>();
  for (const f of functions) byName.set(f.name, f);
  if (![...byName.keys()].some(isCopyHelper) && !functions.some((f) => hasDynCrossing(f.body)) &&
    !hasWidenedRest(L, functions) && !L.closedSlotKeys.any && !proofOn) return;

  const collect = (spreadParts: boolean): WidthCx => {
    const cx = newWidthCx(L, functions, byName, spreadParts, proofOn ? newCopyNotes() : null);
    collectUses(cx);
    noteFoldedObservers(cx);
    buildReachSets(cx);
    findCtorLeaks(cx);
    collectValueFns(cx);
    return cx;
  };
  const cx = collect(false);
  /** The collection that the copies are judged by. */
  let judged = cx;
  const before = L.diags.length;
  let refused = judgeWidthSites(cx);
  // GH #1142: a program refused with its spread lists judged as if someone
  // held them is judged by what they hand on. (Its dynamic crossings are
  // judged as ever.) Every push of a list that copies objects gets here: the
  // first judgement counts the push as a write to them.
  if (refused.length > 0 && cx.spreadsLists && L.refusalLifts.takes("spread of a converted list", refused.map((r) => r.diag.loc))) {
    L.listsConverted = true;
    judged = collect(true);
    refused = judgeWidthSites(judged);
  }
  for (const r of refused) reportRefusedSite(L, r);
  judgeDynSites(cx);
  judgeClassRests(cx);
  judgeClosedSlotKeys(cx);
  askForLift(judged, L.diags.slice(before));
  if (proofOn) L.copyProof = proveCopies(judged, before);
}

/** A hole or an `undefined` of a converted list is `undefined` in the new
 * list, as JavaScript's spread reads it (GH #1142): every copy helper answers a
 * missing original with a missing copy. Only where such a list was lifted: a
 * program that builds without keeps its helpers, which make a record of
 * missing fields of it. After the passes that link a copy to its original. */
export function copiesOfMissing(functions: IrFunction[]): void {
  for (const f of functions) {
    if (!isCopyHelper(f.name)) continue;
    const { loc, returnType: type, params: [p] } = f;
    f.body.unshift({
      kind: "if",
      cond: isUndef({ kind: "varRef", localId: p!.localId, type: p!.type, loc }, loc),
      then: [{ kind: "return", value: { kind: "slotUndef", type, loc }, loc }],
      else_: null,
      loc,
    } satisfies IrStmt);
  }
}
