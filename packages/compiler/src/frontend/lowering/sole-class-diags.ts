/* The conversion half of SEMANTICS.md S157 (types/sole-class.ts maps an
 * interface implemented by one program class to that class). Every typed
 * slot's value passes Lowerer.coerceToExpected, and what it cannot convert
 * reaches Lowerer.requireExactShape; both ask here first, so a value of
 * another implementation converting to such an interface refuses at its
 * own site, by name, listing the implementations. Two cases:
 *   - the interface is represented as its class C: an object literal or
 *     an instance of a class outside C's family has no place in the slot;
 *   - the mixed case: the interface kept its record because the program
 *     also builds it from object literals (or two unrelated classes
 *     implement it), and a class instance carrying methods or accessors
 *     cannot become that record.
 * A dynamic value converting to C goes through the class unview instead
 * (class-views.ts): a C instance passes and anything else stops by name
 * when the program runs.
 *
 * Where the interface is its class only because the program asks its
 * values `instanceof` (types/sole-class.ts storedByTest), either is a
 * conflict instead (noteSoleClassConflict): the program is lowered again
 * with that interface kept as its record, which such a value can enter. */
import * as ts from "../ts7/adapter.js";
import { basename } from "node:path";
import type { Lowerer } from "./lowerer.js";
import { PoisonError } from "./lower-errors.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { typeEquals, type IrType, type SrcLoc } from "../../ir/nodes.js";

