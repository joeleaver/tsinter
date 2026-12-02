/* The library's table (design §5.1 "calls into host or library code"): what
 * the library's functions do that may run the program's code or write what
 * it reads, by the class or namespace that declares them. A function not in
 * the table may call back everything. */

/** What a library function does beyond returning a value:
 * - `convert`: converts non-primitive arguments (ToPrimitive);
 * - `cb`: calls its function arguments now;
 * - `iterate`: iterates its first argument;
 * - `elements`: writes the receiver array's elements or `length`;
 * - `size`: changes the receiver collection's `size`;
 * - `lastIndex`: writes a RegExp's `lastIndex`;
 * - `getters`: reads every property of its object arguments;
 * - `members`: writes members of any name of its first argument;
 * - `toJSON`: calls `toJSON` methods;
 * - `then`: reads `then` of its argument;
 * - `cause`: reads `cause` of its second argument;
 * - `escape`: calls the receiver function through a value;
 * - `all`: anything. */
export type Behavior =
  | "convert" | "cb" | "iterate" | "elements" | "size" | "lastIndex" | "getters" | "members" | "toJSON" | "then"
  | "cause" | "escape" | "all";

export const T: Behavior[] = ["convert"];
export const NONE: Behavior[] = [];
export const CB: Behavior[] = ["cb"];

/** Methods of arrays, by name. */
const ARRAY: Record<string, Behavior[]> = {
  at: NONE, entries: NONE, flat: NONE, includes: NONE, indexOf: NONE, keys: NONE, lastIndexOf: NONE,
  slice: NONE, toReversed: NONE, toSpliced: NONE, values: NONE, with: NONE,
  every: CB, filter: CB, find: CB, findIndex: CB, findLast: CB, findLastIndex: CB,
  flatMap: CB, forEach: CB, map: CB, reduce: CB, reduceRight: CB, some: CB,
  join: T, toString: T, toSorted: ["cb", "convert"],
  concat: ["getters"],
  copyWithin: ["elements"], fill: ["elements"], pop: ["elements"], push: ["elements"], reverse: ["elements"],
  shift: ["elements"], splice: ["elements"], unshift: ["elements"], sort: ["elements", "cb", "convert"],
};
const MAP: Record<string, Behavior[]> = {
  get: NONE, has: NONE, keys: NONE, values: NONE, entries: NONE, forEach: CB,
  set: ["size"], delete: ["size"], clear: ["size"], add: ["size"],
};
const REGEXP: Record<string, Behavior[]> = { test: ["lastIndex", "convert"], exec: ["lastIndex", "convert"], toString: NONE };
const STRING: Record<string, Behavior[]> = {
  replace: ["cb", "lastIndex", "convert"], replaceAll: ["cb", "lastIndex", "convert"], match: ["lastIndex", "convert"],
  matchAll: ["lastIndex", "convert"], search: ["lastIndex", "convert"], split: ["lastIndex", "convert"],
};
const FUNCTION: Record<string, Behavior[]> = { call: ["escape"], apply: ["escape"], bind: NONE, toString: NONE };

/** Functions of the library's namespace objects and free functions, by
 * `Owner.name` (free functions by name alone). */
const STATIC: Record<string, Behavior[]> = {
  "Array.isArray": NONE, "Array.of": NONE, "Array.from": ["iterate", "cb"],
  "Object.keys": NONE, "Object.getOwnPropertyNames": NONE, "Object.freeze": NONE, "Object.isFrozen": NONE,
  "Object.seal": NONE, "Object.isSealed": NONE, "Object.preventExtensions": NONE, "Object.is": NONE,
  "Object.create": NONE, "Object.getPrototypeOf": NONE, "Object.hasOwn": ["convert"],
  "Object.values": ["getters"], "Object.entries": ["getters"], "Object.fromEntries": ["iterate"],
  "Object.assign": ["getters", "members"], "Object.setPrototypeOf": ["members"],
  "JSON.parse": ["convert", "cb"], "JSON.stringify": ["getters", "toJSON", "convert", "cb"],
  "Promise.resolve": ["then"], "Promise.reject": NONE,
  "Number.isInteger": NONE, "Number.isFinite": NONE, "Number.isNaN": NONE, "Number.isSafeInteger": NONE,
  "Number.parseFloat": T, "Number.parseInt": T, "String.fromCharCode": T, "String.fromCodePoint": T, "String.raw": T,
  "Symbol.for": T, "Symbol.keyFor": NONE, "Date.now": NONE, "Date.UTC": T, "Date.parse": T,
  "BigInt.asIntN": T, "BigInt.asUintN": T,
  "performance.now": NONE, "process.exit": T, "process.hrtime": NONE, "process.cwd": NONE, "process.uptime": NONE,
  "process.memoryUsage": NONE,
  "process.stdout.write": T, "process.stderr.write": T,
  parseInt: T, parseFloat: T, isNaN: T, isFinite: T, Number: T, String: T, Boolean: NONE, BigInt: T, Symbol: T,
  encodeURIComponent: T, decodeURIComponent: T, encodeURI: T, decodeURI: T, escape: T, unescape: T,
  atob: T, btoa: T, structuredClone: ["getters"], fetch: T,
};

