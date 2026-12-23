/* GH #901: every `$bytes` struct of a module is made by one function,
 * BytesBuilder.alloc (typedarrays.ts), whose required kind says what the
 * program gets for the value in Node. A site that built the struct itself
 * would make a value of no stated kind. Three guards:
 *
 *  1. the type checker: `$bytes`'s type index is a BytesStructType, which
 *     Code.structNew and the DSL's `new_` do not take
 *     (codeb/bytes-struct.ts). `pnpm typecheck` and the build run it;
 *  2. Code.structNew and structNewDefault refuse the index, and that of
 *     any subtype, while a module is emitted, for a site the types cannot
 *     see (below);
 *  3. a source lint: nothing declares the index as a plain number, which
 *     would hide it from guard 1, only the allocator names the
 *     instruction that skips guard 2, and the GC instructions written as
 *     raw bytes, which guard 2 does not see, are a pinned list (below). */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Code } from "../src/backend/wasm/code.js";
import { addZeroTailType, swapZeroTailTypes } from "../src/backend/wasm/codeb/state.js";
import { BytesMarkState } from "../src/backend/wasm/codeb/bytes-marks.js";
import type { BytesKind } from "../src/backend/wasm/codeb/bytes-struct.js";
import { I32, ModuleBuilder } from "../src/backend/wasm/module.js";
import { BytesBuilder, type BytesDeps } from "../src/backend/wasm/typedarrays.js";
import { BYTES_U8, STRING, type IrExpr, type SrcLoc } from "../src/ir/nodes.js";
import type { CheckCx } from "../src/ir/validate/context.js";
import { checkCollectionExprs } from "../src/ir/validate/expr-collections.js";
import { checkLibCallExpr } from "../src/ir/validate/expr-libcall.js";

const wasmDir = join(import.meta.dirname, "../src/backend/wasm");

/** The backend's source lines that match `re`, comments left out. */
function linesMatching(re: RegExp, except: readonly string[]): string[] {
  const hits: string[] = [];
  for (const f of readdirSync(wasmDir, { recursive: true, encoding: "utf8" })) {
    if (!f.endsWith(".ts") || except.includes(f)) continue;
    readFileSync(join(wasmDir, f), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (re.test(line) && !/^\s*(\/\/|\/?\*)/.test(line)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
      });
  }
  return hits;
}

let program: Map<number, number>;
beforeEach(() => {
  program = swapZeroTailTypes(new Map());
});
afterEach(() => {
  swapZeroTailTypes(program);
});

const builder = (): BytesBuilder => new BytesBuilder(new ModuleBuilder(), {} as BytesDeps);

test("Code.structNew refuses $bytes; alloc makes it, with the instruction structNew emits for any other struct", () => {
  const b = builder();
  const t = b.bytesType();
  expect(() => new Code().structNew(t as number)).toThrow(/direct struct\.new of \$bytes/);
  const made = new Code();
  b.alloc(made, "Buffer");
  swapZeroTailTypes(new Map());
  const plain = new Code();
  plain.structNew(t as number);
  expect(made.bytes()).toEqual(plain.bytes());
});

/** The opcodes `alloc` writes for `kind`, in a module with the marks. */
function markedAlloc(b: BytesBuilder, kind: BytesKind, proven?: "proven"): Uint8Array {
  const c = new Code();
  b.alloc(c, kind, proven);
  return Uint8Array.from(c.bytes());
}

/** `struct.new` of type `t`, as bytes. */
const structNewOf = (t: number): Uint8Array => Uint8Array.from([0xfb, 0x00, t]);

const endsWith = (code: Uint8Array, tail: Uint8Array): boolean => Buffer.from(code.subarray(-tail.length)).equals(Buffer.from(tail));

test("with the marks a Buffer, a DataView and a value of another's class are the subtype, the rest the plain struct", () => {
  const b = builder();
  b.withMarks(true);
  const plain = structNewOf(b.bytesType());
  // The subtype's second field: does the source prove the value a Buffer?
  const made = structNewOf(b.markedType());
  const marked = Uint8Array.from([0x41, 0, ...made]);
  expect(markedAlloc(b, "Uint8Array")).toEqual(plain);
  expect(markedAlloc(b, "internal")).toEqual(plain);
  expect(markedAlloc(b, "Buffer")).toEqual(Uint8Array.from([0x41, 1, ...marked]));
  expect(markedAlloc(b, "Buffer", "proven")).toEqual(Uint8Array.from([0x41, 1, 0x41, 1, ...made]));
  expect(markedAlloc(b, "DataView")).toEqual(Uint8Array.from([0x41, 2, ...marked]));
  expect(endsWith(markedAlloc(b, { receiver: 0 }), marked)).toBe(true);
  // structuredClone drops the Buffer's bit and keeps the DataView's.
  expect(endsWith(markedAlloc(b, { clone: 0 }), Uint8Array.from([0x41, 2, 0x71, ...marked]))).toBe(true);
});

