/* SEMANTICS.md S153: the budget meter (backend/wasm/lib-passes.ts
 * meterBudget), executed on a hand-built module, apart from the emitter:
 *
 *   - a loop is charged once per iteration (its header runs each time);
 *   - a function that makes a call is charged once per entry, a leaf is not;
 *   - a bulk instruction is charged len >>> 6 before it runs;
 *   - running out calls the stop with the charging function's index;
 *   - unmetered functions and export wrappers (no entry charge) are left as
 *     the plan says;
 *   - a function keeps the budget in a local, but the count is exact
 *     wherever it can be seen: across calls into charging functions, at an
 *     import that reads it mid-call, after an early exit (a branch out of
 *     the function, `return`), across the function's own reads and writes
 *     of the global.
 *
 * The row tests (tests/library-wasm/p4-*) prove the same through the whole
 * compiler; this pins the arithmetic, which they see only masked. */
import { expect, test } from "vitest";
import { Code } from "../src/backend/wasm/code.js";
import { BULK_SHIFT, meterBudget } from "../src/backend/wasm/lib-passes.js";
import type { ByteWriter } from "../src/backend/wasm/bytes.js";
import { I32, I64, ModuleBuilder, type ValType } from "../src/backend/wasm/module.js";

interface Exports {
  spin(n: number): void;
  outer(n: number): void;
  leaf(n: number): void;
  wrapper(n: number): void;
  bulk(len: number): void;
  copy(len: number): void;
  plain(n: number): void;
  set(v: bigint): void;
  left(): bigint;
  who(): number;
  nest(n: number): void;
  early(n: number): void;
  ret(n: number): void;
  refill(n: number): void;
  probe(n: number): void;
  own(n: number): void;
  seen(): bigint;
  valued(n: number): number;
}

interface Built {
  bytes: Uint8Array;
  idx: Record<string, number>;
  stats: ReturnType<typeof meterBudget>;
}

/** What the `peek` import saw (the budget left, read mid-call). */
const peeked: bigint[] = [];
let peekInto: Exports | null = null;

