/* The hoistable positions (statemachine.ts's hoisting rewrite): which
 * operand slots of each expression and statement kind a suspension may
 * be hoisted out of, which kinds evaluate an operand conditionally, and
 * which expressions are stable to read twice. */
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";

/* ── the hoistable positions ───────────────────────────────────────────── */

/** One operand position of a node: a plain field, a whole list field, or
 * one field of every entry of a list field. */
export type HoistSlot = string | { list: string } | { each: string; field: string };

/** Expression kinds the rewrite may hoist THROUGH, each with its operands
 * in JS evaluation order — the register the header's HOISTING section
 * describes. Absence is a refusal, so this table is the whole contract:
 * every kind here evaluates its operands unconditionally, in this order,
 * and every kind NOT here — the conditional operators, a dyn call and
 * object literal, anything the IR grows later — refuses instead of guessing. */
export const HOIST_SLOTS: Partial<Record<IrExpr["kind"], HoistSlot[]>> = {
  // Operators. `bin` is the non-short-circuit family by construction
  // (IrNumBinOp); `logical`/`nullish`/`ternary`/`orDefault`/`optChain` are
  // deliberately absent.
  bin: ["left", "right"],
  unary: ["operand"],
  toBool: ["operand"],
  toString: ["operand"],
  strConcat: ["left", "right"],
  strEq: ["left", "right"],
  strCmp: ["left", "right"],
  unionEq: ["left", "right"],
  assignExpr: ["value"],
  // Calls: the callee expression evaluates before the arguments, and the
  // arguments in source order (ArgumentListEvaluation).
  call: [{ list: "args" }],
  callValue: ["callee", { list: "args" }],
  hostCall: [{ list: "args" }],
  intrinsic: [{ list: "args" }],
  libCall: [{ list: "args" }],
  new: [{ list: "args" }],
  newValue: ["callee", { list: "args" }],
  virtualCall: [{ list: "args" }],
  // The island's engine ops are argument lists like any call (the C
  // emitter evaluates them left to right); a jsval TEMP is out of tier on
  // its own, which is the refusal such a program should be wearing.
  jsOp: [{ list: "args" }],
  strIntrinsic: ["receiver", { list: "args" }],
  arrIntrinsic: ["receiver", { list: "args" }],
  bytesIntrinsic: ["receiver", { list: "args" }],
  mapIntrinsic: ["receiver", { list: "args" }],
  setIntrinsic: ["receiver", { list: "args" }],
  regexIntrinsic: ["receiver", { list: "args" }],
  // Containers. recordLit's list is SOURCE order and covers `drop` and
  // `overflow` entries too — a dropped field's value still evaluates.
  arrayLit: [{ list: "elems" }],
  arrayNewLen: ["length"],
  arrayGet: ["arr", "index"],
  bytesNew: ["source"],
  setNew: ["seed"],
  recordLit: [{ each: "fields", field: "value" }],
  recordGet: ["obj"],
  recordKeyGet: ["obj", "key"],
  recordOvfKeys: ["obj"],
  fieldGet: ["obj"],
  fieldIncDec: ["obj"],
  jsonStringify: ["value"],
  // The two marshalling conversions: a single operand has no order to get
  // wrong. Of the dyn surface, `dynObjLit` and `mapNew` stay out, which
  // interleave key and value per entry (the slot vocabulary above cannot
  // spell that), and `dynCall`, whose callee may read its receiver itself.
  dynFrom: ["value"],
  dynFromJsval: ["value"],
  // A checked "as" cast crossing FROM dyn/unknown (S009) — one operand,
  // same "nothing to get wrong" rationale as dynFrom/dynFromJsval above.
  // Simply overlooked here originally, not a deliberate exclusion: found
  // via 2013's `(yield 1) as number` (yield's own static type is the
  // generator's nextT — unknown, in that program — so the cast is real,
  // not erased), which wraps a yield/await and blocked hoistRoot from
  // ever seeing the suspension underneath, declining at the wrapper
  // instead (fn:generator:yield-position) with the yield never reached.
  dynCheck: ["value"],
  // The island's validated exit — one operand, the same rationale (#227:
  // `const body: string = await res.text()` wraps the await in it). A
  // jsval temp is an ordinary dyn slot on this tier (jsval ≡ dyn).
  jsExit: ["value"],
  // The island's entry (a JavaScript `return await f()` over a dynamic
  // callee wraps the await in the dyn -> jsval retype): one operand.
  jsMarshal: ["value"],
  // What a dynamic await's answer meets (GH #859: `await o.trim() === "x"`,
  // `(await o.split(","))[0]`): a test of its kind, a strict equality, a
  // member read (the receiver before a computed key), an iteration step.
  dynTest: ["value"],
  dynScalarEq: ["left", "right"],
  dynKeyGet: ["value", "key"],
  dynHasKey: ["value"],
  dynDestrCheck: ["value"],
  dynIterN: ["value"],
  dynArrLit: [{ list: "elems" }],
  // A method call reads the member once its receiver is known and before
  // its arguments run, so only the receiver may be hoisted: a suspension
  // left in `args` still refuses (checkPositions).
  dynInvoke: ["recv"],
  // Type-only and tag-only nodes: one operand, nothing else to order.
  upcast: ["value"],
  downcast: ["value"],
  promiseVoidWiden: ["value"],
  instanceOf: ["value"],
  instanceOfValue: ["value", "classValue"],
  unionWrap: ["value"],
  unionNarrow: ["value"],
  unionDisc: ["value"],
  unionIsTag: ["value"],
  // Receiver before key: JS's `r[k]` order, and the C emitter's.
  unionKeyGet: ["value", "key"],
  // An await UNDER an await (`await f(await p)`): the inner one hoists
  // first and the outer is left as the root it already was.
  awaitExpr: ["value"],
  awaitUnionExpr: ["value"],
  newPromise: ["executor"],
  asyncDelegate: ["executor"],
  // `yield e` — a suspension ROOT (isSuspensionNode above), same as
  // awaitExpr; this entry only matters for a yield NESTED under another
  // hoistable position (mirrors "an await under an await"), since a root
  // yield never reaches hoistParts at all (hoistRoot returns a root
  // suspension unchanged — classifySuspension's job, not the hoister's).
  // LIVE since A2c slice 5's gate widening: a generator body reaches this
  // pass through the ordinary compiled path now, the same as async always
  // has (this entry's own comment used to say the opposite — stale as of
  // that slice, corrected here).
  yieldExpr: ["value"],
  // `g.next(arg)`/`g.return(arg)`/`g.throw(arg)` — NOT itself a suspension
  // (a generator resume from the CONSUMER's side is synchronous; see the
  // design doc's "no event loop" framing), but its `arg` can CONTAIN one:
  // yield*'s forwarding loop nests a yield inside `.next(...)`'s argument
  // (`%dele.next(<yield %dr.value>)`), and 2017's corpus shape puts a
  // genResume beside an await in the same async function. Operand order
  // is `gen` then `arg` — the generator reference evaluates before the
  // sent value, matching a method call's receiver-then-arguments order.
  // LIVE today, unlike the two entries above: `genResume` can appear
  // inside an ORDINARY async function's body (any function may hold and
  // drive a generator), so a genResume node whose `arg` awaits something
  // no longer refuses at THIS layer (`fn:async:await-position`) — it
  // hoists cleanly and meets the emitter's own `expr:genResume` refusal
  // instead (genResume emission is unimplemented until stage A3), a
  // strictly more precise refusal name for the same not-yet-supported
  // program, never a miscompile either way.
  genResume: ["gen", "arg"],
};

