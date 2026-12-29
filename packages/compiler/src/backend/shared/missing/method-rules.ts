/* The rule for the receiver of each intrinsic method, over the closed
 * method lists: a new method without an entry does not compile. Then the
 * rule for a Map's or Set's arguments. */
import {
  WEAK_MAP_KEY_MSG, WEAK_SET_MSG,
  type IrArrIntrinsicMethod, type IrBytesIntrinsicMethod, type IrMapIntrinsicMethod, type IrRegexIntrinsicMethod, type IrSetIntrinsicMethod,
  type IrStrIntrinsicMethod, type IrType,
} from "../../../ir/nodes.js";
import { argOf, ITERATING, NAMED_BY_THE_CALL, NEEDLE } from "./texts.js";
import { every, type Rule } from "./rule.js";

const read = (name: string): Rule => ({ read: name });

export const MAP_RULES: Record<IrMapIntrinsicMethod, Rule> = {
  get: read("get"),
  set: read("set"),
  has: read("has"),
  delete: read("delete"),
  size: read("size"),
  clear: read("clear"),
  // The hidden loops: the lowering tests the map once, before the loop.
  ...every("made", ["iterCount", "iterLive", "iterKey", "iterValue", "iterEnter", "iterExit"]),
};

export const SET_RULES: Record<IrSetIntrinsicMethod, Rule> = {
  add: read("add"),
  has: read("has"),
  delete: read("delete"),
  size: read("size"),
  clear: read("clear"),
  ...every("made", ["iterCount", "iterLive", "iterKey", "iterEnter", "iterExit"]),
  // A spread or Array.from, whose text the lowering gives.
  toArray: { stop: "iterating a Set-typed value holding undefined (Node throws a catchable TypeError — SEMANTICS.md S119 (a))" },
};

/** The rule for argument `i` of a Map's or Set's method. A missing key or
 * element is one like any other, but a weak collection takes none. A
 * missing object is stored there, as before. */
export function keyRule(method: IrMapIntrinsicMethod | IrSetIntrinsicMethod, of: IrType, i: number): Rule {
  if (i !== 0) return "answers";
  if (of.kind === "map" && of.weak === true && method === "set") return of.key.kind === "symbol" ? { late: WEAK_MAP_KEY_MSG } : "unreviewed";
  if (of.kind === "set" && of.weak === true && method === "add") return of.elem.kind === "symbol" ? { late: WEAK_SET_MSG } : "unreviewed";
  return "answers";
}

export const ARR_RULES: Record<IrArrIntrinsicMethod, Rule> = {
  ...every("own", ["length", "push", "pop", "indexOf", "includes", "join", "slice", "shift", "splice", "toReversed", "toSpliced", "with"]),
  // In the sort helpers, whose receiver the lowering tests at the call.
  ...every("made", ["sort", "toSorted"]),
  ...every("unreviewed", ["pushSpread", "typedSort"]),
};

export const STR_RULES: Record<IrStrIntrinsicMethod, Rule> = every("own", [
  "length", "charCodeAt", "charAt", "indexOf", "includes", "startsWith", "endsWith", "slice", "substring", "repeat",
  "trim", "trimStart", "trimEnd", "split", "padStart", "padEnd", "toLowerCase", "toUpperCase", "isWellFormed",
  "toWellFormed", "localeCompare", "localeCompareBase", "cpAt",
]);

export const REGEX_RULES: Record<IrRegexIntrinsicMethod, Rule> = {
  test: read("test"),
  exec: read("exec"),
  execInto: read("exec"),
  source: read("source"),
  flags: read("flags"),
  lastIndex: read("lastIndex"),
  setLastIndex: { text: "Cannot set properties of undefined (setting 'lastIndex')" },
  // Asked of a pattern that matched: one of undefined names no group.
  groupNames: { regex: "(?:)", flags: "" },
  // These have a string for a receiver, and the pattern as an argument.
  ...every("unreviewed", [
    "match", "matchAll", "matchAllInto", "search", "replace", "replaceAll", "split", "matchInto", "collect", "collectAll",
    "splitLimit", "strReplace", "strReplaceAll", "strCollect", "strCollectAll",
  ]),
};

/** A string method's missing pattern: Node reads no Symbol.replace (or
 * match, search, split) off undefined, and goes on with a pattern made
 * from it. `new RegExp(undefined)` is the empty one; replace looks for the
 * text "undefined"; split without a separator leaves the string whole, as
 * a class that matches nothing does. */
