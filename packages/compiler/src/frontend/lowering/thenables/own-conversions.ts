/* May an object of a static type have a conversion of its own (SEMANTICS.md
 * S083)? Asked of the objects a `() => void` function returned that have no
 * dynamic form, whose number number-of-object.ts makes. */
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { accessorSlotProp, type IrRecordShape, isInternalField } from "../../../ir/nodes.js";
import { conversionFacts, declKey, definesConversion } from "./conversion-facts.js";

const isConversion = (name: string): boolean => name === "valueOf" || name === "toString";

/** Does the class itself, or one it extends, give its instances one? */
export function classConverts(L: Lowerer, info: ClassInfo): boolean {
  const { classes } = conversionFacts(L);
  for (let c: ClassInfo | null = info; c !== null; c = c.base) if (c.decl !== null && classes.has(declKey(c.decl))) return true;
  return false;
}

/** The classes below `info` that give their instances one, the topmost of
 * each branch, among those a program with the class names `used` can make
 * an instance of. */
export function convertingSubclasses(L: Lowerer, info: ClassInfo, used: ReadonlySet<string>): ClassInfo[] {
  const makes = (c: ClassInfo): boolean => used.has(c.def.name) || c.subclasses.some(makes);
  return info.subclasses.flatMap((s) => (!makes(s) ? [] : classConverts(L, s) ? [s] : convertingSubclasses(L, s, used)));
}

/** May a class value typed as `info`'s have one: a static member, its own,
 * inherited, or of a subclass the value may be? */
export function classValueMayConvert(L: Lowerer, info: ClassInfo): boolean {
  const { all, statics } = conversionFacts(L);
  if (all) return true;
  const has = (c: ClassInfo): boolean => c.decl !== null && statics.has(declKey(c.decl));
  for (let c: ClassInfo | null = info; c !== null; c = c.base) if (has(c)) return true;
  const below = (c: ClassInfo): boolean => c.subclasses.some((s) => has(s) || below(s));
  return below(info);
}

/** May a record of `shape` have one? Its shape alone proves nothing: it may
 * be a wider literal's, or a class instance's, seen through a narrower type.
 * It is none's whose members do not have every field it must have. */
export function recordMayConvert(L: Lowerer, shape: IrRecordShape): boolean {
  const facts = conversionFacts(L);
  if (facts.all || facts.records) return true;
  const required = new Set<string>();
  for (const f of shape.fields) {
    const name = accessorSlotProp(f.name)?.prop ?? f.name;
    if (isConversion(name)) return true;
    // (A record of the compiler's own says nothing of the object it is for.)
    if (isInternalField(shape, f.name)) return definesConversion(L);
    const t = f.type;
    const mayMiss = f.optional === true || f.added === true || (t.kind === "union" && (L.unions.get(t.unionId)?.arms.some((a) => a.kind === "undefinedT") ?? true));
    if (!mayMiss) required.add(name);
  }
  const fits = (names: ReadonlySet<string>): boolean => [...required].every((r) => names.has(r));
  return facts.carriers.some(fits) || [...L.classes.values()].some((c) => classConverts(L, c) && fits(memberNames(c)));
}

/** The member of a record of `shape` that converts it to a number, where the
 * type shows it and nothing the type does not show may come before it: its
 * `valueOf`, or its `toString` where no such record has a `valueOf`. */
export function recordConversion(L: Lowerer, shape: IrRecordShape): IrRecordShape["fields"][number] | undefined {
  const facts = conversionFacts(L);
  if (facts.all || facts.records || facts.hidden || facts.nullProto || shape.indexValue !== undefined || shape.tuple === true) return undefined;
  if (shape.fields.some((f) => isInternalField(shape, f.name) || accessorSlotProp(f.name) !== null)) return undefined;
  const names = shape.fields.map((f) => f.name);
  const fits = (has: ReadonlySet<string>): boolean => names.every((n) => has.has(n));
  if ([...L.classes.values()].some((c) => classConverts(L, c) && fits(memberNames(c)))) return undefined;
  const own = shape.fields.find((f) => f.name === "valueOf");
  if (own !== undefined) return own;
  if (facts.carriers.some((c) => c.has("valueOf") && fits(c))) return undefined;
  return shape.fields.find((f) => f.name === "toString");
}

function memberNames(info: ClassInfo): Set<string> {
  const names = new Set(info.fields.keys());
  for (let c: ClassInfo | null = info; c !== null; c = c.base) {
    for (const m of [...c.methods.keys(), ...(c.genericMethods?.keys() ?? [])]) names.add(/^[gs]et:/.test(m) ? m.slice(4) : m);
  }
  return names;
}
