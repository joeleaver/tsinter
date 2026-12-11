/* `Object.assign(globalThis, { k, … })`: the program installs globals.
 *
 * Node's Object.assign evaluates its arguments (each source literal is
 * built, every value evaluated in source order), then for each source in
 * turn does [[Get]] + [[Set]] on the target for each own enumerable
 * property, in the source's own-key order, and returns the target. Over a
 * plain object literal whose keys are names (no integer-like key, so
 * creation order is the key order), with no getter, setter, method,
 * spread or computed key, that is: evaluate every value, then write each
 * one to the global object in order, and yield the global object. Those
 * writes are the same global-object writes as `globalThis.k = v` and the
 * ambient-global writes (ambient-globals.ts globalObjectSet), and later
 * reads of `k` (a `declare const k: T` the program owns) read them live.
 *
 * A key the program reads statically must not be overwritten behind its
 * back, so a key is claimed only when it names no global the standard
 * library or Node defines (typeof globalThis's members, Node's own global
 * names) unless it is an ambient global the program owns
 * (isAmbientGlobalSymbol); an Object.prototype name is refused by name,
 * and so is an entry outside the claimed form. A source that is not an
 * object literal keeps the reflection refusal of expr-literals.ts. Values
 * cross into the global object through the tier's checked conversion
 * (Lowerer.jsvalIn), as the other writes' do: SEMANTICS.md S115/S122, no
 * new divergence. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { locOf } from "../program.js";
import { JSVAL, type IrExpr, type IrStmt } from "../../ir/nodes.js";
import { globalObjectValue, isGlobalBox, isNodeGlobalName } from "./objmodel/builtin-box.js";
import { globalObjectSet, isAmbientGlobalSymbol, refuseProtoName } from "./ambient-globals.js";

/** A canonical array index spelled as a string ("0", "17"): such keys come
 * first in an object's own-key order, so creation order is not key order. */
function isIndexLike(name: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(name) && Number(name) <= 4294967294;
}

type Entry = { key: string; keyNode: ts.Node; value: ts.Expression };

/** The literal's entries as (key, value expression), or the entry outside
 * the claimed form and why. */
function literalEntries(lit: ts.ObjectLiteralExpression): Entry[] | { node: ts.Node; why: string } {
  const out: Entry[] = [];
  const seen = new Set<string>();
  for (const p of lit.properties) {
    let key: string;
    let value: ts.Expression;
    if (ts.isShorthandPropertyAssignment(p)) {
      const n = p.name as ts.Node;
      if (p.objectAssignmentInitializer !== undefined || !ts.isIdentifier(n)) return { node: p, why: "a shorthand entry with a default" };
      key = n.text;
      value = n;
    } else if (ts.isPropertyAssignment(p)) {
      if (!ts.isIdentifier(p.name) && !ts.isStringLiteral(p.name)) {
        return { node: p.name, why: "a computed or numeric key (only name and quoted-name keys, whose creation order is the copy order)" };
      }
      key = p.name.text;
      value = p.initializer;
    } else {
      return { node: p, why: "a spread, method, getter or setter entry (only `k: v` and shorthand entries)" };
    }
    if (key === "__proto__") return { node: p, why: "a `__proto__` entry (it sets the literal's prototype, not an own key)" };
    if (isIndexLike(key)) return { node: p, why: `the integer-like key '${key}' (integer keys are copied first, ahead of creation order)` };
    if (seen.has(key)) return { node: p, why: `the repeated key '${key}'` };
    seen.add(key);
    out.push({ key, keyNode: p.name, value });
  }
  return out;
}

/** May the program install `key` on the global object here? */
function installableKey(L: Lowerer, globalType: ts.Type, key: string): boolean {
  if (isNodeGlobalName(key)) return false;
  const member = L.checker.getPropertyOfType(globalType, key);
  return member === undefined || isAmbientGlobalSymbol(L, member);
}

/** `Object.assign(globalThis, lit, …)` with object-literal sources in the
 * claimed form, as the global-object writes. Null for a call that is not
 * Object.assign over globalThis with only object-literal sources (the
 * reflection refusal of expr-literals.ts stands); such a call with an entry
 * or key outside the claimed form refuses here, naming it. */
export function lowerGlobalObjectAssign(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "assign" || !ts.isIdentifier(callee.expression) ||
    callee.expression.text !== "Object" || !L.isStdlibGlobal(callee.expression, "Object")) return null;
  const [target, ...sources] = call.arguments;
  if (target === undefined || !isGlobalBox(L, target)) return null;
  const lits: ts.ObjectLiteralExpression[] = [];
  for (const src of sources) {
    let s: ts.Expression = src;
    while (ts.isParenthesizedExpression(s)) s = s.expression;
    if (!ts.isObjectLiteralExpression(s)) return null;
    lits.push(s);
  }
  const globalType = L.checker.getTypeAtLocation(target);
  const entries: Entry[] = [];
  for (const lit of lits) {
    const es = literalEntries(lit);
    if (!Array.isArray(es)) return L.unsupported("SC1090", es.node, `Object.assign over globalThis from an object literal with ${es.why}`);
    entries.push(...es);
  }
  for (const e of entries) {
    refuseProtoName(L, e.key, e.keyNode);
    if (!installableKey(L, globalType, e.key)) {
      return L.unsupported(
        "SC1090",
        e.keyNode,
        `installing '${e.key}' on the global object with Object.assign (the standard library, Node or this program's own global declarations define it, and compiled code reads that binding statically; only names the program declares ambiently — \`declare var\`, \`declare const\`, \`declare function\` — or does not declare install)`,
      );
    }
  }
  const loc = locOf(call);
  const stmts: IrStmt[] = [];
  const temps: IrExpr[] = [];
  for (const e of entries) {
    const tmp = L.declareHiddenLocal("%gassign", JSVAL);
    stmts.push({ kind: "varDecl", localId: tmp.id, init: L.jsvalIn(L.lowerExpr(e.value), e.value), loc: locOf(e.value) });
    temps.push({ kind: "varRef", localId: tmp.id, type: JSVAL, loc: locOf(e.value) });
  }
  entries.forEach((e, i) => stmts.push(globalObjectSet(e.key, temps[i]!, loc)));
  return { kind: "seqExpr", stmts, result: globalObjectValue(loc), type: JSVAL, loc };
}
