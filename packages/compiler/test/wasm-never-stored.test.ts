/* Which module constants no lowering without closed slots compiles
 * (frontend/lowering/final-refusal.ts neverStored): one row for each condition
 * of the rule. Where it says yes, the type has no form. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type * as TS from "../src/frontend/ts7/adapter.js";
import { compile } from "../src/index.js";

/** By constant, in the first pass of the first lowering. */
const said = vi.hoisted(() => new Map<string, { never: boolean; form: boolean }>());
/** Has each lowering say that it came to such a constant. */
const claim = vi.hoisted(() => ({ on: false }));

vi.mock("../src/frontend/lowering/own-module-types.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/own-module-types.js")>();
  const { neverStored } = await import("../src/frontend/lowering/final-refusal.js");
  const constantsRegistered: typeof real.constantsRegistered = (L) => {
    if (claim.on) L.refusalLifts.final = true;
    if (said.size === 0) {
      for (const s of L.moduleOrder.at(-1)!.statements) {
        const decl = (s as TS.VariableStatement).declarationList?.declarations[0];
        const name = (decl?.name as TS.Identifier | undefined)?.text;
        if (decl === undefined || name?.startsWith("k") !== true) continue;
        const before = L.diags.length;
        const never = neverStored(L, decl);
        expect(L.diags.length).toBe(before);
        said.set(name, { never, form: L.mapTypeOf(L.checker.getTypeAtLocation(decl.name)) !== null });
      }
    }
    real.constantsRegistered(L);
  };
  return { ...real, constantsRegistered };
});

const GET = "get(n: string): string; get(n: string, r: string): number";
const HEAD = `import type { Far } from "./far.ts";
import type { Own } from "@x/own";
import type { Pack } from "pack";
interface Plain { a: number; b: string; c: boolean; m(x: any): any }
interface Deep { p: Plain; me: Deep }
interface HasAny { p: Plain; x: any }
interface DeepAny { h: HasAny }
interface Taken { a: number }
class Takes implements Taken { a = 1; }
interface Longer extends Plain { d: number }
interface Keyed { [k: string]: number }
interface Twice { a: number }
interface Twice { b: number }
interface Empty {}
interface Quoted { "a": number }
class Cls { a = 1; }
type Alias = Plain;
type AnyAlias = any;
interface Proto { a: number; hi(): string }
const proto = { hi(this: Proto): string { return "p" + this.a; } };
const made: Proto = Object.setPrototypeOf({ a: 1 }, proto);
console.log(made.hi());
const value: any = JSON.parse("{}");
`;
/** The interface's members, or the whole of its declaration; its value. */
const ROWS: Record<string, { never: boolean; members?: string; decl?: string; type?: string; value?: string }> = {
  "the method first": { never: true, members: GET },
  "any after it": { never: true, members: `${GET}; a: any` },
  "a number, a string, a boolean before it": { never: true, members: `a: number; b: string; readonly c: boolean; ${GET}` },
  "a method before it, dynamic ones too": { never: true, members: `m(x: any): any; ${GET}` },
  "a generic method before it": { never: true, members: `m<T>(x: T): T; ${GET}` },
  "a plain interface before it": { never: true, members: `p: Plain; ${GET}` },
  "one that names itself": { never: true, members: `p: Deep; ${GET}` },
  "the interface itself": { never: true, decl: `interface I { p: I; ${GET} }`, type: "I" },
  "the interface itself, any after it": { never: true, decl: `interface J { p: J; ${GET}; x: any }`, type: "J" },
  "one of another file": { never: true, members: `p: Far; ${GET}` },
  "no overloaded method": { never: false, members: "a: number; u: Map<any, () => Promise<any>[]>" },
  "a method with one signature": { never: false, members: "a: number; get(n: string): string" },
  "generic overloads only": { never: false, members: "get<T>(n: T): T; get<T>(n: T, r: T): T" },
  "an optional overloaded method": { never: false, members: "get?(n: string): string; get?(n: string, r: string): number" },
  "any before it": { never: false, members: `a: any; ${GET}` },
  "unknown before it": { never: false, members: `a: unknown; ${GET}` },
  "any by an alias": { never: false, members: `a: AnyAlias; ${GET}` },
  "an alias before it": { never: false, members: `a: Alias; ${GET}` },
  "a union before it": { never: false, members: `a: number | Plain; ${GET}` },
  "an optional member before it": { never: false, members: `a?: number; ${GET}` },
  "an optional method before it": { never: false, members: `m?(): number; ${GET}` },
  "a class before it": { never: false, members: `a: Cls; ${GET}` },
  "a getter": { never: false, members: `get a(): number; ${GET}` },
  "a quoted name": { never: false, members: `"a": number; ${GET}` },
  "a package's or a library's type before it": { never: false, members: `a: Date; ${GET}` },
  "an interface with any": { never: false, members: `a: HasAny; ${GET}` },
  "any two interfaces deep": { never: false, members: `a: DeepAny; ${GET}` },
  "an interface that a class implements": { never: false, members: `a: Taken; ${GET}` },
  "one with a base": { never: false, members: `a: Longer; ${GET}` },
  "one with an index signature": { never: false, members: `a: Keyed; ${GET}` },
  "one declared twice": { never: false, members: `a: Twice; ${GET}` },
  "one without members": { never: false, members: `a: Empty; ${GET}` },
  "one with a prototype literal": { never: false, members: `a: Proto; ${GET}` },
  "one of an own module": { never: false, members: `a: Own; ${GET}` },
  "one of a package": { never: false, members: `a: Pack; ${GET}` },
  "a type parameter": { never: false, decl: `interface G<X> { a: X; ${GET} }`, type: "G<any>" },
  "implemented by a class": { never: false, decl: `interface H { ${GET} }\nclass Hc implements H { get(n: string): any { return n; } }`, type: "H" },
  "with a base itself": { never: false, decl: `interface E extends HasAny { ${GET} }`, type: "E" },
  "with an index signature itself": { never: false, members: `${GET}; [k: string]: any` },
  "a type literal": { never: false, type: `{ ${GET} }` },
  "a spread in the value": { never: false, members: GET, value: "{ ...value }" },
  "a cast value": { never: false, members: GET, value: "value as any" },
};
const NAMES = Object.keys(ROWS);

