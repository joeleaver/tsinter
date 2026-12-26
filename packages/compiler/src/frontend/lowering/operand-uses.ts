/* What each IR node does to the values it is handed, for the judgement of
 * the function adapters that copy (adapter-copy-judge.ts; SEMANTICS.md S125
 * (Q)): what may be written while a method runs (write-reach.ts), and
 * whether every call of a method is one the source shows.
 *
 * One table, with an answer for every operand of every node kind. Its type
 * is computed from the IR's own (`Operands`), so a new node, or a new operand
 * of an old one, does not compile until it is answered here; the array
 * methods are listed the same way. The answer is about the operand's value
 * and everything inside it:
 *
 *   inert    neither it nor anything inside it is changed, and none of its
 *            functions is called; where it goes on, the types of the program
 *            still say what it is
 *   writes   this object itself is changed, nothing inside it
 *   calls    it is a function, called there
 *   escapes  as inert, but it goes on where the types no longer say what it
 *            is (a thrown value, a function under another type)
 *   open     anything
 *
 * `runs` is about the node itself: may it run code or write beyond what is
 * said of its operands? "asked": write-reach.ts looks. */
import type { IrArrIntrinsicMethod, IrExpr, IrFunction, IrStmt, IrType, SrcLoc } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { isScalar, PURE_LIB, tkey } from "./width-copy-tables.js";

export type Use = "inert" | "writes" | "calls" | "escapes" | "open";
export type Runs = "nothing" | "anything" | "asked";

type AnyNode = IrExpr | IrStmt;
type Kind = AnyNode["kind"];
type Of<K extends Kind> = Extract<AnyNode, { kind: K }>;
/** Is an expression in `V` (a node's own field), itself, in a list or in a
 * plain object of the node's? A type is none, and a statement's operands are
 * its own. */
type HoldsExpr<V> = V extends string | number | boolean | null | undefined | IrType ? never
  : V extends { kind: string; loc: SrcLoc } ? (V extends { type: IrType } ? true : never)
  : V extends readonly (infer U)[] ? HoldsExpr<U>
  : V extends object ? { [P in keyof V]: HoldsExpr<V[P]> }[keyof V]
  : never;
type OperandOf<N> = N extends unknown ? { [P in keyof N]-?: true extends HoldsExpr<N[P]> ? P : never }[keyof N] : never;
type Operands<K extends Kind> = Exclude<OperandOf<Of<K>>, "kind" | "loc" | "type" | undefined>;

/** What an answer may depend on. */
export interface Asked {
  /** Does a value of the type hold more than data (a class instance, a
   * function), whose own code a rendering may run? */
  holdsCode(t: IrType): boolean;
  /** Is the function's body among those looked at? */
  hasBody(fn: string): boolean;
}
type Answer<K extends Kind> = Use | ((n: Of<K>, at: IrExpr, asked: Asked) => Use);
type Table = { readonly [K in Kind]: { readonly runs: Runs } & { readonly [P in Operands<K>]: Answer<K> } };

/** Rendered: its own code may run, where it has any. */
const rendered = (_: unknown, at: IrExpr, asked: Asked): Use => (asked.holdsCode(at.type) ? "open" : "inert");
const NOTHING = { runs: "nothing" } as const;
const ANYTHING = { runs: "anything" } as const;

/** The array methods, by what they do to the receiver. */
const ARRAY_METHODS: { readonly [M in IrArrIntrinsicMethod]: "reads" | "renders" | "writes" } = {
  length: "reads", slice: "reads", indexOf: "reads", includes: "reads", toReversed: "reads", toSpliced: "reads", with: "reads", toSorted: "reads",
  join: "renders",
  push: "writes", pushSpread: "writes", pop: "writes", shift: "writes", splice: "writes", sort: "writes", typedSort: "writes",
};

