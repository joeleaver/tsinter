/* Can the program hold a missing bigint or symbol (SEMANTICS.md S119)? The
 * helpers of those kinds test for one only where it can: any other program
 * keeps the helpers without the tests. Asked by add-presence.ts. */
import type { IrExpr, IrModule, IrRecordShape, IrType } from "../../../ir/nodes.js";
import { isPresent, presentLocals } from "./proof.js";

export type MayMiss = NonNullable<IrModule["mayMiss"]>;
type Kind = keyof MayMiss;

/** The kinds a value may be missing of. One comes from an expression that
 * isn't surely present, or lies unread in an array, a record or an object
 * (a hole, a field nobody set): there only a literal is known to have none.
 * A Map or Set holds only what one of those gave it. */
export function mayMissOf(mod: IrModule): MayMiss {
  const found: MayMiss = {};
  const within = heldKinds(mod);
  for (const fn of mod.functions) {
    let locals: ReadonlySet<string> | null = null;
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object" || (found.bigint && found.symbol)) return;
      if (Array.isArray(n)) return n.forEach(visit);
      const node = n as Record<string, unknown>;
      const type = node["type"] as IrType | undefined;
      if (typeof node["kind"] === "string" && type !== undefined) {
        const e = node as unknown as IrExpr;
        if (type.kind === "bigint" || type.kind === "symbol") {
          if (found[type.kind] !== true && !isPresent(e, (locals ??= presentLocals(fn)))) found[type.kind] = true;
        } else if (!(e.kind === "recordLit" || (e.kind === "arrayLit" && e.holes !== true))) {
          for (const kind of within(type)) found[kind] = true;
        }
      }
      for (const key of Object.keys(node)) if (key !== "type" && key !== "loc") visit(node[key]);
    };
    visit(fn.body);
  }
  return found;
}

const slotTypes = (r: IrRecordShape | undefined): IrType[] => [...(r?.fields ?? []).map((f) => f.type), ...(r?.indexValue ? [r.indexValue] : [])];

/** The kinds a value of a type may hold in an element or a field. */
function heldKinds(mod: IrModule): (type: IrType) => ReadonlySet<Kind> {
  const classes = new Map((mod.classes ?? []).map((c) => [c.name, c]));
  const records = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u]));
  const none: ReadonlySet<Kind> = new Set();
  const memo = new Map<string, ReadonlySet<Kind>>();
  /** What the named types reach: each once, so a recursive one ends. */
  const reach = (type: IrType, slot: boolean, out: Set<Kind>, seen: Set<string>): void => {
    const once = (key: string, types: () => readonly IrType[], held: boolean): void => {
      if (seen.has(key)) return;
      seen.add(key);
      for (const t of types()) reach(t, held, out, seen);
    };
    switch (type.kind) {
      case "bigint":
      case "symbol":
        if (slot) out.add(type.kind);
        return;
      case "array":
        return reach(type.elem, true, out, seen);
      case "union":
        return once(`u:${type.unionId}`, () => unions.get(type.unionId)?.arms ?? [], false);
      case "record":
        return once(`r:${type.shapeId}`, () => slotTypes(records.get(type.shapeId)), true);
      case "object": {
        const def = classes.get(type.className);
        const base = def?.base;
        return once(`o:${type.className}`, () => [...(def?.fields ?? []).map((f) => f.type), ...(base ? [{ kind: "object", className: base } as const] : [])], true);
      }
      default:
        return;
    }
  };
  const named = (type: IrType): string | null =>
    type.kind === "union" ? `u:${type.unionId}` : type.kind === "record" ? `r:${type.shapeId}` : type.kind === "object" ? `o:${type.className}` : null;
  return (type) => {
    const name = named(type);
    if (name === null && type.kind !== "array") return none;
    const known = name === null ? undefined : memo.get(name);
    if (known !== undefined) return known;
    const out = new Set<Kind>();
    reach(type, false, out, new Set());
    if (name !== null) memo.set(name, out);
    return out;
  };
}