function build(): Built {
  const mb = new ModuleBuilder();
  const peek = mb.importFunc("t", "peek", mb.funcType([], []));
  const i64g = (v: bigint) => (w: ByteWriter) => {
    w.u8(0x42);
    w.sleb64(v);
  };
  const fuel = mb.addGlobal(I64, true, i64g(0x7fff_ffff_ffff_ffffn));
  const whoG = mb.addGlobal(I32, true, (w) => {
    w.u8(0x41);
    w.sleb(-1);
  });
  const arr = mb.arrayType(I32, true);
  const seenG = mb.addGlobal(I64, true, i64g(-1n));
  const vI = mb.funcType([I32], []);
  const idx: Record<string, number> = {};
  const fn = (name: string, type: number, locals: ValType[], body: (c: Code) => void): number => {
    const i = mb.declareFunc(type, `%t.${name}`);
    const c = new Code();
    body(c);
    mb.setBody(i, locals, c.bytes());
    idx[name] = i;
    return i;
  };
  // the stop: records who ran out, then traps
  const fail = fn("fail", vI, [], (c) => {
    c.localGet(0);
    c.globalSet(whoG);
    c.unreachable();
  });
  // n iterations of a call-free loop
  const countDown = (c: Code): void => {
    c.loop();
    c.localGet(0);
    c.i32Const(1);
    c.i32Sub();
    c.localTee(0);
    c.brIf(0);
    c.end();
  };
  const spin = fn("spin", vI, [], countDown);
  const leaf = fn("leaf", vI, [], (c) => {
    c.localGet(0);
    c.drop();
  });
  // n calls of a leaf: n loop charges and one entry charge
  const callsLeaf = (c: Code): void => {
    c.loop();
    c.localGet(0);
    c.call(leaf);
    c.localGet(0);
    c.i32Const(1);
    c.i32Sub();
    c.localTee(0);
    c.brIf(0);
    c.end();
  };
  const outer = fn("outer", vI, [], callsLeaf);
  const wrapper = fn("wrapper", vI, [], callsLeaf);
  const plain = fn("plain", vI, [], callsLeaf);
  const bulk = fn("bulk", vI, [], (c) => {
    c.localGet(0);
    c.arrayNewDefault(arr);
    c.drop();
  });
  const copy = fn("copy", vI, [I32], (c) => {
    // a local after the parameter: the meter's count local comes after it
    c.localGet(0);
    c.localSet(1);
    c.localGet(1);
    c.arrayNewDefault(arr);
    c.i32Const(0);
    c.localGet(1);
    c.arrayNewDefault(arr);
    c.i32Const(0);
    c.localGet(1);
    c.arrayCopy(arr, arr);
  });
  // n calls of a function that charges (outer(3) costs 4)
  const nest = fn("nest", vI, [], (c) => {
    c.loop();
    c.i32Const(3);
    c.call(outer);
    c.localGet(0);
    c.i32Const(1);
    c.i32Sub();
    c.localTee(0);
    c.brIf(0);
    c.end();
  });
  // a loop left by a branch to the function's own label, or by `return`
  const leave = (c: Code, viaReturn: boolean): void => {
    c.loop();
    c.localGet(0);
    c.i32Eqz();
    if (viaReturn) {
      c.ifVoid();
      c.return_();
      c.end();
    } else c.brIf(1);
    c.localGet(0);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(0);
    c.br(0);
    c.end();
  };
  const early = fn("early", vI, [], (c) => leave(c, false));
  const ret = fn("ret", vI, [], (c) => leave(c, true));
  // n iterations, a reset of the budget to 100, n more
  const refill = fn("refill", vI, [I32], (c) => {
    c.localGet(0);
    c.localSet(1);
    countDown(c);
    c.i64Const(100n);
    c.globalSet(fuel);
    c.localGet(1);
    c.localSet(0);
    countDown(c);
  });
  // n iterations, the import (which reads the budget), n more
  const probe = fn("probe", vI, [I32], (c) => {
    c.localGet(0);
    c.localSet(1);
    countDown(c);
    c.call(peek);
    c.localGet(1);
    c.localSet(0);
    countDown(c);
  });
  // n iterations, then the function's own read of the budget
  const own = fn("own", vI, [], (c) => {
    countDown(c);
    c.globalGet(fuel);
    c.globalSet(seenG);
  });
  const seen = fn("seen", mb.funcType([], [I64]), [], (c) => c.globalGet(seenG));
  // a function with a result, left by a branch that carries it (the meter
  // wraps the body in a block of the function's results)
  const valued = fn("valued", mb.funcType([I32], [I32]), [], (c) => {
    c.loop();
    c.i32Const(7);
    c.localGet(0);
    c.i32Eqz();
    c.brIf(1);
    c.drop();
    c.localGet(0);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(0);
    c.br(0);
    c.end();
    c.i32Const(-1);
  });
  const set = fn("set", mb.funcType([I64], []), [], (c) => {
    c.localGet(0);
    c.globalSet(fuel);
  });
  const left = fn("left", mb.funcType([], [I64]), [], (c) => c.globalGet(fuel));
  const who = fn("who", mb.funcType([], [I32]), [], (c) => c.globalGet(whoG));
  for (const [name, i] of Object.entries({ spin, outer, leaf, wrapper, bulk, copy, plain, set, left, who, nest, early, ret, refill, probe, own, seen, valued })) mb.exportFunc(name, i);
  const stats = meterBudget(mb, {
    fuel,
    fail,
    unmetered: new Set([set, left, who, plain, seen]),
    noEntryCharge: new Set([wrapper]),
  });
  return { bytes: mb.emit(), idx, stats };
}

async function instance(): Promise<{ ex: Exports; idx: Record<string, number> }> {
  const { bytes, idx } = build();
  const { instance } = await WebAssembly.instantiate(bytes, {
    t: { peek: () => void peeked.push(peekInto!.left()) },
  });
  const ex = instance.exports as unknown as Exports;
  peekInto = ex;
  return { ex, idx };
}

/** What `f` cost. */
function cost(ex: Exports, f: () => void): bigint {
  ex.set(1_000_000n);
  f();
  return 1_000_000n - ex.left();
}

