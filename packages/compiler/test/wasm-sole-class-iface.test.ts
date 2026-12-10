/* SEMANTICS.md S157: an interface implemented by one program class is
 * represented as that class (frontend/types/sole-class.ts). The corpus
 * (3065-3070) pins what matches Node; these rows pin the rest:
 *   - every other implementation refuses at its own site, by name, listing
 *     the implementations (sole-class-diags.ts);
 *   - a JavaScript look-alike reaching such a slot stops by name when the
 *     program runs, after a real instance crossed the same way;
 *   - the IR validator rejects a value of another class stored in the slot;
 *   - an interface no class instance ever enters keeps its record form. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runFrontend } from "../src/driver/frontend.js";
import { validateModule } from "../src/ir/validate/module.js";
import type { IrStmt } from "../src/ir/nodes.js";
import { check, type Row } from "./two-lane-rows.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-sole-class-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function write(id: string, src: string): string {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  return entry;
}

const THING = `export {};
interface Thing { readonly index: number; label(): string }
class Impl implements Thing {
  #i: number;
  constructor(i: number) { this.#i = i; }
  get index(): number { return this.#i; }
  label(): string { return "impl" + this.#i; }
}`;

/** An interface no record can hold (an overloaded member). */
const OVERLOADED = `export {};
interface K { readonly n: number }
interface Thing { get(k: K): number; get(k: string): string }
class Impl implements Thing {
  get(k: K): number;
  get(k: string): string;
  get(k: K | string): number | string { return typeof k === "string" ? k : k.n; }
}`;

