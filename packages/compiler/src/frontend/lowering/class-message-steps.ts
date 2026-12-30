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
import { mayBeWrittenUndefined } from "./class-views.js";
import { nameBesideStatic } from "./classes/class-expressions.js";
import { classMemberNameOf } from "./classes/members.js";

const NAME = "toString";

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
    return (ts.isStringLiteralLike(m.name) ? m.name.text : classMemberNameOf(L, m.name)) === NAME;
  });
}

/** A `toString` field that never holds undefined once it is the instance's
 * (its initializer or parameter is a function, and nothing writes undefined
 * to it): until then, in a base's constructor or an earlier initializer, its
 * slot does. */
function heldFromItsDefine(L: Lowerer, info: ClassInfo): boolean {
  const field = info.fieldOrder.find((f) => f.name === NAME);
  if (field === undefined || field.redeclared === true || field.type.kind !== "func") return false;
  const given = field.initializer !== undefined || (info.paramProps ?? []).some((p) => p.name === NAME);
  return given && !mayBeWrittenUndefined(L, NAME);
}

type When = IrMessageStep["when"];

/** Whether the class's own declaration, or its constructor, gives its
 * instances a `toString`, and when. */
function toStringOf(L: Lowerer, info: ClassInfo): When | null {
  if (declaresToString(L, info, true)) return "prototype";
  if (heldFromItsDefine(L, info)) return "late";
  if (declaresToString(L, info, false)) return "always";
  // One the constructor makes, or one no instance has at first.
  const field = info.fieldOrder.find((f) => f.name === NAME);
  if (field === undefined) return null;
  if ((info.decl?.members ?? []).some(isAmbientToString)) return "unsure";
  if (field.late !== true) return "always";
  return mayBeWrittenUndefined(L, NAME) ? "unsure" : "late";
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
  if (mayBeFunction(L, type)) {
    const name = info.decl !== null && ts.isClassExpression(info.decl) ? nameBesideStatic(info.decl) : info.def.jsName ?? "";
    const dynamic = type.kind === "dyn" || type.kind === "jsval";
    return { member: "constructor", when: "unsure", text: messageText(name), ...(dynamic ? { noFunction: messageText("") } : {}) };
  }
  // A reference slot is undefined until the assignment has run; a unit's or
  // a scalar's does not tell.
  const tells = (type.kind === "string" || type.kind === "array" || type.kind === "record") && !mayBeWrittenUndefined(L, "constructor");
  return { member: "constructor", when: tells ? "late" : "unsure", text: messageText("") };
}

/** A `declare` field: no property until something assigns it. */
const isAmbientToString = (m: ts.Node): boolean =>
  ts.isPropertyDeclaration(m) && (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name)) && m.name.text === NAME &&
  (ts.getModifiers(m) ?? []).some((k) => k.kind === ts.SyntaxKind.DeclareKeyword);

/** Can the program have an instance whose text is not known ("unsure")?
 * Asked before every class is registered, so of the program's text. */
export function messageMayBeUnsure(L: Lowerer): boolean {
  const found = (n: ts.Node): boolean => isAmbientToString(n) || assignsConstructor(n) || ts.forEachChild(n, (c) => found(c) || undefined) === true;
  return mayBeWrittenUndefined(L, NAME) || L.moduleOrder.some(found);
}

/** `this.constructor = …`, by any assignment. */
function assignsConstructor(n: ts.Node): boolean {
  if (!ts.isBinaryExpression(n) || n.operatorToken.kind < ts.SyntaxKind.FirstAssignment || n.operatorToken.kind > ts.SyntaxKind.LastAssignment) return false;
  const to = n.left;
  const key = ts.isPropertyAccessExpression(to) ? to.name.text
    : ts.isElementAccessExpression(to) && ts.isStringLiteralLike(to.argumentExpression) ? to.argumentExpression.text : null;
  return key === "constructor" && (to as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression.kind === ts.SyntaxKind.ThisKeyword;
}

/** From the weakest to the strongest: what the class or a base says that
 * holds for more instances decides. */
const STRENGTH: readonly When[] = ["late", "unsure", "always", "prototype"];

/** Lists every class's steps, once every class is registered. */
export function markMessageSteps(L: Lowerer): void {
  for (const info of L.classes.values()) {
    let when: When | null = null;
    for (let c: ClassInfo | null = info; c !== null; c = c.base) {
      const own = toStringOf(L, c);
      if (own !== null && (when === null || STRENGTH.indexOf(own) > STRENGTH.indexOf(when))) when = own;
    }
    const steps: IrMessageStep[] = when === null ? [] : [{ member: NAME, when, text: messageText("") }];
    const ctor = constructorStep(L, info);
    if (ctor !== null) steps.push(ctor);
    if (steps.length > 0) info.def.messageSteps = steps;
  }
}
