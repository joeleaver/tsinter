/* GH #1001 (assembler/init-gates.ts): everything the Assembler's construction
 * decides for a module as a whole is a gate two lowerings are compared by, or
 * is named with the reason it is not.
 *
 * initAssembler runs here over small modules, wrapped: a proxy sees every
 * field it reads or writes, itself or in a method it calls, and a picture of
 * the emitter from before is held against one from after, nested objects,
 * Maps and Sets included. A field written or changed that is neither in
 * ASSEMBLER_INIT_FIELDS nor listed for its kind of module fails, and so does
 * a listed one that no module changes. Every member init.ts names must be reached, so a
 * new statement in a branch no module takes fails too, if it names a new one.
 *
 * Not seen:
 *   - a write in a branch no module here takes, in a method initAssembler
 *     calls, or in init.ts where it names a member reached elsewhere;
 *   - state only a closure or a `#private` field holds, or a WeakMap;
 *   - module-level state (setTrapHook and the like, which resetEmission in
 *     emitter.ts clears). */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ASSEMBLER_INIT_FIELDS, type AssemblerInit } from "../src/backend/wasm/assembler/init.js";
import { gatesOf, NOT_GATES, SET_BESIDE, SET_WITH_ENGINE, SET_WITH_LIBRARY } from "../src/backend/wasm/assembler/init-gates.js";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { inlineArrayCallbacks } from "../src/backend/wasm/inline-hof.js";
import { lowerResumableFunctions } from "../src/backend/wasm/statemachine.js";
import type { IrExpr, IrFunction, IrModule, IrStmt, SrcLoc } from "../src/ir/nodes.js";
import { BYTES_U8, DYN, F64, STRING, VOID } from "../src/ir/nodes.js";

/** What the wrapped initAssembler saw, and what a test adds at its end. */
const seen = vi.hoisted(() => ({
  changed: new Set<string>(),
  touched: new Set<string>(),
  extra: null as ((asm: never) => void) | null,
}));

type Picture = Map<string, string>;

vi.mock("../src/backend/wasm/assembler/init.js", async (original) => {
  const real = await original<typeof import("../src/backend/wasm/assembler/init.js")>();
  return {
    ...real,
    initAssembler: (asm: AssemblerInit, ...rest: [never, never]): void => {
      const watched = new Proxy(asm, {
        get(target, key, self) {
          seen.touched.add(String(key));
          return Reflect.get(target, key, self) as unknown;
        },
        set(target, key, value) {
          seen.touched.add(String(key));
          seen.changed.add(String(key));
          return Reflect.set(target, key, value);
        },
      });
      const ids = new Map<object, number>();
      const fields = new Set<object>([asm, watched, ...Object.values(asm).filter(isObject)]);
      const before = pictureOf(asm, fields, ids);
      real.initAssembler(watched, ...rest);
      seen.extra?.(watched as never);
      const after = pictureOf(asm, fields, ids);
      for (const key of new Set([...before.keys(), ...after.keys()])) if (before.get(key) !== after.get(key)) seen.changed.add(key);
    },
  };
});

function isObject(v: unknown): v is object {
  return (typeof v === "object" && v !== null) || typeof v === "function";
}

/** Each own field of `asm` as text. An object is its number in `ids` and what
 * it holds; one in `elsewhere` (the emitter, and what its fields held before)
 * is only its number, being another field's to tell. */
function pictureOf(asm: object, elsewhere: ReadonlySet<object>, ids: Map<object, number>): Picture {
  const idOf = (o: object): number => {
    if (!ids.has(o)) ids.set(o, ids.size);
    return ids.get(o)!;
  };
  const own = (o: object): [string, PropertyDescriptor][] => Reflect.ownKeys(o).map((k) => [String(k), Object.getOwnPropertyDescriptor(o, k)!]);
  const tell = (v: unknown, drawn: Set<object>, root: boolean): string => {
    if (!isObject(v)) return `${typeof v}:${Object.is(v, -0) ? "-0" : String(v)}`;
    const id = `@${idOf(v)}`;
    if (drawn.has(v) || (!root && elsewhere.has(v)) || typeof v === "function") return id;
    drawn.add(v);
    if (ArrayBuffer.isView(v)) return `${id}<${createHash("sha256").update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).digest("hex")}>`;
    const parts = own(v).map(([k, d]) => `${k}=${"value" in d ? tell(d.value, drawn, false) : `${tell(d.get, drawn, false)}/${tell(d.set, drawn, false)}`}`);
    if (v instanceof Map) for (const [k, x] of v) parts.push(`${tell(k, drawn, false)}=>${tell(x, drawn, false)}`);
    if (v instanceof Set) for (const x of v) parts.push(tell(x, drawn, false));
    return `${id}{${parts.join(",")}}`;
  };
  return new Map(own(asm).map(([k, d]) => [k, tell(d.value, new Set(), true)]));
}

const loc: SrcLoc = { file: "gates.ts", start: 0, end: 0 };
const str = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
const lib = (fn: string, args: IrExpr[] = [], more: object = {}): IrExpr => ({ kind: "libCall", fn, args, type: VOID, loc, ...more }) as IrExpr;
const run = (expr: IrExpr): IrStmt => ({ kind: "exprStmt", expr, loc });
const fn = (name: string, body: IrStmt[]): IrFunction => ({ name, params: [], returnType: VOID, locals: [], body, loc });
const module = (body: IrStmt[], more: Partial<IrModule> = {}, fns: IrFunction[] = []): IrModule => ({
  irVersion: 3, sourceFile: "gates.ts", entry: "%main", functions: [fn("%main", body), ...fns], ...more,
});

