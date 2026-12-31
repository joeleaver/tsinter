/* Every copy of an object in a lowered program (SEMANTICS.md S125), for
 * copy-proof.ts: the places where a value that JavaScript shares may arrive as
 * another object. Wider than the sites the judges ask about (width-collect.ts),
 * which name the copies they know.
 *
 * CLOSED BY NODE KIND. COPIES says of each kind of node whether it can make a
 * copy, and a kind it doesn't call free of copies counts as one: a new kind
 * does not compile until it has an entry. The same goes for the lowering's own
 * helpers: every body is walked, so a copy made in one is a place there, and a
 * helper that builds an object is a copy where it is called unless NODE_BUILDS
 * says that JavaScript builds one there too. So does a record or a list made in
 * the program's own code where the source has no literal.
 *
 * It is no walk of its own: width-collect.ts hands each node it visits to
 * noteCopyNode, and only the bodies it leaves out (copy helpers, pass-through
 * checks) are walked here. What the facts ask of the whole program by type
 * (copy-facts.ts) is noted on the way: types that are one object under two
 * names, types that meet an operation the closed table of width-unseen.ts does
 * not call known, and types whose values may be missing. */
import type { IrExpr, IrStmt, IrType, SrcLoc } from "../../ir/nodes.js";
import * as ts from "../ts7/adapter.js";
import { BUILDER, DYN_READER, isComposite, isCopyHelper, isDynType, isScalar, ORDER_HELPER, PASS_THROUGH, PURE_LIB, tkey } from "./width-copy-tables.js";
import type { Site, WidthCx } from "./width-cx.js";
import { programFn, refsOf } from "./width-uses.js";

type Node = Record<string, unknown>;
type Kind = (IrExpr | IrStmt)["kind"];

export type CopyKind =
  | "width" | "inside a copy" | "union retag" | "adapted function" | "await" | "generator"
  | "into dynamic" | "out of dynamic" | "run-time key" | "library or host" | "helper" | "built in place";

export interface CopyPlace {
  readonly kind: CopyKind;
  readonly node: Node;
  /** The function it is in. */
  readonly where: string;
  readonly from: IrType | undefined;
  readonly to: IrType | undefined;
  /** The helper that makes it. */
  readonly callee?: string;
  /** What the judges know of it, for a call of a copy helper. */
  readonly site?: Site;
}

export interface CopyNotes {
  readonly places: CopyPlace[];
  /** By the helper called: the places that call it. */
  readonly callers: Map<string, CopyPlace[]>;
  /** By function: the places in it. */
  readonly within: Map<string, CopyPlace[]>;
  /** Pairs of types one object goes by without a copy. */
  readonly same: [IrType, IrType][];
  /** Types that meet an operation nobody knows, and why. */
  readonly met: { t: IrType; why: string }[];
  /** Types of reads that may answer `undefined` where the type has none. */
  readonly missing: IrType[];
  /** Copies already noted as a call of the helper in their hands. */
  readonly literals: Map<string, Set<string> | null>;
  readonly builds: Map<string, boolean>;
}

export const newCopyNotes = (): CopyNotes => ({
  places: [], callers: new Map(), within: new Map(), same: [], met: [], missing: [], literals: new Map(), builds: new Map(),
});

/** Helpers that build an object where JavaScript builds one too, out of parts
 * they hand on as they are: a part they convert is a place in their body. */
const NODE_BUILDS = /^%(arr\.(map|filter|flatMap|filterNarrow|concat)|map\.(keys|values|entries)|ordobj|rec\.merge)\.|^%ordobj\.\d+$/;
const RETAG = /^%(union|nullish|unit)\.(retag|strand)\.\d+$/;
const ADAPTED = /^%fn\.(adapt|width)\.\d+$/;
/** The program's own code under a name of the lowering's. */
const OWN_CODE = /^%(init\.\d+|fn\d+)$/;

/** Can a value of type `t` hold an object or a function? */
export function holds(cx: WidthCx, t: IrType | undefined): boolean {
  if (t === undefined || isScalar(t)) return false;
  if (isDynType(t) || isComposite(t) || t.kind === "func") return true;
  const { refs, fns } = refsOf(cx, t);
  return refs.length + fns.length > 0;
}

const typeOf = (e: unknown): IrType | undefined => (e as { type?: IrType } | undefined)?.type;

/** The expressions right under a node, through lists and entries. */
export function operands(r: Node): IrExpr[] {
  const out: IrExpr[] = [];
  const take = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(take);
    const x = n as Node;
    if (typeof x["kind"] === "string") {
      if (x["type"] !== undefined) out.push(n as IrExpr);
    } else for (const k of Object.keys(x)) if (k !== "loc" && k !== "type") take(x[k]);
  };
  for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") take(r[k]);
  return out;
}