export const USES: Table = {
  // ── statements ────────────────────────────────────────────────────
  varDecl: { ...NOTHING, init: "inert" },
  assign: { ...NOTHING, value: "inert" },
  exprStmt: { ...NOTHING, expr: "inert" },
  if: { ...NOTHING, cond: "inert" },
  while: { ...NOTHING, cond: "inert" },
  doWhile: { ...NOTHING, cond: "inert" },
  switch: { ...NOTHING, disc: "inert", cases: "inert" },
  for: { ...NOTHING, cond: "inert" },
  arraySet: { ...NOTHING, arr: "writes", index: "inert", value: "inert" },
  bytesSet: { ...NOTHING, arr: "writes", index: "inert", value: "inert" },
  // (Anything but an array or a string is walked by its own code.)
  forOf: { ...NOTHING, iterable: (_, at) => (at.type.kind === "array" || at.type.kind === "string" ? "inert" : "open") },
  return: { ...NOTHING, value: "inert", park: "inert" },
  fieldSet: { ...NOTHING, obj: "writes", value: "inert" },
  recordSet: { runs: "asked", obj: "writes", value: "inert" },
  recordKeySet: { ...NOTHING, obj: "writes", key: "inert", value: "inert" },
  recordKeyDelete: { ...NOTHING, obj: "writes", key: "inert" },
  // (The own-key order kept beside a record's fields is part of the write or
  // the literal it belongs to.)
  recordOrderSet: { ...NOTHING, obj: "inert", value: "inert" },
  break: NOTHING,
  continue: NOTHING,
  block: NOTHING,
  throw: { ...NOTHING, value: "escapes" },
  runtimeFence: { ...NOTHING, line: "inert", parts: "inert", underSharedArm: "inert" },
  rethrow: NOTHING,
  tryCatch: NOTHING,
  // ── literals, names, operators ────────────────────────────────────
  numLit: { ...NOTHING, tupleOf: "inert" },
  strLit: NOTHING,
  boolLit: NOTHING,
  unitLit: NOTHING,
  slotUndef: NOTHING,
  isUndef: { ...NOTHING, operand: "inert" },
  arrHasUndef: { ...NOTHING, arr: "inert" },
  varRef: NOTHING,
  bin: { ...NOTHING, left: "inert", right: "inert" },
  unary: { ...NOTHING, operand: "inert" },
  incDec: NOTHING,
  fieldIncDec: { ...NOTHING, obj: "writes" },
  assignExpr: { ...NOTHING, value: "inert" },
  toBool: { ...NOTHING, operand: "inert" },
  logical: { ...NOTHING, left: "inert", right: "inert" },
  strConcat: { ...NOTHING, left: rendered, right: rendered, undefNaN: "inert" },
  strEq: { ...NOTHING, left: "inert", right: "inert" },
  strCmp: { ...NOTHING, left: "inert", right: "inert" },
  toString: { ...NOTHING, operand: rendered },
  ternary: { ...NOTHING, cond: "inert", then: "inert", else_: "inert" },
  nullish: { ...NOTHING, left: "inert", right: "inert" },
  orDefault: { ...NOTHING, left: "inert", right: "inert" },
  optChain: { ...NOTHING, receiver: "inert", body: "inert" },
  chainRecv: NOTHING,
  seqExpr: { ...NOTHING, result: "inert" },
  // ── strings, arrays, bytes, maps, sets ────────────────────────────
  strIntrinsic: { ...NOTHING, receiver: "inert", args: rendered, wholeIndex: "inert" },
  regexLit: NOTHING,
  templateStrings: NOTHING,
  tplStringsDyn: ANYTHING,
  regexIntrinsic: { ...NOTHING, receiver: "writes", args: rendered }, // (its lastIndex)
  arrayLit: { ...NOTHING, elems: "inert", sameTuple: "escapes" }, // (the tuple, as an array)
  arrayNewLen: { ...NOTHING, length: "inert" },
  arrayGet: { ...NOTHING, arr: "inert", index: "inert" },
  arrIntrinsic: {
    ...NOTHING,
    receiver: (n, at, asked) => {
      const does = ARRAY_METHODS[n.method];
      return does === "writes" ? "writes" : does === "renders" ? rendered(n, at, asked) : "inert";
    },
    args: (_, at) => (at.type.kind === "func" ? "calls" : "inert"),
  },
  bytesNew: { ...NOTHING, source: "inert" },
  bytesIntrinsic: { ...NOTHING, receiver: "writes", args: "inert" },
  mapNew: { ...NOTHING, seed: "inert" },
  mapIntrinsic: { ...NOTHING, receiver: "writes", args: "inert" },
  setNew: { ...NOTHING, seed: (_, at) => (at.type.kind === "array" ? "inert" : "open") },
  setIntrinsic: { ...NOTHING, receiver: "writes", args: "inert" },
  // ── functions, promises, generators ───────────────────────────────
  // (A body that is looked at says itself what becomes of its parameters.)
  call: { runs: "asked", args: (n, _, asked) => (asked.hasBody(n.callee) ? "inert" : "open") },
  hostCall: { ...ANYTHING, args: "open" },
  closure: { runs: "asked" },
  callValue: { ...NOTHING, callee: "calls", args: "inert" },
  selfRef: NOTHING,
  yieldExpr: { ...ANYTHING, value: "inert" },
  genResume: { ...ANYTHING, gen: "open", arg: "open" },
  awaitExpr: { ...NOTHING, value: "inert" },
  awaitUnionExpr: { ...ANYTHING, value: "open" },
  newPromise: { ...ANYTHING, executor: "open" },
  asyncDelegate: { ...ANYTHING, executor: "open" },
  promiseWithResolvers: ANYTHING,
  // ── classes and records ───────────────────────────────────────────
  tupleOpen: { ...ANYTHING, tuple: "open" },
  tupleLength: { ...NOTHING, tuple: "inert" },
  lengthHeld: { ...NOTHING, value: "inert" },
  tupleCheck: { ...NOTHING, tuple: "inert" },
  new: { runs: "asked", args: (n, _, asked) => (asked.hasBody(`%${n.className}.constructor`) ? "inert" : "open") },
  classRef: NOTHING,
  newValue: { ...ANYTHING, callee: "open", args: "open" },
  instanceOfValue: { ...ANYTHING, value: "open", classValue: "open" },
  upcast: { ...NOTHING, value: "inert" },
  promiseVoidWiden: { ...ANYTHING, value: "escapes" },
  arityWiden: { ...NOTHING, value: "escapes" },
  downcast: { ...NOTHING, value: "inert" },
  instanceOf: { ...NOTHING, value: "inert" },
  virtualCall: { runs: "asked", args: "inert" },
  typedIntegrity: { ...ANYTHING, value: "open" },
  typedLevel: { ...ANYTHING, value: "open" },
  recordProto: { ...ANYTHING, value: "open" },
  copyOrigin: { ...ANYTHING, value: "open", origin: "open" },
  voidResolve: { ...ANYTHING, fn: "open", executor: "open" },
  typedDefined: { ...ANYTHING, value: "open" },
  arrExtras: { ...ANYTHING, value: "open", table: "open" },
  fieldGet: { ...NOTHING, obj: "inert" },
  recordLit: { ...NOTHING, fields: "inert" },
  recordGet: { runs: "asked", obj: "inert" },
  recordKeyGet: { ...NOTHING, obj: "inert", key: "inert" },
  recordOvfKeys: { ...NOTHING, obj: "inert" },
  recordOrder: { ...NOTHING, obj: "inert" },
  // ── unions and caught values ──────────────────────────────────────
  unionWrap: { ...NOTHING, value: "inert" },
  unionNarrow: { ...NOTHING, value: "inert" },
  unionDisc: { ...NOTHING, value: "inert" },
  unionKeyGet: { ...NOTHING, key: "inert", value: "inert" },
  unionIsTag: { ...NOTHING, value: "inert" },
  unionEq: { ...NOTHING, left: "inert", right: "inert" },
  caughtTest: { ...NOTHING, value: "inert" },
  caughtNarrow: { ...NOTHING, value: "inert" },
  caughtCheck: { ...NOTHING, value: "inert" },
  caughtToDyn: { ...ANYTHING, value: "open" },
  // ── the runtime, the host, dynamic code ───────────────────────────
  intrinsic: {
    runs: "asked",
    args: (n, at, asked) => (n.name === "promise.resolve" ? "inert" : /^console\./.test(n.name) ? rendered(n, at, asked) : "open"),
  },
  libCall: { runs: "asked", args: (n, at, asked) => (PURE_LIB.test(n.fn) ? rendered(n, at, asked) : "open") },
  jsonStringify: { ...NOTHING, value: rendered },
  dynFrom: { ...NOTHING, value: "open", fnNameKey: "inert" },
  dynFromJsval: { ...ANYTHING, value: "open" },
  dynCall: { ...ANYTHING, callee: "open", args: "open" },
  dynInvoke: { ...ANYTHING, recv: "open", args: "open" },
  dynArrLit: { ...ANYTHING, elems: "open" },
  dynObjLit: { ...ANYTHING, fields: "open" },
  dynTest: { ...ANYTHING, value: "open" },
  dynKeyGet: { ...ANYTHING, key: "open", value: "open" },
  dynHasKey: { ...ANYTHING, value: "open" },
  dynScalarEq: { ...ANYTHING, left: "open", right: "open" },
  dynDestrCheck: { ...ANYTHING, value: "open" },
  dynIterN: { ...ANYTHING, value: "open" },
  dynCheck: { ...ANYTHING, value: "open" },
  jsMarshal: { ...ANYTHING, value: "open" },
  jsOp: { ...ANYTHING, args: "open" },
  jsExit: { ...ANYTHING, value: "open" },
  jsView: { ...ANYTHING, value: "open", fns: "open", integ: "open", inherited: "open" },
  jsUnview: { ...ANYTHING, value: "open" },
  jsViewOfClass: { ...ANYTHING, value: "open" },
  jsHoldsPromise: { ...ANYTHING, value: "open" },
  jsFits: { ...ANYTHING, value: "open" },
  jsBridgePromise: { ...ANYTHING, value: "open" },
};

