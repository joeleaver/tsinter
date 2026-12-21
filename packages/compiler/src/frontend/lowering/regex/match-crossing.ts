/* GH #656: a match result, or matchAll's iterator, shared with dynamic
 * code.
 *
 * In typed code a match is a plain string[] row and matchAll an eager
 * drain, a string[][]. Neither type says where a value came from, and the
 * ways a value reaches dynamic code are many: an `any` or `unknown` slot,
 * a member of a literal built as a dynamic object, an element of an
 * any[], a spread, a closure's or a function's result, a Map value, a
 * thrown value, a promise's result. So the trigger asks nothing of any
 * value or crossing site. A program that makes a match (noteMatchProducer:
 * every producer goes through match-extras.ts's withMatchExtras) and
 * holds any dynamic value at all (an IR node, local or parameter typed
 * `jsval`, `dyn` or `caught`: whatever reaches dynamic code is one of
 * those where it gets there) is lowered again in matchRows mode
 * (lower-entry.ts). There every row carries its `index`, `input` and
 * `groups` from the moment it is made (match-extras.ts), and every drain
 * is the one-shot iterator (match-iterator.ts), so no path can hand
 * dynamic code a match without them. A program with no dynamic value has
 * no dynamic code for a match to reach, and keeps its size: the extras
 * pull in the dynamic runtime.
 *
 * A value only handed to console.log, util.inspect or util.format is not
 * a dynamic value (matchCrossing's print lifts): printing a match shows
 * only its elements (SEMANTICS.md S116 (c)), so a program that only
 * prints its matches keeps its size. An iterator printed is the iterator,
 * never its matches: a printed value whose checker type holds
 * RegExpStringIterator selects the mode. A pass that refused (no module
 * to look at) selects it once any typed value enters a dynamic slot other
 * than a print's: the mode may be what lowers the program (its rows enter
 * dynamic slots as views, where a copy would meet S125's judge). Every
 * conversion of a typed value into a dynamic slot goes through
 * coerceToExpected for that: a bare dynFrom of a row is a copy, without
 * its members. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { consoleCallMember } from "../builtins/timers-console.js";
import type { IrModule, IrType } from "../../../ir/nodes.js";

const iteratorNoted = new WeakSet<object>();
const producers = new WeakSet<object>();
const crossings = new WeakSet<object>();
/** A print argument's lift into a dynamic slot (made for the printer
 * alone) to the typed value it lifts (the program's own code). */
const printLifts = new WeakMap<object, object>();
/** coerceInto's crossings of printed values in progress (nested lifts of
 * a printed record's parts are printed too). */
let printing = 0;

const DYNAMIC_KINDS: ReadonlySet<string> = new Set(["jsval", "dyn", "caught"]);

/** Did the pass `L` make a match in a program that may share one with
 * dynamic code? `lowered`: its module, null when the pass refused. */
export function matchRowsNoted(L: Lowerer, lowered: IrModule | null): boolean {
  if (iteratorNoted.has(L)) return true;
  if (!producers.has(L) || !L.sharedDynamic) return false;
  if (lowered === null) return crossings.has(L);
  return holdsDynamicValue(lowered);
}

/** Does `m` hold a dynamic value: an expression, local or parameter
 * whose own type is jsval, dyn or caught, print lifts aside? Every
 * function the pass lowered (lifted helpers included) and every global
 * is looked at; no type is walked into. */
function holdsDynamicValue(m: IrModule): boolean {
  const seen = new Set<object>();
  const scan = (node: unknown): boolean => {
    if (node === null || typeof node !== "object" || seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) return node.some(scan);
    const lifted = printLifts.get(node);
    if (lifted !== undefined) return scan(lifted);
    const rec = node as Record<string, unknown>;
    const t = rec["type"];
    if (t !== null && typeof t === "object" && DYNAMIC_KINDS.has(String((t as { kind?: unknown }).kind))) return true;
    for (const [k, v] of Object.entries(rec)) if (k !== "type" && k !== "loc" && scan(v)) return true;
    return false;
  };
  return scan(m.functions) || scan(m.globals);
}

/** The pass `L` makes a match (exec, match, matchAll). */
export function noteMatchProducer(L: object): void {
  producers.add(L);
}

/** A typed value enters dynamic code (coerceToExpected, into a jsval or
 * dyn slot): consulted only when the pass refused. */
export function noteDynCrossing(L: Lowerer): void {
  if (printing > 0 || !L.sharedDynamic) return;
  crossings.add(L);
}