const scratch = mkdtempSync(join(tmpdir(), "tsinter-never-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
beforeAll(async () => {
  vi.stubEnv("TSINTER_SKIP_REFUSED", "off");
  mkdirSync(scratch, { recursive: true });
  writeFileSync(join(scratch, "far.ts"), "export interface Far { a: number }\n");
  writeFileSync(join(scratch, "own.d.ts"), `declare module "@x/own" { export interface Own { a: number } }\n`);
  mkdirSync(join(scratch, "node_modules/pack"), { recursive: true });
  writeFileSync(join(scratch, "node_modules/pack/package.json"), `{ "name": "pack", "version": "1.0.0", "types": "index.d.ts" }\n`);
  writeFileSync(join(scratch, "node_modules/pack/index.d.ts"), "export interface Pack { a: number }\n");
  const consts = NAMES.map((n, i) => {
    const { members, decl, type, value } = ROWS[n]!;
    return `${decl ?? (members === undefined ? "" : `interface I${i} { ${members} }`)}\n// @ts-ignore: only its type and the form of its value matter\nexport const k${i}: ${type ?? `I${i}`} = ${value ?? "{}"};\n`;
  });
  writeFileSync(join(scratch, "main.ts"), `/// <reference path="./own.d.ts" />\n${HEAD}${consts.join("")}`);
  await compile(join(scratch, "main.ts"), { outPath: join(scratch, "out.wasm"), outDir: scratch, backend: "wasm" });
}, 300_000);

test.for(NAMES)("%s", (name) => {
  const got = said.get(`k${NAMES.indexOf(name)}`);
  expect(got?.never).toBe(ROWS[name]!.never);
  if (got!.never) expect(got!.form).toBe(false);
});

test("the check throws where a lowering of a round that came to one gives a module", async () => {
  vi.stubEnv("TSINTER_SKIP_REFUSED", "check");
  claim.on = true;
  const entry = join(scratch, "builds.ts");
  writeFileSync(entry, "console.log(1);\nexport {};\n");
  await expect(compile(entry, { outPath: join(scratch, "builds.wasm"), outDir: scratch, backend: "wasm" })).rejects.toThrow("a lowering of the same round goes on");
}, 60_000);
