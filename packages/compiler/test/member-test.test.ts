/* Which member of a union a value is, beyond its tag: the decision
 * (frontend/lowering/member-test.ts). What it does at run time is
 * narrowing-member.test.ts's. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { isPlainClass, memberTest } from "../src/frontend/lowering/member-test.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import * as ad from "../src/frontend/ts7/adapter.js";
import { options7 } from "./ts7/harness.js";

const dir = mkdtempSync(join(tmpdir(), "member-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Each case declares `D`, the declared type, and `W`, the wanted one (an
 * alias of a whole generic type is a type of its own, so that case picks its
 * member out of `D`, as narrowing does). The
 * answer: "tag" when the tag alone decides, the fields to test besides it,
 * or null when nothing decides. */
const A = "type A = { k: 'a'; n: number };";
const CASES: Record<string, { src: string; is: "tag" | null | Record<string, (string | number | boolean | undefined)[]> }> = {
  // A discriminant, whatever else the layouts have in common.
  shared: { src: `${A} type B = { k: 'b'; n: number }; type D = A | B | string; type W = A;`, is: { k: ["a"] } },
  distinct: { src: `${A} type B = { k: 'b'; s: string }; type D = A | B; type W = A;`, is: { k: ["a"] } },
  wider: { src: "type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number }; type D = A | B; type W = A;", is: { k: ["a"] } },
  optional: { src: `${A} type B = { k: 'b'; n: number; m?: string }; type D = A | B; type W = A;`, is: { k: ["a"] } },
  number: { src: "type A = { v: 1; n: number }; type B = { v: 2; s: string }; type D = A | B; type W = A;", is: { v: [1] } },
  boolean: { src: "type A = { ok: true; n: number }; type B = { ok: false; e: string }; type D = A | B; type W = B;", is: { ok: [false] } },
  enum: { src: "enum E { X, Y } type A = { e: E.X; n: number }; type B = { e: E.Y; s: string }; type D = A | B; type W = B;", is: { e: [1] } },
  several: { src: "type A = { k: 'a' | 'c'; n: number }; type B = { k: 'b'; s: string }; type D = A | B; type W = A;", is: { k: ["a", "c"] } },
  "two-fields": { src: "type A = { i: 1; j: 1 }; type B = { i: 1; j: 2; s: string }; type C = { i: 2; j: 1; t: string }; type D = A | B | C; type W = A;", is: { j: [1], i: [1] } },
  "two-kept": { src: `${A} type B = { k: 'b'; n: number }; type C = { k: 'c'; s: string }; type D = A | B | C; type W = A | B;`, is: { k: ["a", "b"] } },
  alias: { src: `${A} type B = { k: 'b'; s: string }; type U = A | B; type D = U | null; type X = A; type W = X;`, is: { k: ["a"] } },
  generic: { src: "interface G<T> { k: 'a'; v: T } type B = { k: 'b'; v: number }; type D = G<number> | B | string; type W = Extract<D, { k: 'a' }>;", is: { k: ["a"] } },
  intersection: { src: "type A = { k: 'a' } & { n: number }; type B = { k: 'b' } & { s: string }; type D = A | B; type W = A;", is: { k: ["a"] } },
  "against-class": { src: `${A} class C { readonly k = 'c'; } type D = A | C; type W = A;`, is: { k: ["a"] } },
  // Inside a record the value holds, and one that may be missing.
  nested: { src: "type A = { h: { k: 'a' }; n: number }; type B = { h: { k: 'b' }; n: number }; type D = A | B | string; type W = A;", is: { "h.k": ["a"] } },
  "kept-optional": { src: "type A = { k?: 'a'; n: number }; type B = { k: 'b'; n: number }; type D = A | B | string; type W = A;", is: { k: [undefined, "a"] } },
  // No literal rules the other member out, and passing the test is as good
  // as being the member: the rest of it is what the layout holds.
  "no-field": { src: "type A = { n: number; a: number }; type B = { n: number; b: number }; type D = A | B; type W = A;", is: "tag" },
  "only-optional": { src: "type A = { n: number; a: number }; type B = { n: number; a?: number }; type D = A | B; type W = A;", is: "tag" },
  "optional-literal": { src: "type A = { k: 'a'; n: number }; type B = { k?: 'b'; n: number }; type D = A | B; type W = A;", is: { k: ["a"] } },
  "lacks-literal": { src: "type A = { k: 'a'; n: number }; type B = { n: number; s: string }; type D = A | B; type W = A;", is: { k: ["a"] } },
  "wide-literal": { src: "type A = { k: 'a'; n: number }; type B = { k: string; s: string }; type D = A | B; type W = A;", is: { k: ["a"] } },
  overlap: { src: "type A = { k: 'a' | 'c'; n: number }; type B = { k: 'b' | 'c'; s: string }; type D = A | B; type W = A;", is: { k: ["a", "c"] } },
  "same-enum-value": { src: "enum E { X = 1 } enum G { X = 1 } type A = { e: E; n: number }; type B = { e: G; s: string }; type D = A | B; type W = A;", is: { e: [1] } },
  "a-getter": { src: "type A = { get k(): 'a'; n: number }; type B = { get k(): 'b'; s: string }; type D = A | B; type W = A;", is: null },
  "mixed-literal": { src: "type A = { k: 'a' | 1; n: number }; type B = { k: 'b'; s: string }; type D = A | B; type W = A;", is: { k: ["a", 1] } },
  "generic-other": { src: "interface G<T> { k: 'a'; v: T } type D = G<number> | G<string>; type W = G<number>;", is: "tag" },
  "same-name": { src: "type R = { n: number; a: number }; namespace N { export type R = { n: number; a?: number }; } type D = R | N.R; type W = R;", is: "tag" },
  "not-a-member": { src: `${A} type B = { k: 'b'; s: string }; type D = A | B; type W = { k: 'a'; n: number };`, is: { k: ["a"] } },
  object: { src: "type A = { n: number; a: number }; type D = A | { length: number }; type W = A;", is: "tag" },
  // Nothing decides: a part of the member no test of ours reads.
  "array-of-literals": { src: "type A = { l: 'a'[]; n: number }; type B = { l: 'b'[]; n: number }; type D = A | B | string; type W = A;", is: null },
  "function-of-literal": { src: "type A = { f: () => 'a' }; type B = { f: () => 'b' }; type D = A | B | string; type W = A;", is: null },
  "two-kept-overlap": { src: "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number }; type C = { k: string; s: string }; type D = A | B | C; type W = A | B;", is: null },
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
  "record-arrays": { src: "type A = { n: number }; type D = A[] | string[]; type W = A[];", is: "tag" },
  "array-or-record": { src: "type A = { length: number }; type D = A | string[]; type W = A;", is: "tag" },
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
    const got = memberTest(L, declared, wanted, arm!);
    const want = is === null ? null : { fields: is === "tag" ? [] : Object.entries(is).map(([path, values]) => ({ path: path.split("."), values })) };
    expect(got).toEqual(want);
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