type Found = { kind: CopyKind; from?: IrType | undefined; to?: IrType | undefined } | null;
type Entry = null | CopyKind | ((r: Node, cx: WidthCx) => Found);

/** A crossing between typed and dynamic: none where nothing is converted. */
const crossing = (kind: CopyKind) => (r: Node, cx: WidthCx): Found => {
  const from = typeOf(r["value"]);
  const to = typeOf(r);
  return !holds(cx, from) || !holds(cx, to) || (isDynType(from) && isDynType(to)) ? null : { kind, from, to };
};

/** A key found at run time names a slot of another type than the answer's: the
 * value is converted in the read or write itself. */
const keyed = (r: Node, cx: WidthCx): Found => {
  const shape = cx.L.shapes.get(r["shapeId"] as string);
  const t = r["kind"] === "recordKeySet" ? typeOf(r["value"]) : typeOf(r);
  if (shape === undefined || !holds(cx, t)) return shape === undefined ? { kind: "run-time key", to: t } : null;
  const slots = [...(r["overflowOnly"] === true ? [] : shape.fields.map((f) => f.type)), ...(shape.indexValue ? [shape.indexValue] : [])];
  const other = slots.find((s) => holds(cx, s) && tkey(s) !== tkey(t!));
  return other === undefined ? null : { kind: "run-time key", from: other, to: t };
};

const builtHere = (r: Node, cx: WidthCx): Found =>
  !programFn(cx, cx.curFn) && !OWN_CODE.test(cx.curFn) ? null // where the helper is called
    // (Constants alone, as a rest parameter's list, are no one's parts.)
    : operands(r).every((e) => /^(num|str|bool|unit)Lit$/.test(e.kind)) || literalAt(cx, r["loc"] as SrcLoc | undefined) ? null : { kind: "built in place", to: typeOf(r) };

/** null: makes no copy, whatever it is given. A kind's name: a copy wherever it
 * is given or answers something that can hold an object. Or the test. */
const COPIES: Record<Kind, Entry> = {
  numLit: null, strLit: null, boolLit: null, unitLit: null, slotUndef: null, regexLit: null, varRef: null, closure: null, selfRef: null, classRef: null,
  varDecl: null, assign: null, assignExpr: null, incDec: null, exprStmt: null, return: null, block: null, if: null, while: null, doWhile: null,
  for: null, forOf: null, break: null, continue: null, tryCatch: null, runtimeFence: null, seqExpr: null, ternary: null, logical: null,
  nullish: null, optChain: null, chainRecv: null, switch: null, throw: null, rethrow: null, caughtTest: null,
  // (A retag of its left side is a helper it names: noteCopyNode.)
  orDefault: null,
  // Scalars out of whatever they read.
  isUndef: null, toBool: null, unary: null, strEq: null, strCmp: null, strConcat: null, toString: null, arrHasUndef: null, lengthHeld: null,
  tupleLength: null, tupleCheck: null, unionDisc: null, unionIsTag: null, instanceOf: null, dynTest: null, dynHasKey: null, jsonStringify: null,
  recordOvfKeys: null, strIntrinsic: null, regexIntrinsic: null, bin: null, unionEq: null, dynScalarEq: null, jsFits: null,
  // A part as it is held, and the same value under another static type.
  recordGet: null, fieldGet: null, arrayGet: null, dynKeyGet: null, dynDestrCheck: null, unionWrap: null, unionNarrow: null, upcast: null,
  downcast: null, present: null, dynFromJsval: null, tupleOpen: null,
  // Stores, and the slots that are no fields.
  recordSet: null, recordKeyDelete: null, fieldSet: null, fieldIncDec: null, arraySet: null, typedIntegrity: null, typedLevel: null,
  typedDefined: null, recordProto: null, arrExtras: null, recordOrder: null, recordOrderSet: null, copyOrigin: null,
  // New where JavaScript makes a new one, holding what they are given.
  arrayNewLen: null, dynObjLit: builtHere, dynArrLit: builtHere, mapNew: null, setNew: null, mapIntrinsic: null, setIntrinsic: null, arrIntrinsic: null, new: null,
  bytesNew: null, bytesIntrinsic: null, bytesSet: null,
  recordLit: builtHere, arrayLit: builtHere,
  // Calls hand on what they are given; a boxed function copies in its thunk,
  // which is the crossing's place.
  callValue: null, virtualCall: null, dynCall: null, dynInvoke: null, call: null, // (calls of helpers: noteCopyNode)
  recordKeyGet: keyed, recordKeySet: keyed, unionKeyGet: "run-time key",
  dynFrom: crossing("into dynamic"), jsMarshal: crossing("into dynamic"), jsView: crossing("into dynamic"), jsViewOfClass: "into dynamic", caughtToDyn: "into dynamic",
  dynCheck: crossing("out of dynamic"), jsExit: crossing("out of dynamic"), jsUnview: "out of dynamic", caughtNarrow: "out of dynamic", caughtCheck: "out of dynamic",
  // Dynamic operands and a dynamic answer, a literal's aside.
  jsOp: (r, cx) => (/^(objLit|arrLit|objSpread)$/.test(r["op"] as string) ? builtHere(r, cx) : null),
  jsHoldsPromise: "await", jsBridgePromise: "await",
  awaitExpr: (r, cx) => (holds(cx, typeOf(r)) ? { kind: "await", from: typeOf(r["value"]), to: typeOf(r) } : null),
  awaitUnionExpr: "await", promiseVoidWiden: "await", newPromise: "await", promiseWithResolvers: "await", voidResolve: "await",
  yieldExpr: "generator", genResume: "generator", asyncDelegate: "generator", dynIterN: "generator",
  arityWiden: "adapted function", closureCapture: "library or host", newValue: "library or host", instanceOfValue: "library or host",
  templateStrings: "library or host", tplStringsDyn: "library or host", hostCall: "library or host",
  libCall: (r, cx) => {
    const fn = r["fn"] as string;
    const reads = PURE_LIB.test(fn) || (DYN_READER.test(fn) && fn !== "dyn.structuredClone");
    const given = operands(r).map(typeOf).find((t) => holds(cx, t));
    return reads && (!holds(cx, typeOf(r)) || given === undefined) ? null
      : given === undefined && !holds(cx, typeOf(r)) ? null : { kind: "library or host", from: given, to: typeOf(r) };
  },
  intrinsic: (r, cx) => (/^console\./.test(r["name"] as string) || !holds(cx, typeOf(r)) ? null : { kind: "library or host", to: typeOf(r) }),
};