const PATTERN_RULES: Partial<Record<IrRegexIntrinsicMethod, Rule>> = {
  ...every({ regex: "(?:)", flags: "" }, ["match", "matchInto", "search"]),
  ...every({ regex: "(?:)", flags: "g" }, ["matchAll", "matchAllInto"]),
  ...every({ regex: "[]", flags: "" }, ["split", "splitLimit"]),
  ...every({ regex: "undefined", flags: "" }, ["replace", "collect"]),
  ...every({ regex: "undefined", flags: "g" }, ["replaceAll", "collectAll"]),
};

/** The rule for argument `i` of a regex intrinsic. */
export const patternRule = (method: IrRegexIntrinsicMethod, i: number): Rule => (i === 0 ? PATTERN_RULES[method] : undefined) ?? "unreviewed";

/** A DataView's accesses, by the name the program calls. */
const DATA_VIEW_METHODS = [
  ["dvGetUint8", "getUint8"], ["dvGetInt8", "getInt8"], ["dvGetUint16", "getUint16"], ["dvGetInt16", "getInt16"], ["dvGetUint32", "getUint32"],
  ["dvGetInt32", "getInt32"], ["dvGetFloat32", "getFloat32"], ["dvGetFloat64", "getFloat64"], ["dvGetBigUint64Number", "getBigUint64"],
  ["dvGetBigInt64Number", "getBigInt64"], ["dvSetUint8", "setUint8"], ["dvSetInt8", "setInt8"], ["dvSetUint16", "setUint16"], ["dvSetInt16", "setInt16"],
  ["dvSetUint32", "setUint32"], ["dvSetInt32", "setInt32"], ["dvSetFloat32", "setFloat32"], ["dvSetFloat64", "setFloat64"],
] as const satisfies readonly (readonly [IrBytesIntrinsicMethod, string])[];
type DataViewMethod = (typeof DATA_VIEW_METHODS)[number][0];

export const BYTES_RULES: Record<IrBytesIntrinsicMethod, Rule> = {
  length: read("length"),
  byteLength: read("byteLength"),
  byteOffset: read("byteOffset"),
  get: { element: "read" },
  ...Object.fromEntries(DATA_VIEW_METHODS.map(([method, name]) => [method, read(name)])) as Record<DataViewMethod, Rule>,
  ...Object.fromEntries((["buffer", "slice", "subarray", "toReversed", "with", "join", "toString", "equals", "copy", "swap16", "swap32", "swap64"] as const).map((name) => [name, read(name)])) as
    Record<"buffer" | "slice" | "subarray" | "toReversed" | "with" | "join" | "toString" | "equals" | "copy" | "swap16" | "swap32" | "swap64", Rule>,
  ...every(read("set"), ["setFrom", "setFromArray"]),
  compareBuf: read("compare"),
  ...every(read("indexOf"), ["indexOf", "indexOfNum"]),
  ...every(read("lastIndexOf"), ["lastIndexOf", "lastIndexOfNum"]),
  ...every(read("includes"), ["includes", "includesNum"]),
  ...every(read("fill"), ["fill", "fillNum", "fillStr", "fillElem"]),
  writeStr: read("write"),
  // `x.buffer` is the one way to it.
  dataViewNew: read("buffer"),
  // The lowering gives the text: the member is one of many names.
  ...every(NAMED_BY_THE_CALL, ["readNum", "writeNum", "readNumVar", "writeNumVar"]),
  // A spread, a rest or Array.from, whose text the lowering gives.
  ...every(ITERATING, ["toArray", "isDataView"]),
};

/** The arguments of the typed array methods that take a reference. */
const BYTES_ARGUMENTS: ReadonlyMap<string, Rule> = new Map(Object.entries({
  ...every({ after: "Cannot convert undefined or null to object" }, ["setFrom", "setFromArray"]),
  equals: argOf("otherBuffer", "an instance of Buffer or Uint8Array"),
  ...every(argOf("target", "an instance of Buffer or Uint8Array"), ["compareBuf", "copy"]),
  ...every(NEEDLE, ["indexOf", "lastIndexOf", "includes"]),
  // undefined fills with zeros.
  fill: { zeros: 1 },
  fillStr: { str: "\0" },
  writeStr: { arg: "argument must be a string" },
  join: { str: "," },
} satisfies { [M in IrBytesIntrinsicMethod]?: Rule | (() => string) }));

/** The rule for argument `i` of a typed array's method. (Any further one of
 * a reference kind is a literal of the lowering's.) */
export const bytesArgRule = (method: IrBytesIntrinsicMethod, i: number): Rule => (i === 0 ? BYTES_ARGUMENTS.get(method) : undefined) ?? "made";