test("the marked subtype's own fields come after the tails a $bytes may have", () => {
  const b = builder();
  b.withMarks(true);
  b.withIntegrityLevel();
  b.withProto();
  b.bytesType();
  expect(markedAlloc(b, "Buffer")).toEqual(Uint8Array.from([0x41, 0, 0xd0, 0x6d, 0x41, 1, 0x41, 0, ...structNewOf(b.markedType())]));
});

test("a module is judged by what it asked for: a mark matters where one is made and one is read", () => {
  const b = builder();
  b.alloc(new Code(), "Uint8Array");
  b.alloc(new Code(), { receiver: 0 });
  expect(b.marks.made).toBe(false);
  // A shared helper that hit the cache asked too.
  expect(b.marks.suffix("Buffer")).toBe("");
  expect(b.marks.made).toBe(true);
  expect(b.marks.misjudged).toBe(false);
  b.marks.read = true;
  expect(b.marks.misjudged).toBe(true);
  const live = new BytesMarkState(true);
  expect(live.suffix("Buffer")).not.toBe(live.suffix("Uint8Array"));
  expect(live.suffix("receiver")).not.toBe(live.suffix("Buffer"));
  expect(live.suffix("internal")).toBe(live.suffix("Uint8Array"));
});

test("Code.structNewDefault refuses $bytes", () => {
  const t = builder().bytesType();
  expect(() => new Code().structNewDefault(t as number)).toThrow(/direct struct\.new_default of \$bytes/);
  swapZeroTailTypes(new Map());
  expect(() => new Code().structNewDefault(t as number)).not.toThrow();
});

test("a subtype of $bytes is refused without being registered, and so is a subtype of that", () => {
  const b = builder();
  b.withMarks(true);
  const t = b.bytesType();
  const sub = b.mb.subStructType("sub", [...b.bytesFields(), { storage: I32, mutable: false }], t, false);
  const subsub = b.mb.subStructType("subsub", [...b.bytesFields(), { storage: I32, mutable: false }], sub);
  for (const s of [sub, subsub]) {
    expect(() => new Code().structNew(s)).toThrow(/direct struct\.new of \$bytes/);
    expect(() => new Code().structNewDefault(s)).toThrow(/direct struct\.new_default of \$bytes/);
  }
  const other = b.mb.openStructType("other", []);
  expect(() => new Code().structNew(b.mb.subStructType("otherSub", [], other))).not.toThrow();
});

test("the refusal survives the tails a $bytes may have", () => {
  const b = builder();
  b.withIntegrityLevel();
  b.withProto();
  const t = b.bytesType();
  addZeroTailType(t);
  expect(() => new Code().structNew(t as number)).toThrow(/direct struct\.new of \$bytes/);
});

test("lint: no declaration widens $bytes's type index to a number", () => {
  // idna's `bytesType` is url.ts's own i8 array.
  expect(linesMatching(/\bbytes(?:Struct)?Type(?:U8)?\??(?:\(\))?: (?:\(\) => )?number\b|\bBT(?:\(\))?: number\b/, ["url-idna.ts"])).toEqual([]);
});

test("lint: only the allocator names structNewOwn", () => {
  expect(linesMatching(/\bstructNewOwn\b/, ["codeb/gc.ts", "typedarrays.ts"])).toEqual([]);
});

test("lint: every GC instruction written as raw bytes has the form the next lint reads", () => {
  // The listed files hold tables, or the reader of finished modules.
  const others = ["regex-unicode-tables.ts", "casing-tables.ts", "llhttp-tables.ts", "lib-passes.ts"];
  const named = linesMatching(/\b(?:0x0*fb|251)\b/i, others).filter((l) => !l.startsWith("codeb/"));
  expect(named.filter((l) => !/: \w+\.u8\((?:0x0*fb|251)\);/i.test(l))).toEqual([]);
});