export type Node = Record<string, unknown>;
type Row = { readonly runs: Runs } & Readonly<Record<string, Use | ((n: Node, at: IrExpr, asked: Asked) => Use)>>;
const rowOf = (n: Node): Row | undefined => (USES as unknown as Readonly<Record<string, Row>>)[n["kind"] as string];

/** What the node `up` does with the operand `at` it has under `key`. */
export function useOf(up: Node, key: string, at: IrExpr, asked: Asked): Use {
  const answer = rowOf(up)?.[key];
  return answer === undefined ? "open" : typeof answer === "function" ? answer(up, at, asked) : (answer as Use);
}

export const runsOf = (n: Node): Runs => rowOf(n)?.runs ?? "anything";

const isNode = (n: unknown): n is Node => n !== null && typeof n === "object" && typeof (n as Node)["kind"] === "string" && (n as Node)["loc"] !== undefined;

/** Visits every node under `body`, and every operand with the node that
 * takes it and the key it is under (a field's value stands under "fields", a
 * seed's under "seed"). */
export function eachOperand(body: unknown, visit: (at: IrExpr, up: Node, key: string) => void, node?: (n: Node) => void): void {
  const go = (n: unknown, up: Node | null, key: string): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) go(x, up, key);
      return;
    }
    const r = n as Node;
    const own = isNode(r);
    if (own) {
      node?.(r);
      if (up !== null && r["type"] !== undefined) visit(r as unknown as IrExpr, up, key);
    }
    for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") go(r[k], own ? r : up, own ? k : key);
  };
  go(body, null, "");
}

