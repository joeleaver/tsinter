/* Which classes give their instances a `toString` (GH #1317): V8's messages
 * print an instance as `#<C>` only where the `toString` it finds is
 * Object.prototype's (backend dynb/v8-text.ts, assembler/dyn/view-text.ts). */
import type { Lowerer } from "./lowerer.js";
import * as ts from "../ts7/adapter.js";
import type { ClassInfo } from "./classes/class-info.js";
import type { IrClassDef } from "../../ir/nodes.js";
import { mayBeWrittenUndefined } from "./class-views.js";
import { classMemberNameOf } from "./classes/members.js";

const NAME = "toString";

/** Whether the class's own declaration gives its instances a `toString`: a
 * method, a getter or a setter with a body, or a field. Read off the
 * declaration, as some members (a generator, a method per call site) are in
 * no one table. */
function toStringOf(L: Lowerer, info: ClassInfo): NonNullable<IrClassDef["toStringMember"]> | null {
  const declared = (info.decl?.members ?? []).some((m) => {
    if (!ts.isMethodDeclaration(m) && !ts.isGetAccessor(m) && !ts.isSetAccessor(m) && !ts.isPropertyDeclaration(m)) return false;
    const erased = (ts.getModifiers(m) ?? []).some((k) =>
      k.kind === ts.SyntaxKind.StaticKeyword || k.kind === ts.SyntaxKind.AbstractKeyword || k.kind === ts.SyntaxKind.DeclareKeyword);
    if (erased || (!ts.isPropertyDeclaration(m) && m.body === undefined)) return false;
    return (ts.isStringLiteralLike(m.name) ? m.name.text : classMemberNameOf(L, m.name)) === NAME;
  });
  if (declared) return true;
  // One the constructor makes, or one no instance has at first.
  const field = info.fieldOrder.find((f) => f.name === NAME);
  if (field === undefined) return null;
  if ((info.decl?.members ?? []).some(isAmbientToString)) return "unsure";
  if (field.late !== true) return true;
  return mayBeWrittenUndefined(L, NAME) ? "unsure" : "late";
}

/** A `declare` field: no property until something assigns it. */
const isAmbientToString = (m: ts.Node): boolean =>
  ts.isPropertyDeclaration(m) && (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name)) && m.name.text === NAME &&
  (ts.getModifiers(m) ?? []).some((k) => k.kind === ts.SyntaxKind.DeclareKeyword);

/** Can the program have an instance that does not tell whether it has a
 * `toString` ("unsure")? Asked before every class is registered, so of the
 * program's text. */
export function toStringMayBeUnsure(L: Lowerer): boolean {
  const declares = (n: ts.Node): boolean => isAmbientToString(n) || ts.forEachChild(n, (c) => declares(c) || undefined) === true;
  return mayBeWrittenUndefined(L, NAME) || L.moduleOrder.some(declares);
}

/** Marks those classes, once every class is registered. */
export function markToStringMembers(L: Lowerer): void {
  for (const info of L.classes.values()) {
    for (let c: ClassInfo | null = info; c !== null && info.def.toStringMember !== true; c = c.base) {
      const member = toStringOf(L, c);
      if (member !== null && !(member === "late" && info.def.toStringMember === "unsure")) info.def.toStringMember = member;
    }
  }
}
