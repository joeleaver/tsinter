/* Is the original of a copy surely there (copy-facts.ts, MISSING ORIGINALS)?
 * Closed by the kind of the expression: one counts as maybe missing unless its
 * kind is known to answer a value. So a read of a field, an element, a
 * parameter or another function's variable is always in doubt, and a binding is
 * followed only to an assignment that every use of it comes after. */
import type { IrExpr } from "../../ir/nodes.js";
import { holds, operands } from "./copy-list.js";
import { orderNotedValue } from "./fresh-literal-keys.js";
import { BUILDER } from "./width-copy-tables.js";
import type { WidthCx } from "./width-cx.js";
import { bkey } from "./width-uses.js";

/** What is asked of one expression. */
interface Ask {
  readonly cx: WidthCx;
  /** By function: does every call of it answer a value? One memo for its parts
   * as well, one for itself alone. */
  readonly answers: Map<string, boolean>;
  /** The function the expression is in. */
  readonly fn: string;
  /** Are its parts asked too? Asked only where nothing writes to the types of
   * those that are copied (fact C) or nobody else holds them (fact A). */
  readonly deep: boolean;
}

type Rule<K> = boolean | ((e: Extract<IrExpr, { kind: K }>, ask: Ask) => boolean);

/** A new one, of parts that are not followed. */
const made = (_: unknown, ask: Ask): boolean => !ask.deep;
/** The same value under another type. */
const same = (e: { value: IrExpr }, ask: Ask): boolean => surelyThere(e.value, ask);
const literal = (e: IrExpr, ask: Ask): boolean => !ask.deep || operands(e as unknown as Record<string, unknown>).every((x) => surelyThere(x, ask));

/** Methods of a list that always answer a new one. */
const NEW_LIST: ReadonlySet<string> = new Set(["slice", "toSorted", "toReversed", "toSpliced", "with"]);

const THERE: { readonly [K in IrExpr["kind"]]: Rule<K> } = {
  numLit: true, strLit: true, boolLit: true, regexLit: true, closure: true,
  recordLit: literal,
  arrayLit: (e, ask) => literal(e, ask) && (!ask.deep || !e.spreads?.length),
  new: made, mapNew: made, setNew: made, arrayNewLen: made, bytesNew: made,
  upcast: same, unionWrap: same, present: same,
  ternary: (e, ask) => surelyThere(e.then, ask) && surelyThere(e.else_, ask),
  seqExpr: (e, ask) => surelyThere(e.result, ask),
  arrIntrinsic: (e, ask) => !ask.deep && NEW_LIST.has(e.method),
  varRef: (e, ask) => assignedBefore(e.localId, ask),
  call: (e, ask) => {
    const noted = orderNotedValue(e);
    if (noted !== null) return surelyThere(noted, ask);
    if (BUILDER.test(e.callee) || /^%arr\.(map|filter|flatMap|filterNarrow|concat)\./.test(e.callee)) return !ask.deep;
    return alwaysAnswers(e.callee, ask);
  },
  // Of a composite type only where the program's types are wrong.
  unitLit: false, slotUndef: false,
  // A read of a slot, an element or a key.
  recordGet: false, fieldGet: false, arrayGet: false, recordKeyGet: false, unionKeyGet: false, dynKeyGet: false, recordProto: false, arrExtras: false,
  // A narrowing that nothing may have tested (`x!`).
  unionNarrow: false, downcast: false, tupleOpen: false, typedIntegrity: false, arityWiden: false,
  // An answer of code that is not followed.
  callValue: false, virtualCall: false, libCall: false, hostCall: false, intrinsic: false, newValue: false, mapIntrinsic: false, setIntrinsic: false,
  strIntrinsic: false, regexIntrinsic: false, bytesIntrinsic: false, closureCapture: false, templateStrings: false, tplStringsDyn: false,
  // Either side, or none.
  logical: false, nullish: false, orDefault: false, optChain: false, chainRecv: false, assignExpr: false,
  // Later, or from the other side of a suspension.
  awaitExpr: false, awaitUnionExpr: false, yieldExpr: false, genResume: false, asyncDelegate: false, dynIterN: false, newPromise: false,
  promiseWithResolvers: false, promiseVoidWiden: false, voidResolve: false, jsBridgePromise: false, jsHoldsPromise: false,
  // Dynamic values, and what leaves them.
  dynFrom: false, dynCheck: false, dynDestrCheck: false, dynCall: false, dynInvoke: false, dynObjLit: false, dynArrLit: false, dynFromJsval: false,
  jsOp: false, jsMarshal: false, jsExit: false, jsView: false, jsUnview: false, jsViewOfClass: false, caughtToDyn: false, caughtNarrow: false, caughtCheck: false,
  selfRef: false, classRef: false, copyOrigin: false, recordOrder: false,
  // Scalars: never the original of a copy.
  bin: false, unary: false, incDec: false, fieldIncDec: false, isUndef: false, toBool: false, toString: false, strEq: false, strCmp: false, strConcat: false,
  arrHasUndef: false, lengthHeld: false, tupleLength: false, tupleCheck: false, unionDisc: false, unionIsTag: false, unionEq: false, instanceOf: false,
  instanceOfValue: false, dynTest: false, dynHasKey: false, dynScalarEq: false, jsonStringify: false, jsFits: false, recordOvfKeys: false,
  caughtTest: false, typedLevel: false, typedDefined: false,
};

