/* V8's rule for a class instance in a message (GH #1317; its
 * Object::NoSideEffectsToString), as one ordered list per class,
 * IrClassDef.messageSteps:
 *
 * 1. A `toString` that is not Object.prototype's, own or inherited, an
 *    accessor too: `[object Object]`.
 * 2. The `constructor` the instance finds. An own one that is no function:
 *    `[object Object]`. A function: `#<its name>`, which is not known here,
 *    so the text is the one the class had before its place could name it.
 * 3. Neither: `#<C>`, or `[object Object]` for a class without a name
 *    (messageClassName).
 *
 * Both readers follow the list: integrity-helpers.ts for a frozen instance,
 * assembler/dyn/view-text.ts for one held in a dynamic value. The rest of
 * V8's rule needs no step: `Symbol.toStringTag`, a replaced prototype, a
 * proxy and a `constructor` on a prototype have no lowering, and errors
 * print by their own rule. */
import type { Lowerer } from "./lowerer.js";
import * as ts from "../ts7/adapter.js";
import type { ClassInfo } from "./classes/class-info.js";
import { messageText, type IrMessageStep, type IrType } from "../../ir/nodes.js";
import { eachPropertyWrite } from "./class-views.js";
import { nameBesideStatic } from "./classes/class-expressions.js";
import { foldedStringKeyOf } from "./exprs/object-literal-keys.js";

const NAME = "toString";

/** The text of a member's name, null for one only its value tells. */
function keyOf(L: Lowerer, name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return ts.isComputedPropertyName(name) ? foldedStringKeyOf(L, name.expression, (n) => L.checker.getTypeAtLocation(n)) : null;
}

/** Can no value of this type be undefined? Only a type known to exclude it
 * says so: `any`, `unknown`, `void`, `never` (`undefined!`), `object` (often
 * a cast dynamic value) and a type parameter do not. */
function excludesUndefined(t: ts.Type): boolean {
  if (t.isUnionType()) return t.getTypes().every(excludesUndefined);
  if (t.isIntersectionType()) return t.getTypes().some(excludesUndefined);
  const { Object: Obj, StringLike, NumberLike, BigIntLike, BooleanLike, ESSymbolLike, Null } = ts.TypeFlags;
  return (t.flags & (Obj | StringLike | NumberLike | BigIntLike | BooleanLike | ESSymbolLike | Null)) !== 0;
}

/** The names of STEP_MEMBERS some write in the program may set to undefined.
 * This runs once every body is lowered and sees code never lowered, so it
 * asks the checker and never maps a type (L.mapTypeOf, mayBeWrittenUndefined):
 * mapping registers a generic class's instance, whose members nothing would
 * lower any more, and reports what the type has no lowering for. */
function writtenUndefined(L: Lowerer): ReadonlySet<string> {
  const found = new Set<string>();
  eachPropertyWrite(L, (name, value) => {
    if (!STEP_MEMBERS.has(name) || found.has(name)) return;
    if (value === null || !excludesUndefined(L.checker.getTypeAtLocation(value))) found.add(name);
  });
  return found;
}

const STEP_MEMBERS: ReadonlySet<string> = new Set([NAME, "constructor"]);

/** Does the class's own declaration give its instances a `toString`: a
 * method, a getter or a setter with a body, or (unless `onPrototype`) a
 * field? Read off the declaration, as some members (a generator, a method
 * per call site) are in no one table. */
function declaresToString(L: Lowerer, info: ClassInfo, onPrototype: boolean): boolean {
  return (info.decl?.members ?? []).some((m) => {
    if (!ts.isMethodDeclaration(m) && !ts.isGetAccessor(m) && !ts.isSetAccessor(m) && !ts.isPropertyDeclaration(m)) return false;
    if (onPrototype && ts.isPropertyDeclaration(m) && !(ts.getModifiers(m) ?? []).some((k) => k.kind === ts.SyntaxKind.AccessorKeyword)) return false;
    const erased = (ts.getModifiers(m) ?? []).some((k) =>
      k.kind === ts.SyntaxKind.StaticKeyword || k.kind === ts.SyntaxKind.AbstractKeyword || k.kind === ts.SyntaxKind.DeclareKeyword);
    if (erased || (!ts.isPropertyDeclaration(m) && m.body === undefined)) return false;
    return keyOf(L, m.name) === NAME;
  });
}

