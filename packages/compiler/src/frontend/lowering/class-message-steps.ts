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
import { messageText, type IrMessageStep, type IrType } from "../../ir/nodes.js";
import { nameBesideStatic } from "./classes/class-expressions.js";
import { foldedStringKeyOf } from "./exprs/object-literal-keys.js";

const NAME = "toString";

/** The text of a member's name, null for one only its value tells. */
function keyOf(L: Lowerer, name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return ts.isComputedPropertyName(name) ? foldedStringKeyOf(L, name.expression, (n) => L.checker.getTypeAtLocation(n)) : null;
}

/** Does the class's own declaration put a `toString` on its prototype: a
 * method, a getter or a setter with a body, or an `accessor` field? Read off
 * the declaration, as some members (a generator, a method per call site) are
 * in no one table. */
function toStringOnPrototype(L: Lowerer, info: ClassInfo): boolean {
  return (info.decl?.members ?? []).some((m) => {
    const is = (kind: ts.SyntaxKind): boolean => ts.canHaveModifiers(m) && (ts.getModifiers(m) ?? []).some((k) => k.kind === kind);
    if (ts.isPropertyDeclaration(m)) {
      if (!is(ts.SyntaxKind.AccessorKeyword)) return false;
    } else if (!(ts.isMethodDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m)) || m.body === undefined) return false;
    if (is(ts.SyntaxKind.StaticKeyword) || is(ts.SyntaxKind.AbstractKeyword) || is(ts.SyntaxKind.DeclareKeyword)) return false;
    return keyOf(L, m.name) === NAME;
  });
}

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
    let when: IrMessageStep["when"] | null = info.fields.has(NAME) ? "defined" : null;
    for (let c: ClassInfo | null = info; c !== null; c = c.base) if (toStringOnPrototype(L, c)) when = "always";
    const steps: IrMessageStep[] = when === null ? [] : [{ member: NAME, when, text: messageText("") }];
    const ctor = constructorStep(L, info);
    if (ctor !== null) steps.push(ctor);
    if (steps.length > 0) info.def.messageSteps = steps;
  }
}

/** Does some step ask whether an instance's field `name` is defined yet? */
export const asksDefined = (L: Lowerer, className: string, name: string): boolean =>
  L.classes.get(className)?.def.messageSteps?.some((s) => s.member === name && s.when === "defined") === true;