function surelyThere(e: IrExpr, ask: Ask): boolean {
  // A missing scalar is moved into the copy as it is.
  if (!holds(ask.cx, e.type)) return true;
  const rule = THERE[e.kind] as Rule<IrExpr["kind"]> | undefined;
  return typeof rule === "function" ? rule(e as never, ask) : rule === true;
}

/** Is a binding assigned once, and every use of it in a later statement of the
 * list that holds the assignment? So it is for no parameter, for no `var` or
 * `let` read too early, and for nothing another function reads. */
function assignedBefore(id: string, ask: Ask): boolean {
  const b = ask.cx.bindings.get(bkey(ask.cx, ask.fn, id));
  const at = b?.assignAt?.[0];
  if (b === undefined || at === undefined || at.list === null || b.captured || b.assigns.length !== 1 || b.useAt.length !== b.uses.length) return false;
  const list = at.list;
  const after = b.useAt.every((u) => {
    if (u.fn !== at.fn) return false;
    const held = at.parent === null ? 0 : u.anc.indexOf(at.parent) + 1;
    return (at.parent === null || held > 0) && list.indexOf(u.anc[held]) > at.idx;
  });
  return after && surelyThere(b.assigns[0]!, { ...ask, fn: at.fn });
}

/** Does a function of the program end in a `return`, and answer a value at
 * every one? */
function alwaysAnswers(name: string, ask: Ask): boolean {
  const key = `${ask.deep ? "parts" : "itself"}\0${name}`;
  const known = ask.answers.get(key);
  if (known !== undefined) return known;
  ask.answers.set(key, false); // one that calls itself: in doubt
  const f = ask.cx.byName.get(name);
  const answers = (n: unknown): boolean => {
    if (n === null || typeof n !== "object") return true;
    if (Array.isArray(n)) return n.every(answers);
    const r = n as Record<string, unknown>;
    if (r["kind"] === "return") {
      const v = r["value"] as IrExpr | null | undefined;
      if (!v || !surelyThere(v, { ...ask, fn: name })) return false;
    }
    return Object.keys(r).every((k) => k === "type" || k === "loc" || answers(r[k]));
  };
  const out = f !== undefined && !f.async && !f.generator && f.body.at(-1)?.kind === "return" && answers(f.body);
  ask.answers.set(key, out);
  return out;
}

/** Is `e`, in function `fn`, surely there, and all its parts if `deep`? */
export const originalIsThere = (cx: WidthCx, answers: Map<string, boolean>, e: IrExpr | undefined, fn: string, deep: boolean): boolean =>
  e !== undefined && surelyThere(e, { cx, answers, fn, deep });
