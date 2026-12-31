/* The records only the program's own literals make and only its own writes
 * change: what across.ts judges the fields of like a class's.
 *
 * A record of any other shape may come from a cast, JSON, a dynamic value or
 * a library function, or be written by one, and any of its fields may be
 * missing. So every kind of node that isn't known here to hand records on as
 * they are takes out each shape its types reach. */
import type { IrModule, IrType } from "../../../ir/nodes.js";

type Node = Record<string, unknown> & { kind?: string };

/** What hands records on, reads them, or is looked at by across.ts itself. */
const HANDS_ON: ReadonlySet<string> = new Set([
  "varDecl", "assign", "assignExpr", "exprStmt", "if", "while", "doWhile", "for", "forOf", "switch", "block", "return",
  "varRef", "call", "virtualCall", "callValue", "closure", "new", "seqExpr", "ternary", "logical", "nullish", "present", "isUndef",
  "recordLit", "recordGet", "recordSet", "fieldGet", "fieldSet", "arrayLit", "arrayGet", "arraySet", "arrayNewLen",
  "mapNew", "mapIntrinsic", "setNew", "setIntrinsic", "unionWrap", "unionIsTag", "unionNarrow", "slotUndef",
]);
/** The array methods that hand elements on, or read them. */
const ARRAY_METHODS: ReadonlySet<string> = new Set(["length", "push", "pushSpread", "pop", "shift", "splice", "slice", "indexOf", "includes", "toReversed", "toSpliced", "with", "sort", "toSorted"]);

const handsOn = (n: Node): boolean =>
  HANDS_ON.has(n.kind!) || (n.kind === "arrIntrinsic" && ARRAY_METHODS.has(n["method"] as string)) ||
  (n.kind === "intrinsic" && (n["name"] === "console.log" || n["name"] === "console.error"));

/** The ids of those shapes. (A tuple's positions, and the keys of an index
 * signature, are written in more ways than a field.) */
export function ownRecords(mod: IrModule, eachNode: (n: unknown, f: (node: Node) => void) => void): ReadonlySet<string> {
  const shapes = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const own = new Set((mod.records ?? []).filter((r) => r.tuple !== true && r.indexValue === undefined).map((r) => r.id));
  if (own.size === 0) return own;
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u.arms]));
  const seen = new Set<string>();
  /** Takes out every shape a value of the type can hold. (An instance is
   * made by `new` alone, and its fields are the program's.) */
  const reach = (t: unknown): void => {
    if (t === null || typeof t !== "object") return;
    if (Array.isArray(t)) return t.forEach(reach);
    const type = t as IrType;
    if (type.kind === "record") return reachShape(type.shapeId);
    if (type.kind === "union") {
      if (seen.has(`u:${type.unionId}`)) return;
      seen.add(`u:${type.unionId}`);
      return reach(unions.get(type.unionId));
    }
    Object.values(type).forEach(reach);
  };
  const reachShape = (id: string): void => {
    if (seen.has(`r:${id}`)) return;
    seen.add(`r:${id}`);
    own.delete(id);
    const shape = shapes.get(id);
    if (shape !== undefined) reach([...shape.fields.map((f) => f.type), shape.indexValue]);
  };
  for (const fn of mod.functions) {
    eachNode(fn.body, (n) => {
      if (n.kind === undefined || handsOn(n)) return;
      if (typeof n["shapeId"] === "string") reachShape(n["shapeId"]);
      reach(n["type"]);
      for (const held of Object.values(n)) {
        for (const x of Array.isArray(held) ? held : [held]) if (x !== null && typeof x === "object") reach((x as { type?: unknown }).type);
      }
    });
  }
  return own;
}
