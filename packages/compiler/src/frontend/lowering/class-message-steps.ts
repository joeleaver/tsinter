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
 * In a field either is there only once it is defined or first assigned,
 * whatever it then holds, undefined too: a base's constructor can name an
 * instance before. No reading of the slot or of the program's writes tells
 * that, so it is recorded on the instance.
 *
 * A declared member that is neither on the prototype nor a field of the
 * layout (a field holding a generic arrow, which is compiled per call site)
 * has no such record. Whatever its kind, the class's last step is then a
 * stand-in: the name must not answer for it. A dynamic value's own text does,
 * which stops by name when it asks for a member compiled per call site.
 *
 * Both readers follow the list: integrity-helpers.ts for a frozen instance,
 * whose record is its presence (integrity-presence.ts), and
 * assembler/dyn/view-text.ts for one held in a dynamic value, whose record is
 * the field's mark (assembler/dyn/message-marks.ts). The rest of
 * V8's rule needs no step: `Symbol.toStringTag`, a replaced prototype, a
 * proxy and a `constructor` on a prototype have no lowering, and errors
 * print by their own rule. */
import type { Lowerer } from "./lowerer.js";
import * as ts from "../ts7/adapter.js";
import type { ClassInfo } from "./classes/class-info.js";
import { messageClassName, messageText, type IrMessageStep, type IrType } from "../../ir/nodes.js";
import { nameBesideStatic } from "./classes/class-expressions.js";
import { foldedStringKeyOf } from "./exprs/object-literal-keys.js";

const NAME = "toString";

/** The text of a member's name, null for one only its value tells. */
function keyOf(L: Lowerer, name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return ts.isComputedPropertyName(name) ? foldedStringKeyOf(L, name.expression, (n) => L.checker.getTypeAtLocation(n)) : null;
}

/** The instance members the class's own declaration has under `name`, its
 * constructor aside; an abstract one and an overload's signature are none.
 * Read off the declaration, as some members (a generator, a method per call
 * site, a field holding a generic arrow) are in no one table. */
function declared(L: Lowerer, info: ClassInfo, name: string): ts.ClassElement[] {
  return (info.decl?.members ?? []).filter((m) => {
    // No other element of a class (constructor, static block) has a name.
    if (!ts.isPropertyDeclaration(m) && !((ts.isMethodDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m)) && m.body !== undefined)) return false;
    return !hasModifier(m, ts.SyntaxKind.StaticKeyword) && !hasModifier(m, ts.SyntaxKind.AbstractKeyword) && keyOf(L, m.name) === name;
  });
}

const hasModifier = (m: ts.ClassElement, kind: ts.SyntaxKind): boolean =>
  ts.canHaveModifiers(m) && (ts.getModifiers(m) ?? []).some((k) => k.kind === kind);

/** Is the member on the prototype: a method, a getter, a setter or an
 * `accessor` field? */
const onPrototype = (m: ts.ClassElement): boolean =>
  ts.isMethodDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m) ||
  (ts.isPropertyDeclaration(m) && hasModifier(m, ts.SyntaxKind.AccessorKeyword));

/** Can a slot of this type hold a function? */
function mayBeFunction(L: Lowerer, t: IrType): boolean {
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => mayBeFunction(L, a));
  return !["f64", "string", "bool", "bigint", "symbol", "array", "map", "set", "regex", "bytes", "record", "nullT", "undefinedT"].includes(t.kind);
}

/** The step of a `constructor` some constructor in the class's chain assigns
 * (JavaScript's `this.constructor = …`; no other form has a lowering). */
function constructorStep(L: Lowerer, info: ClassInfo): IrMessageStep | null {
  const type = info.fields.get("constructor");
  if (type === undefined) return null;
  if (!mayBeFunction(L, type)) return { member: "constructor", when: "defined", text: messageText("") };
  const name = info.decl !== null && ts.isClassExpression(info.decl) ? nameBesideStatic(info.decl) : info.def.jsName ?? "";
  const dynamic = type.kind === "dyn" || type.kind === "jsval";
  return { member: "constructor", when: "defined", text: messageText(name), standIn: true, ...(dynamic ? { noFunction: messageText("") } : {}) };
}

/** Lists every class's steps, once every class is registered. This runs when
 * every body is lowered, so it never maps a type (L.mapTypeOf): that registers
 * a generic class's instance, whose members nothing would lower any more. */
export function markMessageSteps(L: Lowerer): void {
  for (const info of L.classes.values()) {
    const chain: ClassInfo[] = [];
    for (let c: ClassInfo | null = info; c !== null; c = c.base) chain.push(c);
    const has = (name: string): ts.ClassElement[] => chain.flatMap((c) => declared(L, c, name));
    const own = has(NAME);
    const always = own.some(onPrototype);
    const steps: IrMessageStep[] = [];
    if (always || info.fields.has(NAME)) steps.push({ member: NAME, when: always ? "always" : "defined", text: messageText("") });
    const ctor = constructorStep(L, info);
    if (ctor !== null) steps.push(ctor);
    const member = !always && own.length > 0 && !info.fields.has(NAME) ? NAME
      : has("constructor").length > 0 && !info.fields.has("constructor") ? "constructor" : null;
    if (member !== null) steps.push({ member, when: "always", text: messageText(messageClassName(info.def)), standIn: true });
    if (steps.length > 0) info.def.messageSteps = steps;
  }
}

/** Does some step ask whether an instance's field `name` is defined yet? */
export const asksDefined = (L: Lowerer, className: string, name: string): boolean =>
  L.classes.get(className)?.def.messageSteps?.some((s) => s.member === name && s.when === "defined") === true;