test("the meter rewrites what it should and counts its charges", () => {
  const { stats } = build();
  // spin, outer, wrapper, bulk, copy, nest, early, ret, refill, probe, own,
  // valued
  // (leaf: no call, loop or bulk; plain and the controls unmetered; fail is
  // the stop)
  expect(stats).toEqual({ functions: 12, entries: 3, loops: 12, bulk: 4 });
});

test("a loop costs one unit per iteration", async () => {
  const { ex } = await instance();
  expect(cost(ex, () => ex.spin(1))).toBe(1n);
  expect(cost(ex, () => ex.spin(10))).toBe(10n);
  expect(cost(ex, () => ex.spin(12345))).toBe(12345n);
});

test("a function that calls costs one unit per entry; a leaf costs nothing", async () => {
  const { ex } = await instance();
  expect(cost(ex, () => ex.leaf(5))).toBe(0n);
  expect(cost(ex, () => ex.outer(10))).toBe(11n);
  // an export wrapper: metered inside, not at its entry
  expect(cost(ex, () => ex.wrapper(10))).toBe(10n);
  // unmetered: left as it is
  expect(cost(ex, () => ex.plain(10))).toBe(0n);
});

test("a bulk instruction costs len >>> 6", async () => {
  const { ex } = await instance();
  expect(BULK_SHIFT).toBe(6);
  expect(cost(ex, () => ex.bulk(63))).toBe(0n);
  expect(cost(ex, () => ex.bulk(64))).toBe(1n);
  expect(cost(ex, () => ex.bulk(6400))).toBe(100n);
  // two array.new_default and an array.copy of the same length
  expect(cost(ex, () => ex.copy(640))).toBe(30n);
});

test("running out stops in the charging function, at an exact point", async () => {
  const { ex, idx } = await instance();
  // the budget covers exactly 10 iterations
  ex.set(10n);
  ex.spin(10);
  expect(ex.left()).toBe(0n);
  expect(ex.who()).toBe(-1);
  ex.set(10n);
  expect(() => ex.spin(11)).toThrow(WebAssembly.RuntimeError);
  expect(ex.who()).toBe(idx["spin"]);
  ex.set(5n);
  expect(() => ex.outer(10)).toThrow(WebAssembly.RuntimeError);
  expect(ex.who()).toBe(idx["outer"]);
  ex.set(99n);
  expect(() => ex.bulk(6400)).toThrow(WebAssembly.RuntimeError);
  expect(ex.who()).toBe(idx["bulk"]);
});

test("the cached budget is exact wherever it can be seen", async () => {
  const { ex } = await instance();
  // a call into a function that charges: one entry, n loop iterations, n
  // calls of outer(3) at 4 each
  expect(cost(ex, () => ex.nest(7))).toBe(1n + 7n + 7n * 4n);
  // left by a branch to the function's label, or by `return`: n + 1 headers
  expect(cost(ex, () => ex.early(9))).toBe(10n);
  expect(cost(ex, () => ex.ret(9))).toBe(10n);
  // the function's own write: what follows is charged against the new value
  ex.set(1_000_000n);
  ex.refill(30);
  expect(ex.left()).toBe(70n);
  // an import reading the budget mid-call sees the entry and the first loop
  peeked.length = 0;
  expect(cost(ex, () => ex.probe(20))).toBe(41n);
  expect(peeked).toEqual([1_000_000n - 21n]);
  // the function's own read
  ex.set(1_000_000n);
  ex.own(12);
  expect(ex.seen()).toBe(1_000_000n - 12n);
  // a result carried out by a branch to the function's label
  let got = 0;
  expect(cost(ex, () => void (got = ex.valued(6)))).toBe(7n);
  expect(got).toBe(7);
  // running out after a call into a charging function stops exactly
  ex.set(1n + 2n * 5n);
  ex.nest(2);
  expect(ex.left()).toBe(0n);
  ex.set(1n + 2n * 5n);
  expect(() => ex.nest(3)).toThrow(WebAssembly.RuntimeError);
});
