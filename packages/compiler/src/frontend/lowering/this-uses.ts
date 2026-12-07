/* What a method body does with `this`, and the class a copy of the body
 * can be lowered against (GH #300; SEMANTICS.md S115 (iv)).
 *
 * A method of a class instance shared with dynamic code (class-views.ts)
 * takes its `this` from the call, as in Node: `x.a.call(d)` runs the
 * method `x` looks up with `d` as `this`. When `d` is no instance of the
 * method's own class, the compiled body (lowered against that class) can't
 * run on it. But a body that touches `this` only through named members
 * runs on any instance that has those members with the same types: any
 * instance of an ancestor that declares them all. The body, lowered once
 * more with `this` typed as the farthest such ancestor, reads
 * and calls them through the ancestor's own layout and vtable. That is
 * Node's run on a `this` of another class under the same base.
 *
 * `thisMembersOf` collects the names a body reads, writes or calls on
 * `this` (nested arrow functions included, since they share the method's
 * `this`; nested functions and classes bind their own). It answers null
 * when the body uses `this` in a way the copy can't follow:
 *   - `this` as a value (passed, stored, returned, compared, spread);
 *   - a computed member whose key is no string literal;
 *   - `delete this.x`;
 *   - a private name (`this.#x`), which only the declaring class has;
 *   - `super`, which binds to the declaring class's base.
 * `sharedAncestorOf` then picks the class, and while the copy lowers,
 * `thisAsTypeOf` (Lowerer.typeOf's hook, the way unit N2's checked
 * narrowings retype a member use) answers the ancestor's instance type for
 * each `this` the method binds, so every member use reads through the
 * ancestor's layout. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { findMethodOn } from "./classes/hierarchy.js";
import { type ClassInfo } from "./classes/class-info.js";
import { typeEquals, type IrType } from "../../ir/nodes.js";

/** The member names `fnLike`'s body and parameter defaults use on `this`,
 * or null when it uses `this` (or `super`) in a way only its own class
 * can serve. */
export function thisMembersOf(fnLike: ts.FunctionLikeDeclaration): ReadonlySet<string> | null {
  const names = new Set<string>();
  let ok = true;
  const visit = (n: ts.Node): void => {
    if (!ok) return;
    if (n.kind === ts.SyntaxKind.SuperKeyword) {
      ok = false;
      return;
    }
    if (n.kind === ts.SyntaxKind.ThisKeyword) {
      const name = memberNameOfThisUse(n);
      if (name === null) ok = false;
      else names.add(name);
      return;
    }
    // These bind their own `this` (arrow functions do not): every
    // function-like but an arrow, and classes. Their computed member names
    // and a class's `extends` clause still read the method's own `this`,
    // which the copy does not follow there: such a body has no copy.
    if ((ts.isFunctionLike(n) && !ts.isArrowFunction(n)) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      if (outerThisParts(n).some(mentionsThis)) ok = false;
      return;
    }
    n.forEachChild(visit);
  };
  for (const p of fnLike.parameters) visit(p);
  if (fnLike.body !== undefined) visit(fnLike.body);
  return ok ? names : null;
}

/** The parts of a this-binding node `n` evaluated with the ENCLOSING
 * `this`: its computed name, and for a class its heritage clauses and its
 * members' computed names. */
function outerThisParts(n: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  const name = (n as { name?: ts.Node }).name;
  if (name !== undefined && ts.isComputedPropertyName(name)) out.push(name);
  if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
    for (const h of n.heritageClauses ?? []) out.push(h);
    for (const m of n.members) {
      const mName = (m as { name?: ts.Node }).name;
      if (mName !== undefined && ts.isComputedPropertyName(mName)) out.push(mName);
    }
  }
  return out;
}

/** Does `n` contain a `this` keyword anywhere? */
function mentionsThis(n: ts.Node): boolean {
  if (n.kind === ts.SyntaxKind.ThisKeyword) return true;
  let found = false;
  n.forEachChild((c) => {
    if (!found && mentionsThis(c)) found = true;
  });
  return found;
}

/** The member a `this` keyword names (`this.x`, `this["x"]`), or null
 * when the keyword is used any other way. */
function memberNameOfThisUse(thisKw: ts.Node): string | null {
  // `(this).x` reads like `this.x`.
  let at: ts.Node = thisKw;
  while (at.parent !== undefined && ts.isParenthesizedExpression(at.parent)) at = at.parent;
  const p = at.parent;
  if (p === undefined) return null;
  let access: ts.Node;
  let name: string;
  if (ts.isPropertyAccessExpression(p) && p.expression === at) {
    if (!ts.isIdentifier(p.name)) return null; // a private name
    access = p;
    name = p.name.text;
  } else if (ts.isElementAccessExpression(p) && p.expression === at) {
    const arg = p.argumentExpression;
    if (!ts.isStringLiteral(arg) && !ts.isNoSubstitutionTemplateLiteral(arg)) return null;
    access = p;
    name = arg.text;
  } else {
    return null;
  }
  let outer: ts.Node | undefined = access.parent;
  while (outer !== undefined && ts.isParenthesizedExpression(outer)) outer = outer.parent;
  if (outer !== undefined && ts.isDeleteExpression(outer)) return null;
  return name;
}

