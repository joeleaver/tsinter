/* Which member of a union a value is, beyond its tag: the decision
 * (frontend/lowering/member-test.ts), the validator's rule (ir/member-test.ts)
 * and the emitted test (backend/wasm/assembler/member-test.ts). */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { emitWasmModule } from "../src/backend/wasm/emitter.js";
import { frontendOrGate } from "../src/driver/frontend.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { isPlainClass, memberTest } from "../src/frontend/lowering/member-test.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import * as ad from "../src/frontend/ts7/adapter.js";
import type { CheckedNarrowing } from "../src/ir/checked-narrowing.js";
import type { MemberTest } from "../src/ir/member-test.js";
import type { IrExpr, IrModule } from "../src/ir/nodes.js";
import { validateModule } from "../src/ir/validate/module.js";
import { options7 } from "./ts7/harness.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const dir = mkdtempSync(join(tmpdir(), "member-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Each case declares `D`, the declared type, and `W`, the wanted one (an
 * alias of a whole generic type is a type of its own, so that case picks its
 * member out of `D`, as narrowing does). The
 * answer: "tag" when the tag alone decides, the fields to test besides it,
 * or null when nothing decides. */
const A = "type A = { k: 'a'; n: number };";
const CASES: Record<string, { src: string; is: "tag" | null | Record<string, (string | number | boolean)[]> }> = {
  // A discriminant, whatever else the layouts have in common.
  shared: { src: `${A} type B = { k: 'b'; n: number }; type D = A | B | string; type W = A;`, is: { k: ["a"] } },
  distinct: { src: `${A} type B = { k: 'b'; s: string }; type D = A | B; type W = A;`, is: { k: ["a"] } },
  wider: { src: "type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number }; type D = A | B; type W = A;", is: { k: ["a"] } },
  optional: { src: `${A} type B = { k: 'b'; n: number; m?: string }; type D = A | B; type W = A;`, is: { k: ["a"] } },
  number: { src: "type A = { v: 1; n: number }; type B = { v: 2; s: string }; type D = A | B; type W = A;", is: { v: [1] } },
  boolean: { src: "type A = { ok: true; n: number }; type B = { ok: false; e: string }; type D = A | B; type W = B;", is: { ok: [false] } },
  enum: { src: "enum E { X, Y } type A = { e: E.X; n: number }; type B = { e: E.Y; s: string }; type D = A | B; type W = B;", is: { e: [1] } },
  several: { src: "type A = { k: 'a' | 'c'; n: number }; type B = { k: 'b'; s: string }; type D = A | B; type W = A;", is: { k: ["a", "c"] } },
  "two-fields": { src: "type A = { i: 1; j: 1 }; type B = { i: 1; j: 2; s: string }; type C = { i: 2; j: 1; t: string }; type D = A | B | C; type W = A;", is: { i: [1], j: [1] } },
  "two-kept": { src: `${A} type B = { k: 'b'; n: number }; type C = { k: 'c'; s: string }; type D = A | B | C; type W = A | B;`, is: { k: ["a", "b"] } },
  alias: { src: `${A} type B = { k: 'b'; s: string }; type U = A | B; type D = U | null; type X = A; type W = X;`, is: { k: ["a"] } },
  generic: { src: "interface G<T> { k: 'a'; v: T } type B = { k: 'b'; v: number }; type D = G<number> | B | string; type W = Extract<D, { k: 'a' }>;", is: { k: ["a"] } },
  intersection: { src: "type A = { k: 'a' } & { n: number }; type B = { k: 'b' } & { s: string }; type D = A | B; type W = A;", is: { k: ["a"] } },
  "against-class": { src: `${A} class C { readonly k = 'c'; } type D = A | C; type W = A;`, is: { k: ["a"] } },
  // No literal tells them apart.
  "no-field": { src: "type A = { n: number; a: number }; type B = { n: number; b: number }; type D = A | B; type W = A;", is: null },
  "only-optional": { src: "type A = { n: number; a: number }; type B = { n: number; a?: number }; type D = A | B; type W = A;", is: null },
  "optional-literal": { src: "type A = { k: 'a'; n: number }; type B = { k?: 'b'; n: number }; type D = A | B; type W = A;", is: null },
  "lacks-literal": { src: "type A = { k: 'a'; n: number }; type B = { n: number; s: string }; type D = A | B; type W = A;", is: null },
  "wide-literal": { src: "type A = { k: 'a'; n: number }; type B = { k: string; s: string }; type D = A | B; type W = A;", is: null },
  overlap: { src: "type A = { k: 'a' | 'c'; n: number }; type B = { k: 'b' | 'c'; s: string }; type D = A | B; type W = A;", is: null },
  "same-enum-value": { src: "enum E { X = 1 } enum G { X = 1 } type A = { e: E; n: number }; type B = { e: G; s: string }; type D = A | B; type W = A;", is: null },
  "a-getter": { src: "type A = { get k(): 'a'; n: number }; type B = { get k(): 'b'; s: string }; type D = A | B; type W = A;", is: null },
  "mixed-literal": { src: "type A = { k: 'a' | 1; n: number }; type B = { k: 'b'; s: string }; type D = A | B; type W = A;", is: null },
  "generic-other": { src: "interface G<T> { k: 'a'; v: T } type D = G<number> | G<string>; type W = G<number>;", is: null },
  "same-name": { src: "type R = { n: number; a: number }; namespace N { export type R = { n: number; a?: number }; } type D = R | N.R; type W = R;", is: null },
  "not-a-member": { src: `${A} type B = { k: 'b'; s: string }; type D = A | B; type W = { k: 'a'; n: number };`, is: null },
  object: { src: "type A = { n: number; a: number }; type D = A | { length: number }; type W = A;", is: null },
  // The layout decides.
  primitive: { src: "type A = { n: number }; type D = A | string | number | null | undefined; type W = A;", is: "tag" },
  string: { src: "type D = { length: number } | string; type W = string;", is: "tag" },
  "both-booleans": { src: "type D = boolean | string; type W = true | false;", is: "tag" },
  "string-literal": { src: "type D = 'a' | 'b' | number; type W = 'a';", is: null },
  "string-or-object": { src: "type D = 'a' | { length: number }; type W = 'a';", is: null },
  "one-literal": { src: "type D = 'a' | number; type W = 'a';", is: "tag" },
  "one-boolean": { src: "type D = boolean | string; type W = false;", is: null },
  arrays: { src: "type D = number[] | string[]; type W = string[];", is: "tag" },
  "literal-arrays": { src: "type D = number[] | ('a' | 'b')[] | string[]; type W = ('a' | 'b')[];", is: null },
  "record-arrays": { src: "type A = { n: number }; type D = A[] | string[]; type W = A[];", is: null },
  "array-or-record": { src: "type A = { length: number }; type D = A | string[]; type W = A;", is: null },
};