/** A `toString` field that never holds undefined once it is the instance's
 * (its initializer or parameter is a function, and nothing writes undefined
 * to it): until then, in a base's constructor or an earlier initializer, its
 * slot does. */
function heldFromItsDefine(info: ClassInfo, unset: ReadonlySet<string>): boolean {
  const field = info.fieldOrder.find((f) => f.name === NAME);
  if (field === undefined || field.redeclared === true || field.type.kind !== "func") return false;
  const given = field.initializer !== undefined || (info.paramProps ?? []).some((p) => p.name === NAME);
  return given && !unset.has(NAME);
}

type When = IrMessageStep["when"];

/** Does the slot of the field `name`, of this type, tell whether the field
 * was assigned yet? A reference is undefined until then, if nothing writes
 * undefined to it (`unset`: writtenUndefined's names); a unit's, a scalar's or a dynamic value's does not tell. */
const tellsAssigned = (t: IrType, name: string, unset: ReadonlySet<string>): boolean =>
  (t.kind === "func" || t.kind === "string" || t.kind === "array" || t.kind === "record") && !unset.has(name);

/** Whether the class's own declaration, or its constructor, gives its
 * instances a `toString`, and when. */
function toStringOf(L: Lowerer, info: ClassInfo, unset: ReadonlySet<string>): When | null {
  if (declaresToString(L, info, true)) return "prototype";
  if (heldFromItsDefine(info, unset)) return "late";
  if (declaresToString(L, info, false)) return "always";
  // One the constructor makes, or one no instance has at first.
  const field = info.fieldOrder.find((f) => f.name === NAME);
  if (field === undefined) return null;
  if ((info.decl?.members ?? []).some(isAmbientToString)) return "unsure";
  if (field.late !== true) return "always";
  return tellsAssigned(field.type, NAME, unset) ? "late" : "unsure";
}

/** Can a slot of this type hold a function? */
function mayBeFunction(L: Lowerer, t: IrType): boolean {
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => mayBeFunction(L, a));
  return !["f64", "string", "bool", "bigint", "symbol", "array", "map", "set", "regex", "bytes", "record", "nullT", "undefinedT"].includes(t.kind);
}

/** The step of a `constructor` some constructor in the class's chain assigns
 * (JavaScript's `this.constructor = …`; no other form has a lowering). */
function constructorStep(L: Lowerer, info: ClassInfo, unset: ReadonlySet<string>): IrMessageStep | null {
  const type = info.fields.get("constructor");
  if (type === undefined) return null;
  if (mayBeFunction(L, type)) {
    const name = info.decl !== null && ts.isClassExpression(info.decl) ? nameBesideStatic(info.decl) : info.def.jsName ?? "";
    const dynamic = type.kind === "dyn" || type.kind === "jsval";
    return { member: "constructor", when: "unsure", text: messageText(name), ...(dynamic ? { noFunction: messageText("") } : {}) };
  }
  return { member: "constructor", when: tellsAssigned(type, "constructor", unset) ? "late" : "unsure", text: messageText("") };
}

/** A `declare` field: no property until something assigns it. */
const isAmbientToString = (m: ts.Node): boolean =>
  ts.isPropertyDeclaration(m) && (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name)) && m.name.text === NAME &&
  (ts.getModifiers(m) ?? []).some((k) => k.kind === ts.SyntaxKind.DeclareKeyword);

/** From the weakest to the strongest: what the class or a base says that
 * holds for more instances decides. */
const STRENGTH: readonly When[] = ["late", "unsure", "always", "prototype"];

/** Lists every class's steps, once every class is registered. */
export function markMessageSteps(L: Lowerer): void {
  const unset = writtenUndefined(L);
  for (const info of L.classes.values()) {
    let when: When | null = null;
    for (let c: ClassInfo | null = info; c !== null; c = c.base) {
      const own = toStringOf(L, c, unset);
      if (own !== null && (when === null || STRENGTH.indexOf(own) > STRENGTH.indexOf(when))) when = own;
    }
    const steps: IrMessageStep[] = when === null ? [] : [{ member: NAME, when, text: messageText("") }];
    const ctor = constructorStep(L, info, unset);
    if (ctor !== null) steps.push(ctor);
    if (steps.length > 0) info.def.messageSteps = steps;
  }
}