/** Does the source have an object or list literal of exactly this extent? */
function literalAt(cx: WidthCx, loc: SrcLoc | undefined): boolean {
  if (loc === undefined) return false;
  const memo = cx.copyNotes!.literals;
  let at = memo.get(loc.file);
  if (at === undefined) {
    const file = cx.L.program.getSourceFile(loc.file);
    const found = new Set<string>();
    const walk = (n: ts.Node): void => {
      if (ts.isObjectLiteralExpression(n) || ts.isArrayLiteralExpression(n)) found.add(`${n.getStart()}:${n.getEnd()}`);
      ts.forEachChild(n, walk);
    };
    if (file !== undefined) walk(file);
    memo.set(loc.file, (at = file === undefined ? null : found));
  }
  return at?.has(`${loc.start}:${loc.end}`) === true;
}

/** The property names of every object that a pattern of the program takes a
 * rest of (`const { a, ...r } = b`), asked of the checker: the IR of a rest that
 * takes every field shows nothing of its source (#312). null: one whose names
 * are not known, as that of an assignment (`({ a, ...r } = b)`) always. */
export function restSources(cx: WidthCx): (ReadonlySet<string> | null)[] {
  const { L } = cx;
  const out: (ReadonlySet<string> | null)[] = [];
  const spreads = (n: ts.Node): boolean => ts.isSpreadAssignment(n) || ts.forEachChild(n, (c) => spreads(c) || undefined) === true;
  const walk = (n: ts.Node): void => {
    let target: ts.Node | undefined = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? n.left : ts.isForOfStatement(n) ? n.initializer : undefined;
    while (target !== undefined && ts.isParenthesizedExpression(target)) target = target.expression;
    if (target !== undefined && (ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target)) && spreads(target)) out.push(null);
    if (ts.isObjectBindingPattern(n) && n.elements.some((e) => e.dotDotDotToken !== undefined)) {
      const t = L.checker.getTypeAtLocation(n);
      for (const arm of t.isUnionType() ? t.getTypes() : [t]) {
        const known = (arm.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0;
        out.push(known ? new Set(L.checker.getPropertiesOfType(arm).map((p) => p.name)) : null);
      }
    }
    ts.forEachChild(n, walk);
  };
  for (const f of new Set([...L.moduleOrder, L.entry])) if (!f.isDeclarationFile) walk(f);
  return out;
}

/** Does helper `name`'s body build an object, a list, a Map or a Set? */
export function buildsObject(cx: WidthCx, name: string): boolean {
  const memo = cx.copyNotes!.builds;
  const known = memo.get(name);
  if (known !== undefined) return known;
  const scan = (n: unknown): boolean => {
    if (n === null || typeof n !== "object") return false;
    if (Array.isArray(n)) return n.some(scan);
    const r = n as Node;
    if (["recordLit", "arrayLit", "arrayNewLen", "mapNew", "setNew", "dynObjLit", "dynArrLit"].includes(r["kind"] as string)) return true;
    return Object.keys(r).some((k) => k !== "type" && k !== "loc" && scan(r[k]));
  };
  const f = cx.byName.get(name);
  const out = f === undefined || scan(f.body);
  memo.set(name, out);
  return out;
}

