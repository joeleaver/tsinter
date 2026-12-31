/* Which record shapes can lack the key of a plain field (GH #1421)?
 *
 * A plain field's slot holds undefined for a key that was stored so and for
 * one that is not there (SEMANTICS.md S119 (i)). A key is not there only in a
 * record made from less than its type says:
 *
 *   - from a dynamic value, by a check of its type (dyn/check.ts): of a cast
 *     or an exit, of what a boxed function is given, of what a dynamic one
 *     wrapped in a function type answers, and of a value stored under a
 *     computed key;
 *   - by a copy of a record that lacks one itself, or of undefined, which has
 *     no keys at all: a spread, a rest, a width copy (key-copies.ts).
 *
 * The emitter goes by struct type, which shapes of one layout share: `{ id:
 * string }` lacks a key wherever `{ name: string }` does.
 *
 * Told from the module as the frontend made it, where a copied field still
 * stands in the literal it is copied into.
 *
 * It is a guess made ahead of the emission, to save time. A record of a shape
 * it leaves out is noticed where it is made, and the module is emitted again
 * (assembler/record/lacking.ts). */
import { type IrExpr, type IrFunction, type IrModule, type IrRecordShape, type IrStmt, type IrType, typeKey } from "../../ir/nodes.js";
import { presentLocals, provenPresent } from "../shared/may-throw.js";
import { fillsPlain, type KeyCopy, plainFieldsOf, visitCopies } from "./key-copies.js";

/** The ids of the shapes a record of which can lack the key of a plain field:
 * those told from the module, `known`, what is copied from either, and what
 * has the layout of one of them. A shape
 * without a plain field is never one. */
export function shapesThatCanLackKey(mod: IrModule, known: Iterable<string> = []): ReadonlySet<string> {
  const shapes = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u.arms]));
  const plainFields = plainFieldsOf(mod);
  const lacking = new Set<string>();
  /** By a shape, those its records are copied into. */
  const copies = new Map<string, Set<string>>();

  const twins = sameLayout(shapes);
  const lacks = (shapeId: string): void => {
    if (lacking.has(shapeId) || !plainFields.get(shapeId)?.size) return;
    lacking.add(shapeId);
    for (const twin of twins(shapeId)) lacks(twin);
    for (const to of copies.get(shapeId) ?? []) lacks(to);
  };

  /** A value of the type goes between typed and dynamic code: "in", it is
   * built from a dynamic one, or "out", a dynamic one from it. A function
   * takes its arguments the other way than it goes itself. */
  const crossed = { in: new Set<string>(), out: new Set<string>() };
  const cross = (t: IrType, way: "in" | "out"): void => {
    const first = (id: string): boolean => !crossed[way].has(id) && crossed[way].add(id) !== undefined;
    switch (t.kind) {
      case "record": {
        const shape = shapes.get(t.shapeId);
        if (shape === undefined || !first(t.shapeId)) return;
        // (A tuple of another length than its type's does not pass the check.)
        if (way === "in" && shape.tuple !== true) lacks(t.shapeId);
        for (const f of shape.fields) cross(f.type, way);
        if (shape.indexValue !== undefined) cross(shape.indexValue, way);
        return;
      }
      case "union":
        if (first(t.unionId)) for (const arm of unions.get(t.unionId) ?? []) cross(arm, way);
        return;
      case "array":
        cross(t.elem, way);
        return;
      case "promise":
        cross(t.inner, way);
        return;
      case "func":
        for (const p of t.params) cross(p, way === "in" ? "out" : "in");
        cross(t.ret, way);
        return;
      default:
        return;
    }
  };

  const copied = (copy: KeyCopy | null, into: string, isThere: (e: IrExpr) => boolean): void => {
    if (copy === null) return lacks(into);
    let targets = copies.get(copy.shapeId);
    if (targets === undefined) copies.set(copy.shapeId, (targets = new Set()));
    targets.add(into);
    if (lacking.has(copy.shapeId) || !isThere(copy.obj)) lacks(into);
  };

  const visitFunction = (fn: IrFunction): void => {
    let present: ReadonlySet<string> | null = null;
    const isThere = (e: IrExpr): boolean => provenPresent(e, (present ??= presentLocals(fn)));
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (const x of n) visit(x);
        return;
      }
      const e = n as IrExpr | IrStmt;
      switch (e.kind) {
        case "recordLit": {
          if (e.type.kind !== "record") break;
          const { shapeId } = e.type;
          for (const f of e.fields) if (fillsPlain(f, plainFields.get(shapeId))) visitCopies(f, (copy) => copied(copy, shapeId, isThere));
          break;
        }
        case "dynCheck":
        case "jsExit":
          cross(e.type, "in");
          break;
        case "jsUnview":
          if (e.takesNew !== undefined) cross(e.type, "in");
          break;
        case "genResume":
          if (e.dropRead !== undefined) cross(e.dropRead.valueT, "in");
          break;
        case "dynFrom":
        case "jsMarshal":
          cross(e.value.type, "out");
          break;
        case "recordKeyGet":
          if (e.type.kind === "dyn") cross(e.obj.type, "out");
          break;
        case "libCall":
          if (e.fn === "emitter.emit") for (const a of e.args.slice(2)) cross(a.type, "out");
          break;
        case "recordKeySet": {
          // Checked against the field the key names.
          const shape = shapes.get(e.shapeId);
          if (e.overflowOnly !== true && shape?.indexValue?.kind === "dyn") for (const f of shape.fields) cross(f.type, "in");
          break;
        }
        default:
          break;
      }
      for (const [key, x] of Object.entries(n)) if (key !== "type" && key !== "loc") visit(x);
    };
    visit(fn.body);
  };

  for (const id of known) lacks(id);
  for (const fn of mod.functions) visitFunction(fn);
  return lacking;
}

/** By a shape, those whose records are likely of the same struct type: their
 * fields are of the same types one by one, whatever the names. */
function sameLayout(shapes: ReadonlyMap<string, IrRecordShape>): (shapeId: string) => readonly string[] {
  const keys = new Map<string, string>();
  const ofType = (t: IrType): string => {
    switch (t.kind) {
      case "record": return ofShape(t.shapeId);
      case "union": return "union";
      case "array": return `[${ofType(t.elem)}]`;
      default: return typeKey(t);
    }
  };
  const ofShape = (id: string): string => {
    const shape = shapes.get(id);
    const known = keys.get(id);
    if (shape === undefined || known !== undefined) return known ?? id;
    keys.set(id, id); // (a shape inside itself is like no other)
    const ordered = shape.literalKeys === true || shape.fields.some((f) => f.optional === true);
    const index = shape.indexValue === undefined ? "" : ofType(shape.indexValue);
    const key = `{${shape.fields.map((f) => ofType(f.type)).join()}|${index}|${ordered}|${shape.tuple === true}}`;
    keys.set(id, key);
    return key;
  };
  let byKey: Map<string, string[]> | null = null;
  return (shapeId) => {
    if (byKey === null) {
      byKey = new Map();
      for (const id of shapes.keys()) {
        const twins = byKey.get(ofShape(id));
        if (twins === undefined) byKey.set(ofShape(id), [id]);
        else twins.push(id);
      }
    }
    return byKey.get(ofShape(shapeId)) ?? [];
  };
}
