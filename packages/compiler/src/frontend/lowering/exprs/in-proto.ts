/* `in` and reads that reach Object.prototype: its member names, the
 * prototype-miss call, and the dynamic receiver's guard. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, STRING, SrcLoc } from "../../../ir/nodes.js";
import { droppableStatic } from "./operands.js";
import { inPlaceOf } from "./carried-tests.js";

/** Object.prototype's own member names — what `k in o` finds through the
 * prototype chain of every ordinary object (SEMANTICS.md S015). */
export const OBJECT_PROTO_NAMES: ReadonlySet<string> = new Set([
  "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
  "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
]);

/** The S015 fence's text: Node answers true through the prototype chain. */
export const PROTO_IN_FENCE =
  "'in' with a key naming an Object.prototype member the object does not own (Node answers true through the prototype chain, which this tier does not model — SEMANTICS.md S015)";

/** Lead ruling (GH #103 review, SEMANTICS.md S015): `k in o` on the
 * not-own path — false, or the named fence when `k` names an
 * Object.prototype member. An interned `%in.protomiss(k)` helper; the
 * caller reaches it only after the own lookup said no. */
export function protoMissCall(L: Lowerer, key: IrExpr, loc: SrcLoc, inlineWindow = true): IrExpr {
  const hkey = "in:protomiss";
  let name = L.retagHelpers.get(hkey);
  if (!name) {
    name = `%in.protomiss.${L.retagHelpers.size}`;
    L.retagHelpers.set(hkey, name);
    const k: IrExpr = { kind: "varRef", localId: "k.0", type: STRING, loc };
    const n: IrExpr = { kind: "varRef", localId: "n.0", type: F64, loc };
    const num = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
    const ret = (v: boolean): IrStmt => ({ kind: "return", value: { kind: "boolLit", value: v, type: BOOL, loc }, loc });
    const fence: IrStmt = { kind: "runtimeFence", code: "SC1090", message: PROTO_IN_FENCE, loc };
    // The miss path is hot (every `in` that answers false): a key whose
    // length no name has returns after one length read and a few number
    // compares; the names' texts are compared only at a matching length.
    const byLen = new Map<number, string[]>();
    for (const nm of OBJECT_PROTO_NAMES) byLen.set(nm.length, [...(byLen.get(nm.length) ?? []), nm]);
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "n.0", init: { kind: "strIntrinsic", method: "length", receiver: k, args: [], type: F64, loc }, loc },
    ];
    for (const [len, names] of [...byLen].sort((a, b) => a[0] - b[0])) {
      const cond = names
        .map((nm): IrExpr => ({ kind: "strEq", negated: false, left: k, right: { kind: "strLit", value: nm, type: STRING, loc }, type: BOOL, loc }))
        .reduce((l, r) => ({ kind: "logical", op: "||", left: l, right: r, type: BOOL, loc }));
      body.push({
        kind: "if",
        cond: { kind: "bin", op: "===", left: n, right: num(len), type: BOOL, loc },
        then: [{ kind: "if", cond, then: [fence], else_: null, loc }, ret(false)],
        else_: null,
        loc,
      });
    }
    body.push(ret(false));
    L.liftedFns.push({
      name,
      params: [{ localId: "k.0", name: "k", type: STRING }],
      returnType: BOOL,
      locals: [
        { id: "k.0", name: "k", type: STRING, mutable: false },
        { id: "n.0", name: "n", type: F64, mutable: false },
      ],
      body,
      loc,
    });
  }
  if (!inlineWindow) return { kind: "call", callee: name, args: [key], type: BOOL, loc };
  // The length window inline (7..20 units: no name is shorter or longer),
  // so most misses never make the call.
  const len: IrExpr = { kind: "strIntrinsic", method: "length", receiver: key, args: [], type: F64, loc };
  const inWindow: IrExpr = {
    kind: "logical",
    op: "&&",
    left: { kind: "bin", op: ">=", left: len, right: { kind: "numLit", value: 7, type: F64, loc }, type: BOOL, loc },
    right: { kind: "bin", op: "<=", left: len, right: { kind: "numLit", value: 20, type: F64, loc }, type: BOOL, loc },
    type: BOOL,
    loc,
  };
  return { kind: "logical", op: "&&", left: inWindow, right: { kind: "call", callee: name, args: [key], type: BOOL, loc }, type: BOOL, loc };
}

/** A literal key naming an Object.prototype member, not own: the fence
 * where the answer is reached, after `first` evaluates (an interned
 * `%in.protofence()` — a fence is a statement, not an expression). */
export function protoInFenceExpr(L: Lowerer, first: IrExpr | null, loc: SrcLoc): IrExpr {
  const hkey = "in:protofence";
  let name = L.retagHelpers.get(hkey);
  if (!name) {
    name = `%in.protofence.${L.retagHelpers.size}`;
    L.retagHelpers.set(hkey, name);
    L.liftedFns.push({
      name,
      params: [],
      returnType: BOOL,
      locals: [],
      body: [
        { kind: "runtimeFence", code: "SC1090", message: PROTO_IN_FENCE, loc },
        { kind: "return", value: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
      ],
      loc,
    });
  }
  const call: IrExpr = { kind: "call", callee: name, args: [], type: BOOL, loc };
  if (first === null) return call;
  if (droppableStatic(first)) return inPlaceOf(first, call);
  return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: first, loc }], result: call, type: BOOL, loc };
}

/** GH #103: the receiver of `"k" in d` over a dynamic value — Node's
 * `TypeError: Cannot use 'in' operator to search for 'k' in <String(d)>`
 * where it holds a primitive (undefined, null, a boolean, number or
 * string), through an interned per-key check helper. */
export function dynInRecvGuard(L: Lowerer, recv: IrExpr, key: string, loc: SrcLoc): IrExpr {
  const hkey = `dynin:${key}`;
  let name = L.retagHelpers.get(hkey);
  if (!name) {
    name = `%dyn.inrecv.${L.retagHelpers.size}`;
    L.retagHelpers.set(hkey, name);
    const d: IrExpr = { kind: "varRef", localId: "d.0", type: DYN, loc };
    const test = (t: "nullish" | "string" | "number" | "boolean"): IrExpr => ({ kind: "dynTest", test: t, value: d, type: BOOL, loc });
    const cond = (["string", "number", "boolean"] as const).reduce<IrExpr>((l, t) => ({ kind: "logical", op: "||", left: l, right: test(t), type: BOOL, loc }), test("nullish"));
    const message: IrExpr = {
      kind: "strConcat",
      left: { kind: "strLit", value: `Cannot use 'in' operator to search for '${key}' in `, type: STRING, loc },
      right: { kind: "toString", operand: d, type: STRING, loc },
      type: STRING,
      loc,
    };
    L.liftedFns.push({
      name,
      params: [{ localId: "d.0", name: "d", type: DYN }],
      returnType: DYN,
      locals: [{ id: "d.0", name: "d", type: DYN, mutable: false }],
      body: [
        {
          kind: "if",
          cond,
          then: [{ kind: "throw", value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc }, loc }],
          else_: null,
          loc,
        },
        { kind: "return", value: d, loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [recv], type: DYN, loc };
}
