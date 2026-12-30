/* GH #1330 (SEMANTICS.md S125): two uses that change nothing, and the
 * programs they are left out of the count in.
 *
 * A merge helper (`%rec.merge.N`) reads its arguments' own fields and writes
 * none, and `v === null` beside the constant asks nothing about identity.
 * Counting neither lets a program build whose copies no write and no
 * identity test the analysis knows can tell apart. But some operations on a
 * copy are not counted as the writes and tests they are: a `delete` through
 * a cast (#1367), a getter a width copy leaves behind (#1366), what
 * `Object.assign` hands on (#1368), a search of a dynamic list (#672), and
 * maybe some nobody has found. So both uses are left out only where EVERY
 * node of the program is known (KNOWN): counted by width-collect.ts, or
 * unable to write, compare or hand on what it is given. In any other program
 * both count as before, and it keeps the refusal it had.
 *
 * A LIFT (refusal-lifts.ts). Not counting them takes a refusal away, and a
 * refused lowering can have made the build keep another. So where the lift is
 * off both count, where they are met and as if this file were not there, and
 * the judges refuse what they always did. If they did refuse, and the uses
 * could have been left out, the lift is asked for (askForLift): the refusal of
 * a finished lowering is made here, so this is the place that asks. Where it is
 * on, it is on for every lowering of the walk alike, the ones with the generic
 * functions of `any` slots (S165) or the crossing of ambient unions included,
 * and each is judged by its own nodes. Where one holds something unknown and is
 * refused, the whole round is (RefusalLifts.withhold): dropping that lowering
 * alone would leave a program without functions Node has. */
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { shapeHasReservedFields, type IrExpr, type IrJsOp, type IrLibFn, type IrStmt, type IrType } from "../../ir/nodes.js";
import { isComposite, isCopyHelper, isDynType, isScalar, MUTATING_ARR, PASS_THROUGH, READING_ARR, tkey } from "./width-copy-tables.js";
import type { WidthCx } from "./width-cx.js";
import { escape, forwardFrom, programFn, readsPart, refsOf } from "./width-uses.js";

type Node = Record<string, unknown>;
type Kind = (IrExpr | IrStmt)["kind"];

/** Is every value directly under `n` (through lists and entries, not
 * through other nodes) a scalar? */
function scalarsOnly(n: unknown): boolean {
  if (n === null || typeof n !== "object") return true;
  if (Array.isArray(n)) return n.every(scalarsOnly);
  const r = n as Node;
  if (typeof r["kind"] === "string") return r["type"] === undefined || isScalar(r["type"] as IrType);
  return Object.keys(r).every((k) => k === "type" || k === "loc" || scalarsOnly(r[k]));
}
const operandsScalar = (r: Node): boolean => Object.keys(r).every((k) => k === "type" || k === "loc" || k === "kind" || scalarsOnly(r[k]));

/** The runtime helpers known by name; any other is known only where it is
 * handed scalars alone and answers no dynamic value and no function. */
const LIBS: ReadonlySet<string> = new Set<IrLibFn>([
  // Answers a value built from a string.
  "json.parse",
  // Read a dynamic value and answer a scalar or fresh strings.
  "dyn.typeof", "dyn.toString", "dyn.toStringCoerce", "dyn.hasKey", "dyn.hasOwn", "dyn.objKeys", "dyn.arrLen", "dyn.propKey", "om.forInKeys",
  // Print it; the last four keep the printer's own stack of what it is in.
  "insp.dyn", "insp.dynS", "insp.jsonDyn", "insp.circCheck", "insp.seenPush", "insp.refWrap", "insp.circular",
  // Counted as a write (DYN_WRITER).
  "dyn.keySet",
]);

/** Island operations: arithmetic, order and `typeof` answer scalars, `eq`
 * and `neq` are counted (noteDynEquality), a member read hands on a part the
 * dynamic uses follow, `setProp` and `setIdx` count as writes, a literal is
 * a new object holding its parts. A call, a construction, a spread (it hands
 * its source's parts on), a getter definition and a global read are not
 * here. */
const JS_OPS: ReadonlySet<string> = new Set<IrJsOp>([
  "add", "sub", "mul", "div", "mod", "pow", "neg", "plus", "lt", "le", "gt", "ge", "eq", "neq", "truthy", "not", "typeof", "toStr",
  "getProp", "getIdx", "setProp", "setIdx", "objLit", "arrLit", "undefLit", "nullLit",
]);

/** Parents a value checked out of a dynamic one may stand under: they bind,
 * store, test or print it. */
const HOLDS_OR_READS: ReadonlySet<string> = new Set<Kind>([
  "varDecl", "assign", "assignExpr", "return", "exprStmt", "recordLit", "arrayLit", "toBool", "isUndef", "bin", "unionIsTag", "unionDisc",
  "forOf", "jsonStringify", "intrinsic", "toString", "strConcat", "callValue", "virtualCall", "dynFrom",
]);

/** A value checked out of a dynamic one is a copy judged where it lands; a
 * write into the checked value itself (`delete (u as T).k`, `(u as T[]).push`)
 * lands nowhere and is not seen (#1367). */