/** A free function of the library, by name. */
export function staticFunction(name: string): Behavior[] | undefined {
  return entry(STATIC, name);
}

/** What constructing a library class does, by the class's name. */
export function construction(name: string): Behavior[] | undefined {
  return entry(NEW, name);
}

/** A table's own entry (never `Object.prototype`'s: `constructor`,
 * `toString`). */
function entry(table: Record<string, Behavior[]>, name: string): Behavior[] | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

/** Library classes `new` may construct, by what the constructor does. */
const NEW: Record<string, Behavior[]> = {
  Map: ["iterate"], Set: ["iterate"], WeakMap: ["iterate"], WeakSet: ["iterate"], Array: NONE, Object: NONE,
  Date: T, RegExp: T, URL: T, URLSearchParams: T, Promise: CB, WeakRef: NONE, ArrayBuffer: T, DataView: NONE,
  Error: ["convert", "cause"], TypeError: ["convert", "cause"], RangeError: ["convert", "cause"],
  SyntaxError: ["convert", "cause"], ReferenceError: ["convert", "cause"], EvalError: ["convert", "cause"],
  URIError: ["convert", "cause"], AggregateError: ["iterate", "convert", "cause"],
  TextEncoder: NONE, TextDecoder: T, AbortController: NONE,
  Int8Array: ["iterate"], Uint8Array: ["iterate"], Uint8ClampedArray: ["iterate"], Int16Array: ["iterate"],
  Uint16Array: ["iterate"], Int32Array: ["iterate"], Uint32Array: ["iterate"], Float32Array: ["iterate"],
  Float64Array: ["iterate"], BigInt64Array: ["iterate"], BigUint64Array: ["iterate"],
};

/** Library classes whose iteration runs only the library's code. */
export const SAFE_ITERABLES = new Set([
  "Map", "Set", "ReadonlyMap", "ReadonlySet", "MapIterator", "SetIterator", "ArrayIterator", "StringIterator",
  "RegExpStringIterator", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array",
  "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array", "String",
]);

const COLLECTIONS = new Set(["Map", "Set", "WeakMap", "WeakSet", "ReadonlyMap", "ReadonlySet"]);
const FUNCTIONS = new Set(["Function", "CallableFunction", "NewableFunction"]);
const PRIMITIVE_WRAPPERS = new Set(["Number", "Boolean", "BigInt", "Symbol"]);

/** A function of one of the library's namespace objects, by the dotted path
 * the program spells (`Math.max`, `process.stdout.write`); undefined when
 * the table does not list it. */
export function namespaceFunction(owner: string, name: string): Behavior[] | undefined {
  if (owner === "Math") return T;
  if (owner === "console") return ["convert", "getters"];
  return entry(STATIC, `${owner}.${name}`);
}

/** A method of a primitive (its wrapper's prototype). */
export function primitiveMethod(stringLike: boolean, name: string): Behavior[] {
  return stringLike ? (entry(STRING, name) ?? T) : T;
}

/** Where the library declares a function: the instance type of a global
 * interface or class, a class's statics, a namespace object (a `declare
 * namespace`, a module of the library), the global object, or anything
 * else (an object type with no name, a declaration inside a module). */
export type OwnerKind = "instance" | "statics" | "namespace" | "global" | "other";

/** What the library function `name` declared by this owner does; undefined
 * when the table does not list it. A program subclass of the library's
 * species classes changes what their methods call: none is listed then. */
export function ownerMethod(kind: OwnerKind, owner: string, name: string, builtinSubclass: boolean): Behavior[] | undefined {
  switch (kind) {
    case "global":
      return entry(STATIC, name);
    case "statics":
    case "namespace":
      return namespaceFunction(owner, name);
    case "other":
      return undefined;
    case "instance":
      break;
  }
  if (owner === "String") return primitiveMethod(true, name);
  if (PRIMITIVE_WRAPPERS.has(owner)) return T;
  if (owner === "Math") return T;
  if (owner === "Console") return namespaceFunction("console", name);
  if (owner === "JSON") return entry(STATIC, `JSON.${name}`);
  if (owner.endsWith("Constructor") && owner.length > "Constructor".length) {
    return entry(STATIC, `${owner.slice(0, -"Constructor".length)}.${name}`);
  }
  if (builtinSubclass) return undefined;
  if (owner === "Array" || owner === "ReadonlyArray") return entry(ARRAY, name);
  if (COLLECTIONS.has(owner)) return entry(MAP, name);
  if (owner === "RegExp") return entry(REGEXP, name);
  if (owner === "Date") return T;
  if (owner === "Promise") return name === "then" || name === "catch" || name === "finally" ? NONE : undefined;
  if (FUNCTIONS.has(owner)) return entry(FUNCTION, name);
  return undefined;
}
