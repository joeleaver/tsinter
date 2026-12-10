/* Iterable RECORDS: the hidden slot behind a record's `[Symbol.iterator]()`.
 *
 * A record type (an interface, a type literal, an object literal's own
 * type) may declare the iteration protocol's entry point —
 *
 *   interface Bag { readonly count: number; [Symbol.iterator](): Iterator<number>; }
 *
 * — and an object literal fills it with a method. The member is keyed by a
 * well-known SYMBOL, so it has no string name a record field could carry:
 * the shape stores the method in the reserved internal slot ITERATOR_SLOT,
 * a zero-parameter closure answering the GENERATOR the protocol drives (the
 * same IR result a class's `[Symbol.iterator]()` has — see
 * lower-iterator-objects.ts for why a generator is exact through the
 * protocol). for-of, array spread and `yield*` call the slot (GetIterator)
 * and drive the generator; array destructuring refuses (SC1031).
 *
 * Being INTERNAL, the slot stays out of every string-key surface, as the
 * symbol stays out of them in Node (Object.keys/entries/values, for-in;
 * JSON.stringify of such a record still refuses, as for any record with a
 * function member); the surfaces that DO see own symbol properties
 * (inspection, deep equality, spread copies, structured clone, width
 * views that would drop it) fence by name (shapeHasIteratorSlot). */
import * as ts from "../ts7/adapter.js";
import { type IrType, DYN, ITERATOR_SLOT, UNDEFINED_T, VOID, funcOf } from "../../ir/nodes.js";
import { genResultRecord } from "./generators.js";
import { mapType } from "./map-type.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { ShapeRegistry, UnionRegistry } from "./registries.js";

export { ITERATOR_SLOT };

type GenType = IrType & { kind: "generator" };

/** True when `p` is the member keyed by the well-known `Symbol.iterator`
 * (the checker names it `__@iterator@<id>`; a program's own `unique
 * symbol` named `iterator` is told apart by its declaration's key). */
export function isIteratorMember(p: ts.Symbol, ctx: TypeMapperCtx): boolean {
  if (!p.name.startsWith("__@iterator@")) return false;
  const decls = ctx.checker.declarationsOf(p);
  return decls.length > 0 && decls.every((d) => {
    const name = (d as { name?: ts.Node }).name;
    if (name === undefined || !ts.isComputedPropertyName(name)) return false;
    let k = name.expression;
    while (ts.isParenthesizedExpression(k)) k = k.expression;
    if (!ts.isPropertyAccessExpression(k) || !ts.isIdentifier(k.name) || k.name.text !== "iterator") return false;
    const sym = ctx.checker.getSymbolAtLocation(k);
    return sym !== undefined && ctx.checker.declarationsOf(sym).some((sd) => ctx.isStdlibFile(sd.getSourceFile()));
  });
}

/** The stdlib interface or alias a checker type names (null for user and
 * anonymous types). */
export function stdlibTypeName(t: ts.Type, checker: ts.TypeChecker, isStdlibFile: (sf: ts.SourceFile) => boolean): string | null {
  const sym = t.getAliasSymbol() ?? t.getSymbol();
  if (!sym) return null;
  const decls = checker.declarationsOf(sym);
  return decls.length > 0 && decls.every((d) => isStdlibFile(d.getSourceFile())) ? sym.name : null;
}

/** The generator type an `Iterator<T, TReturn, TNext>`-family result
 * spells: T's mapping yields; a defaulted (any/unknown) or
 * void/undefined/never TReturn carries no value; TNext is any (dyn) or
 * void/undefined. A string names why anything else has no lowering. */
export function iteratorChannelsOf(
  t: ts.Type,
  checker: ts.TypeChecker,
  mapT: (t: ts.Type) => IrType | null,
  shapes: ShapeRegistry,
  unions: UnionRegistry,
): GenType | string {
  const [yieldTs, retTs, nextTs] = checker.getTypeArguments(t as ts.TypeReference);
  const ANYISH = ts.TypeFlags.Any | ts.TypeFlags.Unknown;
  const UNITISH = ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
  if (!yieldTs || (yieldTs.flags & (ANYISH | ts.TypeFlags.Never)) !== 0) {
    return "an iterator over any, unknown or never values has no static element type — declare its element type";
  }
  const yieldT = mapT(yieldTs);
  if (!yieldT || yieldT.kind === "void" || yieldT.kind === "dyn") return "its element type has no lowering";
  if (retTs !== undefined && (retTs.flags & (ANYISH | UNITISH)) === 0) {
    return "an iterator with a declared return value — the for-of protocol never reads it; drop the second type argument";
  }
  let nextT: IrType = UNDEFINED_T;
  if (nextTs !== undefined && (nextTs.flags & UNITISH) === 0) {
    if ((nextTs.flags & ANYISH) === 0) {
      return "an iterator whose next() takes a value — the for-of protocol never sends one; drop the third type argument";
    }
    nextT = DYN;
  }
  const genT: GenType = { kind: "generator", yieldT, retT: VOID, nextT };
  if (!genResultRecord(genT.yieldT, genT.retT, shapes, unions)) return "its element type has no IteratorResult record";
  return genT;
}

/** The slot type of a record's `[Symbol.iterator]` member: a closure of
 * no parameters answering the generator its declared result spells —
 * `Iterator<T>` (its channels, iteratorChannelsOf), or a result that maps
 * to a generator itself (`IterableIterator<T>`, `Generator<T>`, the
 * inferred type of a `*[Symbol.iterator]()` method). Null for any other
 * member (parameters, overloads, a generic method, an optional member, an
 * iterator object type the protocol adapter cannot see through): the
 * record keeps no mapping, as before. */
export function iteratorSlotType(p: ts.Symbol, ctx: TypeMapperCtx): IrType | null {
  if ((p.flags & ts.SymbolFlags.Optional) !== 0) return null;
  const sigs = ctx.checker.getCallSignatures(ctx.checker.getTypeOfSymbol(p));
  if (sigs.length !== 1) return null;
  const sig = sigs[0]!;
  if (sig.getParameters().length !== 0 || (sig.getTypeParameters()?.length ?? 0) !== 0) return null;
  const ret = ctx.checker.getReturnTypeOfSignature(sig);
  const mapped = mapType(ret, ctx);
  if (mapped?.kind === "generator") return funcOf([], mapped);
  if (stdlibTypeName(ret, ctx.checker, ctx.isStdlibFile) !== "Iterator") return null;
  const genT = iteratorChannelsOf(ret, ctx.checker, (t) => mapType(t, ctx), ctx.shapes, ctx.unions);
  return typeof genT === "string" ? null : funcOf([], genT);
}