const EMPTY = module([]);
/** The parts that a program's own code turns on. */
const PROGRAM = module(
  [
    run(lib("process.emitWarning", [str("w")])),
    run(lib("qs.parse", [str("a=1")], { type: { kind: "record", shapeId: "r0" } })),
    run(lib("om.setPrototypeOf")),
    run(lib("om.integrity")),
    run({ kind: "dynFrom", value: lib("buffer.fromStr", [], { bytesKind: "Buffer", type: BYTES_U8 }), type: DYN, loc }),
    run(lib("dyn.this", [], { type: DYN })),
  ],
  {
    globals: [{ id: "%g.0.x", name: "x", type: F64, mutable: true }],
    records: [{ id: "r0", fields: [], opens: "tuple" } as unknown as NonNullable<IrModule["records"]>[number]],
    unions: [{ id: "u0", arms: [F64, STRING] }],
    classes: [{ name: "C", fields: [], methods: ["m"] } as unknown as NonNullable<IrModule["classes"]>[number]],
  },
  [fn("%C.m", [{ kind: "throw", value: str("t"), loc }])],
);
const ENGINE = module([run(lib("island.eval", [str("1")], { type: STRING }))]);
/** A library that calls a host import, Math.random and a clock its contract
 * does not have, which is refused. */
const LIBRARY = module(
  [run({ kind: "hostCall", module: "host", name: "h", args: [], type: VOID, loc }), run(lib("math.random", [], { type: F64 })), run(lib("date.now", [], { type: F64 }))],
  {
    wasmLib: {
      exports: [], report: null, alloc: null, maxDepth: 100, budget: true, initialize: true,
      imports: [
        { module: "host", name: "h", params: [], result: null, role: null },
        { module: "host", name: "random", params: [], result: "f64", role: "random" },
      ],
    },
  },
);

/** Construct an Assembler over `mod` as emitWasmModule does; what it refused. */
function construct(mod: IrModule): { asm: Assembler; refused: string[] } {
  const refused: string[] = [];
  const refuse = (kind: string): void => void refused.push(kind);
  return { asm: new Assembler(inlineArrayCallbacks(lowerResumableFunctions(mod, refuse)), refuse, { bytesDyn: null, marks: null, messageMarks: null, lacking: [] }), refused };
}

/** What changed and is not listed, for a module of a kind that may also
 * change `more`. */
const unlisted = (more: readonly string[] = []): string[] => {
  const listed = new Set<string>([...ASSEMBLER_INIT_FIELDS, ...Object.keys(SET_BESIDE), ...more]);
  return [...seen.changed].filter((f) => !listed.has(f)).sort();
};

/** Named in init.ts, but only in a closure that runs once code asks. */
const LATER: Readonly<Record<string, string>> = {
  strTooLongHelper: "the stop ropes builds when code concatenates",
};

describe("what initAssembler decides for a module as a whole", () => {
  beforeEach(() => {
    seen.changed.clear();
    seen.touched.clear();
    seen.extra = null;
  });

  test("every gate is compared: on, it is among gatesOf's", () => {
    const { asm } = construct(EMPTY);
    for (const f of ASSEMBLER_INIT_FIELDS) {
      if (Object.hasOwn(NOT_GATES, f)) continue;
      const probe = Object.create(asm) as Assembler;
      Object.defineProperty(probe, f, { value: f.endsWith("Func") ? 7 : true });
      expect(gatesOf(probe).has(f), f).toBe(true);
    }
  });

  test("every other field it changes is listed with a reason, and every listed one is changed", () => {
    const all = new Set<string>();
    const kinds: [IrModule, readonly string[], string[]][] = [
      [EMPTY, [], []],
      [PROGRAM, [], []],
      [ENGINE, SET_WITH_ENGINE, []],
      [LIBRARY, SET_WITH_LIBRARY, ["library:import:wallClock"]],
    ];
    for (const [mod, more, refused] of kinds) {
      seen.changed.clear();
      expect(construct(mod).refused).toEqual(refused);
      expect(unlisted(more)).toEqual([]);
      expect(more.filter((f) => !seen.changed.has(f))).toEqual([]);
      for (const f of seen.changed) all.add(f);
    }
    expect(Object.keys(SET_BESIDE).filter((f) => !all.has(f))).toEqual([]);
    expect(ASSEMBLER_INIT_FIELDS.filter((f) => !all.has(f))).toEqual([]);

    // Every member init.ts names was reached in one of the modules.
    const source = readFileSync(new URL("../src/backend/wasm/assembler/init.ts", import.meta.url), "utf8");
    const code = source.slice(source.indexOf("export function initAssembler(")).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    const named = new Set([...code.matchAll(/\basm\.(\w+)/g)].map((m) => m[1]!));
    expect(named.size).toBeGreaterThan(ASSEMBLER_INIT_FIELDS.length);
    expect([...named].filter((n) => !seen.touched.has(n)).sort()).toEqual(Object.keys(LATER).sort());
  });

  // The check above can fail: each of these is state set the way a change to
  // init.ts, or to a method it calls, would set it.
  test.each<[string, string, (asm: Assembler) => void]>([
    ["a new field", "brandNew", (asm) => { (asm as unknown as Record<string, unknown>)["brandNew"] = false; }],
    ["a field set to what it was", "holesMadeField", (asm) => { asm.holesMadeField = null; }],
    ["a field a called method sets", "holesMadeField", (asm) => { asm.holesMadeGlobal(); }],
    ["an entry of a Map", "lackingFns", (asm) => { asm.lackingFns.set("x", 1); }],
    ["a builder's own field", "vecsField", (asm) => { (asm.vecs as unknown as Record<string, unknown>)["brandNew"] = 1; }],
  ])("notices %s", (_what, field, extra) => {
    seen.extra = extra as (asm: never) => void;
    construct(EMPTY);
    expect(unlisted()).toEqual([field]);
  });
});
