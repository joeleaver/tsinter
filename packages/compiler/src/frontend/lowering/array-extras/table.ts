/* The extras table of an array-extending interface's value, as IR
 * (frontend/types/array-iface.ts recognizes the interfaces; the backend's
 * assembler/extras/ keeps the table in the core's last slot).
 *
 * A value whose type is an array-extending interface is its CORE (an
 * array or a tuple record) plus, once it has a named member, a TABLE: a
 * dynamic object (jsval) holding exactly the named members, in the order
 * Node keeps them. `arrExtras(v)` reads it (undefined while there is
 * none); `arrExtras(v, table)` stores it. Everything Node does with a
 * named member is built here from the core's integrity level and the
 * table's own object-model operations:
 *
 *   - a READ is the table's [[Get]] (undefined with no table), then the
 *     static type's exit: a primitive unboxes with its check, a record,
 *     closure or class instance comes back by reference (S115's own-view
 *     exit), never a copy;
 *   - a WRITE is [[Set]]: on a frozen core every key refuses (Node:
 *     "Cannot assign to read only property 'k' of object '[object
 *     Array]'" for a present key, "Cannot add property k, object is not
 *     extensible" for an absent one), on a non-extensible core an absent
 *     key refuses, else the table (made on first use) takes it. Strict
 *     code throws Node's TypeError; sloppy code skips the write. The core
 *     and the table rise together (the backend raises a present table
 *     under typedIntegrity, and a table is only made while the core is
 *     extensible), so the core's level answers for both. */
import * as ts from "../../ts7/adapter.js";
import { locOf } from "../../program.js";
import { BOOL, DYN, F64, JSVAL, STRING, VOID, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { crossesAsOwnView, ownViewExit } from "../ambient-own-view.js";
import { addMessage, readOnlyMessage, str } from "../integrity-messages.js";
import { noteExtrasCore } from "./live.js";

const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
const js = (op: string, args: IrExpr[], loc: SrcLoc, extra: Record<string, unknown> = {}, type: IrType = JSVAL): IrExpr =>
  ({ kind: "jsOp", op, args, ...extra, type, loc }) as IrExpr;
const truthy = (v: IrExpr, loc: SrcLoc): IrExpr => js("truthy", [v], loc, {}, BOOL);
const not = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand: e, type: BOOL, loc });
const and = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
const ge = (left: IrExpr, n: number, loc: SrcLoc): IrExpr =>
  ({ kind: "bin", op: ">=", left, right: { kind: "numLit", value: n, type: F64, loc }, type: BOOL, loc }) as IrExpr;
export const throwType = (message: IrExpr, loc: SrcLoc): IrStmt => ({
  kind: "exprStmt",
  expr: { kind: "libCall", fn: "error.nodeThrow", args: [{ kind: "numLit", value: 1, type: F64, loc }, str("", loc), message], type: VOID, loc },
  loc,
});

/** `arrExtras(v)`: the table, or undefined. */
export const tableOf = (v: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "arrExtras", value: v, type: JSVAL, loc });

/** `Object.hasOwn(tbl, key)` over a table local that may hold undefined. */
export function hasOwn(tbl: IrExpr, key: string | IrExpr, loc: SrcLoc): IrExpr {
  const d: IrExpr = { kind: "dynFromJsval", value: tbl, type: DYN, loc };
  const k = typeof key === "string" ? str(key, loc) : key;
  return and(truthy(tbl, loc), { kind: "libCall", fn: "dyn.hasOwn", args: [d, k], type: BOOL, loc }, loc);
}

/** Is `key` a present member of the table local `tbl` (which may hold
 * undefined) whose descriptor says it is not writable? */
function readOnlyMember(tbl: IrExpr, key: string, loc: SrcLoc): IrExpr {
  const desc: IrExpr = {
    kind: "libCall",
    fn: "om.getOwnPropertyDescriptor",
    args: [tbl, { kind: "jsMarshal", value: str(key, loc), type: JSVAL, loc } as IrExpr],
    type: JSVAL,
    loc,
  };
  return and(hasOwn(tbl, key, loc), not(truthy(js("getProp", [desc], loc, { name: "writable" }), loc), loc), loc);
}

/** Is `key` (a string without effects) an own named member of the core
 * value `v` (an expression without effects)? Null when no value of
 * `v`'s core carries a table (LowererMode.extrasLive), so the caller's
 * own answer stands. A plain array or tuple binding holding an
 * array-extending interface's value asks this too. */
export function extrasHasOwn(L: Lowerer, v: IrExpr, key: IrExpr, loc: SrcLoc): IrExpr | null {
  if (!L.sharedDynamic || !L.extrasLive.has(typeKey(v.type))) return null;
  return hasOwn(tableOf(v, loc), key, loc);
}