function landsSeen(r: Node, cx: WidthCx): boolean {
  if (refsOf(cx, r["type"] as IrType).refs.length === 0) return true;
  let i = forwardFrom(cx, cx.stack.length - 1);
  while (i > 0 && readsPart(cx, ...cx.stack[i]!)) {
    if (isScalar(cx.stack[i]![0]["type"] as IrType)) return true;
    i = forwardFrom(cx, i - 1);
  }
  if (i < 0) return false;
  const [up, key] = cx.stack[i]!;
  const k = up["kind"] as string;
  if (k === "recordSet" || k === "fieldSet" || k === "arraySet" || k === "recordKeySet") return key === "value";
  if (k === "arrIntrinsic") return key === "receiver" && READING_ARR.has(up["method"] as string) && !MUTATING_ARR.has(up["method"] as string);
  if (k === "call") return programFn(cx, up["callee"] as string) || isCopyHelper(up["callee"] as string);
  return HOLDS_OR_READS.has(k) || (readsPart(cx, up, key) && isScalar(up["type"] as IrType));
}

/** A collection keyed by a dynamic value compares when it is built. */
function keyTyped(r: Node): boolean {
  const t = r["type"] as IrType;
  return !(t.kind === "map" && isDynType(t.key)) && !(t.kind === "set" && isDynType(t.elem));
}

/** Two unions compared: noted where they are two types (`across`), and no
 * question of identity beside a scalar. */
const comparesNoted = (r: Node): boolean => r["across"] === true || [r["left"], r["right"]].some((e) => {
  const x = e as IrExpr;
  return isScalar(x.kind === "unionWrap" ? x.value.type : x.type);
});

const copiesNothing = (cx: WidthCx, t: IrType): boolean => {
  const { refs, fns } = refsOf(cx, t);
  return refs.length === 0 && fns.length === 0 && t.kind !== "object";
};

/** Per node kind: `true`, counted or harmless whatever it is given; `false`,
 * known only where its operands are scalars; or the test that says so. A
 * new kind does not compile until it is given an entry: `false` is always
 * safe. A typed composite under a kind width-copy-tables.ts does not name
 * escapes as written there, whatever the entry here says. */
const KNOWN: Record<Kind, boolean | ((r: Node, cx: WidthCx) => boolean)> = {
  // Constants, bindings and control flow: a binding's uses are followed.
  numLit: true, strLit: true, boolLit: true, unitLit: true, slotUndef: true, regexLit: true, varRef: true, closure: true, selfRef: true, classRef: true,
  varDecl: true, assign: true, assignExpr: true, incDec: true, exprStmt: true, return: true, block: true, if: true, while: true, doWhile: true,
  for: true, forOf: true, break: true, continue: true, tryCatch: true, runtimeFence: true, seqExpr: true, ternary: true, logical: true,
  nullish: true, orDefault: true, optChain: true, chainRecv: true,
  // What is thrown is seen again only through a `caught*` node, below.
  throw: true, rethrow: true, caughtTest: true, caughtNarrow: false, caughtCheck: false, caughtToDyn: false,
  // Scalars out of whatever they read.
  isUndef: true, toBool: true, unary: true, strEq: true, strCmp: true, strConcat: true, toString: true, arrHasUndef: true, lengthHeld: true,
  tupleLength: true, tupleCheck: true, unionDisc: true, unionIsTag: true, instanceOf: true, dynTest: true, dynHasKey: true, jsonStringify: true,
  recordOvfKeys: true, strIntrinsic: true, regexIntrinsic: false,
  // Reads of a part, followed by readsPart and dynUseAt.
  recordGet: true, recordKeyGet: true, fieldGet: true, arrayGet: true, dynKeyGet: true, dynDestrCheck: true, unionKeyGet: false,
  // The same value under another static type.
  unionWrap: true, unionNarrow: true, upcast: true, downcast: true, present: true, promiseVoidWiden: false, arityWiden: false, dynFromJsval: true,
  // New objects holding their operands.
  recordLit: true, arrayLit: true, arrayNewLen: true, dynObjLit: false, dynArrLit: false, templateStrings: false, tplStringsDyn: false,
  // Counted: identity tests (`===`, keys) and writes.
  bin: true, unionEq: comparesNoted, dynScalarEq: true, mapNew: keyTyped, setNew: keyTyped, mapIntrinsic: true, setIntrinsic: true,
  recordSet: true, recordKeySet: true, recordKeyDelete: true, fieldSet: true, fieldIncDec: true, arraySet: true,
  // (A search of a list of dynamic values is noted on its static type only.)
  arrIntrinsic: (r) => {
    const t = (r["receiver"] as IrExpr).type;
    const m = r["method"] as string;
    return READING_ARR.has(m) || ((m === "indexOf" || m === "includes") && t.kind === "array" && !isDynType(t.elem));
  },
  // Counted as identity observers, and the slots of a record's key order
  // and a copy's origin, which are no fields.
  typedIntegrity: true, typedLevel: true, typedDefined: true, recordProto: true, arrExtras: true, recordOrder: true, recordOrderSet: true, copyOrigin: true,
  // A tuple resized as a list (#1352).
  tupleOpen: false,
  // Calls: a body the walk visits is judged by its own nodes. Not known:
  // `Object.assign`, which hands its sources' parts on (#1368), and an
  // instance copied to a record, whose class getters stay behind (#1366).
  call: (r, cx) => {
    const callee = r["callee"] as string;
    return !/^%(obj\.(assign|width)|cls\.width)\./.test(callee) && (cx.byName.has(callee) || isCopyHelper(callee) || PASS_THROUGH.test(callee));
  },
  callValue: true, virtualCall: true, new: true, newValue: false, instanceOfValue: false, hostCall: false,
  dynCall: false, dynInvoke: false, dynIterN: false,
  awaitExpr: (r) => !isDynType((r["value"] as IrExpr).type), awaitUnionExpr: false, yieldExpr: false, genResume: false, newPromise: false,
  asyncDelegate: false, promiseWithResolvers: false, voidResolve: false,
  libCall: (r) => {
    const t = r["type"] as IrType;
    return LIBS.has(r["fn"] as string) || (operandsScalar(r) && !isDynType(t) && t.kind !== "func");
  },
  intrinsic: (r) => r["name"] === "console.log" || r["name"] === "console.error",
  // Crossings: each copy `dynFrom` and `dynCheck` make is a site of its own
  // (dynSites); the island's two are known where they copy nothing.
  dynFrom: true, dynCheck: landsSeen, jsMarshal: (r, cx) => copiesNothing(cx, (r["value"] as IrExpr).type),
  jsExit: (r, cx) => copiesNothing(cx, r["type"] as IrType), jsOp: (r) => JS_OPS.has(r["op"] as string),
  // (A view shares its object, but its `keys` and `set` run island calls.)
  jsView: false, jsUnview: false, jsViewOfClass: false, jsHoldsPromise: false, jsFits: true, jsBridgePromise: false,
  // Typed arrays are shared, and no composite to the analysis.
  bytesNew: false, bytesIntrinsic: false, bytesSet: false,
  // Its cases are compared with `===`, which is not noted.
  switch: false,
};