const REFUSALS: { id: string; src: string; message: RegExp }[] = [
  {
    // A class outside Impl's family, converted where Thing is expected.
    id: "m01-second-class",
    src: `${THING}
class Other { index = 3; label(): string { return "other"; } }
const a: Thing = new Impl(1);
const b: Thing = new Other();
console.log(a.label(), b.label());`,
    message: /^SC1090 class Other where interface 'Thing' is expected \(SEMANTICS\.md S157: an interface implemented by one class is represented as that class, here 'Impl', so its slots hold only 'Impl' instances; implementations: class Impl at main\.ts:3, class Other\) is not supported yet$/,
  },
  {
    // The program also builds Thing from a literal, so Thing keeps its
    // record and the class instance is the second implementation.
    id: "m02-literal-keeps-record",
    src: `${THING}
function mk(): Thing { return { index: 2, label: () => "lit" }; }
const a: Thing = new Impl(1);
console.log(a.label(), mk().label());`,
    message: /^SC1090 class Impl where interface 'Thing' is expected \(SEMANTICS\.md S157: .*'Thing' has several implementations: class Impl at main\.ts:3, an object literal at main\.ts:9\) is not supported yet$/,
  },
  {
    // No literal is typed by Thing where it is written, so Thing is Impl;
    // the literal reaching it through a variable refuses at that site.
    id: "m03-literal-through-variable",
    src: `${THING}
const lit = { index: 2, label: () => "lit" };
const a: Thing = new Impl(1);
const b: Thing = lit;
console.log(a.label(), b.label());`,
    message: /^SC1090 a '\{ index: number; label: \(\) => string \}' value where interface 'Thing' is expected \(SEMANTICS\.md S157: .*here 'Impl'.*implementations: class Impl at main\.ts:3\) is not supported yet$/,
  },
  {
    // Two unrelated classes and no record form: the type itself refuses.
    id: "m04-two-classes",
    src: `${OVERLOADED}
class Two implements Thing {
  get(k: K): number;
  get(k: string): string;
  get(k: K | string): number | string { return typeof k === "string" ? k + k : 2 * k.n; }
}
const xs: Thing[] = [new Impl(), new Two()];
console.log(xs.length);`,
    message: /^SC1090 values of interface 'Thing' \(SEMANTICS\.md S157: .*'Thing' has several implementations: class Impl at main\.ts:4, class Two at main\.ts:9\) is not supported yet$/,
  },
  {
    // The mismatch sits inside a container: an array of the other class.
    id: "m05-array-of-other",
    src: `${THING}
class Other { index = 3; label(): string { return "other"; } }
const os: Other[] = [new Other()];
const ts: Thing[] = os;
const one: Thing = new Impl(1);
console.log(one.label(), ts.length);`,
    message: /^SC1090 class Other where interface 'Thing' is expected \(SEMANTICS\.md S157: .*here 'Impl'/,
  },
];

describe("S157 other implementations refuse by name", () => {
  test.for(REFUSALS)("$id", async ({ id, src, message }) => {
    const entry = write(id, src);
    const res = await compile(entry, { outPath: join(entry, "..", "p.wasm"), outDir: join(entry, ".."), backend: "wasm" });
    expect(res.ok, id).toBe(false);
    if (!res.ok) expect(res.diagnostics.map((d) => `${d.code} ${d.message}`)[0]).toMatch(message);
  }, 600_000);
});

const ROWS: Row[] = [
  {
    // The class implements Thing but no instance of it ever becomes a
    // Thing: the interface keeps its record form, so a program that holds
    // only records in it runs as it did before S157 (matches Node).
    id: "k01-records-only-keep-record",
    src: `${THING}
function use(t: Thing): string {
  return t.label() + ":" + t.index;
}
const lit = { index: 2, label: () => "lit" };
const xs = [lit, { index: 3, label: () => "arr" }];
console.log(use(lit), xs.map(use).join(" "), new Impl(4).label());`,
  },
  {
    // `satisfies` checks the class against the interface without making
    // a Thing of it: the record form stays (matches Node).
    id: "k02-satisfies-keeps-record",
    src: `${THING}
const lit = { index: 2, label: () => "lit" };
const own = new Impl(5) satisfies Thing;
const b: Thing = lit;
console.log(b.label(), own.label(), own.index);`,
  },
  {
    // A real instance placed on the global object by dynamic code passes
    // and keeps its identity; a look-alike stops by name (Node runs it).
    id: "d01-global-look-alike",
    src: `${THING}
declare const real: Thing;
declare const fake: Thing;
const G = globalThis as unknown as Record<string, unknown>;
const made: Thing = new Impl(7);
G.real = made;
G.fake = { index: 2, label: () => "look-alike" };
const r: Thing = real;
console.log(r.label(), r.index, r === made);
const f: Thing = fake;
console.log(f.label());`,
    fence: {
      stdout: "impl7 7 true\n",
      text: /Cannot store object into an interface 'Thing' slot \(it holds only 'Impl' instances, the interface's one implementing class: SEMANTICS\.md S157\)/,
    },
  },
];

describe("S157 dynamic values against Node", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.for(ROWS)(`$id (${backend})`, async (row) => {
      await check(row, backend);
    }, 600_000);
  }
});

describe("S157 IR validator", () => {
  test("a value of another class stored in a class-represented interface slot is an IR error", () => {
    const entry = write("v01-validator", `${THING}
class Other { index = 3; label(): string { return "other"; } }
const a: Thing = new Impl(1);
const o = new Other();
console.log(a.label(), o.label());`);
    const fe = runFrontend(entry, undefined, true);
    try {
      const lowered = fe.lower({ dynamic: false, targetPlatform: "host", hostFetch: true, undefSlots: true, sharedDynamic: true });
      const mod = lowered.module!;
      expect(validateModule(mod)).toEqual([]);
      // Store the Other instance into the Thing-typed slot, as a missed
      // conversion site would.
      let stores = 0;
      const visit = (stmts: IrStmt[]): void => {
        for (const s of stmts) {
          if (s.kind === "assign" && s.value.type.kind === "object" && s.value.type.className === "Impl") {
            s.value = { ...s.value, type: { kind: "object", className: "Other" } };
            stores++;
          }
        }
      };
      for (const f of mod.functions) visit(f.body);
      expect(stores).toBeGreaterThan(0);
      expect(validateModule(mod).map((e) => e.message).join("\n")).toMatch(/expected object, got object \(expected .*Impl.*, got .*Other.*\)/);
    } finally {
      fe.dispose();
    }
  }, 600_000);
});
