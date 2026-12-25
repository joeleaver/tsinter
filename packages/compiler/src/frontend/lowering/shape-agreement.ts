/* Do two lowerings of one program agree on the record shapes and unions both
 * have? (GH #1001, ambient-union-rounds.ts.)
 *
 * A shape is shared by every record of its structure, and carries facts that
 * are no part of its identity and come from all the code that names it: one
 * key order, the first construction's (SEMANTICS.md S041); which keys count
 * as optional, so absent while they hold undefined (S091), an OR over every
 * type and every checked conversion; the prototype methods that stop a
 * dynamic value (S161). A union numbers its arms by their types' ids, which
 * depend on what was mapped before, and a dynamic value takes the first arm
 * that fits. So code compiled in one of the lowerings only can change what
 * code of both prints.
 *
 * Ids differ between lowerings: shapes and unions are matched by structure.
 * `literalKeys` is left out: with it, a record answers its own key order
 * rather than the shape's. `opens` (S164) may be more: a tuple laid out as the
 * array it is answers the same until its length changes, which it could not do
 * before; but one the baseline opened must stay open, or it would be a copy. */
import { createHash } from "node:crypto";
import type { IrModule, IrRecordShape, IrType, IrUnionDef } from "../../ir/nodes.js";

/** The structure of each shape and union of a module, by id. */
type Structures = Map<string, string>;

/** What the ids in a lowering's types stand for. */
type Shapes = { readonly records?: readonly IrRecordShape[]; readonly unions?: readonly IrUnionDef[] };

const digest = (v: unknown): string => createHash("sha1").update(JSON.stringify(v)).digest("base64");

/** `t` with every shape and union in it spelled by its structure, and a
 * class instance (`Box%0`) without its number, which counts what was lowered
 * before it. */
function spelled(t: IrType, of: Structures): unknown {
  return JSON.parse(JSON.stringify(t, (key, v: unknown) => {
    if (typeof v !== "string") return v;
    if (key === "shapeId" || key === "unionId") return of.get(v) ?? "";
    return key === "className" ? v.replace(/%\d+/g, "%") : v;
  }));
}

const structureOfShape = (s: IrRecordShape, of: Structures): string =>
  digest([s.fields.map((f) => [f.name, spelled(f.type, of), f.internal === true]), s.tuple === true, s.indexValue === undefined ? null : spelled(s.indexValue, of)]);

const armsOf = (u: IrUnionDef, of: Structures): string[] => u.arms.map((a) => digest(spelled(a, of)));

/** One more level of structure than `of` tells apart. */
function refine(m: Shapes, of: Structures): Structures {
  const next: Structures = new Map();
  for (const s of m.records ?? []) next.set(s.id, structureOfShape(s, of));
  for (const u of m.unions ?? []) next.set(u.id, digest(armsOf(u, of).sort()));
  return next;
}

/** The structures of two lowerings of one program, by the ids of each: equal
 * where the types are. */
export function structuresOf(base: Shapes, other: Shapes): [Structures, Structures] {
  let [b, o]: [Structures, Structures] = [new Map(), new Map()];
  // Until another level tells no more of them apart, in either.
  for (let known = -1; ; ) {
    [b, o] = [refine(base, b), refine(other, o)];
    const now = new Set(b.values()).size + new Set(o.values()).size;
    if (now === known) return [b, o];
    known = now;
  }
}

/** What `m` says of each of its structures beside the structure, as texts. */
function factsOf<T extends { id: string }>(list: readonly T[] | undefined, of: Structures, facts: (x: T) => unknown): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const x of list ?? []) {
    const key = of.get(x.id)!;
    out.set(key, (out.get(key) ?? new Set()).add(JSON.stringify(facts(x))));
  }
  return out;
}

const factsOfShape = (s: IrRecordShape): unknown =>
  [s.fields.map((f) => [f.optional === true, f.added === true]), s.declaredOrder ?? null, s.memberOrder ?? null, [...(s.protoMethods ?? [])].sort()];

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((f) => b.has(f));

/** A shape's keys as its type wrote them, without those the program adds. */
const ownKeys = (s: IrRecordShape): string => JSON.stringify(s.fields.filter((f) => f.added !== true).map((f) => f.name).sort());

/** Does `other` say the same as `base` of every shape and union both have?
 * It may have more, and may lack some: the code that stands in for a use
 * names types of its own (the object a member is read from). But where it
 * has a shape of the same keys as one it lacks, that is the same type laid
 * out another way. */
export function shapesAgree(base: IrModule, other: IrModule): boolean {
  const [b, o] = structuresOf(base, other);
  const shapes = factsOf(other.records, o, factsOfShape);
  if (![...factsOf(base.records, b, factsOfShape)].every(([key, said]) => same(said, shapes.get(key) ?? said))) return false;
  const keys = new Set((other.records ?? []).map(ownKeys));
  if (!(base.records ?? []).every((s) => shapes.has(b.get(s.id)!) || !keys.has(ownKeys(s)))) return false;
  const unions = factsOf(other.unions, o, (u) => armsOf(u, o));
  if (![...factsOf(base.unions, b, (u) => armsOf(u, b))].every(([key, said]) => same(said, unions.get(key) ?? said))) return false;
  const open = new Set((other.records ?? []).filter((s) => s.opens !== undefined).map((s) => o.get(s.id)));
  return (base.records ?? []).every((s) => s.opens === undefined || !shapes.has(b.get(s.id)!) || open.has(b.get(s.id)));
}
