/* Which union arm a dynamic value checked into the union takes, in a build
 * whose types can be a variable's (src/frontend/lowering/arm-tries.ts, GH
 * #1047). Every two types of a list are made a union, both ways round, and
 * every value of another list is checked into it by a model of the backend's
 * check (backend/wasm/assembler/dyn/match.ts). Where a union has an order,
 * each value takes the same arm both ways round, and its copy there has all a
 * copy into the other arm would have. */
import { expect, test } from "vitest";
import { type IrRecordShape, type IrType, type IrUnionDef, typeKey } from "../src/ir/nodes.js";
import { settleArmTries } from "../src/frontend/lowering/arm-tries.js";

const shapes = new Map<unknown, IrRecordShape>();
const unions = new Map<unknown, IrUnionDef>();
const n: IrType = { kind: "f64" };
const s: IrType = { kind: "string" };
const b: IrType = { kind: "bool" };
const nul: IrType = { kind: "nullT" };
const undef: IrType = { kind: "undefinedT" };
const any: IrType = { kind: "dyn" };
const list = (elem: IrType): IrType => ({ kind: "array", elem });
const shape = (more: Partial<IrRecordShape>, members: [string, IrType][]): IrType => {
  const id = shapes.size;
  shapes.set(id, { id, fields: members.map(([name, type]) => ({ name, type })), ...more } as unknown as IrRecordShape);
  return { kind: "record", shapeId: id } as unknown as IrType;
};
const rec = (members: Record<string, IrType>): IrType => shape({}, Object.entries(members));
const dict = (members: Record<string, IrType>, indexValue: IrType): IrType => shape({ indexValue }, Object.entries(members));
const tuple = (...elems: IrType[]): IrType => shape({ tuple: true }, elems.map((t, i) => [String(i), t]));
const either = (...arms: IrType[]): IrType => {
  const id = unions.size;
  unions.set(id, { id, arms } as unknown as IrUnionDef);
  return { kind: "union", unionId: id } as unknown as IrType;
};
const maybe = (t: IrType): IrType => either(undef, t);

const TYPES: Record<string, IrType> = {
  number: n, string: s, boolean: b, null: nul, undefined: undef, unknown: any,
  "number[]": list(n), "string[]": list(s), "unknown[]": list(any), "number[][]": list(list(n)), "(number | string)[]": list(either(n, s)),
  "[number]": tuple(n), "[number, number]": tuple(n, n), "[number, string]": tuple(n, s), "[number[]]": tuple(list(n)),
  "{}": rec({}), "{ a }": rec({ a: n }), "{ a: string }": rec({ a: s }), "{ a? }": rec({ a: maybe(n) }), "{ a?: string }": rec({ a: maybe(s) }), "{ b? }": rec({ b: maybe(n) }),
  "{ a; b }": rec({ a: n, b: n }), "{ a; b? }": rec({ a: n, b: maybe(n) }), "{ a; c }": rec({ a: n, c: n }), "{ a; c? }": rec({ a: n, c: maybe(n) }), "{ a: unknown }": rec({ a: any }),
  "{ a: number | string }": rec({ a: either(n, s) }), "{ a: number | boolean }": rec({ a: either(n, b) }),
  "{ l: string[] }": rec({ l: list(s) }), "{ l: number[] }": rec({ l: list(n) }), "{ l: [number, number] }": rec({ l: tuple(n, n) }), "{ l: number[]; a? }": rec({ l: list(n), a: maybe(n) }),
  "{ r: { a } }": rec({ r: rec({ a: n }) }), "{ r: { a; b } }": rec({ r: rec({ a: n, b: n }) }), "{ r: { a } | { a; b } }": rec({ r: either(rec({ a: n }), rec({ a: n, b: n })) }),
  "{ [k]: number }": dict({}, n), "{ [k]: string[] }": dict({}, list(s)), "{ a; [k]: number }": dict({ a: n }, n), "{ [k]: unknown }": dict({}, any),
};
type Json = undefined | null | number | string | boolean | Json[] | { [k: string]: Json };
const LEAVES: Json[] = [1, "s", true, null, [], [1], [1, 2], [1, "s"], ["s"], [[]], {}, { a: 1 }, { a: 1, b: 2 }];
const VALUES: Json[] = [
  undefined, ...LEAVES, [[1]], [[1, 2]], [{ a: 1 }],
  ...LEAVES.flatMap((v) => [{ a: v }, { l: v }, { r: v }, { a: 1, b: v }, { a: 1, c: v }, { l: v, a: 1 }, { q: v }]),
  { a: 1, b: 2, c: 3 }, { b: 2 }, { a: undefined }, { l: [], a: undefined }, { a: 1, q: "s" },
];

const isObject = (v: Json): v is { [k: string]: Json } => typeof v === "object" && v !== null && !Array.isArray(v);
/** Does `v` pass the check for `t`? */
function passes(v: Json, t: IrType): boolean {
  switch (t.kind) {
    case "f64": return typeof v === "number";
    case "string": return typeof v === "string";
    case "bool": return typeof v === "boolean";
    case "nullT": return v === null;
    case "undefinedT": return v === undefined;
    case "dyn": return true;
    case "array": return Array.isArray(v) && v.every((x) => passes(x, t.elem));
    case "union": return unions.get(t.unionId)!.arms.some((a) => passes(v, a));
    case "record": {
      const { fields, tuple: isTuple, indexValue } = shapes.get(t.shapeId)!;
      if (isTuple === true) return Array.isArray(v) && v.length === fields.length && fields.every((f, i) => passes(v[i], f.type));
      if (!isObject(v)) return false;
      return fields.every((f) => passes(v[f.name], f.type)) &&
        (indexValue === undefined || Object.keys(v).every((k) => fields.some((f) => f.name === k) || passes(v[k], indexValue)));
    }
    default: throw new Error(t.kind);
  }
}
/** The arm of the union `def` the value `v` takes. */
const taken = (v: Json, def: IrUnionDef): IrType | undefined =>
  (def.tryArms ?? def.arms.map((_, i) => i)).map((i) => def.arms[i]!).find((a) => passes(v, a));
