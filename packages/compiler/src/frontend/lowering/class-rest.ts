/* Object rest over a class instance (`const { a, ...rest } = inst`).
 *
 * The rest is a fresh record of the static class's own fields. An instance
 * of a SUBCLASS can own more, which JavaScript copies too (GH #307). The
 * rest's type cannot name those keys, so where the program could see one the
 * record's shape is given a slot for it and the program is lowered again
 * (rest-keys.ts): the rest is then one literal per subclass, in Node's own
 * key order, picked by the instance's class. Which rests need it is S125
 * (b)'s question, answered once the whole program is lowered
 * (class-rest-judge.ts); an instance whose keys still have no slot stops at
 * the rest by name (SEMANTICS.md S125's GH #307 amendment). A rest whose
 * missing keys nothing could see is left as it was lowered. */
import type * as ts from "../ts7/adapter.js";
import type { IrExpr, IrType } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import type { ClassInfo } from "./classes/class-info.js";
import { noteUndecided } from "./record-order/undecided.js";
import type { Lowerer } from "./lowerer.js";

/** A rest's source, kept beside its record literal (`Lowerer.classRests`). */
export interface ClassRest {
  className: string;
  /** The keys the pattern's other elements take. */
  consumed: ReadonlySet<string>;
  /** A read of the instance (pure: the pattern's own temporary). */
  src: IrExpr;
  /** The fields the static class gives the rest, in key order. */
  own: readonly string[];
  /** The literal of the rest for an instance of `sub`, with its fields
   * `added` too, each of which has a slot in the rest's shape. */
  literalOf(sub: ClassInfo, added: readonly string[]): RestLit;
}

export type RestLit = IrExpr & { kind: "recordLit" };

/** The fresh record for `{ a, ...rest }` over a CLASS-INSTANCE source:
 * JS's CopyDataProperties copies the OWN ENUMERABLE properties — the
 * instance FIELDS, base chain included, in property-creation order
 * (base constructors assign theirs first) — and never the prototype
 * members (methods and accessors stay behind; the checker's rest type
 * excludes them too, so the two sides agree). The packed record must
 * agree with the checker's rest type field-for-field — a non-public
 * field IS copied by JS but the rest type cannot name it (silent
 * divergence; fence) — and key-for-key in ORDER: the packed shape's
 * JSON/Object.keys order is first-seen global metadata, and a checker
 * rest type that reorders (own-before-inherited) would make the
 * enumeration surfaces diverge from Node, so it fences instead of
 * silently reordering. Runtime-provided chains (Error/EventEmitter/
 * stream roots) carry runtime-internal state no record copy can
 * reproduce — fenced. ES-#private fields are own but non-enumerable:
 * JS skips them and so does the packing.
 * The static class's fields are all the instance's unless it is of a
 * SUBCLASS that declares more: the rest is noted here for judgeClassRests,
 * which rewrites it once every class of the program is known. */