describe("which test decides a member", () => {
  let program: ad.Ts7Program;
  const path = (id: string): string => join(dir, `${id}.ts`);
  beforeAll(() => {
    for (const [id, c] of Object.entries(CASES)) writeFileSync(path(id), `${c.src}\nexport type { D, W };\n`);
    writeFileSync(path("classes"), "class P { n = 1; }\nclass G<T> { v: T | null = null; }\nfunction f<T>(x: T) { class I { v = x; } return new I(); }\nexport { P, G, f };\n");
    program = ad.createProgram([...Object.keys(CASES).map(path), path("classes"), ambientDtsPath(), fallbackDtsPath()], options7());
  });
  afterAll(() => program.dispose());

  const lowererOf = (id: string): { L: Lowerer; sf: ad.SourceFile } => {
    const sf = program.getSourceFile(path(id))!;
    return { L: new Lowerer(program, sf, [sf], false, { sharedDynamic: true }), sf };
  };
  const alias = (L: Lowerer, sf: ad.SourceFile, name: string): ad.Type => {
    const d = sf.statements.find((s): s is ad.TypeAliasDeclaration => ad.isTypeAliasDeclaration(s) && s.name.text === name)!;
    return L.checker.getTypeFromTypeNode(d.type);
  };

  test.each(Object.entries(CASES))("%s", (id, { is }) => {
    const { L, sf } = lowererOf(id);
    const declared = alias(L, sf, "D");
    const wanted = alias(L, sf, "W");
    const union = L.mapTypeOf(declared);
    if (union?.kind !== "union") throw new Error(`D maps to ${JSON.stringify(union)}`);
    const arm = L.mapTypeOf(wanted.isUnionType() ? wanted.getTypes()[0]! : wanted);
    const tag = L.armTag(union.unionId, arm!);
    expect(tag).toBeGreaterThanOrEqual(0);
    const got = memberTest(L, declared, wanted, { unionId: union.unionId, tag });
    const want = is === null ? null : { fields: is === "tag" ? [] : Object.entries(is).map(([name, values]) => ({ name, values })) };
    expect(got).toEqual(want);
    // Any other tag is no `wanted`.
    const arms = L.unions.get(union.unionId)!.arms;
    for (let t = 0; t <= arms.length; t++) if (t !== tag) expect(memberTest(L, declared, wanted, { unionId: union.unionId, tag: t })).toBeNull();
  });

  test("a plain class has no type parameters, its own or outer ones", () => {
    const { L, sf } = lowererOf("classes");
    const found: Record<string, boolean> = {};
    const visit = (n: ad.Node): void => {
      if (ad.isClassDeclaration(n)) found[n.name!.text] = isPlainClass(L.checker, L.checker.getDeclaredTypeOfSymbol(L.checker.getSymbolAtLocation(n.name!)!));
      n.forEachChild((c) => visit(c));
    };
    visit(sf);
    expect(found).toEqual({ P: true, G: false, I: false });
  });
});

