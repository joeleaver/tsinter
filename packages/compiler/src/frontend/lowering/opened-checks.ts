/* Where a lowering with opened types (types/opened-types.ts) checks a dynamic
 * value into one of them.
 *
 * The check takes the first member that fits (dyn/check.ts, GH #701), and the
 * plain member of an opened type fits every value that a narrower one fits: the
 * value would lose the narrower one's own fields, silently. No order of the
 * members helps every value, so such a lowering is not kept
 * (opened-choice.ts).
 *
 * The backend makes these checks in one place, dynCheckHelper. What asks for it
 * is listed here, by IR node: a dynamic value or an exit from one, a new value
 * given to an unview, a function made dynamic (its arguments), a function got
 * from a dynamic value (its result: part of the type checked), a write by key
 * into a record with an index of dynamic values, and the value a dropped
 * generator return gives. A new caller of dynCheckHelper belongs here too. */
import { type IrModule, type IrRecordShape, type IrType, type SrcLoc, typeKey } from "../../ir/nodes.js";

interface Types {
  readonly shape: (id: string) => IrRecordShape | undefined;
  readonly arms: (id: string) => readonly IrType[] | undefined;
  /** Are these the members of an opened type, or of a union with one? */
  readonly isOpened: (arms: readonly IrType[]) => boolean;
}

const isType = (v: unknown): v is IrType => typeof v === "object" && v !== null && typeof (v as { kind?: unknown }).kind === "string";

/** The types that `t` holds, those of its record's fields and of its union's
 * members included. */
function inside(t: IrType, types: Types): readonly IrType[] {
  if (t.kind === "union") return types.arms(t.unionId) ?? [];
  if (t.kind === "record") {
    const shape = types.shape(t.shapeId);
    return shape === undefined ? [] : [...shape.fields.map((f) => f.type), ...(shape.indexValue ? [shape.indexValue] : [])];
  }
  return Object.values(t).flat().filter(isType);
}

/** Every type in `t`, itself first. */
function* all(t: IrType, types: Types, seen = new Set<string>()): Generator<IrType> {
  const id = t.kind === "union" ? t.unionId : t.kind === "record" ? t.shapeId : null;
  if (id !== null) {
    if (seen.has(id)) return;
    seen.add(id);
  }
  yield t;
  for (const x of inside(t, types)) yield* all(x, types, seen);
}

/** The first place of `m` where a dynamic value is checked into an opened type,
 * or into one that holds it; null where there is none. */
export function checkedIntoOpened(m: IrModule, types: Types): SrcLoc | null {
  const known = (test: (x: IrType) => boolean): ((t: IrType) => boolean) => {
    const answers = new Map<string, boolean>();
    return (t) => {
      const key = typeKey(t);
      const answer = answers.get(key) ?? [...all(t, types)].some(test);
      answers.set(key, answer);
      return answer;
    };
  };
  const holdsOpened = known((x) => x.kind === "union" && types.isOpened(types.arms(x.unionId) ?? []));
  const takesOpened = known((x) => x.kind === "func" && x.params.some(holdsOpened));
  const isCheck = (n: Record<string, unknown>): boolean =>
    n["kind"] === "dynCheck" || n["kind"] === "jsExit" || (n["kind"] === "jsUnview" && n["takesNew"] !== undefined);
  const isInto = (n: Record<string, unknown>): boolean => {
    if (isCheck(n)) return holdsOpened(n["type"] as IrType);
    const value = n["value"] as { type?: IrType } & Record<string, unknown>;
    switch (n["kind"]) {
      case "dynFrom":
      case "jsMarshal":
        return takesOpened(value.type!);
      case "jsView":
        return (n["fns"] as { type: IrType }[]).some((f) => takesOpened(f.type));
      case "unionWrap":
        return isCheck(value) && types.isOpened(types.arms(n["unionId"] as string) ?? []);
      case "recordKeySet": {
        const shape = types.shape(n["shapeId"] as string);
        return shape?.indexValue?.kind === "dyn" && shape.fields.some((f) => holdsOpened(f.type));
      }
      case "genResume":
        return n["dropRead"] !== undefined && holdsOpened((n["dropRead"] as { valueT: IrType }).valueT);
      default:
        return false;
    }
  };
  const seen = new Set<object>();
  let found: SrcLoc | null = null;
  const visit = (v: unknown): void => {
    if (found !== null || v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (!Array.isArray(v) && isInto(v as Record<string, unknown>)) {
      found = (v as { loc: SrcLoc }).loc;
      return;
    }
    for (const x of Object.values(v)) visit(x);
  };
  visit(m);
  return found;
}
