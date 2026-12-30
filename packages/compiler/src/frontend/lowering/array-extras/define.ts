/* `Object.defineProperty(t, key, { value, enumerable?, writable?,
 * configurable? })` onto an array or a tuple core (array-extras/): the
 * named member goes into the value's extras table (table.ts) through the
 * object model's own define (backend om/define.ts), so Node's defaults
 * (not writable, not enumerable, not configurable unless the descriptor
 * says so) and its TypeErrors ("Cannot redefine property: k", "Cannot
 * define property k, object is not extensible") come from the code that
 * already answers them for dynamic objects. The result is `t` itself.
 *
 * The key may be a symbol (Playweft's body.ts tags a layer-name list with
 * a hidden `HELD` member), kept under its reserved key like a dynamic
 * object's symbol key. The key may also be a run-time string (a
 * parameter, as in Playweft's generic `defineField` helper). A key that names an element or an inherited
 * Array/Object member (an index, `length`, `map`, `__proto__`) is not a
 * named member: a literal one refuses at build time, a run-time one stops
 * by name when it turns out to be one (SEMANTICS.md S158). The descriptor
 * must be an object literal of data members; an accessor (get/set) or a
 * non-literal descriptor refuses at build time. */
import * as ts from "../../ts7/adapter.js";
import { BOOL, F64, JSVAL, STRING, VOID, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { PROTO_NAMES } from "../../types/array-iface.js";
import { defineMessage, str } from "../integrity-messages.js";
import { present } from "../exprs/present.js";
import { at, bindLocal, tableOf, throwType } from "./table.js";
import { noteExtrasCore } from "./live.js";

const ref = (localId: string, type: IrExpr["type"], loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
const js = (op: string, args: IrExpr[], loc: SrcLoc, extra: Record<string, unknown> = {}, type: IrExpr["type"] = JSVAL): IrExpr =>
  ({ kind: "jsOp", op, args, ...extra, type, loc }) as IrExpr;
const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const cmp = (op: string, left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "bin", op, left, right, type: BOOL, loc }) as IrExpr;
const and = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
const or = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc });
const strIs = (k: IrExpr, s: string, loc: SrcLoc): IrExpr => ({ kind: "strEq", negated: false, left: k, right: str(s, loc), type: BOOL, loc }) as IrExpr;

/** The S158 description of a key that is not a named member. */
const S158_WHAT = "an array index or the name of an Array.prototype or Object.prototype member (such as 'length')";

/** A key that is an element or an inherited member rather than a named
 * member: a canonical array index, or one of PROTO_NAMES. */
export function isReservedKey(key: string): boolean {
  if (PROTO_NAMES.has(key)) return true;
  const n = Number(key);
  return String(n) === key && Number.isInteger(n) && n >= 0 && n < 4294967295;
}

const keyHelpers = new WeakMap<Lowerer, string>();

/** `%xdk(k)`: true when the run-time string `k` is a reserved key (the
 * same test as isReservedKey), one lifted function per module. */