/** How `name` reads on instances of `info`: its field type, the signature
 * of the method it calls, or its accessor pair. Null when `info` has no
 * such member. */
type MemberShape =
  | { kind: "field"; type: IrType }
  | { kind: "method"; sig: Sig }
  | { kind: "accessor"; get: Sig | null; set: Sig | null };
type Sig = NonNullable<ReturnType<typeof findMethodOn>>["sig"];

function memberShapeOn(L: Lowerer, info: ClassInfo, name: string): MemberShape | null {
  const field = info.fields.get(name);
  if (field !== undefined) return { kind: "field", type: field };
  const m = findMethodOn(L, info, name);
  if (m !== null) return { kind: "method", sig: m.sig };
  const get = findMethodOn(L, info, `get:${name}`)?.sig ?? null;
  const set = findMethodOn(L, info, `set:${name}`)?.sig ?? null;
  if (get === null && set === null) return null;
  return { kind: "accessor", get, set };
}

function sigEquals(a: Sig | null, b: Sig | null): boolean {
  if (a === null || b === null) return a === b;
  if (!typeEquals(a.ret, b.ret) || a.params.length !== b.params.length) return false;
  if ((a.async === true) !== (b.async === true) || (a.gen === undefined) !== (b.gen === undefined)) return false;
  return a.params.every((p, i) => p.mode === b.params[i]!.mode && typeEquals(p.type, b.params[i]!.type));
}

function shapeEquals(a: MemberShape, b: MemberShape): boolean {
  if (a.kind === "field" && b.kind === "field") return typeEquals(a.type, b.type);
  if (a.kind === "method" && b.kind === "method") return sigEquals(a.sig, b.sig);
  if (a.kind === "accessor" && b.kind === "accessor") return sigEquals(a.get, b.get) && sigEquals(a.set, b.set);
  return false;
}

/** The proper ancestor of `declarer` farthest up the chain on which every
 * name in `names` is a member of the same kind and type as on `declarer`
 * itself, so a body lowered against it reads each one as the declarer's
 * body does. The farthest such class has the most instances: every
 * instance of a nearer one is one of it too, so a `this` the nearer class
 * would serve it serves as well. Null when no ancestor has them all. */
export function sharedAncestorOf(L: Lowerer, declarer: ClassInfo, names: ReadonlySet<string>): ClassInfo | null {
  const own = new Map<string, MemberShape>();
  for (const n of names) {
    const s = memberShapeOn(L, declarer, n);
    if (s === null) return null;
    own.set(n, s);
  }
  let found: ClassInfo | null = null;
  for (let a = declarer.base; a !== null; a = a.base) {
    // The runtime-provided roots (Error, EventEmitter, streams) have no
    // class view of their own to test a `this` against.
    if (a.decl === null || a.builtinError || a.builtinEmitter || a.builtinStream !== undefined) break;
    // A generic ancestor's instance type names its own type parameters,
    // which nothing binds while the copy lowers.
    if (a.genericInstance !== undefined || a.mixinInstance !== undefined || a.generic !== undefined) continue;
    let all = true;
    for (const [n, s] of own) {
      const there = memberShapeOn(L, a, n);
      if (there === null || !shapeEquals(s, there)) {
        all = false;
        break;
      }
    }
    if (all) found = a;
  }
  return found;
}

/** The method a copy lowers, and the type its `this` reads as. */
export interface ThisAs {
  method: ts.FunctionLikeDeclaration;
  type: ts.Type;
}

/** The ancestor's ThisAs for `method`, or null when its declaration has no
 * type the checker can name. */
export function thisAsOf(L: Lowerer, method: ts.FunctionLikeDeclaration, ancestor: ClassInfo): ThisAs | null {
  const name = ancestor.decl?.name;
  const sym = name === undefined ? undefined : L.checker.getSymbolAtLocation(name);
  return sym === undefined ? null : { method, type: L.checker.getDeclaredTypeOfSymbol(sym) };
}

/** Lowerer.typeOf's hook while a copy lowers: the ancestor's type for a
 * `this` the copied method binds (its own, or an arrow function's inside
 * it), null for every other node. */
export function thisAsTypeOf(as: ThisAs, node: ts.Node): ts.Type | null {
  let n = node;
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  if (n.kind !== ts.SyntaxKind.ThisKeyword) return null;
  for (let p = n.parent; p !== undefined; p = p.parent) {
    if (p === as.method) return as.type;
    if (ts.isArrowFunction(p)) continue;
    if (ts.isFunctionLike(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)) return null;
  }
  return null;
}