/** The single types a value of type `t` may have. */
export function armsOf(L: Lowerer, t: IrType): readonly IrType[] {
  return t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t];
}

/** The types directly inside a value of type `t`. */
function innerTypes(L: Lowerer, t: IrType): IrType[] {
  switch (t.kind) {
    case "record": {
      const s = L.shapes.get(t.shapeId);
      return [...(s?.fields ?? []).map((f) => f.type), ...(s?.indexValue ? [s.indexValue] : [])];
    }
    case "object": {
      // (An instance may be a subclass's.)
      const out: IrType[] = [];
      for (const [name, info] of L.classes) {
        if (name !== t.className && !L.isSubclassOf(name, t.className) && !L.isSubclassOf(t.className, name)) continue;
        out.push(...info.fields.values());
      }
      return out;
    }
    case "union":
      return [...armsOf(L, t)];
    case "func":
      return [...t.params, t.ret];
    default:
      return Object.values(t as unknown as Node).filter((v): v is IrType => v !== null && typeof v === "object" && typeof (v as Node)["kind"] === "string");
  }
}

/** `types` and every type inside them, at any depth, by key. */
function closureOf(L: Lowerer, types: Iterable<IrType>): Map<string, IrType> {
  const seen = new Map<string, IrType>();
  const queue = [...types];
  for (let t = queue.pop(); t !== undefined; t = queue.pop()) {
    const k = tkey(t);
    if (seen.has(k)) continue;
    seen.set(k, t);
    queue.push(...innerTypes(L, t));
  }
  return seen;
}

const DATA: ReadonlySet<string> = new Set(["record", "array", "union"]);

export function askedOf(L: Lowerer, byName: ReadonlyMap<string, IrFunction>): Asked {
  const known = new Map<string, boolean>();
  const holdsCode = (t: IrType): boolean => {
    if (isScalar(t)) return false;
    let holds = known.get(tkey(t));
    if (holds === undefined) {
      holds = [...closureOf(L, [t]).values()].some((x) => !isScalar(x) && !DATA.has(x.kind));
      known.set(tkey(t), holds);
    }
    return holds;
  };
  return { holdsCode, hasBody: (fn) => byName.has(fn) };
}

/** What the whole program does with the values of each type, by key. */
export interface TypeUses {
  /** Some value of the type is written to. */
  readonly written: ReadonlySet<string>;
  /** Some value of the type, or one it is inside at any depth, goes where
   * nothing is known of it. */
  readonly lost: ReadonlyMap<string, IrType>;
}

export function typeUses(L: Lowerer, functions: readonly IrFunction[], asked: Asked): TypeUses {
  const written = new Set<string>();
  const lost = new Map<string, IrType>();
  for (const f of functions) {
    eachOperand(f.body, (at, up, key) => {
      if (isScalar(at.type)) return;
      const use = useOf(up, key, at, asked);
      if (use === "writes") for (const a of armsOf(L, at.type)) written.add(tkey(a));
      else if (use === "open" || use === "escapes") lost.set(tkey(at.type), at.type);
    });
  }
  return { written, lost: closureOf(L, lost.values()) };
}
