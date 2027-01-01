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
 *   - by a spread, a rest or a width copy of a record that lacks one itself,
 *     or of undefined, which has no keys at all.
 *
 * Told from the module as the frontend made it, where a copied field still
 * stands in the literal it is copied into.
 *
 * It is a guess made ahead of the emission, to save time: a shape it leaves
 * out must be noticed where a key is left out or such a record is copied,
 * never answered as if every key were there. */
import { type IrExpr, type IrFunction, type IrModule, type IrStmt, type IrType, isUnitType } from "../../ir/nodes.js";
import { presentLocals, provenPresent } from "../shared/may-throw.js";

/** Can a field of the type leave open whether its key is there? (A union says
 * so by its undefined arm; one without, a dynamic value and a type of one
 * value are not asked.) The frontend's plainFieldPresent asks the same. */
export function isPlainField(t: IrType): boolean {
  return t.kind !== "union" && t.kind !== "dyn" && t.kind !== "jsval" && !isUnitType(t);
}

/** The ids of the shapes a record of which can lack the key of a plain field. */
export function shapesThatCanLackKey(mod: IrModule): ReadonlySet<string> {
  const shapes = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u.arms]));
  const plainFields = new Map([...shapes].map(([id, r]) => [id, new Set(r.fields.filter((f) => isPlainField(f.type)).map((f) => f.name))]));
  const lacking = new Set<string>();
  /** By a shape, those its records are copied into. */
  const copies = new Map<string, Set<string>>();

  const lacks = (shapeId: string): void => {
    if (lacking.has(shapeId) || !plainFields.get(shapeId)?.size) return;
    lacking.add(shapeId);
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

  const copied = (read: IrExpr & { kind: "recordGet" }, into: string, isThere: (e: IrExpr) => boolean): void => {
    if (!isPlainField(read.type)) return;
    let targets = copies.get(read.shapeId);
    if (targets === undefined) copies.set(read.shapeId, (targets = new Set()));
    targets.add(into);
    if (lacking.has(read.shapeId) || !isThere(read.obj)) lacks(into);
  };

  const visitFunction = (fn: IrFunction): void => {
    let present: ReadonlySet<string> | null = null;
    const isThere = (e: IrExpr): boolean => provenPresent(e, (present ??= presentLocals(fn)));
    /** `into`: the shape of the literal whose plain field `n` is a value for. */
    const visit = (n: unknown, into: string | null): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (const x of n) visit(x, into);
        return;
      }
      const e = n as IrExpr | IrStmt;
      switch (e.kind) {
        case "recordLit": {
          if (e.type.kind !== "record") break;
          const { shapeId } = e.type;
          const plain = plainFields.get(shapeId);
          // (An entry the literal drops holds a value for a later one.)
          for (const f of e.fields) visit(f.value, f.drop === true || (f.overflow !== true && plain?.has(f.name) === true) ? shapeId : null);
          return;
        }
        case "recordGet":
          if (e.spreadCopy === true && into !== null) copied(e, into, isThere);
          break;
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
      for (const [key, x] of Object.entries(n)) if (key !== "type" && key !== "loc") visit(x, into);
    };
    visit(fn.body, null);
  };

  for (const fn of mod.functions) visitFunction(fn);
  return lacking;
}
