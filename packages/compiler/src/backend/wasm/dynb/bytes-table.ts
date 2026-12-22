/* The members a typed array, Buffer or DataView inherits (Node v24), packed
 * into one byte table that a keyed read scans (bytes-members.ts). One table
 * and one loop, because a string constant and a comparison per name cost a
 * program that builds a byte array about 10 KB.
 *
 * An entry is: the number of leading characters it shares with the entry
 * before it; a byte of class (bits 0-1), kind (bits 2-4) and arity (bits
 * 5-7); then the rest of the name in ASCII, its last character with the high
 * bit set. */

/** The prototype that owns a member, nearest first for each receiver. */
export const PROTO_CLASSES = ["Buffer", "TypedArray", "DataView", "Object"] as const;
export type ProtoClass = (typeof PROTO_CLASSES)[number];

/** What a member is. Buffer's methods are JavaScript in Node, the others'
 * native; some of Buffer's are named differently from their key. */
export const KIND_NATIVE = 0;
export const KIND_JS = 1;
/** Buffer's method whose `name` is empty. */
export const KIND_JS_NAMELESS = 2;
/** Buffer's float methods: `readFloatLE` is named `readFloatForwards`, the
 * `BE` one `readFloatBackwards` (on a little-endian machine). */
export const KIND_JS_FLOAT = 3;
export const KIND_ACCESSOR = 4;
/** Buffer's `toLocaleString` is its `toString`. */
export const KIND_TO_STRING = 5;

/** Stands for the `I` of Buffer's `UInt`, whose `Uint` spelling is the same
 * function: it matches either letter. */
export const EITHER_I = 1;

interface Member {
  cls: ProtoClass;
  kind: number;
  arity: number;
  name: string;
}

const of = (cls: ProtoClass, kind: number, byArity: Record<number, string>): Member[] =>
  Object.entries(byArity).flatMap(([arity, names]) => names.split(" ").map((name) => ({ cls, kind, arity: Number(arity), name })));

const each = (ops: readonly string[], types: string): string => ops.flatMap((op) => types.split(" ").map((t) => op + t)).join(" ");

const MEMBERS: Member[] = [
  ...of("Buffer", KIND_JS, {
    0: `${each(["read"], "BigUInt64LE BigUInt64BE BigInt64LE BigInt64BE")} toJSON swap16 swap32 swap64`,
    1: `${each(["write"], "BigUInt64LE BigUInt64BE BigInt64LE BigInt64BE UInt32LE UInt16LE UInt8 UInt32BE UInt16BE Int32LE Int16LE Int8 Int32BE Int16BE")} equals`,
    2: `${each(["read"], "UIntLE UIntBE IntLE IntBE")} inspect subarray slice`,
    3: `${each(["write"], "UIntLE UIntBE IntLE IntBE")} toString indexOf lastIndexOf includes`,
    4: "copy fill write",
    5: "compare",
  }),
  ...of("Buffer", KIND_JS_NAMELESS, {
    1: each(["read"], "UInt32LE UInt16LE UInt8 UInt32BE UInt16BE Int32LE Int16LE Int8 Int32BE Int16BE"),
    2: each(["ascii", "base64", "base64url", "latin1", "hex", "ucs2", "utf8"], "Slice"),
    3: each(["ascii", "base64", "base64url", "latin1", "hex", "ucs2", "utf8"], "Write"),
  }),
  ...of("Buffer", KIND_JS_FLOAT, {
    0: each(["read"], "FloatLE FloatBE DoubleLE DoubleBE"),
    1: each(["write"], "FloatLE FloatBE DoubleLE DoubleBE"),
  }),
  ...of("Buffer", KIND_ACCESSOR, { 0: "parent offset" }),
  ...of("Buffer", KIND_TO_STRING, { 3: "toLocaleString" }),
  ...of("TypedArray", KIND_NATIVE, {
    0: "entries keys values reverse toReversed toLocaleString toString",
    1: "at every fill filter find findIndex findLast findLastIndex forEach includes indexOf join lastIndexOf map reduce reduceRight set some sort toSorted",
    2: "copyWithin slice subarray with",
  }),
  ...of("TypedArray", KIND_ACCESSOR, { 0: "buffer byteOffset" }),
  ...of("DataView", KIND_NATIVE, {
    1: each(["get"], "Int8 Uint8 Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64"),
    2: each(["set"], "Int8 Uint8 Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64"),
  }),
  ...of("DataView", KIND_ACCESSOR, { 0: "buffer byteOffset" }),
  ...of("Object", KIND_NATIVE, {
    0: "toString valueOf toLocaleString",
    1: "hasOwnProperty isPrototypeOf propertyIsEnumerable __lookupGetter__ __lookupSetter__",
    2: "__defineGetter__ __defineSetter__",
  }),
  ...of("Object", KIND_ACCESSOR, { 0: "__proto__" }),
];

const classRank = (m: Member): number => PROTO_CLASSES.indexOf(m.cls);

/** Nearest prototype first, so that a scan's first match is the member Node
 * finds; by name within one, so that neighbours share their beginnings. */
const ORDERED = MEMBERS.toSorted((a, b) => classRank(a) - classRank(b) || (a.name < b.name ? -1 : 1));

export const MEMBER_COUNT = ORDERED.length;

/** A member's position in the table: its identity at run time. */
export function memberOrdinal(cls: ProtoClass, name: string): number {
  const at = ORDERED.findIndex((m) => m.cls === cls && m.name === name);
  if (at < 0) throw new Error(`no ${cls}.prototype.${name} in the byte-array member table`);
  return at;
}

export function encodeMembers(): Uint8Array {
  const out: number[] = [];
  let before: number[] = [];
  for (const m of ORDERED) {
    const text = m.cls === "Buffer" ? m.name.replace("UInt", `U${String.fromCharCode(EITHER_I)}nt`) : m.name;
    const chars = Array.from(text, (ch) => ch.charCodeAt(0));
    let shared = 0;
    while (shared < chars.length - 1 && chars[shared] === before[shared]) shared++;
    out.push(shared, classRank(m) | (m.kind << 2) | (m.arity << 5), ...chars.slice(shared));
    out[out.length - 1]! |= 0x80;
    before = chars;
  }
  return Uint8Array.from(out);
}
