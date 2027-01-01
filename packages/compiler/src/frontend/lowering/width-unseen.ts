/* GH #1330 (SEMANTICS.md S125): two uses that change nothing, and the
 * programs they are left out of the count in.
 *
 * A merge helper (`%rec.merge.N`) reads its arguments' own fields and writes
 * none, and `v === null` beside the constant asks nothing about identity.
 * Counting neither lets a program build whose copies no write and no
 * identity test the analysis knows can tell apart. But the analysis misses
 * some: a `delete` through a cast (#1367), a getter a width copy leaves
 * behind (#1366), a search of a dynamic list (#672), and maybe some nobody
 * has found. So both uses are left out only where EVERY node of the program is
 * known (KNOWN): as far as we know counted by width-collect.ts, or unable to
 * write, compare or hand on what it is given. In any other program both count
 * as before, and it keeps the refusal it had. The table is written by hand, so
 * it keeps out what is listed in it as unknown and new kinds, not a fault in
 * what it calls known; and faults that have nothing to do with copies show in
 * the programs that now build as they do in others.
 *
 * TWO MORE REASONS TO KEEP THE REFUSAL, which no node shows by its kind:
 *
 *   COPIES NOBODY JUDGES (noteUnjudgedCopies, partsShared, keySlotsShare). A
 *   part that is copied, not shared, without a site of its own: inside a copy
 *   helper into a dynamic slot (#1158, #1368) or by a run-time key; and a copy
 *   of a value that is itself new but not all its own, being a copy (#1352) or
 *   a builder's result.
 *
 *   COPIES AS DEEP AS THE VALUE (deepens). A conversion of a recursive type is
 *   a generated function that calls itself, and a long list overflows the
 *   stack past every `catch`. Decided by the type, whatever the value's size.
 *   (It also keeps out #1159, whose nested list is judged as the outer one.)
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
import { BUILDER, isComposite, isCopyHelper, isDynType, isScalar, MUTATING_ARR, PASS_THROUGH, READING_ARR, tkey } from "./width-copy-tables.js";
import { noteMet } from "./copy-list.js";
import { PairedKeys } from "./tuple-pairs.js";
import type { WidthCx } from "./width-cx.js";
import { escape, forwardFrom, programFn, readsPart, refsOf } from "./width-uses.js";

type Node = Record<string, unknown>;
type Kind = (IrExpr | IrStmt)["kind"];

/** Has `r` an operand at all? A kind without one may hand out anything. */
const hasOperand = (r: Node): boolean => Object.keys(r).some((k) => k !== "type" && k !== "loc" && typeof r[k] === "object" && r[k] !== null && (r[k] as unknown[]).length !== 0);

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

/** Does a deep copy of a `t` recurse as deep as the value goes? On a long
 * list it would overflow the stack, past every `catch`. A function value's
 * parameters and result are copied when it is called. */
function deepens(cx: WidthCx, t: IrType, seen = new Set<string>()): boolean {
  if (seen.has(tkey(t))) return false;
  seen.add(tkey(t));
  const { fns, cyclic } = refsOf(cx, t);
  return cyclic || fns.some((f) => [...f.params, f.ret].some((x) => deepens(cx, x, seen)));
}

/** Does a builder (`Object.fromEntries`, `groupBy`) put parts it was given into
 * a new record or Map? The judgement of a crossing takes the whole for new. */
function partsShared(r: Node, cx: WidthCx): boolean {
  const t = r["type"] as IrType;
  return BUILDER.test(r["callee"] as string) && t.kind !== "array" && refsOf(cx, t).refs.length > 1;
}

/** A key found at run time may name a declared field of a record whose other
 * keys are dynamic: that field is converted in the read or write itself. */
function keySlotsShare(r: Node, cx: WidthCx): boolean {
  const shape = cx.L.shapes.get(r["shapeId"] as string);
  return r["overflowOnly"] === true || !isDynType(shape?.indexValue) || shape!.fields.every((f) => copiesNothing(cx, f.type));
}