test("lint: no GC instruction written as raw bytes makes a $bytes", () => {
  // A global's initializer is written byte by byte, past Code. Each entry is
  // the file, the sub-opcode (0x00 and 0x01 are struct.new and
  // struct.new_default) and the type operand: a new one is added here only
  // after checking that its type is not $bytes or a subtype.
  const sites: string[] = [];
  for (const f of readdirSync(wasmDir, { recursive: true, encoding: "utf8" })) {
    if (!f.endsWith(".ts") || f.startsWith("codeb/")) continue;
    const text = readFileSync(join(wasmDir, f), "utf8");
    for (const m of text.matchAll(/\bu8\((?:0x0*fb|251)\);[^\n]*\n\s*(?:\w+\.uleb\((\w+)\);[^\n]*\n\s*\w+\.uleb\((\w+)\);)?/gi)) {
      sites.push(`${f} ${m[1]} ${m[2]}`);
    }
  }
  expect(sites.sort()).toEqual([
    "bigintb/forms.ts 0x00 big",
    "bigintb/forms.ts 0x08 ia",
    "box-intern.ts 0x00 dynT",
    "box-intern.ts 0x07 t",
    "classes.ts 0x00 ci",
    "classes.ts 0x00 vtt",
    "csubset.ts 0x08 T",
    "dynb/receiver-consts.ts 0x00 dynT",
    "jsonb/number.ts 0x08 t",
    "jsonb/sdc-shift.ts 0x07 t",
    "jsonb/sdc.ts 0x08 t",
    "shapes.ts 0x01 t",
    "unions.ts 0x00 base",
  ]);
});

/** The validator's messages for `e`, its operands taken as valid. */
function messages(check: (cx: CheckCx, e: IrExpr) => void, e: IrExpr): string[] {
  const out: string[] = [];
  const cx = { err: (m: string) => out.push(m), expectType: () => undefined, checkExpr: () => undefined };
  check(cx as unknown as CheckCx, e);
  return out;
}

test("the IR validator wants the kind where a node makes bytes, and only there", () => {
  const loc: SrcLoc = { file: "x.ts", start: 0, end: 0 };
  const text: IrExpr = { kind: "strLit", value: "utf8", type: STRING, loc };
  const bytes: IrExpr = { kind: "bytesNew", source: null, bytesKind: "Buffer", type: BYTES_U8, loc };
  expect(messages(checkCollectionExprs, bytes)).toEqual([]);
  expect(messages(checkCollectionExprs, { ...bytes, bytesKind: undefined } as unknown as IrExpr)).toEqual(["bytesNew without the kind of value it makes"]);

  const view: IrExpr = { kind: "bytesIntrinsic", method: "dataViewNew", receiver: bytes, args: [], bytesKind: "DataView", type: BYTES_U8, loc };
  expect(messages(checkCollectionExprs, view)).toEqual([]);
  expect(messages(checkCollectionExprs, { ...view, bytesKind: undefined } as unknown as IrExpr)).toEqual(["bytesIntrinsic dataViewNew without a kind of result"]);
  expect(messages(checkCollectionExprs, { ...view, bytesKind: "receiver" } as unknown as IrExpr)).toEqual(["bytesIntrinsic dataViewNew without a kind of result"]);
  expect(messages(checkCollectionExprs, { ...view, method: "subarray" } as unknown as IrExpr)).toContain("bytesIntrinsic subarray with a kind of result");

  const slice: IrExpr = { kind: "bytesIntrinsic", method: "slice", receiver: bytes, args: [], bytesKind: "receiver", type: BYTES_U8, loc };
  expect(messages(checkCollectionExprs, slice)).toEqual([]);
  expect(messages(checkCollectionExprs, { ...slice, bytesKind: "Uint8Array" } as IrExpr)).toEqual([]);
  expect(messages(checkCollectionExprs, { ...slice, bytesKind: undefined } as unknown as IrExpr)).toEqual(["bytesIntrinsic slice without a kind of result"]);

  const encoded: IrExpr = { kind: "libCall", fn: "buffer.fromStr", args: [text, text], bytesKind: "internal", type: BYTES_U8, loc };
  expect(messages(checkLibCallExpr, encoded)).toEqual([]);
  expect(messages(checkLibCallExpr, { ...encoded, bytesKind: undefined } as unknown as IrExpr)).toEqual(["libCall buffer.fromStr without a kind of bytes result"]);
  expect(messages(checkLibCallExpr, { ...encoded, fn: "ab.bufferFrom" } as IrExpr)).toContain("libCall ab.bufferFrom with a kind of bytes result");
});