describe("the test at run time", () => {
  // `v` is no A, but its type has A's layout and not B's, so the union has
  // A's tag for it. `get` reads A's `n` with nothing but the tag to go by.
  const PROGRAM = `type A = { k: 'a' | 'c'; n: number; i: 1 | 2; f: true };
type B = { k: 'b'; n: number; i: 3 };
const get = (o: A | B): number => (o as A).n;
const show = (k: string, i: number, f: boolean): void => {
  const v = JSON.parse(JSON.stringify({ k, n: 7, i, f })) as A | B;
  console.log(get(v));
};
`;
  const ALL: MemberTest = { fields: [{ name: "k", values: ["a", "c"] }, { name: "i", values: [1, 2] }, { name: "f", values: [true] }] };

  /** The module of `src` with `t` on its narrowing to A. */
  function build(id: string, src: string, t: MemberTest): { module: IrModule; path: () => string } {
    const entry = join(dir, `${id}.ts`);
    writeFileSync(entry, src);
    const fe = frontendOrGate(entry);
    if (!("preflight" in fe)) throw new Error(fe.message);
    try {
      const { module, diagnostics } = fe.lower({ dynamic: false });
      if (module === null) throw new Error(diagnostics.map((d) => d.message).join("; "));
      let found = 0;
      const visit = (v: unknown): void => {
        if (v === null || typeof v !== "object") return;
        const e = v as IrExpr & { checked?: CheckedNarrowing };
        if (e.kind === "unionNarrow") {
          e.checked = { ref: "o", assumed: "A", test: t };
          found++;
        }
        Object.values(v).forEach(visit);
      };
      module.functions.forEach((f) => visit(f.body));
      expect(found).toBe(1);
      const texts = fe.sourceTexts();
      return {
        module,
        path: () => {
          const out = join(dir, `${id}.wasm`);
          writeFileSync(out, emitWasmModule(module, texts));
          return out;
        },
      };
    } finally {
      fe.dispose();
    }
  }

  test.each([
    ["a", "'a', 1, true"],
    ["c", "'c', 2, true"],
  ])("a value with every field in its set passes (%s)", async (id, args) => {
    expect((await runWasm(build(`pass-${id}`, `${PROGRAM}show(${args});\n`, ALL).path())).stdout).toBe("7\n");
  });

  test.each([
    ["string", "'b', 1, true"],
    ["prefix", "'ab', 1, true"],
    ["number", "'a', 3, true"],
    ["boolean", "'a', 1, false"],
  ])("a value with one field outside its set stops by name (%s)", async (id, args) => {
    const src = `${PROGRAM}show(${args});\n`;
    const r = await runWasmToTrap(build(`stop-${id}`, src, ALL).path());
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/'o' was narrowed to 'A'/);
    // The tag alone lets it through.
    expect((await runWasm(build(`tag-${id}`, src, { fields: [] }).path())).stdout).toBe("7\n");
  });

  test("the validator refuses a test its arm cannot answer", () => {
    const problems = (t: MemberTest): string[] => validateModule(build("invalid", `${PROGRAM}show('a', 1, true);\n`, t).module).map((e) => e.message);
    expect(problems(ALL)).toEqual([]);
    expect(problems({ fields: [{ name: "zz", values: ["a"] }] })).toEqual([expect.stringContaining("no plain primitive field")]);
    expect(problems({ fields: [{ name: "k", values: [] }] })).toEqual([expect.stringContaining("without values")]);
    expect(problems({ fields: [{ name: "k", values: [1] }] })).toEqual([expect.stringContaining("against another type")]);
  });
});