/** Per node kind: `true`, counted or harmless whatever it is given; `false`,
 * known only where it has operands and all are scalars; or the test that says
 * so. A new kind does not compile until it is given an entry: `false` unless
 * it is known to be counted or harmless. A typed composite under a kind width-copy-tables.ts does not name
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
  recordGet: true, recordKeyGet: keySlotsShare, fieldGet: true, arrayGet: true, dynKeyGet: true, dynDestrCheck: true, unionKeyGet: false,
  // The same value under another static type.
  unionWrap: true, unionNarrow: true, upcast: true, downcast: true, present: true, promiseVoidWiden: false, arityWiden: false, dynFromJsval: true,
  // New objects holding their operands.
  recordLit: true, arrayLit: true, arrayNewLen: true, dynObjLit: false, dynArrLit: false, templateStrings: false, tplStringsDyn: false,
  // Counted: identity tests (`===`, keys) and writes.
  bin: true, unionEq: comparesNoted, dynScalarEq: true, mapNew: keyTyped, setNew: keyTyped, mapIntrinsic: true, setIntrinsic: true,
  recordSet: true, recordKeySet: keySlotsShare, recordKeyDelete: true, fieldSet: true, fieldIncDec: true, arraySet: true,
  // (A search of a list of dynamic values is noted on its static type only.)
  arrIntrinsic: (r) => {
    const t = (r["receiver"] as IrExpr).type;
    const m = r["method"] as string;
    return READING_ARR.has(m) || ((m === "indexOf" || m === "includes") && t.kind === "array" && !isDynType(t.elem));
  },
  // Counted as identity observers, and the slots of a record's key order
  // and a copy's origin, which are no fields.
  typedIntegrity: true, typedLevel: true, typedDefined: true, recordProto: true, arrExtras: true, recordOrder: true, recordOrderSet: true, copyOrigin: true,
  // A tuple resized as a list: known for no tuple. (Not #1352's program, whose
  // list is a copy of a copy: noteUnjudgedCopies.)
  tupleOpen: false,
  // Calls: a body the walk visits is judged by its own nodes; a copy helper's
  // is not visited, and noteUnjudgedCopies looks into it. Not known: the helper
  // of `Object.assign` onto an existing record (onto a literal it lowers to a
  // copy helper), and an instance copied to a record, whose class getters
  // stay behind (#1366).
  call: (r, cx) => {
    const callee = r["callee"] as string;
    return !/^%(obj\.(assign|width)|cls\.width)\./.test(callee) && !partsShared(r, cx) && (cx.byName.has(callee) || isCopyHelper(callee) || PASS_THROUGH.test(callee));
  },
  callValue: true, virtualCall: true, closureCapture: false, new: true, newValue: false, instanceOfValue: false, hostCall: false,
  dynCall: false, dynInvoke: false, dynIterN: false,
  awaitExpr: (r) => !isDynType((r["value"] as IrExpr).type), awaitUnionExpr: false, yieldExpr: false, genResume: false, newPromise: false,
  asyncDelegate: false, promiseWithResolvers: false, voidResolve: false,
  libCall: (r) => {
    const t = r["type"] as IrType;
    return LIBS.has(r["fn"] as string) || (operandsScalar(r) && !isDynType(t) && t.kind !== "func");
  },
  intrinsic: (r) => r["name"] === "console.log" || r["name"] === "console.error",
  // Crossings: each copy `dynFrom` and `dynCheck` make is a site of its own
  // (dynSites), those inside a copy helper aside (noteUnjudgedCopies); the island's two are known where they copy nothing.
  dynFrom: (r, cx) => !deepens(cx, (r["value"] as IrExpr).type), dynCheck: (r, cx) => !deepens(cx, r["type"] as IrType) && landsSeen(r, cx), jsMarshal: (r, cx) => copiesNothing(cx, (r["value"] as IrExpr).type),
  jsExit: (r, cx) => copiesNothing(cx, r["type"] as IrType), jsOp: (r) => JS_OPS.has(r["op"] as string),
  // (A view shares its object, but its `keys` and `set` run island calls.)
  jsView: false, jsUnview: false, jsViewOfClass: false, jsHoldsPromise: false, jsFits: true, jsBridgePromise: false,
  // Typed arrays are shared, and no composite to the analysis.
  bytesNew: false, bytesIntrinsic: false, bytesSet: false,
  // Its cases are compared with `===`, which is not noted.
  switch: false,
};

/** Does the value of `r` have a getter or setter a copy could lose (#1366)? */
export function hasAccessors(cx: WidthCx, r: Pick<IrExpr, "type"> | Node): boolean {
  const t = (r as Node)["type"] as IrType | undefined;
  const shape = t?.kind === "record" ? cx.L.shapes.get(t.shapeId) : undefined;
  return shape !== undefined && shapeHasReservedFields(shape);
}

