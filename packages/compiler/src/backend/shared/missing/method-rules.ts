/* The rule for the receiver of each intrinsic method, over the closed
 * method lists: a new method without an entry does not compile. Then the
 * rule for a Map's or Set's arguments. */
import {
  WEAK_MAP_KEY_MSG, WEAK_SET_MSG,
  type IrArrIntrinsicMethod, type IrBytesIntrinsicMethod, type IrMapIntrinsicMethod, type IrRegexIntrinsicMethod, type IrSetIntrinsicMethod,
  type IrStrIntrinsicMethod, type IrType,
} from "../../../ir/nodes.js";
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
  ...every("unreviewed", ["pushSpread", "sort", "toSorted", "typedSort"]),
};

export const STR_RULES: Record<IrStrIntrinsicMethod, Rule> = every("own", [
  "length", "charCodeAt", "charAt", "indexOf", "includes", "startsWith", "endsWith", "slice", "substring", "repeat",
  "trim", "trimStart", "trimEnd", "split", "padStart", "padEnd", "toLowerCase", "toUpperCase", "isWellFormed",
  "toWellFormed", "localeCompare", "localeCompareBase", "cpAt",
]);

export const REGEX_RULES: Record<IrRegexIntrinsicMethod, Rule> = every("unreviewed", [
  "test", "match", "matchAll", "matchAllInto", "groupNames", "search", "source", "flags", "replace", "replaceAll",
  "split", "matchInto", "exec", "execInto", "lastIndex", "setLastIndex", "collect", "collectAll", "splitLimit",
  "strReplace", "strReplaceAll", "strCollect", "strCollectAll",
]);

export const BYTES_RULES: Record<IrBytesIntrinsicMethod, Rule> = every("unreviewed", [
  "buffer", "length", "byteLength", "get", "slice", "subarray", "toReversed", "with", "join", "toArray", "setFrom",
  "setFromArray", "toString", "readNum", "writeNum", "readNumVar", "writeNumVar", "equals", "compareBuf", "indexOf",
  "lastIndexOf", "includes", "indexOfNum", "lastIndexOfNum", "includesNum", "fill", "fillNum", "fillStr", "fillElem",
  "copy", "swap16", "swap32", "swap64", "writeStr", "byteOffset", "isDataView", "dataViewNew", "dvGetUint8", "dvGetInt8",
  "dvGetUint16", "dvGetInt16", "dvGetUint32", "dvGetInt32", "dvGetFloat32", "dvGetFloat64", "dvGetBigUint64Number",
  "dvGetBigInt64Number", "dvSetUint8", "dvSetInt8", "dvSetUint16", "dvSetInt16", "dvSetUint32", "dvSetInt32",
  "dvSetFloat32", "dvSetFloat64",
]);