/** The named member `key` of the core value `v` (an expression without
 * effects: a local), converted to the static type `t`. A symbol key is
 * the symbol value itself (an expression without effects: a local), read
 * under its reserved key as a dynamic object's symbol key is. */
export function extraGet(L: Lowerer, v: IrExpr, key: string | IrExpr, t: IrType, loc: SrcLoc): IrExpr {
  noteExtrasCore(L, v.type);
  const tbl = L.declareHiddenLocal("%xt", JSVAL);
  const tb = (): IrExpr => ref(tbl.id, JSVAL, loc);
  const get: IrExpr = typeof key === "string"
    ? js("getProp", [tb()], loc, { name: key })
    : {
      kind: "jsMarshal",
      value: {
        kind: "dynKeyGet",
        value: { kind: "dynFromJsval", value: tb(), type: DYN, loc },
        key: { kind: "libCall", fn: "sym.keyStr", args: [key], type: STRING, loc } as IrExpr,
        type: DYN,
        loc,
      },
      type: JSVAL,
      loc,
    } as IrExpr;
  const raw: IrExpr = {
    kind: "ternary",
    cond: truthy(tb(), loc),
    then: get,
    else_: js("undefLit", [], loc),
    type: JSVAL,
    loc,
  };
  const exit = crossesAsOwnView(L, t) ? ownViewExit(L, raw, t) : L.coerceToExpected(raw, t);
  return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: tbl.id, init: tableOf(v, loc), loc }], result: exit, type: t, loc };
}

/** [[Set]] of the named member `key` on the core value `v` (a local) to
 * `value` (a jsval without effects: a local or a constant). `throwing`:
 * strict code and Object.assign throw Node's TypeError; sloppy code skips
 * a refused write. */
export function extraSet(L: Lowerer, v: IrExpr, key: string, value: IrExpr, throwing: boolean, loc: SrcLoc): IrStmt {
  noteExtrasCore(L, v.type);
  const tbl = L.declareHiddenMutableLocal("%xs", JSVAL);
  const t = (): IrExpr => ref(tbl.id, JSVAL, loc);
  const level: IrExpr = { kind: "typedLevel", value: v, type: F64, loc };
  const lvl = L.declareHiddenLocal("%xl", F64);
  const l = (): IrExpr => ref(lvl.id, F64, loc);
  const refuse = (msg: IrExpr): IrStmt[] => (throwing ? [throwType(msg, loc)] : []);
  const recv = str("[object Array]", loc);
  const write: IrStmt[] = [
    {
      kind: "if",
      cond: not(truthy(t(), loc), loc),
      then: [
        { kind: "assign", localId: tbl.id, value: js("objLit", [], loc), loc },
        { kind: "exprStmt", expr: { kind: "arrExtras", value: v, table: t(), type: VOID, loc }, loc },
      ],
      else_: null,
      loc,
    },
    { kind: "exprStmt", expr: js("setProp", [t(), value], loc, { name: key }, VOID), loc },
  ];
  return {
    kind: "block",
    body: [
      { kind: "varDecl", localId: tbl.id, init: tableOf(v, loc), loc },
      { kind: "varDecl", localId: lvl.id, init: level, loc },
      {
        kind: "if",
        // Frozen (level 3): a present key is read-only, an absent one an add.
        cond: ge(l(), 3, loc),
        then: [{
          kind: "if",
          cond: hasOwn(t(), key, loc),
          then: refuse(readOnlyMessage(str(key, loc), recv, loc)),
          else_: refuse(addMessage(str(key, loc), loc)),
          loc,
        }],
        else_: [{
          kind: "if",
          // Not extensible (1) or sealed (2): only a present key takes it.
          cond: and(ge(l(), 1, loc), not(hasOwn(t(), key, loc), loc), loc),
          then: refuse(addMessage(str(key, loc), loc)),
          // A member Object.defineProperty made read-only (define.ts).
          else_: [{ kind: "if", cond: readOnlyMember(t(), key, loc), then: refuse(readOnlyMessage(str(key, loc), recv, loc)), else_: write, loc }],
          loc,
        }],
        loc,
      },
    ],
    loc,
  };
}

/** The extras-carrying core a receiver lowered to: an array or a tuple
 * record, else null. */
export function coreValue(L: Lowerer, v: IrExpr): boolean {
  if (v.type.kind === "array") return true;
  return v.type.kind === "record" && L.shapes.get(v.type.shapeId)?.tuple === true;
}

/** Binds `v` to a fresh hidden local: [its declaration, a reference]. */
export function bindLocal(L: Lowerer, v: IrExpr, name: string): [IrStmt, () => IrExpr] {
  const loc = v.loc;
  const local = L.declareHiddenLocal(name, v.type);
  return [{ kind: "varDecl", localId: local.id, init: v, loc }, () => ref(local.id, v.type, loc)];
}

/** The location of a node (re-exported for the hooks). */
export const at = (n: ts.Node): SrcLoc => locOf(n);
export { STRING };