/** Can a value of IR type `t` hold a string[] (a match row, or a drain's
 * row) anywhere: an element, a field, a union arm, a collection's member,
 * a promise's or a function's result, a class instance's field (of the
 * class or any class extending it)? Complete and cycle-safe. In matchRows
 * mode such a value enters a checked-dynamic slot as its view, not as a
 * copy (coerce.ts, expecting.ts): the copy has no named members. */
export function mayHoldRow(L: Lowerer, t: IrType, seen: Set<string>): boolean {
  const k = JSON.stringify(t);
  if (seen.has(k)) return false;
  seen.add(k);
  switch (t.kind) {
    case "array":
      return t.elem.kind === "string" || mayHoldRow(L, t.elem, seen);
    case "record": {
      const s = L.shapes.get(t.shapeId);
      if (s === undefined) return true;
      return s.fields.some((f) => mayHoldRow(L, f.type, seen)) || (s.indexValue !== undefined && mayHoldRow(L, s.indexValue, seen));
    }
    case "union": {
      const u = L.unions.get(t.unionId);
      return u === undefined || u.arms.some((a) => mayHoldRow(L, a, seen));
    }
    case "object":
    case "classval":
      return classMayHoldRow(L, t.className, seen);
    case "map":
      return mayHoldRow(L, t.key, seen) || mayHoldRow(L, t.value, seen);
    case "set":
      return mayHoldRow(L, t.elem, seen);
    case "promise":
      return mayHoldRow(L, t.inner, seen);
    case "func":
      return mayHoldRow(L, t.ret, seen);
    case "generator":
      return mayHoldRow(L, t.yieldT, seen) || mayHoldRow(L, t.retT, seen);
    default:
      return false;
  }
}

function classMayHoldRow(L: Lowerer, className: string, seen: Set<string>): boolean {
  const info = L.classes.get(className);
  // A class not lowered yet: its fields are unknown here.
  if (info === undefined) return true;
  for (let c: typeof info | null | undefined = info; c; c = c.base) {
    for (const ft of c.fields.values()) if (mayHoldRow(L, ft, seen)) return true;
  }
  for (const [name, other] of L.classes) {
    if (name === className) continue;
    for (let c = other.base; c; c = c.base) {
      if (c === info) {
        for (const ft of other.fields.values()) if (mayHoldRow(L, ft, seen)) return true;
        break;
      }
    }
  }
  return false;
}

/** Does the checker type `t` hold RegExpStringIterator (itself, a union
 * arm, a type argument, a tuple element)? */
function iteratorTypeIn(L: Lowerer, t: ts.Type, seen: Set<ts.Type>): boolean {
  if (seen.has(t)) return false;
  seen.add(t);
  if (t.isUnionType() || t.isIntersectionType()) return t.getTypes().some((p) => iteratorTypeIn(L, p, seen));
  const sym = t.getSymbol() ?? t.getAliasSymbol();
  if (sym !== undefined && sym.name === "RegExpStringIterator" && L.isStdlibSymbol(sym)) return true;
  if ((t.flags & ts.TypeFlags.Object) !== 0 && ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0) {
    return L.checker.getTypeArguments(t as ts.TypeReference).some((a) => iteratorTypeIn(L, a, seen));
  }
  return false;
}

/** Is `node` an argument of a console print or of util.inspect/format? */
function printedOnly(L: Lowerer, node: ts.Expression): boolean {
  let n: ts.Node = node;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const call = n.parent;
  if (!ts.isCallExpression(call) || !call.arguments.some((a) => a === n)) return false;
  if (consoleCallMember(L, call) !== null) return true;
  const callee = call.expression;
  return ts.isPropertyAccessExpression(callee) && (callee.name.text === "inspect" || callee.name.text === "format") && L.isStdlibMember(callee);
}

/** coerceInto's crossing of the typed value of `node` (lowered as `expr`)
 * into a dynamic slot, made by `cross`: a printed value's lift is not a
 * dynamic value of the program (unless it holds matchAll's iterator). */
export function matchCrossing<T extends object>(L: Lowerer, node: ts.Expression, expr: object, cross: () => T): T {
  if (!L.sharedDynamic || !printedOnly(L, node)) return cross();
  if (iteratorTypeIn(L, L.typeOf(node), new Set())) iteratorNoted.add(L);
  printing++;
  try {
    const lift = cross();
    if (lift !== expr) printLifts.set(lift, expr);
    return lift;
  } finally {
    printing--;
  }
}
