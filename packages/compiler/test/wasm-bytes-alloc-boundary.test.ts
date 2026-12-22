/* GH #901: every `$bytes` struct of a module is made by one function,
 * BytesBuilder.alloc (typedarrays.ts), whose required kind says what the
 * program gets for the value in Node. A site that built the struct itself
 * would make a value of no stated kind. Three guards:
 *
 *  1. the type checker: `$bytes`'s type index is a BytesStructType, which
 *     Code.structNew and the DSL's `new_` do not take
 *     (codeb/bytes-struct.ts). `pnpm typecheck` and the build run it;
 *  2. Code.structNew refuses the index while a module is emitted, for a
 *     site the types cannot see (below);
 *  3. a source lint: nothing declares the index as a plain number, which
 *     would hide it from guard 1, and only the allocator names the
 *     instruction that skips guard 2 (below). */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Code } from "../src/backend/wasm/code.js";
import { addZeroTailType, swapZeroTailTypes } from "../src/backend/wasm/codeb/state.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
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
  expect(messages(checkCollectionExprs, { ...view, method: "subarray" } as IrExpr)).toContain("bytesIntrinsic subarray with a kind of result");

  const encoded: IrExpr = { kind: "libCall", fn: "buffer.fromStr", args: [text, text], bytesKind: "internal", type: BYTES_U8, loc };
  expect(messages(checkLibCallExpr, encoded)).toEqual([]);
  expect(messages(checkLibCallExpr, { ...encoded, bytesKind: undefined } as unknown as IrExpr)).toEqual(["libCall buffer.fromStr without a kind of bytes result"]);
  expect(messages(checkLibCallExpr, { ...encoded, fn: "ab.bufferFrom" } as IrExpr)).toContain("libCall ab.bufferFrom with a kind of bytes result");
});