export function classInstanceRestValue(L: Lowerer, blame: ts.Node,
  srcRef: () => IrExpr,
  srcType: IrType & { kind: "object" },
  info: ClassInfo,
  consumed: Set<string>,
  restT: IrType | null,): IrExpr {
  const loc = locOf(blame);
  for (let c: ClassInfo | null = info; c; c = c.base) {
    if (c.builtinError || c.builtinEmitter || c.builtinStream) {
      L.unsupported(
        "SC1031",
        blame,
        "rest bindings over runtime-provided class instances (Error/EventEmitter/stream internals have no record form)",
      );
    }
  }
  if (restT?.kind !== "record") {
    L.unsupported(
      "SC1031",
      blame,
      restT
        ? `rest bindings packing the remaining properties as '${L.fmt(restT)}' (only plain record types pack)`
        : "rest bindings whose packed type has no static mapping (only plain record types pack)",
    );
  }
  const restShape = L.shapes.get(restT.shapeId);
  if (!restShape) throw new Error(`lowerer bug: rest binding over unknown shape ${restT.shapeId}`);
  if (restShape.indexValue || restShape.tuple) {
    L.unsupported("SC1031", blame, "rest bindings over index-signature shapes (the undeclared entries would need overflow packing)");
  }
  L.generics.takenWhole.add(info);
  const remaining = info.def.fields.filter((f) => copiedByRest(f.name) && !consumed.has(f.name));
  const declared = restShape.fields.filter((f) => f.added !== true);
  for (const f of remaining) {
    if (!declared.some((rf) => rf.name === f.name)) {
      L.unsupported(
        "SC1031",
        blame,
        `rest bindings over instances of '${info.def.jsName ?? info.def.name}' (JS copies the non-public field '${f.name}' into the rest object, which the rest type cannot name)`,
      );
    }
  }
  for (const rf of declared) {
    if (!remaining.some((f) => f.name === rf.name)) {
      L.unsupported(
        "SC1031",
        blame,
        `the rest field '${rf.name}' is not an instance field of '${info.def.jsName ?? info.def.name}'`,
      );
    }
  }
  const emitOrder = (restShape.declaredOrder ?? restShape.fields.map((f) => f.name)).filter((n) => declared.some((f) => f.name === n));
  if (emitOrder.length !== remaining.length || emitOrder.some((n, i) => n !== remaining[i]!.name)) {
    L.unsupported(
      "SC1031",
      blame,
      "rest bindings over class instances whose packed key order cannot match Node's (Object.keys/JSON.stringify would enumerate the copied fields in a different order)",
    );
  }
  const fieldsOf = (cls: ClassInfo, src: () => IrExpr, names: readonly string[]): { name: string; value: IrExpr }[] => names.map((name) => {
    const fieldType = cls.fields.get(name) ?? cls.def.fields.find((f) => f.name === name)!.type;
    const read = L.fieldGetExpr({ container: "class", obj: src(), className: cls.def.name, field: name, fieldType }, loc, blame);
    return { name, value: L.coerceInto(blame, read, restShape.fields.find((rf) => rf.name === name)!.type) };
  });
  const own = remaining.map((f) => f.name);
  const lit = (fields: { name: string; value: IrExpr }[]): RestLit => ({ kind: "recordLit", fields, type: restT, loc });
  noteUndecided(L, restT.shapeId, null, loc);
  const rest = lit(fieldsOf(info, srcRef, own));
  L.classRestNoted = true;
  L.classRests.set(rest, {
    className: srcType.className,
    consumed,
    // The guard reads the instance again, so it keeps a reference of its own.
    src: srcRef(),
    own,
    literalOf: (sub, added) => {
      const src = (): IrExpr => ({ kind: "downcast", value: srcRef(), type: { kind: "object", className: sub.def.name }, loc });
      return lit([...fieldsOf(info, srcRef, own), ...fieldsOf(sub, src, added)]);
    },
  });
  return rest;
}

/** Is the own field one JavaScript's rest copies? */
export const copiedByRest = (name: string): boolean => !name.startsWith("#") && !name.startsWith("%");

/** Marks the value of an object rest (or a spread) of a RECORD whose IR may
 * not show the pass a whole-value use of its source (nothing is left to
 * copy, or plain field reads: the assignment form's, an optional record's
 * spread's): it lists every key the source has.
 * A crossing into a dynamic slot may rebuild the literal, so there its field
 * reads (`lit`'s) carry the mark as well. Answers `rest`. */
export function noteRecordRest(L: Lowerer, rest: IrExpr, from: IrType, lit?: IrExpr): IrExpr {
  L.recordRests.set(rest, from);
  if (lit?.kind === "recordLit" && (rest.type.kind === "dyn" || rest.type.kind === "jsval")) {
    for (const f of lit.fields) L.recordRests.set(f.value, from);
  }
  return rest;
}
