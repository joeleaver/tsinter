/* `"k" in v` over a program class's instance (alone, or a union's arm):
 * what a class's instances own or inherit, read off the program's own class
 * declarations. Also what a union's arm of either kind answers. */
import * as ts from "../../ts7/adapter.js";
import { isJsSourceFileName } from "../../shared.js";
import { type IrType, UNDEFINED_T } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { assignsThisMemberConditionally, classInstanceMemberNames } from "../classes/shape.js";
import { askBelow } from "../classes/late-classes.js";

type Member = ts.ClassElement & { name?: ts.PropertyName };
const membersOf = (decl: ts.ClassLikeDeclaration): readonly Member[] => decl.members as readonly Member[];

/** A member name the declaration alone does not decide (`[k]`). */
const computedMember = (decl: ts.ClassLikeDeclaration): boolean =>
  membersOf(decl).some((m) => m.name !== undefined && ts.isComputedPropertyName(m.name));

/** A constructor that can return before a later `this.k = …`. */
function constructorReturns(decl: ts.ClassLikeDeclaration): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found || ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;
    if (ts.isReturnStatement(n)) found = true;
    else ts.forEachChild(n, visit);
  };
  for (const m of membersOf(decl)) if (ts.isConstructorDeclaration(m) && m.body !== undefined) ts.forEachChild(m.body, visit);
  return found;
}

const modifierFlags = (m: Member): number => (ts.canHaveModifiers(m) ? ts.getCombinedModifierFlags(m as unknown as ts.Declaration) : 0);
const named = (m: Member, key: string): boolean =>
  m.name !== undefined && (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name) || ts.isNumericLiteral(m.name)) && m.name.text === key;

/** Can other code see an instance while this class's constructor and field
 * initializers run, before its later fields exist: a `this` used for
 * anything but reading or writing a data field? */
function showsUnfinished(L: Lowerer, decl: ts.ClassLikeDeclaration): boolean {
  const dataField = (access: ts.PropertyAccessExpression): boolean => {
    const s = L.checker.getSymbolAtLocation(access.name);
    return s !== undefined && (s.flags & ts.SymbolFlags.Property) !== 0;
  };
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (n.kind === ts.SyntaxKind.ThisKeyword) {
      const p = n.parent;
      const plain = p !== undefined && ts.isPropertyAccessExpression(p) && p.expression === n && dataField(p) &&
        !(ts.isCallExpression(p.parent) && p.parent.expression === p);
      if (!plain) found = true;
      return;
    }
    // `super.m()` runs a method on the unfinished instance.
    if (n.kind === ts.SyntaxKind.SuperKeyword && !(n.parent !== undefined && ts.isCallExpression(n.parent) && n.parent.expression === n)) found = true;
    ts.forEachChild(n, visit);
  };
  for (const m of membersOf(decl)) {
    if ((modifierFlags(m) & ts.ModifierFlags.Static) !== 0) continue;
    if (ts.isConstructorDeclaration(m)) ts.forEachChild(m, visit);
    else if (ts.isPropertyDeclaration(m) && m.initializer !== undefined) visit(m.initializer);
  }
  return found;
}

type Gives = "prototype" | "field" | "absent" | "unknown";

/** What one class's own declaration gives its instances under `key` in
 * Node: a prototype member, a field of every finished instance, nothing,
 * or "unknown" where only a run could tell (an assignment that may not have
 * run, a `declare` field something else fills, a computed name). */
function ownDeclarationGives(decl: ts.ClassLikeDeclaration, key: string): Gives {
  if (computedMember(decl)) return "unknown";
  const own = membersOf(decl).filter((m) => named(m, key) && (modifierFlags(m) & (ts.ModifierFlags.Static | ts.ModifierFlags.Abstract)) === 0);
  if (own.some((m) => ts.isMethodDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m))) return "prototype";
  const emitted = own.some((m) => ts.isPropertyDeclaration(m) && (modifierFlags(m) & ts.ModifierFlags.Ambient) === 0);
  if (emitted) return "field";
  // A parameter property, or `this.k = …` at the constructor's top level.
  if (classInstanceMemberNames(decl).has(key)) return constructorReturns(decl) ? "unknown" : "field";
  return own.length > 0 || assignsThisMemberConditionally(decl, key) ? "unknown" : "absent";
}

/** `classHasKey`'s answer, noted as a class question answered
 * (Lowerer.answeredClassQuestion). */
export function answerClassHasKey(L: Lowerer, className: string, key: string): boolean | null {
  const has = classHasKey(L, className, key);
  if (has !== null) L.answeredClassQuestion = true;
  return has;
}

/** Does every instance a `className` slot can hold (subclasses included)
 * have `key`, or none? Null when they differ, when a run decides, or when
 * the class descends from a builtin or is written in JavaScript.
 * Object.prototype's own names are the caller's question. */
function classHasKey(L: Lowerer, className: string, key: string): boolean | null {
  const info = L.classes.get(className);
  if (info === undefined) return null;
  const chain: ts.ClassLikeDeclaration[] = [];
  for (let c: ClassInfo | null = info; c !== null; c = c.base) {
    if (c.decl === null || c.builtinError || c.builtinEmitter || isJsSourceFileName(c.decl.getSourceFile().fileName)) return null;
    const extendsSomething = c.decl.heritageClauses?.some((h) => h.token === ts.SyntaxKind.ExtendsKeyword) ?? false;
    if (extendsSomething && c.base === null) return null;
    chain.push(c.decl);
  }
  const gives = chain.map((decl) => ownDeclarationGives(decl, key));
  if (gives.includes("unknown")) return null;
  if (gives.includes("prototype")) return true;
  // The base-most class with the field: it and its ancestors run first.
  const field = gives.lastIndexOf("field");
  if (field >= 0) return chain.slice(field).some((decl) => showsUnfinished(L, decl)) ? null : true;
  const givenBelow = (): boolean =>
    [...L.classes.values()].some((sub) => sub.decl !== null && L.isSubclassOf(sub.def.name, className) && ownDeclarationGives(sub.decl, key) !== "absent");
  return askBelow(L, info, `a key '${key}'`, givenBelow) ? null : false;
}

/** Does every value at the union's `arm` have `key`, or none? Null when they
 * differ or a run decides. Leaves no trace: a class question that counts is
 * the caller's to note. */
export function armHasKey(L: Lowerer, unionId: string, arm: IrType, key: string): boolean | null {
  if (L.armTag(unionId, arm) < 0) return null;
  // A program class: its declaration and its subclasses' decide.
  if (arm.kind === "object") return classHasKey(L, arm.className, key);
  const shape = arm.kind === "record" ? L.shapes.get(arm.shapeId) : undefined;
  if (!shape || shape.tuple || shape.indexValue) return null;
  const f = shape.fields.find((x) => x.name === key);
  // An optional slot: presence is per value.
  if (f && f.type.kind === "union" && L.armTag(f.type.unionId, UNDEFINED_T) >= 0) return null;
  // Accessor properties are own properties to `in` (Node answers true without
  // invoking the getter): either slot present makes the name a member.
  return f !== undefined || shape.fields.some((x) => x.name === `%get:${key}` || x.name === `%set:${key}`);
}