/** What a call of `name` copies, itself (not what its body calls). */
function calledCopy(cx: WidthCx, name: string): CopyKind | null {
  if (isCopyHelper(name)) return programFn(cx, cx.curFn) || OWN_CODE.test(cx.curFn) ? "width" : "inside a copy";
  if (RETAG.test(name)) return "union retag";
  if (ADAPTED.test(name)) return "adapted function";
  if (programFn(cx, name) || OWN_CODE.test(name) || PASS_THROUGH.test(name) || cx.classPrefixes.some((p) => name.startsWith(p))) return null;
  // One that is given nothing that can hold an object has none to copy.
  const f = cx.byName.get(name);
  if (f !== undefined && !f.params.some((p) => holds(cx, p.type))) return null;
  // (Key order bookkeeping makes lists of numbers no program sees.)
  return ORDER_HELPER.test(name) || NODE_BUILDS.test(name) || BUILDER.test(name) || !buildsObject(cx, name) ? null : "helper";
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V): void => {
  const at = m.get(k);
  if (at === undefined) m.set(k, [v]);
  else at.push(v);
};

/** Notes the copies node `r` makes, and what it says of the types it touches.
 * `site`: what the collection noted of it. */
export function noteCopyNode(cx: WidthCx, r: Node, site?: Site): void {
  const notes = cx.copyNotes!;
  const add = (p: CopyPlace): void => {
    notes.places.push(p);
    push(notes.within, p.where, p);
    if (p.callee !== undefined) push(notes.callers, p.callee, p);
  };
  const kind = r["kind"] as Kind;
  const entry = COPIES[kind] as Entry | undefined;
  const at = { node: r, where: cx.curFn };
  if (typeof entry === "function") {
    const found = entry(r, cx);
    if (found !== null) add({ from: undefined, to: undefined, ...found, ...at });
  } else if (entry !== null) {
    const given = operands(r).map(typeOf).find((t) => holds(cx, t));
    if (given !== undefined || holds(cx, typeOf(r))) add({ kind: entry ?? "helper", from: given, to: typeOf(r), ...at });
  }
  // A helper called by name, or named by a node that calls it itself.
  for (const k of Object.keys(r)) {
    const name = r[k];
    if (typeof name !== "string" || k === "kind" || k === "fnName" || !name.startsWith("%") || (k !== "callee" && !cx.byName.has(name))) continue;
    const copy = calledCopy(cx, name);
    const f = cx.byName.get(name);
    if (copy === null) continue;
    const arg = k === "callee" ? (r["args"] as IrExpr[] | undefined)?.[0] : operands(r)[0];
    add({ kind: copy, callee: name, from: f?.params[0]?.type ?? typeOf(arg), to: f?.returnType ?? typeOf(r), ...(site === undefined ? {} : { site }), ...at });
  }
  if (kind === "upcast" || kind === "downcast" || kind === "present" || kind === "tupleOpen" || kind === "typedIntegrity") {
    const from = typeOf(r["value"] ?? r["tuple"]);
    const to = typeOf(r);
    if (from !== undefined && to !== undefined && tkey(from) !== tkey(to)) notes.same.push([from, to]);
  }
  if (kind === "arrayGet" || kind === "slotUndef" || kind === "recordKeyGet") {
    const t = typeOf(r);
    if (t !== undefined && holds(cx, t)) notes.missing.push(t);
  }
}

/** Notes an operation that the closed table of width-unseen.ts does not know:
 * it may do anything to what it is given and answers. */
export function noteMet(cx: WidthCx, r: Node): void {
  for (const t of [typeOf(r), ...operands(r).map(typeOf)]) {
    if (holds(cx, t)) cx.copyNotes!.met.push({ t: t!, why: `'${r["kind"] as string}${typeof (r["fn"] ?? r["callee"]) === "string" ? ` ${(r["fn"] ?? r["callee"]) as string}` : ""}' may do anything to it` });
  }
}

/** The bodies the collection doesn't visit. */
export function noteSkippedBodies(cx: WidthCx): void {
  const walk = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    const r = n as Node;
    if (typeof r["kind"] === "string") noteCopyNode(cx, r);
    for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") walk(r[k]);
  };
  for (const f of cx.functions) {
    if (!isCopyHelper(f.name) && !PASS_THROUGH.test(f.name)) continue;
    cx.curFn = f.name;
    walk(f.body);
  }
}
