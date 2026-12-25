/* Which record types of two lowerings of one program are the same type?
 * (pass-valid.ts: is a stop at a keyed write the stop the other has?)
 *
 * Ids count what was mapped before, so they differ between lowerings: a
 * shape's, a union's, and the number of a generic class's instance (`Box%1`).
 * Each is known by what it stands for: a shape by its fields, a union by its
 * arms, an instance by the class declaration and the type arguments. What
 * cannot be known so is the same as nothing in the other lowering.
 *
 * shape-agreement.ts matches shapes too, but takes all instances of a class
 * for one: it asks whether shapes that look alike carry the same facts. */
import { createHash } from "node:crypto";
import type { IrRecordShape, IrType, IrUnionDef } from "../../ir/nodes.js";

/** An instance of a generic class: the class's declaration, as a text no
 * other declaration has, and the type arguments. */
export interface ClassInstance {
  readonly declaration: string;
  readonly args: readonly IrType[];
}

/** What the ids in one lowering's types stand for. */
export interface LoweredTypes {
  readonly records: readonly IrRecordShape[];
  readonly unions: readonly IrUnionDef[];
  /** By class name; null for a name that stands for several instances. */
  readonly instances: ReadonlyMap<string, ClassInstance | null>;
}

/** By `<the IrType property that names it> <id>`: a text for what the id
 * stands for, as deep as was looked so far. */
type Known = ReadonlyMap<string, string>;

const digest = (v: unknown): string => createHash("sha1").update(JSON.stringify(v)).digest("base64");

/** A text that nothing in the other lowering has. */
const alone = (side: string, id: string): string => `?${side} ${id}`;

function start(m: LoweredTypes, side: string): Known {
  return new Map([
    ...m.records.map((s): [string, string] => [`shapeId ${s.id}`, ""]),
    ...m.unions.map((u): [string, string] => [`unionId ${u.id}`, ""]),
    ...[...m.instances].map(([name, i]): [string, string] => [`className ${name}`, i === null ? alone(side, name) : ""]),
  ]);
}

/** One more level of structure than `known` tells apart. */
function deeper(m: LoweredTypes, known: Known, side: string): Known {
  const spelled = (t: IrType): string => JSON.stringify(t, (key, v: unknown) => {
    if (typeof v !== "string" || (key !== "shapeId" && key !== "unionId" && key !== "className")) return v;
    // Any other class has one name in every lowering (Lowerer.classNamer).
    return known.get(`${key} ${v}`) ?? (key === "className" && !/%\d+$/.test(v) ? v : alone(side, v));
  });
  const next = new Map(known);
  for (const s of m.records) {
    const fields = s.fields.map((f) => [f.name, spelled(f.type), f.internal === true]);
    next.set(`shapeId ${s.id}`, digest(["record", fields, s.tuple === true, s.indexValue === undefined ? null : spelled(s.indexValue)]));
  }
  for (const u of m.unions) next.set(`unionId ${u.id}`, digest(["union", u.arms.map(spelled).sort()]));
  for (const [name, i] of m.instances) if (i !== null) next.set(`className ${name}`, digest(["class", i.declaration, i.args.map(spelled)]));
  return next;
}

/** For each of two lowerings, a text for a shape id: equal where the record
 * types are. */
export function recordIdentities(a: LoweredTypes, b: LoweredTypes): [(shapeId: string) => string, (shapeId: string) => string] {
  let [ofA, ofB] = [start(a, "a"), start(b, "b")];
  // Until another level tells no more of them apart, taken together: types
  // that refer to themselves can differ deeper than either side alone shows.
  for (let count = -1; ; ) {
    [ofA, ofB] = [deeper(a, ofA, "a"), deeper(b, ofB, "b")];
    const now = new Set([...ofA.values(), ...ofB.values()]).size;
    if (now === count) break;
    count = now;
  }
  return [(id) => ofA.get(`shapeId ${id}`) ?? alone("a", id), (id) => ofB.get(`shapeId ${id}`) ?? alone("b", id)];
}
