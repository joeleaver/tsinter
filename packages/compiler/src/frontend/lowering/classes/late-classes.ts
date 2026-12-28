/* What the lowering took for granted about the classes below a class, asked
 * again at the end (GH #1137, #962).
 *
 * An instantiation of a generic class, and a class expression, is only known
 * once a body names it. A body lowered before that is lowered as if there were
 * no such subclass: a method call goes straight to the base's method. In which
 * order bodies are lowered decides who is affected, and a function lowered over
 * its argument's class (calls/structural-class.ts) changes that order, its own
 * body's place and that of the classes it names. So where a program has such a
 * call, every answer about the classes below another one is noted here by
 * `askBelow`, and `lateAnswer` finds one that no longer holds.
 *
 * EVERY question "is there a subclass that …?" a body's lowering depends on
 * goes through askBelow. Passes that run once all bodies are lowered need not. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { stripParens } from "../dyn-arm.js";
import type { ClassInfo } from "./class-info.js";
import { exactInstanceClassOf } from "./hierarchy.js";

interface Asked {
  cls: ClassInfo;
  /** Of what a subclass was asked, for the refusal. */
  what: string;
  first: string;
  again: () => string;
  /** The parameter bound to `cls` that the answer is about, if it is. */
  param: ts.Symbol | undefined;
}

/** The questions, by class, subject and parameter: the first answer counts. */
export type LateAnswers = Map<string, Asked>;

type Answer = boolean | readonly ClassInfo[];

/** `read()`, a question about the classes below `cls`; `what` names it. The
 * answer is not noted about a `receiver` that is a new instance of `cls`
 * itself, and is one about the parameter where that is bound to `cls`. */
export function askBelow<T extends Answer>(L: Lowerer, cls: ClassInfo, what: string, read: () => T, receiver?: ts.Expression): T {
  if (!L.refusalLifts.lifted("class instance as its structure")) return read();
  const answer = read();
  if (receiver !== undefined && isNewOf(L, receiver, cls)) return answer;
  const param = receiver === undefined ? undefined : boundParam(L, receiver);
  const key = `${cls.def.name} ${what} ${param === undefined ? "" : paramId(L, param)}`;
  if (!L.lateAnswers.has(key)) {
    const text = (a: Answer): string => (typeof a === "boolean" ? String(a) : a.map((c) => c.def.name).join());
    L.lateAnswers.set(key, { cls, what, first: text(answer), again: () => text(read()), param });
  }
  return answer;
}

/** The same for a question whose answer only matters where it changes: it is
 * not asked at all where nothing is noted. */
export function noteBelow(L: Lowerer, cls: ClassInfo, what: string, read: () => Answer, receiver?: ts.Expression): void {
  if (L.refusalLifts.lifted("class instance as its structure")) askBelow(L, cls, what, read, receiver);
}

/** Has a class below `cls` a member of the name of `m` (`get`, or `get:size`
 * for a getter) that is none of the kind of `m`, a field included: it hides
 * that one, and no vtable slot of `m` reaches it. */
export function otherMemberBelow(cls: ClassInfo, m: string): boolean {
  const name = m.replace(/^[gs]et:/, "");
  return cls.subclasses.some((s) =>
    [name, `get:${name}`, `set:${name}`].some((k) => k !== m && s.methods.has(k)) || s.fields.has(name) || otherMemberBelow(s, m));
}

/** The class expressions below `cls` with a body for its method `m`. Such a
 * body is lowered only where a call reaches it: one that is dispatched before
 * the class is met does not, and would run the base's. (The bodies of a class
 * instantiation are all lowered.) */
export function bodiesBelow(cls: ClassInfo, m: string): ClassInfo[] {
  return cls.subclasses.flatMap((s) =>
    [...(s.decl !== null && ts.isClassExpression(s.decl) && s.methods.has(m) ? [s] : []), ...bodiesBelow(s, m)]);
}

/** A noted answer that is another one by now, in words, or null: one about any
 * value, or with `param` about that parameter bound to `cls`. */
export function lateAnswer(L: Lowerer, param?: ts.Symbol, cls?: ClassInfo): string | null {
  for (const a of L.lateAnswers.values()) {
    if (a.param !== param || (cls !== undefined && a.cls !== cls) || a.again() === a.first) continue;
    return `a subclass of '${a.cls.def.jsName ?? a.cls.def.name}' with ${a.what} is first met after code that relies on there being none`;
  }
  return null;
}

/** The parameter `e` is, if a call bound it to its argument's class. Asked
 * about a class instance, so of an instance that binds it: in the others its
 * type is the record. */
export function boundParam(L: Lowerer, e: ts.Expression): ts.Symbol | undefined {
  const a = stripParens(e);
  if (L.structuralParams.size === 0 || !ts.isIdentifier(a)) return undefined;
  const sym = L.checker.getSymbolAtLocation(a);
  return sym !== undefined && L.structuralParams.has(sym) ? sym : undefined;
}

function paramId(L: Lowerer, param: ts.Symbol): number {
  return [...L.structuralParams].indexOf(param) + 1;
}

/** Is `e` a `new` that names the declaration of `cls`, or a `const` holding
 * one? A `new` of anything else (a parameter, a variable, a member) makes an
 * instance of whatever class that holds, whatever its type says. */
export function isNewOf(L: Lowerer, e: ts.Expression, cls: ClassInfo): boolean {
  if (exactInstanceClassOf(L, e) !== cls) return false;
  let made = stripParens(e);
  if (ts.isIdentifier(made)) {
    const sym = L.resolveValueSymbol(made);
    const held = sym === null || sym === undefined ? undefined : L.checker.valueDeclarationOf(sym);
    if (held === undefined || !ts.isVariableDeclaration(held) || held.initializer === undefined) return false;
    made = stripParens(held.initializer);
  }
  if (!ts.isNewExpression(made) || !ts.isIdentifier(made.expression)) return false;
  const named = L.resolveValueSymbol(made.expression);
  return !!named && cls.decl !== null && L.checker.valueDeclarationOf(named) === cls.decl;
}