/** Does the value of `r` have a getter or setter a copy could lose (#1366)? */
function hasAccessors(cx: WidthCx, r: Node): boolean {
  const t = r["type"] as IrType | undefined;
  const shape = t?.kind === "record" ? cx.L.shapes.get(t.shapeId) : undefined;
  return shape !== undefined && shapeHasReservedFields(shape);
}

/** Notes `r` where it is not known. */
export function noteUnseen(cx: WidthCx, r: Node): void {
  if (cx.unseen) return;
  const how = KNOWN[r["kind"] as Kind] as (typeof KNOWN)[Kind] | undefined;
  const known = typeof how === "function" ? how(r, cx) : how === true || (how === false && operandsScalar(r));
  if (!known || hasAccessors(cx, r)) cx.unseen = true;
}

/** An island `===`: an operand that is a typed composite's view (or
 * marshal) is an identity test on that type, since a copy of it compares
 * unequal where JavaScript's one object compares equal (U1a). */
export function noteDynEquality(cx: WidthCx, args: readonly IrExpr[]): void {
  cx.dynIdentity = true;
  cx.dynIdentityOps.push(null);
  for (const a of args) {
    const viewed = a.kind === "call" && /^%view\.\d+$/.test(a.callee) ? a.args[0] : a.kind === "jsMarshal" ? a.value : undefined;
    if (viewed !== undefined && isComposite(viewed.type)) {
      cx.identity.add(tkey(viewed.type));
      if (viewed.type.kind === "union") for (const arm of cx.L.unions.get(viewed.type.unionId)?.arms ?? []) cx.identity.add(tkey(arm));
    }
  }
}

/** The constant `null` or `undefined` itself, not a value that holds it. */
export const isUnitConstant = (e: IrExpr): boolean => e.kind === "jsOp" && (e.op === "nullLit" || e.op === "undefLit");

/** After the collection, with the lift on: counts the merges' arguments as
 * written and the null tests as identity tests where the program has an
 * operation the analysis does not count. (With it off they are counted
 * already.) */
export function settleUnseen(cx: WidthCx): void {
  if (!cx.lifted || !cx.unseen) return;
  for (const a of cx.mergeArgs) escape(cx, a.t, true, a.view, a.spec);
  for (const args of cx.nullTests) noteDynEquality(cx, args);
}

/** After the judges, which made `refusals`: asks for the lift where it would
 * have left something out of the count. With it on, and both uses counted all
 * the same, a lowering that ends so is no reason to keep another. */
export function askForLift(cx: WidthCx, refusals: readonly ScrDiagnostic[]): void {
  if (refusals.length === 0 || (cx.mergeArgs.length === 0 && cx.nullTests.length === 0)) return;
  if (!cx.unseen) cx.L.refusalLifts.takes("merges and null tests beside a copy");
  else if (cx.lifted) cx.L.refusalLifts.withhold(refusals);
}
