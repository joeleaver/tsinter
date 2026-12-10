/* Unit H (boards #259/#268, Joe's ruling D2 as approved 2026-10-26):
 * typed composites and the island share, never copy, wherever the island
 * can hold the typed value itself (SEMANTICS.md S115).
 *
 * LIFTS — a typed array, tuple or record entering an `any` slot — become
 * live VIEWS: one island value per static value (jsView), whose reads box
 * the typed elements on access and whose writes store into the typed
 * storage after the declared-type check. The view's operations are
 * ordinary compiled functions built in island-views/ (view-factory.ts),
 * per static type, as closures over the static value (len/get/set/
 * truncate for arrays and tuples, keys/get/set for records): every
 * backend runs the same code; a backend only supplies the container (a
 * dyn VIEW kind on wasm, an engine Proxy on the native lanes) and the
 * identity rule (two views of one static value are one island value).
 *
 * EXITS — an island value entering a typed composite slot — would have to
 * COPY (typed storage cannot be an engine value). They are allowed only
 * where the copy is unobservable because the island value is FRESH: built
 * right there and held by nothing else (freshness.ts `exitIsFresh`).
 * Every other exit is refused at compile time, by name (SC1090, the same
 * text on every lane). Inside a view's own set accessor an island value
 * entering a nested typed slot must BE a view of that slot's type
 * (jsUnview — it unwraps, no copy) or the write throws a named TypeError.
 *
 * This module: what the others share — whether a type is a typed
 * composite, a type as the unit-H messages spell it, and the IR
 * builders of the view accessors. */
import type { Lowerer } from "../lowerer.js";
import {
  F64,
  JSVAL,
  STRING,
  VOID,
  shapeHasReservedFields,
  type IrExpr,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";

/** Does a value of this IR type cross the island boundary as typed
 * storage (an array, a tuple or record, or a union carrying one)? */
export function isTypedComposite(L: Lowerer, t: IrType): boolean {
  if (t.kind === "array" || t.kind === "record") return true;
  if (t.kind === "union") {
    return (L.unions.get(t.unionId)?.arms ?? []).some((a) => a.kind === "array" || a.kind === "record");
  }
  return false;
}

/** A type as the unit-H messages spell it: a record's fields in their
 * DECLARATION order (the program's own spelling), optional ones with
 * `?`; everything else as the compiler's usual rendering. */
export function fmtS(L: Lowerer, t: IrType): string {
  if (t.kind === "record") {
    const shape = L.shapes.get(t.shapeId);
    if (shape && !shape.tuple && !shapeHasReservedFields(shape)) {
      const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
      const members = order
        .map((nm) => shape.fields.find((f) => f.name === nm))
        .filter((f): f is NonNullable<typeof f> => f !== undefined)
        .map((f) => {
          if (f.optional && f.type.kind === "union") {
            const arms = (L.unions.get(f.type.unionId)?.arms ?? []).filter((a) => a.kind !== "undefinedT");
            if (arms.length === 1) return `${f.name}?: ${L.fmt(arms[0]!)}`;
          }
          return `${f.name}${f.optional ? "?" : ""}: ${L.fmt(f.type)}`;
        });
      if (shape.indexValue) members.push(`[key: string]: ${L.fmt(shape.indexValue)}`);
      return members.length === 0 ? "{}" : `{ ${members.join("; ")} }`;
    }
  }
  return L.fmt(t);
}

export const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });

export const str = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });

export const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });

export const undef = (loc: SrcLoc): IrExpr => ({ kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc });

export const throwStmt = (kind: 0 | 1 | 2, message: IrExpr, loc: SrcLoc): IrStmt => ({
  kind: "exprStmt",
  expr: { kind: "libCall", fn: "error.nodeThrow", args: [num(kind, loc), str("", loc), message], type: VOID, loc },
  loc,
});

/** GH #86 review (SEMANTICS.md S122): a write dynamic code makes that typed
 * storage cannot hold is a check Node never makes — it ENDS the program
 * with the named fence (runtimeFence). */
export const fenceStmt = (message: string, loc: SrcLoc): IrStmt => ({
  kind: "runtimeFence",
  code: "SC1090",
  // the view's accessor helpers serve every write site, so the text names
  // the operation rather than one line
  message: `${message} [SC1090 at a write from dynamic code]`,
  loc,
});

export const cat = (...parts: IrExpr[]): IrExpr =>
  parts.reduce((a, b) => ({ kind: "strConcat", left: a, right: b, type: STRING, loc: a.loc }));