function reservedKeyTest(L: Lowerer, key: IrExpr, loc: SrcLoc): IrExpr {
  let name = keyHelpers.get(L);
  if (name === undefined) {
    name = "%xdk";
    keyHelpers.set(L, name);
    const k = (): IrExpr => ref("k.0", STRING, loc);
    const n = (): IrExpr => ref("n.0", F64, loc);
    const index = [
      { kind: "strEq", negated: false, left: { kind: "toString", operand: n(), type: STRING, loc }, right: k(), type: BOOL, loc } as IrExpr,
      cmp(">=", n(), num(0, loc), loc),
      cmp("===", { kind: "bin", op: "%", left: n(), right: num(1, loc), type: F64, loc } as IrExpr, num(0, loc), loc),
      cmp("<", n(), num(4294967295, loc), loc),
    ].reduce((a, b) => and(a, b, loc));
    const named = [...PROTO_NAMES].sort().map((p) => strIs(k(), p, loc)).reduce((a, b) => or(a, b, loc));
    L.liftedFns.push({
      name,
      params: [{ localId: "k.0", name: "k", type: STRING }],
      returnType: BOOL,
      locals: [
        { id: "k.0", name: "k", type: STRING, mutable: false },
        { id: "n.0", name: "n", type: F64, mutable: false },
      ],
      body: [
        { kind: "varDecl", localId: "n.0", init: { kind: "libCall", fn: "num.parseFloat", args: [k()], type: F64, loc } as IrExpr, loc },
        { kind: "return", value: or(index, named, loc), loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [key], type: BOOL, loc };
}

const guardHelpers = new WeakMap<Lowerer, Map<string, string>>();

/** `%xdg.N(k)`: stops by name (SEMANTICS.md S158) with `message` when the
 * run-time key `k` is a reserved key; one lifted function per message (a
 * call site), since a stop is a statement and the define is an
 * expression. */
function reservedKeyGuard(L: Lowerer, key: IrExpr, message: string, loc: SrcLoc): IrExpr {
  let helpers = guardHelpers.get(L);
  if (helpers === undefined) guardHelpers.set(L, (helpers = new Map()));
  let name = helpers.get(message);
  if (name === undefined) {
    name = `%xdg.${helpers.size}`;
    helpers.set(message, name);
    L.liftedFns.push({
      name,
      params: [{ localId: "k.0", name: "k", type: STRING }],
      returnType: VOID,
      locals: [{ id: "k.0", name: "k", type: STRING, mutable: false }],
      body: [{
        kind: "if",
        cond: reservedKeyTest(L, ref("k.0", STRING, loc), loc),
        then: [{ kind: "runtimeFence", code: "SC1090", message, loc } as IrStmt],
        else_: null,
        loc,
      }],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [key], type: VOID, loc };
}

const DATA_FIELDS = new Set(["value", "writable", "enumerable", "configurable"]);

/** The members of a data-descriptor literal, in source order, or the
 * reason it is out of tier. */
export function descriptorMembers(desc: ts.Expression): { key: string; value: ts.Expression }[] | string {
  while (ts.isParenthesizedExpression(desc)) desc = desc.expression;
  if (!ts.isObjectLiteralExpression(desc)) return "a descriptor that is not an object literal";
  const out: { key: string; value: ts.Expression }[] = [];
  for (const p of desc.properties) {
    if (ts.isSpreadAssignment(p)) return "a descriptor with a spread member (only a literal data descriptor is supported)";
    const pn = p.name;
    const name = ts.isIdentifier(pn) || ts.isStringLiteral(pn) ? pn.text : null;
    if (ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) || name === "get" || name === "set") {
      return "an accessor descriptor (get or set)";
    }
    if (name === null) return "a descriptor member with a computed key (only a literal data descriptor is supported)";
    if (!DATA_FIELDS.has(name)) return `the descriptor member '${name}' (a data descriptor has value, writable, enumerable and configurable)`;
    if (ts.isPropertyAssignment(p)) out.push({ key: name, value: p.initializer });
    else if (ts.isShorthandPropertyAssignment(p) && p.objectAssignmentInitializer === undefined) out.push({ key: name, value: p.name as ts.Identifier });
    else return `the descriptor member '${name}' written as a method`;
  }
  return out;
}

/** The literal text of a key expression, or null for a run-time key. */
export function literalKey(e: ts.Expression): string | null {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  if (ts.isNumericLiteral(e)) return String(Number(e.text));
  return null;
}

/** The Object.defineProperty hook (object-static.ts, after the integrity
 * statics): null when the target does not lower to an array or tuple. */
export function lowerArrayExtrasDefine(L: Lowerer, call: ts.CallExpression, member: string): IrExpr | null {
  if (member !== "defineProperty" || !L.sharedDynamic || L.engine) return null;
  if (call.arguments.length !== 3 || call.arguments.some((a) => ts.isSpreadElement(a))) return null;
  const [targetNode, keyNode, descNode] = call.arguments as unknown as [ts.Expression, ts.Expression, ts.Expression];
  const predicted = L.mapTypeOf(L.typeOf(targetNode));
  const isCore = (t: IrExpr["type"] | null | undefined): boolean =>
    t?.kind === "array" || (t?.kind === "record" && L.shapes.get(t.shapeId)?.tuple === true);
  if (!isCore(predicted)) return null;
  const what = "Object.defineProperty onto an array or tuple";
  const members = descriptorMembers(descNode);
  if (typeof members === "string") L.unsupported("SC1090", descNode, `${what} with ${members}`);
  const lit = literalKey(keyNode);
  if (lit !== null && isReservedKey(lit)) {
    L.unsupported("SC1090", keyNode, `${what} with the key '${lit}', ${S158_WHAT} (SEMANTICS.md S158)`);
  }
  const loc = at(call);
  const target = L.lowerExpr(targetNode);
  if (!isCore(target.type)) {
    L.unsupported("SC1090", targetNode, `${what} whose target lowers to '${L.fmt(target.type)}', not its array or tuple core`);
  }
  const [declT, t] = bindLocal(L, target, "%xd");
  noteExtrasCore(L, target.type);
  // A symbol key is its reserved property key (sym.keyStr, as
  // objmodel/keys.ts symbolKeyOf), the form the table's store keeps it in.
  const key0 = L.lowerExpr(keyNode);
  if (key0.type.kind !== "string" && key0.type.kind !== "symbol") {
    L.unsupported("SC1090", keyNode, `${what} with a key of type '${L.fmt(key0.type)}' (only a string or symbol key is supported)`);
  }
  const symKey = key0.type.kind === "symbol";
  const [declS, s] = bindLocal(L, key0, "%xk");
  const [declK, k] = symKey
    ? bindLocal(L, { kind: "libCall", fn: "sym.keyStr", args: [s()], type: STRING, loc: key0.loc } as IrExpr, "%xks")
    : [declS, s];
  // The key as V8's messages spell it: `Symbol(desc)` for a symbol.
  const keyText = (): IrExpr => (symKey ? { kind: "libCall", fn: "sym.toString", args: [s()], type: STRING, loc } as IrExpr : k());
  const stmts: IrStmt[] = symKey ? [declT, declS, declK] : [declT, declK];
  const values: { key: string; v: () => IrExpr }[] = [];
  for (const m of members) {
    const [d, v] = bindLocal(L, L.jsvalIn(L.lowerExpr(m.value), m.value), "%xv");
    stmts.push(d);
    values.push({ key: m.key, v });
  }
  stmts.push({ kind: "exprStmt", expr: present(L, t(), { text: "Object.defineProperty called on non-object" }), loc });
  // A symbol is never an index or an inherited member's name (S158).
  if (lit === null && !symKey) {
    const line = ts.getLineAndCharacterOfPosition(call.getSourceFile(), call.getStart()).line + 1;
    const message = `${what} with a key that is ${S158_WHAT} (SEMANTICS.md S158) is not supported yet [SC1090 at ${loc.file}:${line}]`;
    stmts.push({ kind: "exprStmt", expr: reservedKeyGuard(L, k(), message, loc), loc });
  }
  // The table, made here while the core is extensible; a non-extensible
  // core with no table has no named member, so the key is a new one.
  const tbl = L.declareHiddenMutableLocal("%xt", JSVAL);
  const tb = (): IrExpr => ref(tbl.id, JSVAL, loc);
  stmts.push(
    { kind: "varDecl", localId: tbl.id, init: tableOf(t(), loc), loc },
    {
      kind: "if",
      cond: { kind: "unary", op: "!", operand: js("truthy", [tb()], loc, {}, BOOL), type: BOOL, loc },
      then: [
        {
          kind: "if",
          cond: cmp(">=", { kind: "typedLevel", value: t(), type: F64, loc } as IrExpr, num(1, loc), loc),
          then: [throwType(defineMessage(keyText(), loc), loc)],
          else_: [
            { kind: "assign", localId: tbl.id, value: js("objLit", [], loc), loc },
            { kind: "exprStmt", expr: { kind: "arrExtras", value: t(), table: tb(), type: VOID, loc }, loc },
          ],
          loc,
        },
      ],
      else_: null,
      loc,
    },
  );
  const desc = L.declareHiddenLocal("%xdesc", JSVAL);
  stmts.push({ kind: "varDecl", localId: desc.id, init: js("objLit", [], loc), loc });
  for (const { key, v } of values) {
    stmts.push({ kind: "exprStmt", expr: js("setProp", [ref(desc.id, JSVAL, loc), v()], loc, { name: key }, VOID), loc });
  }
  const keyJs: IrExpr = { kind: "jsMarshal", value: k(), type: JSVAL, loc } as IrExpr;
  stmts.push({
    kind: "exprStmt",
    expr: { kind: "libCall", fn: "om.defineProperty", args: [tb(), keyJs, ref(desc.id, JSVAL, loc)], type: JSVAL, loc } as IrExpr,
    loc,
  });
  return { kind: "seqExpr", stmts, result: t(), type: target.type, loc };
}
