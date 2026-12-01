/* Which instances a method read off a class-instance view runs on
 * (class-views.ts, SEMANTICS.md S115 (iv)): the call's own `this`, which
 * `.call` can make an instance of any class.
 *
 * The body is the declaring class's, so any instance of THAT class fits it.
 * An instance of another class fits where the body asks nothing of `this`
 * but fields a common ancestor declares: then it reads the same slots Node
 * reads by name. Anything else (an own field, a method call, which a leaf
 * class's body binds directly, `this` passed on) would answer with another
 * class's member, so it stops by name. */
import type { Lowerer } from "./lowerer.js";
import type { ClassInfo } from "./lower-classes.js";
import * as ts from "../ts7/adapter.js";
import { typeEquals, type IrType } from "../../ir/nodes.js";

export interface ViewReceiver {
  /** The class the receiver is taken as. */
  type: IrType & { kind: "object" };
  /** The ancestor whose instances are taken too, where they have the
   * class's layout. */
  within?: string;
}

/** The receiver of method `name` read off a view of `info`. */
export function viewReceiver(L: Lowerer, info: ClassInfo, name: string): ViewReceiver {
  const declarer = L.findMethodOn(info, name)?.declarer;
  const decl = declarer?.decl;
  if (!declarer || !decl) return { type: { kind: "object", className: info.def.name } };
  const type = { kind: "object", className: declarer.def.name } as const;
  const body = decl.members.find((m) => ts.isMethodDeclaration(m) && m.body !== undefined && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name)) && m.name.text === name);
  const reads = body === undefined ? null : thisFields(body);
  let within: ClassInfo | null = null;
  for (let a = declarer.base; reads !== null && a?.decl; a = a.base) {
    const above = a;
    const has = (f: string): boolean => {
      const [here, own] = [above.fields.get(f), declarer.fields.get(f)];
      return here !== undefined && own !== undefined && typeEquals(here, own) && above.deferredInitFields?.has(f) === declarer.deferredInitFields?.has(f);
    };
    if (![...reads].every(has)) break;
    within = above;
  }
  return within === null ? { type } : { type, within: within.def.name };
}

/** The fields a method names on `this`, or null when it uses `this` (or
 * `super`) in any other way. */
function thisFields(body: ts.Node): Set<string> | null {
  const fields = new Set<string>();
  const ok = (n: ts.Node): boolean => {
    if (n.kind === ts.SyntaxKind.SuperKeyword) return false;
    if (n.kind === ts.SyntaxKind.ThisKeyword) {
      const p = n.parent;
      if (!ts.isPropertyAccessExpression(p) || p.expression !== n) return false;
      if (ts.isCallExpression(p.parent) && p.parent.expression === p) return false;
      fields.add(p.name.text);
      return true;
    }
    let all = true;
    ts.forEachChild(n, (c) => { all = ok(c) && all; });
    return all;
  };
  return ok(body) ? fields : null;
}