/** Everything a copy of `v` into `t` has, as lines `path=value`. */
function has(v: Json, t: IrType, at = ""): string[] {
  if (t.kind === "union") return has(v, taken(v, unions.get(t.unionId)!)!, at);
  if (Array.isArray(v)) {
    const elem = (i: number): IrType => (t.kind === "array" ? t.elem : t.kind === "record" ? shapes.get(t.shapeId)!.fields[i]!.type : any);
    return [`${at}=[${v.length}]`, ...v.flatMap((x, i) => has(x, elem(i), `${at}.${i}`))];
  }
  if (!isObject(v)) return [`${at}=${String(v)}`];
  const own = t.kind === "record" ? shapes.get(t.shapeId)! : undefined;
  return [`${at}={}`, ...Object.entries(v).flatMap(([k, x]) => {
    const type = own === undefined ? any : (own.fields.find((f) => f.name === k)?.type ?? own.indexValue);
    return type === undefined || x === undefined ? [] : has(x, type, `${at}.${k}`);
  })];
}

const settled = (...arms: IrType[]): IrUnionDef => {
  const def = { id: -1, arms } as unknown as IrUnionDef;
  settleArmTries({ shapes, unions } as unknown as Parameters<typeof settleArmTries>[0], [def]);
  return def;
};
settleArmTries({ shapes, unions } as unknown as Parameters<typeof settleArmTries>[0], [...unions.values()]);
const names = Object.keys(TYPES);

test("an ordered union gives a value one arm whichever comes first, and that arm loses nothing", () => {
  const wrong: string[] = [];
  let asked = 0;
  for (const [i, one] of names.entries()) {
    for (const two of names.slice(i + 1)) {
      const [x, y] = [TYPES[one]!, TYPES[two]!];
      const [there, back] = [settled(x, y), settled(y, x)];
      if (there.armsByChance !== back.armsByChance) wrong.push(`${one} | ${two}: marked one way round`);
      if (there.armsByChance === true) continue;
      for (const v of VALUES) {
        if (!passes(v, x) || !passes(v, y)) continue;
        asked++;
        const [arm, other] = [taken(v, there)!, taken(v, back)!];
        // (A scalar or an object is the same value in an `unknown` arm.)
        const scalar = !isObject(v) && !Array.isArray(v);
        if (!scalar && typeKey(arm) !== typeKey(other)) wrong.push(`${one} | ${two}: ${JSON.stringify(v)} takes the first`);
        const kept = has(v, arm);
        for (const t of [x, y]) for (const h of has(v, t)) if (!kept.includes(h)) wrong.push(`${one} | ${two}: ${JSON.stringify(v)} loses ${h}`);
      }
    }
  }
  expect(wrong).toEqual([]);
  expect(asked).toBeGreaterThan(20);
});

const pairs = (list: [string, string][]): [string, IrUnionDef][] => list.flatMap(([x, y]) => [[`${x} | ${y}`, settled(TYPES[x]!, TYPES[y]!)], [`${y} | ${x}`, settled(TYPES[y]!, TYPES[x]!)]] as [string, IrUnionDef][]);

test.each(pairs([
  ["number[]", "string[]"], ["unknown[]", "number[]"], ["{ l: string[] }", "{ l: number[] }"], ["[number, number]", "number[]"], ["{ l: [number, number] }", "{ l: number[] }"],
  ["{ a? }", "{ b? }"], ["{ a? }", "{ a?: string }"], ["{ a; b? }", "{ a; c? }"], ["{ a; b }", "{ a; c }"], ["{ a }", "{ a; b? }"], ["{ [k]: number }", "{ [k]: string[] }"],
  ["{ a: number | string }", "{ a: number | boolean }"],
]))("%s has no order", (_name, def) => {
  expect(def.armsByChance).toBe(true);
});

test.each(pairs([
  ["{ a }", "{ a; b }"], ["{ r: { a } }", "{ r: { a; b } }"], ["{ a }", "null"], ["number[]", "null"], ["number", "string"], ["[number]", "[number, number]"], ["{ a }", "number[]"],
  ["{ a }", "{ a: string }"], ["{ l: string[] }", "{ a }"], ["number", "unknown"],
]))("%s has one", (_name, def) => {
  expect(def.armsByChance).toBeUndefined();
});

test("three arms, each wider than the one before, go from the widest", () => {
  const wide = rec({ a: n, b: n, c: n });
  const order = (...arms: IrType[]): string[] => (settled(...arms).tryArms ?? arms.map((_, i) => i)).map((i) => typeKey(arms[i]!));
  const [x, y] = [TYPES["{ a }"]!, TYPES["{ a; b }"]!];
  for (const arms of [[x, y, wide], [wide, y, x], [y, wide, x]]) expect(order(...arms)).toEqual([wide, y, x].map(typeKey));
});