/** Statement kinds whose embedded expressions the rewrite may hoist —
 * none of them can host a state split, so EVERY suspended operand becomes
 * a temp ahead of the statement. Orders are nodes.ts's own (`arraySet` and
 * `bytesSet` say nothing there, and the C emitter spells out the JS order:
 * array, index, then value). */
export const STMT_HOIST_SLOTS: Partial<Record<IrStmt["kind"], HoistSlot[]>> = {
  arraySet: ["arr", "index", "value"],
  bytesSet: ["arr", "index", "value"],
  fieldSet: ["obj", "value"],
  recordSet: ["obj", "value"],
  recordKeySet: ["obj", "key", "value"],
  recordKeyDelete: ["obj", "key"],
};

/** Operators whose operands evaluate CONDITIONALLY — hoisting one ahead
 * of the statement would evaluate what JS may skip. Named apart from the
 * rest of the un-hoistable positions so the census can measure them. */
export const CONDITIONAL_KINDS = new Set<IrExpr["kind"]>(["logical", "nullish", "ternary", "optChain", "orDefault"]);

/** Values a suspension may be re-ordered PAST: re-evaluating one after the
 * resumption yields the same value and no effects, so they need no temp. */
export function isStable(e: IrExpr): boolean {
  switch (e.kind) {
    case "numLit":
    case "strLit":
    case "boolLit":
    case "unitLit":
      return true;
    default:
      return false;
  }
}
