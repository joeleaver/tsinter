/* util.inspect's render buffer (inspect-buffer.ts), built directly through
 * ModuleBuilder the way wasm-casing.test.ts builds its module: the region
 * stack with references and pieces, and the measure that keeps rendering
 * LINEAR in its output — every code unit the buffer writes or copies is
 * counted through the test-only `unitCounter` global, so a regression to
 * copying each subtree at every level shows as a count, not as a time.
 *
 * The nesting the tests drive is the shape `%w.insp.endV` gives a
 * multi-line composite (`{`, newline and indent, the child, newline,
 * indent, `}`), so a chain of them is the S029 chain the walker renders. */
import { describe, expect, test } from "vitest";
import { Code } from "../src/backend/wasm/code.js";
import { InspBuffer } from "../src/backend/wasm/inspect-buffer.js";
import { I32, ModuleBuilder, type ValType } from "../src/backend/wasm/module.js";

type Ref = object;

interface Exports {
  mark: () => number;
  putc: (unit: number) => void;
  puts: (v: Ref) => void;
  spaces: (n: number) => void;
  take: (mark: number) => Ref;
  takeV: (mark: number) => Ref;
  flat: (v: Ref) => Ref;
  vlen: (v: Ref) => number;
  at: (s: Ref, i: number) => number;
  units: () => number;
  setFrames: (n: number) => void;
}

async function build(): Promise<Exports> {
  const mb = new ModuleBuilder();
  const strType = mb.arrayType("i16", true);
  const strRef: ValType = { kind: "ref", nullable: true, typeIndex: strType };
  const zero = (): number =>
    mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
  const frames = zero();
  const units = zero();
  const fns = new Map<string, number>();
  const ib = new InspBuffer(mb, {
    cached: (name, params, results, body) => {
      const hit = fns.get(name);
      if (hit !== undefined) return hit;
      const idx = mb.declareFunc(mb.funcType(params, results), `%w.insp.${name}`);
      fns.set(name, idx);
      body(idx);
      return idx;
    },
    strType: () => strType,
    strRef: () => strRef,
    framesGlobal: () => frames,
    unitCounter: () => units,
  });
  const fn = (name: string, params: ValType[], results: ValType[], body: (c: Code) => void): void => {
    const idx = mb.declareFunc(mb.funcType(params, results), name);
    const c = new Code();
    body(c);
    mb.setBody(idx, [], c.bytes());
    mb.exportFunc(name, idx);
  };
  fn("mark", [], [I32], (c) => c.globalGet(ib.len()));
  fn("units", [], [I32], (c) => c.globalGet(units));
  fn("setFrames", [I32], [], (c) => {
    c.localGet(0);
    c.globalSet(frames);
  });
  fn("at", [strRef, I32], [I32], (c) => {
    c.localGet(0);
    c.localGet(1);
    c.arrayGetU(strType);
  });
  mb.exportFunc("putc", ib.putc());
  mb.exportFunc("puts", ib.puts());
  mb.exportFunc("spaces", ib.spaces());
  mb.exportFunc("take", ib.take());
  mb.exportFunc("takeV", ib.takeV());
  mb.exportFunc("flat", ib.flat());
  mb.exportFunc("vlen", ib.vlen());
  const bytes = mb.emit();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports as unknown as Exports;
}

/** Writes `s` unit by unit (putc), so building a test string never goes
 * through the reference path under test. */
function putText(x: Exports, s: string): void {
  for (let i = 0; i < s.length; i++) x.putc(s.charCodeAt(i));
}

function text(x: Exports, v: Ref): string {
  const s = x.flat(v);
  const n = x.vlen(s);
  let out = "";
  for (let i = 0; i < n; i++) out += String.fromCharCode(x.at(s, i));
  return out;
}

/** A chain `depth` composites deep around `{ end: true }`, nested the way
 * endV lays out a multi-line composite; `take` closes each level. Returns
 * the rendering and the text Node would print. */
function chain(x: Exports, depth: number, take: (mark: number) => Ref): { v: Ref; expected: string } {
  let m = x.mark();
  putText(x, "{ end: true }");
  let v = take(m);
  let expected = "{ end: true }";
  for (let d = 1; d <= depth; d++) {
    m = x.mark();
    putText(x, "{\n");
    x.spaces(2 * d);
    putText(x, "d: ");
    x.puts(v);
    putText(x, "\n");
    x.spaces(2 * d - 2);
    putText(x, "}");
    v = take(m);
    expected = `{\n${" ".repeat(2 * d)}d: ${expected}\n${" ".repeat(2 * d - 2)}}`;
  }
  return { v, expected };
}

describe("inspect render buffer", () => {
  test("a deep chain renders byte-for-byte, moving each unit a bounded number of times", async () => {
    const x = await build();
    x.setFrames(1);
    const before = x.units();
    const { v, expected } = chain(x, 400, (m) => x.takeV(m));
    x.setFrames(0);
    const out = text(x, v);
    expect(out).toBe(expected);
    // Written once, copied once into its piece, copied once by the final
    // flatten: three moves a unit, and short leaves a few more.
    const moved = x.units() - before;
    expect(moved).toBeLessThanOrEqual(4 * expected.length);
  });

  test("the same chain closed flat moves every subtree at every level (the measure can fail)", async () => {
    const x = await build();
    x.setFrames(1);
    const before = x.units();
    const { v, expected } = chain(x, 400, (m) => x.take(m));
    x.setFrames(0);
    expect(text(x, v)).toBe(expected);
    expect(x.units() - before).toBeGreaterThan(50 * expected.length);
  });

  test("a mark taken right after a reference closes only its own region", async () => {
    const x = await build();
    const big = "x".repeat(200);
    let m = x.mark();
    putText(x, big);
    const bigV = x.take(m);
    const outer = x.mark();
    x.puts(bigV); // referenced: longer than BREAK_LENGTH
    const inner = x.mark();
    putText(x, "ab");
    expect(text(x, x.takeV(inner))).toBe("ab");
    putText(x, "c");
    expect(text(x, x.takeV(outer))).toBe(`${big}c`);
    // a region that is one reference answers it, and a flat take of a
    // region holding pieces copies them out in order
    m = x.mark();
    x.puts(bigV);
    expect(x.takeV(m)).toBe(bigV);
    m = x.mark();
    putText(x, "<");
    x.puts(bigV);
    putText(x, "|");
    x.puts(bigV);
    const piece = x.takeV(m);
    m = x.mark();
    x.puts(piece);
    putText(x, ">");
    expect(text(x, x.take(m))).toBe(`<${big}|${big}>`);
    expect(x.mark()).toBe(0);
  });

  test("the array is kept while a frame is live and released once the render is over", async () => {
    const x = await build();
    const N = 70_000; // past the 2^16-unit drop bound
    // Ten units, then N: an array that must grow on the second write
    // copies the first ten across.
    const round = (): number => {
      const before = x.units();
      x.spaces(10);
      x.spaces(N);
      x.take(0);
      return x.units() - before;
    };
    x.setFrames(1);
    round(); // grows the array
    // the units written and copied out once each, with no regrowth
    expect(round()).toBe(2 * (N + 10));
    x.setFrames(0);
    round(); // this take ends the render and drops the array
    expect(round()).toBe(2 * (N + 10) + 10); // so it grows again
  });
});