/** Notes `r` where it is not known. */
export function noteUnseen(cx: WidthCx, r: Node): void {
  if (cx.unseen && cx.copyNotes === null) return;
  const how = KNOWN[r["kind"] as Kind] as (typeof KNOWN)[Kind] | undefined;
  const known = typeof how === "function" ? how(r, cx) : how === true || (how === false && hasOperand(r) && operandsScalar(r));
  if (known && !hasAccessors(cx, r)) return;
  cx.unseen = true;
  if (cx.copyNotes !== null) noteMet(cx, r);
}

/** An island `===`: an operand that is a typed composite's view (or
 * marshal) is an identity test on that type, since a copy of it compares
 * unequal where JavaScript's one object compares equal (U1a). */
export function noteDynEquality(cx: WidthCx, args: readonly IrExpr[]): void {
  cx.dynIdentity = true;
  cx.dynIdentityOps.push(null);
  cx.unfollowed.push({ what: "comparison", at: { kind: "jsOp", op: "===" }, loc: args[0]?.loc, unit: args.some(isUnitConstant) });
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

/** Notes the copies no site of the collection stands for.
 *
 * Inside a copy: a copy helper's body is not visited, and its judgement
 * follows the typed copies nested in it (pairsOf), not a part that crosses
 * into a dynamic slot there; nor can it recurse (deepens).
 *
 * A copy of a copy: what a copy helper built counts as a value nothing else
 * holds, so copying it again is judged harmless, and a write through the
 * second copy is not held against what the first was made of. */
function noteUnjudgedCopies(cx: WidthCx): void {
  const built = new PairedKeys(cx.pairs);
  const copied = new PairedKeys(cx.pairs);
  const inside = new Set<string>();
  const done = new Set<string>();
  const scan = (n: unknown): void => {
    if (cx.unseen || n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(scan);
    const r = n as Node;
    if (r["kind"] === "dynFrom" && !copiesNothing(cx, (r["value"] as IrExpr).type)) cx.unseen = true;
    if (r["kind"] === "call") helper(r["callee"] as string);
    for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") scan(r[key]);
  };
  const helper = (name: string): void => {
    if (inside.has(name)) cx.unseen = true;
    const f = cx.byName.get(name);
    if (done.has(name) || f === undefined) return;
    done.add(name);
    if (isCopyHelper(name) && f.params[0] !== undefined) {
      copied.add(tkey(f.params[0].type));
      built.add(tkey(f.returnType));
    }
    inside.add(name);
    scan(f.body);
    inside.delete(name);
  };
  for (const s of cx.sites) helper(s.callee);
  for (const s of cx.dynSites) if (s.dir === "in") for (const t of refsOf(cx, s.t).refs) copied.add(tkey(t));
  if ([...built].some((k) => copied.has(k))) cx.unseen = true;
}

/** After the collection, with the lift on: counts the merges' arguments as
 * written and the null tests as identity tests where the program has an
 * operation the analysis does not count. (With it off they are counted
 * already.) */
export function settleUnseen(cx: WidthCx): void {
  if (!cx.unseen && cx.mergeArgs.length + cx.nullTests.length > 0) noteUnjudgedCopies(cx);
  if (!cx.lifted || !cx.unseen) return;
  for (const a of cx.mergeArgs) escape(cx, a.t, true, a.view, a.spec);
  for (const args of cx.nullTests) noteDynEquality(cx, args);
}

/** After the judges, which made `refusals`: asks for the lift where it would
 * have left something out of the count. With it on, and both uses counted all
 * the same, a lowering that ends so is no reason to keep another. */
export function askForLift(cx: WidthCx, refusals: readonly ScrDiagnostic[]): void {
  if (refusals.length === 0 || (cx.mergeArgs.length === 0 && cx.nullTests.length === 0)) return;
  if (!cx.unseen) cx.L.refusalLifts.takes("merges and null tests beside a copy", refusals.map((d) => d.loc));
  else if (cx.lifted) cx.L.refusalLifts.withhold(refusals);
}