const where = (n: ts.Node): string => {
  const sf = n.getSourceFile();
  return `${basename(sf.fileName)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
};

const ifaceNames = (ifaces: Iterable<ts.Symbol>): string => [...ifaces].map((s) => `'${s.name}'`).join(", ");

/** The implementations the program shows for `iface`, for a message. */
function implementationList(L: Lowerer, iface: ts.Symbol, extra: string | null): string {
  const impls = L.typeCtx.soleClass?.of(iface);
  const parts = (impls?.roots ?? []).map((c) => `class ${c.name?.text ?? "(anonymous)"} at ${where(c)}`);
  for (const lit of impls?.literals ?? []) parts.push(`an object literal at ${where(lit)}`);
  if (extra !== null && !parts.some((p) => p === extra || p.startsWith(`${extra} at `))) parts.push(extra);
  return parts.join(", ");
}

/** What the source value is, in a message. */
function describeSource(L: Lowerer, actual: IrType): string {
  if (actual.kind === "object") return `class ${actual.className.replace(/^%m\d+\./, "")}`;
  return `a '${L.fmt(actual)}' value`;
}

/** The interfaces represented as `t`'s class, if `t` is such a class. */
function representedBy(L: Lowerer, t: IrType): Set<ts.Symbol> | undefined {
  if (t.kind !== "object") return undefined;
  const set = L.typeCtx.soleClass?.represented.get(t.className);
  return set !== undefined && set.size > 0 ? set : undefined;
}

/** A value of another type converts into the interfaces `ifaces`
 * represent as their class: a conflict for those stored so only for a
 * class question (the file header). */
export function noteSoleClassConflict(L: Lowerer, ifaces: Iterable<ts.Symbol>): void {
  L.typeCtx.soleClass?.noteConflict(ifaces);
}

/** A refusal's message, with the interfaces whose class representation it
 * is about. */
interface Mismatch {
  text: string;
  ifaces?: Set<ts.Symbol>;
}

/** The message for a value of another implementation converting to a
 * class-represented interface, or null when `actual` belongs in `expected`. */
function representedMismatch(L: Lowerer, actual: IrType, expected: IrType): Mismatch | null {
  const ifaces = representedBy(L, expected);
  if (ifaces === undefined || expected.kind !== "object") return null;
  if (actual.kind !== "object" && actual.kind !== "record") return null;
  if (actual.kind === "object" && (actual.className === expected.className || L.isSubclassOf(actual.className, expected.className))) return null;
  const cls = expected.className.replace(/^%m\d+\./, "");
  const src = describeSource(L, actual);
  const [first] = ifaces;
  const text =
    `${src} where interface ${ifaceNames(ifaces)} is expected (SEMANTICS.md S157: an interface implemented by one class is ` +
    `represented as that class, here '${cls}', so its slots hold only '${cls}' instances; implementations: ` +
    `${implementationList(L, first!, src.startsWith("class ") ? src : null)})`;
  return { text, ifaces };
}

/** The message for a class instance converting to the record of an
 * interface that has several implementations, or null. */
function mixedMismatch(L: Lowerer, actual: IrType, expected: IrType): Mismatch | null {
  if (expected.kind !== "record" || actual.kind !== "object") return null;
  const iface = L.typeCtx.soleClass?.mixedShapes.get(expected.shapeId);
  if (iface === undefined) return null;
  // Where the instance's width copy serves (S125: the record holds only
  // members the class keeps as plain fields, or none), the copy stays.
  if (L.objToRecordPlan(actual.className, expected.shapeId) !== null) return null;
  const src = describeSource(L, actual);
  const text =
    `${src} where interface '${iface.name}' is expected (SEMANTICS.md S157: an interface is represented as its one ` +
    `implementing class, and a class instance with methods or accessors cannot become a record; '${iface.name}' has ` +
    `several implementations: ${implementationList(L, iface, src)})`;
  return { text };
}

/** coerceToExpected's check: a value of another implementation flowing
 * into a class-represented interface (or a mixed interface's record)
 * refuses at the value's own location. */
export function soleClassCoerceCheck(L: Lowerer, actual: IrType, expected: IrType, loc: SrcLoc): void {
  const m = representedMismatch(L, actual, expected) ?? mixedMismatch(L, actual, expected);
  if (m === null) return;
  if (m.ifaces !== undefined) noteSoleClassConflict(L, m.ifaces);
  L.pushDiag(unsupportedDiag("SC1090", loc, m.text));
  throw new PoisonError();
}

/** requireExactShape's check: the same, where the mismatch sits inside a
 * container or union (an array element, a record field, a union arm).
 * Every conversion that reaches it refuses, by this message or another:
 * where the refused conversion would put a value of another type into an
 * interface stored as its class for a class question, at any depth, that
 * is a conflict. */
export function soleClassShapeCheck(L: Lowerer, node: ts.Node, actual: IrType, expected: IrType): void {
  if ((L.typeCtx.soleClass?.storedByTest.size ?? 0) > 0) {
    const found = new Set<ts.Symbol>();
    storedConflicts(L, actual, expected, 0, found);
    noteSoleClassConflict(L, found);
  }
  const m = nestedMismatch(L, actual, expected, 0);
  if (m !== null) L.unsupported("SC1090", node, m.text);
}

/** The interfaces stored as their class for a class question (`expected`
 * is that class) that `actual`, a value of another type, would enter. */
function storedEntered(L: Lowerer, actual: IrType, expected: IrType): ts.Symbol[] {
  if (expected.kind !== "object") return [];
  if (actual.kind === "object" && (actual.className === expected.className || L.isSubclassOf(actual.className, expected.className))) return [];
  const stored = L.typeCtx.soleClass?.storedByTest;
  return [...(L.typeCtx.soleClass?.represented.get(expected.className) ?? [])].filter((s) => stored?.has(s) === true);
}

/** The values a type holds, by place: the elements, keys and values of
 * containers, a promise's result, a function's result and parameters, a
 * record's fields (the arms of unions are the caller's). */
function parts(L: Lowerer, t: IrType): IrType[] {
  switch (t.kind) {
    case "array":
    case "set":
      return [t.elem];
    case "map":
      return [t.key, t.value];
    case "promise":
      return [t.inner];
    case "func":
      return [t.ret, ...t.params];
    case "record":
      return (L.shapes.get(t.shapeId)?.fields ?? []).map((f) => f.type);
    default:
      return [];
  }
}

/** Every interface stored as its class for a class question anywhere in
 * `t`: what a dynamic value converting to `t` could enter. */
function storedWithin(L: Lowerer, t: IrType, depth: number, out: Set<ts.Symbol>): void {
  if (depth > 8) return;
  if (t.kind === "union") {
    for (const arm of L.unions.get(t.unionId)?.arms ?? []) storedWithin(L, arm, depth + 1, out);
    return;
  }
  for (const s of storedEntered(L, { kind: "dyn" }, t)) out.add(s);
  for (const p of parts(L, t)) storedWithin(L, p, depth + 1, out);
}

/** Collects into `out` storedEntered at every place a conversion from
 * `actual` to `expected` moves values: the elements, keys and values of
 * containers, a promise's result, a function's result and parameters (a
 * parameter takes what the slot's callers pass, so the two sides swap), a
 * record's fields and the arms of unions. A dynamic value may hold
 * anything, so every such interface `expected` holds is one. */
function storedConflicts(L: Lowerer, actual: IrType, expected: IrType, depth: number, out: Set<ts.Symbol>): void {
  if (depth > 8 || typeEquals(actual, expected)) return;
  if (actual.kind === "dyn" || actual.kind === "jsval") {
    storedWithin(L, expected, depth, out);
    return;
  }
  if (actual.kind === "union") {
    for (const arm of L.unions.get(actual.unionId)?.arms ?? []) storedConflicts(L, arm, expected, depth + 1, out);
    return;
  }
  if (expected.kind === "union") {
    const arms = L.unions.get(expected.unionId)?.arms ?? [];
    if (arms.some((arm) => typeEquals(arm, actual))) return;
    for (const arm of arms) storedConflicts(L, actual, arm, depth + 1, out);
    return;
  }
  for (const s of storedEntered(L, actual, expected)) out.add(s);
  const pairs: [IrType, IrType][] = [];
  if ((actual.kind === "array" && expected.kind === "array") || (actual.kind === "set" && expected.kind === "set")) pairs.push([actual.elem, expected.elem]);
  else if (actual.kind === "map" && expected.kind === "map") pairs.push([actual.key, expected.key], [actual.value, expected.value]);
  else if (actual.kind === "promise" && expected.kind === "promise") pairs.push([actual.inner, expected.inner]);
  else if (actual.kind === "func" && expected.kind === "func") {
    pairs.push([actual.ret, expected.ret]);
    expected.params.forEach((p, i) => {
      const q = actual.params[i];
      if (q !== undefined) pairs.push([p, q]);
    });
  } else if (actual.kind === "record" && expected.kind === "record") {
    const a = L.shapes.get(actual.shapeId);
    for (const f of L.shapes.get(expected.shapeId)?.fields ?? []) {
      const af = a?.fields.find((x) => x.name === f.name);
      if (af !== undefined) pairs.push([af.type, f.type]);
    }
  }
  for (const [a, e] of pairs) storedConflicts(L, a, e, depth + 1, out);
}

function nestedMismatch(L: Lowerer, actual: IrType, expected: IrType, depth: number): Mismatch | null {
  if (depth > 8) return null;
  const direct = representedMismatch(L, actual, expected) ?? mixedMismatch(L, actual, expected);
  if (direct !== null) return direct;
  if (actual.kind === "array" && expected.kind === "array") return nestedMismatch(L, actual.elem, expected.elem, depth + 1);
  if (actual.kind === "record" && expected.kind === "record") {
    const a = L.shapes.get(actual.shapeId);
    const e = L.shapes.get(expected.shapeId);
    if (a === undefined || e === undefined) return null;
    for (const f of e.fields) {
      const af = a.fields.find((x) => x.name === f.name);
      const m = af === undefined ? null : nestedMismatch(L, af.type, f.type, depth + 1);
      if (m !== null) return m;
    }
    return null;
  }
  if (expected.kind === "union" && actual.kind !== "union") {
    const def = L.unions.get(expected.unionId);
    for (const arm of def?.arms ?? []) {
      const m = representedMismatch(L, actual, arm);
      if (m !== null && representedBy(L, arm) !== undefined) return m;
    }
  }
  return null;
}

/** badType's check: an interface with no record form and several
 * implementing classes (each carrying methods or accessors) is the mixed
 * case too; name it instead of the member that kept the record from
 * mapping. */
export function soleClassMixedTypeMessage(L: Lowerer, widened: ts.Type): string | null {
  const sym = mixedInterfaceIn(L, widened, 0);
  if (sym === undefined) return null;
  return (
    `values of interface '${sym.name}' (SEMANTICS.md S157: an interface whose members a record cannot hold is ` +
    `represented as its one implementing class; '${sym.name}' has several implementations: ${implementationList(L, sym, null)})`
  );
}

/** The first interface with several implementations in `t` itself, its
 * array element or a union part (`Thing`, `Thing[]`, `Thing | null`). */
function mixedInterfaceIn(L: Lowerer, t: ts.Type, depth: number): ts.Symbol | undefined {
  const index = L.typeCtx.soleClass;
  if (index === undefined || depth > 4) return undefined;
  if (t.isUnionType()) {
    for (const part of t.getTypes()) {
      const hit = mixedInterfaceIn(L, part, depth + 1);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (L.checker.isArrayType(t)) {
    const [elem] = L.checker.getTypeArguments(t as ts.TypeReference);
    return elem === undefined ? undefined : mixedInterfaceIn(L, elem, depth + 1);
  }
  const sym = t.getSymbol();
  if (sym === undefined || (sym.flags & ts.SymbolFlags.Interface) === 0) return undefined;
  const impls = index.of(sym);
  if (impls === undefined || impls.roots.length < 2) return undefined;
  return sym;
}
