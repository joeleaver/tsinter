/* The step after the last round of a refused program: closed slots and record
 * families (frontend/lowering/last-step.ts), in programs that need a round's
 * switch too, and in ones a switch would spoil. Each has to equal Node on both
 * lanes, after just these lowerings. The order over made-up lowerings:
 * lowering-rounds.test.ts; what one step tries: wasm-lowering-choice.test.ts. */
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { RoundSettings } from "../src/frontend/lowering/lowering-rounds.js";
import { check, type Row } from "./two-lane-rows.js";

/** The rounds, and the steps after them, with what each came to. */
const seen = vi.hoisted(() => [] as string[]);

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const on = ({ ownModules, refusalLifts }: RoundSettings): string =>
    [ownModules.on && "types", refusalLifts.lifted("field of the records left") && "field", refusalLifts.lifted("getter for a method") && "getter"].filter(Boolean).join("+") || "none";
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower, step) =>
    real.lowerInRounds(program, options, refusalsStand, (round) => {
      const r = lower(round);
      seen.push(`${on(round)}: ${r.module === null ? "refused" : "built"}`);
      return r;
    }, (round, as) => {
      const s = step!(round, as);
      seen.push(`step, ${on(round)}: ${s.built === null ? "refused" : "built"}`);
      return s;
    });
  return { ...real, lowerInRounds };
});
beforeEach(() => {
  seen.length = 0;
});

const API = `interface Api { get<T extends string>(k: T): { n: number }; v: number }\n`;
const SLOT = `${API}const api: Api = { get(k: string) { return { n: k.length }; }, v: 1 };\n`;
const CALL = `console.log(api.get("ab").n);\n`;
/** Compiles only with GH #1133's lift. */
const READ = `interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
`;
/** Two types that must be one shape (S179). */
const FAMILY = `interface W { w: number }
interface S { w: number; s?: string }
const a: W = { w: 1 };
const list: S[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a, list[0]);
`;
const PT = { "pt.d.ts": `declare module "@x/pt" { export interface Pt { x: number; y: number } }\n` };
const USES_PT = `/// <reference path="./pt.d.ts" />\nimport type { Pt } from "@x/pt";\n`;
/** Compiles only with the types of the block. */
const ADD = `const add = (p: Pt, q: Pt): Pt => ({ x: p.x + q.x, y: p.y + q.y });\nconst s = add({ x: 1, y: 2 }, { x: 3, y: 4 });\nconsole.log(s.x, s.y);\n`;

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}export {};\n`, ...more });

const PROGRAMS: [Row, string[]][] = [
  [row("a closed slot alone", SLOT + CALL), ["none: refused", "step, none: built"]],
  [row("a family alone", FAMILY), ["none: refused", "step, none: built"]],
  // The step does nothing for the first round, whose refusal no slot lifts.
  [row("a lift and a closed slot", SLOT + READ + CALL + "console.log(read(b), read(3));\n"), ["none: refused", "field: refused", "step, none: refused", "step, field: built"]],
  [row("a lift and a family", READ + FAMILY + "console.log(read(b), read(3));\n"), ["none: refused", "field: refused", "step, none: refused", "step, field: built"]],
  // Generic code is compiled for the calls the slot sends it: no round has any,
  // so none asks for the lift.
  [row("a lift that only the slot's function needs", `interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
interface Reader { read<T extends string>(k: T, r: number | A | B): number }
const read = <T extends string>(k: T, r: number | A | B): number => (typeof r === "number" ? r : r.n) + k.length;
const reader: Reader = { read };
console.log(reader.read("ab", b), reader.read("c", 3));
`), ["none: refused", "step, none: refused", "step, field: built"]],
  [row("types of an own module and a closed slot", USES_PT + SLOT + ADD + CALL, { files: PT }), ["none: refused", "types: refused", "step, none: refused", "step, types: built"]],
  [row("an interface of an own module", `/// <reference path="./api.d.ts" />\nimport type { Api } from "@x/api";\nconst api: Api = { get(k: string) { return { n: k.length }; }, v: 1 };\n${CALL}`, { files: { "api.d.ts": `declare module "@x/api" { export ${API.trim()} }\n` } }), ["none: refused", "types: refused", "step, none: refused", "step, types: built"]],
  // With the types the global write would stop (S115): the first round's step
  // comes first, though a later round ran.
  [row("types that would do harm", `/// <reference path="./g.d.ts" />\n/// <reference path="./pt.d.ts" />\n${SLOT}(globalThis as any).gp = { x: 1, w: 5 };\nconsole.log(gp.x, JSON.stringify(gp));\n${CALL}`, { files: { ...PT, "g.d.ts": `declare var gp: import("@x/pt").Pt;\n` } }), ["none: refused", "types: refused", "step, none: built"]],
  // The literal reaches the interface through a constant that is Object.freeze.
  [row("a literal through a constant for a static", `const { freeze } = Object;\n${API}const api: Api = freeze({ get(k: string) { return { n: k.length }; }, v: 1 });\n${CALL}`), ["none: refused", "step, none: built"]],
  // A round builds it: there is no step.
  [row("a program that a round builds", `${READ}console.log(read(b), read(3));\n`), ["none: refused", "field: built"]],
];

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  test.each(PROGRAMS.map(([r, want]) => ({ id: r.id, r, want })))("$id", async ({ r, want }) => {
    await check({ ...r, id: r.id.replace(/\W+/g, "-") }, backend);
    expect(seen).toEqual(want);
  }, 120_000);
});
