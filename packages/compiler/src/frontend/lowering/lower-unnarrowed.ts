/* Which uses of a narrowed value need the narrowing (GH #171; SEMANTICS.md
 * S122).
 *
 * TypeScript keeps a narrowing across calls and awaits that can replace the
 * value, so a narrowed read may hold an instance of another class, or
 * another arm. The read to the narrowed class or arm (`downcast`, or
 * `unionNarrow` to an arm only its tag tells apart) is checked at run time
 * and stops by name; but only a use that needs the narrowing may stop, for
 * Node runs the others on. The principle: A USE THE UN-NARROWED TYPE
 * SUPPORTS TAKES THE UN-NARROWED VALUE. Each kind of use asks here, with the
 * narrowed IR it lowered:
 *
 *  - a member, read or written: unnarrowedTarget (fieldTarget's answer);
 *  - a method call: unnarrowedMethod, dispatched on the real class;
 *  - an operator (`instanceof`, `===`, `typeof`, a condition, `in`,
 *    console.log, JSON.stringify): operatorOperand;
 *  - a slot that holds the un-narrowed value: unnarrowedInto; an
 *    un-annotated variable gets such a slot: unnarrowedSlot.
 *
 * Null (or the argument itself) from each means the use needs the narrowing
 * or has no un-narrowed form, and the check stays. */
import * as ts from "../ts7/adapter.js";
import { BOOL, isUnitType, STRING, typeEquals, typeKey, VOID, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { armStructAmbiguous } from "../../ir/union-arms.js";
import { armsToBase, classUnionsOn, isOrBelow, joinOf, nearestClassArm, PRIMITIVE_ARMS } from "./lower-class-unions.js";
import type { ParamShape } from "./lower-calls.js";
import type { ClassInfo } from "./lower-classes.js";
import type { FieldTarget } from "./lower-exprs.js";
import { inspectSupport } from "./lower-inspect.js";
import type { Lowerer } from "./lowerer.js";

type UnionArms = FieldTarget & { container: "unionArms" };
type Method = NonNullable<ReturnType<Lowerer["findMethodOn"]>>;

const JOINED = "%union.arms.joined.";

/** The values `e` narrows, the most narrowed first; empty when `e` is no
 * checked narrowing. A joined member read (unionArmsGet) counts with any
 * result: the checker's type of it rests on the receiver's narrowing. */
function narrowedFrom(L: Lowerer, e: IrExpr): IrExpr[] {
  const found: IrExpr[] = [];
  if (!classUnionsOn(L)) return found;
  for (let cur = e; ; ) {
    if (cur.kind === "downcast" && cur.type.kind === "object" && cur.value.type.kind === "object") {
      cur = cur.value;
    } else if (cur.kind === "unionNarrow" && (armStructAmbiguous(L.unions.get(cur.unionId)?.arms ?? [cur.type], cur.tag)
        ? cur.type.kind === "object" || cur.type.kind === "record"
        : cur.value.kind === "call" && cur.value.callee.startsWith(JOINED))) {
      cur = cur.value;
    } else return found;
    found.push(cur);
  }
}

/** The answer of the widest un-narrowed value that has one. */
function widest<T>(L: Lowerer, e: IrExpr, ask: (wide: IrExpr) => T | null): T | null {
  const from = narrowedFrom(L, e);
  for (let i = from.length - 1; i >= 0; i--) {
    const answer = ask(from[i]!);
    if (answer !== null) return answer;
  }
  return null;
}

const armsOf = (L: Lowerer, unionId: string): readonly IrType[] => L.unions.get(unionId)?.arms ?? [];

const armRead = (unionId: string, tag: number, value: IrExpr, arm: IrType, loc: SrcLoc): IrExpr =>
  ({ kind: "unionNarrow", unionId, tag, value, type: arm, loc });

// ── Members ─────────────────────────────────────────────────────────────

/** Member `field` of a class instance or a record, as a target over `obj`.
 * Accessors answer only as the pair `t` is (both halves, or the same one). */
function memberTarget(L: Lowerer, obj: IrExpr, field: string): FieldTarget | null {
  if (obj.type.kind === "object") {
    const className = obj.type.className;
    const info = L.classes.get(className) ?? null;
    const fieldType = info?.fields.get(field);
    if (fieldType) return { container: "class", obj, className, field, fieldType };
    const get = L.findMethodOn(info, `get:${field}`);
    const set = L.findMethodOn(info, `set:${field}`);
    if (!get && !set) return null;
    return { container: "accessor", obj, className, field, fieldType: get ? get.sig.ret : set!.sig.params[0]!.type };
  }
  if (obj.type.kind !== "record") return null;
  const shapeId = obj.type.shapeId;
  const f = L.shapes.get(shapeId)?.fields.find((x) => x.name === field);
  return f ? { container: "record", obj, shapeId, field, fieldType: f.type } : null;
}

/** What a target reads and writes besides its type: an accessor's halves,
 * and the undefined-armed slot behind a deferred field. */
function targetTraits(L: Lowerer, t: FieldTarget): string {
  const info = t.container === "class" || t.container === "accessor" ? (L.classes.get(t.className) ?? null) : null;
  if (t.container === "class") return info?.deferredInitFields?.has(t.field) === true ? "deferred" : "";
  if (t.container !== "accessor") return "";
  const half = (h: string): string => (L.findMethodOn(info, `${h}:${t.field}`) ? "" : `no ${h}`);
  return half("get") + half("set");
}

const sameMember = (L: Lowerer, a: FieldTarget, b: FieldTarget): boolean =>
  typeEquals(a.fieldType, b.fieldType) && targetTraits(L, a) === targetTraits(L, b);

/** `t`, the member of a receiver the checker narrowed, as the same member
 * of the un-narrowed receiver where that has it: an ancestor class, or a
 * union every object arm of which has it at one type (null and undefined
 * arms answer Node's TypeError). Where the arms' types differ, a read that
 * an operator takes reads their union. `t` itself otherwise. */
export function unnarrowedTarget(L: Lowerer, t: FieldTarget, access: ts.Node): FieldTarget {
  if (t.container !== "class" && t.container !== "accessor" && t.container !== "record") return t;
  return widest<FieldTarget>(L, t.obj, (obj) => {
    if (obj.type.kind === "object") {
      const m = memberTarget(L, obj, t.field);
      return m && m.container === t.container && sameMember(L, m, t) ? m : null;
    }
    if (obj.type.kind !== "union") return null;
    const { unionId } = obj.type;
    const arms: FieldTarget[] = [];
    for (const [tag, arm] of armsOf(L, unionId).entries()) {
      if (isUnitType(arm)) continue;
      const m = memberTarget(L, armRead(unionId, tag, obj, arm, obj.loc), t.field);
      if (m === null || targetTraits(L, m).includes("no get")) return null;
      arms.push(m);
    }
    const wide = { container: "unionArms", obj, unionId, field: t.field, narrow: t } as const;
    if (arms.every((m) => sameMember(L, m, t))) return { ...wide, fieldType: t.fieldType };
    if (!operatorUse(access) || arms.some((m) => targetTraits(L, m) === "deferred")) return null;
    const fieldType = joinOf(L, arms.map((m) => m.fieldType));
    return fieldType === null || fieldType.kind !== "union" ? null : { ...wide, fieldType };
  }) ?? t;
}

/** A call of the interned function that runs `perArm` on the arm its first
 * argument holds. The body is built at every use, so the edges and errors
 * lowering an arm raises are each use's own. A null or undefined value gets
 * Node's TypeError, `tail` being what the message says it could not do. */
function callOnArm(
  L: Lowerer,
  prefix: string,
  key: string,
  args: IrExpr[],
  ret: IrType,
  tail: (unit: string) => string,
  perArm: (payload: IrExpr, rest: IrExpr[]) => IrStmt[],
  loc: SrcLoc,
): IrExpr {
  const unionT = args[0]!.type as IrType & { kind: "union" };
  const { unionId } = unionT;
  const refs = args.map((a, i): IrExpr => ({ kind: "varRef", localId: `a${i}.0`, type: a.type, loc }));
  const isTag = (tag: number): IrExpr => ({ kind: "unionIsTag", unionId, tag, negated: false, value: refs[0]!, type: BOOL, loc });
  const fail = (unit: string): IrStmt => ({
    kind: "throw",
    value: { kind: "libCall", fn: "error.new", args: [{ kind: "strLit", value: tail(unit), type: STRING, loc }], type: { kind: "object", className: "%TypeError" }, loc },
    loc,
  });
  const body = armsOf(L, unionId).flatMap((arm, tag): IrStmt[] => {
    if (arm.kind === "undefinedT") return [];
    const then = arm.kind === "nullT" ? [fail("null")] : perArm(armRead(unionId, tag, refs[0]!, arm, loc), refs.slice(1));
    return [{ kind: "if", cond: isTag(tag), then, else_: null, loc }];
  });
  // What is left is undefined: the arm, or the slot's (SEMANTICS.md S119).
  body.push(fail("undefined"));
  const full = `${prefix}${key}:${unionId}:${args.slice(1).map((a) => typeKey(a.type)).join(",")}`;
  let name = L.retagHelpers.get(full);
  if (!name) {
    name = `${prefix}${L.retagHelpers.size}`;
    L.retagHelpers.set(full, name);
    L.liftedFns.push({
      name,
      params: args.map((a, i) => ({ localId: `a${i}.0`, name: `a${i}`, type: a.type })),
      returnType: ret,
      locals: args.map((a, i) => ({ id: `a${i}.0`, name: `a${i}`, type: a.type, mutable: false })),
      body,
      loc,
    });
  }
  return { kind: "call", callee: name, args, type: ret, loc };
}

const exit = (value: IrExpr, loc: SrcLoc): IrStmt[] =>
  value.type.kind === "void" ? [{ kind: "exprStmt", expr: value, loc }, { kind: "return", value: null, loc }] : [{ kind: "return", value, loc }];

export function unionArmsGet(L: Lowerer, t: UnionArms, loc: SrcLoc, blame: ts.Node): IrExpr {
  const armTypes = armsOf(L, t.unionId).flatMap((arm, tag) =>
    isUnitType(arm) ? [] : [memberTarget(L, armRead(t.unionId, tag, t.obj, arm, loc), t.field)!.fieldType]);
  const joined = !armTypes.every((a) => typeEquals(a, t.fieldType));
  const ret = joined ? t.fieldType : L.fieldGetExpr(t.narrow, loc, blame).type;
  return callOnArm(L, joined ? JOINED : "%union.arms.get.", t.field, [t.obj], ret,
    (unit) => `Cannot read properties of ${unit} (reading '${t.field}')`,
    (payload) => {
      const read = L.fieldGetExpr(memberTarget(L, payload, t.field)!, loc, blame);
      return exit(joined ? L.coerceToExpected(read, ret) : read, loc);
    }, loc);
}

export function unionArmsSet(L: Lowerer, t: UnionArms, value: IrExpr, loc: SrcLoc, blame: ts.Node): IrStmt {
  const v = L.coerceInto(blame, value, t.fieldType);
  const expr = callOnArm(L, "%union.arms.set.", t.field, [t.obj, v], VOID,
    (unit) => `Cannot set properties of ${unit} (setting '${t.field}')`,
    (payload, [x]) => [L.fieldSetStmt(memberTarget(L, payload, t.field)!, x!, loc, blame), { kind: "return", value: null, loc }], loc);
  return { kind: "exprStmt", expr, loc };
}

/** The receiver of an assignment, evaluated ahead of the right-hand side:
 * what `bind` binds is the un-narrowed value, and the narrowing is over the
 * bound one, for the member to need or not. */
export function bindUnnarrowed(L: Lowerer, e: IrExpr, bind: (wide: IrExpr) => IrExpr): IrExpr {
  const from = narrowedFrom(L, e);
  const over = (cur: IrExpr): IrExpr =>
    cur === (from[from.length - 1] ?? e) ? bind(cur) : { ...(cur as IrExpr & { value: IrExpr }), value: over((cur as IrExpr & { value: IrExpr }).value) } as IrExpr;
  return over(e);
}

/** Is `wide`, a bound receiver, null or undefined at run time? */
export function unnarrowedNullish(L: Lowerer, wide: IrExpr, loc: SrcLoc): IrExpr {
  const slot: IrExpr = { kind: "isUndef", operand: wide, type: BOOL, loc };
  if (wide.type.kind !== "union") return slot;
  const { unionId } = wide.type;
  return armsOf(L, unionId).reduce<IrExpr>((or, arm, tag) => (isUnitType(arm)
    ? { kind: "logical", op: "||", left: or, right: { kind: "unionIsTag", unionId, tag, negated: false, value: wide, type: BOOL, loc }, type: BOOL, loc }
    : or), slot);
}

/** The source of a destructuring declaration, bound by `bind`: an object
 * pattern's as bindUnnarrowed's, so each member asks on its own. An array
 * pattern's stays narrowed. */
export function bindPatternSource(L: Lowerer, pattern: ts.BindingName, source: IrExpr, bind: (value: IrExpr) => IrExpr): IrExpr {
  return ts.isObjectBindingPattern(pattern) ? bindUnnarrowed(L, source, bind) : bind(source);
}

// ── Methods ─────────────────────────────────────────────────────────────

const sameSig = (a: Method["sig"], b: { params: ParamShape[]; ret: IrType }): boolean =>
  typeEquals(a.ret, b.ret) && a.params.length === b.params.length &&
  a.params.every((p, i) => p.mode === b.params[i]!.mode && typeEquals(p.type, b.params[i]!.type));

/** The method of a class that a call can dispatch to, else null. */
function callable(L: Lowerer, className: string, method: string, sig: { params: ParamShape[]; ret: IrType }): { info: ClassInfo; found: Method } | null {
  const info = L.classes.get(className) ?? null;
  const found = L.findMethodOn(info, method);
  if (!info || !found || found.declarer.builtinError || !sameSig(found.sig, sig)) return null;
  return found.sig.abstract === true && !L.overrideBelow(info, method) ? null : { info, found };
}

/** A method call on a narrowed receiver whose un-narrowed type has the same
 * method: the receiver and class to dispatch at, or, over a union every
 * object arm of which has it, the whole call. Null when neither does. */
export function unnarrowedMethod(
  L: Lowerer,
  receiver: IrExpr,
  method: string,
  sig: { params: ParamShape[]; ret: IrType },
  args: IrExpr[],
  loc: SrcLoc,
): { kind: "class"; receiver: IrExpr; info: ClassInfo; found: Method } | { kind: "arms"; call: IrExpr } | null {
  return widest<{ kind: "class"; receiver: IrExpr; info: ClassInfo; found: Method } | { kind: "arms"; call: IrExpr }>(L, receiver, (wide) => {
    if (wide.type.kind === "object") {
      const at = callable(L, wide.type.className, method, sig);
      return at && { kind: "class", receiver: wide, ...at };
    }
    if (wide.type.kind !== "union") return null;
    const { unionId } = wide.type;
    const callees = new Map<string, { info: ClassInfo; found: Method }>();
    for (const arm of armsOf(L, unionId)) {
      if (isUnitType(arm)) continue;
      const at = arm.kind === "object" ? callable(L, arm.className, method, sig) : null;
      if (at === null) return null;
      callees.set(at.info.def.name, at);
    }
    const reading = (unit: string): string => `Cannot read properties of ${unit} (reading '${method}')`;
    // Node reads the method before the arguments run.
    const present = callOnArm(L, "%union.arms.recv.", method, [wide], wide.type, reading,
      () => [{ kind: "return", value: { kind: "varRef", localId: "a0.0", type: wide.type, loc }, loc }], loc);
    const call = callOnArm(L, "%union.arms.call.", method, [present, ...args], sig.ret, reading, (payload, rest) => {
      const { info, found } = callees.get((payload.type as IrType & { kind: "object" }).className)!;
      const virtual = L.overrideBelow(info, method);
      if (virtual) L.noteVirtualEdge(info, method);
      else L.noteEdge(`%${found.declarer.def.name}.${method}`);
      return exit(virtual
        ? { kind: "virtualCall", className: info.def.name, method, args: [payload, ...rest], type: sig.ret, loc }
        : { kind: "call", callee: `%${found.declarer.def.name}.${method}`, args: [L.upcastTo(payload, found.declarer.def.name), ...rest], type: sig.ret, loc }, loc);
    }, loc);
    return { kind: "arms", call };
  });
}

// ── Operators ───────────────────────────────────────────────────────────

const TRUTH = new Set<ts.SyntaxKind>([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken]);
const EQUALITY = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
]);

type Operator =
  | { op: "instanceof" | "typeof" | "truth" | "in" | "log" | "json" | "switch" | "drop" }
  | { op: "equal"; other: ts.Expression };

/** The operator that takes `node`'s value, when it is one that asks only
 * what any value answers. */
function operatorUse(node: ts.Node): Operator | null {
  let child = node;
  let p = node.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) [child, p] = [p, p.parent];
  if (p === undefined) return null;
  if (ts.isTypeOfExpression(p)) return { op: "typeof" };
  if (ts.isVoidExpression(p) || ts.isExpressionStatement(p)) return { op: "drop" };
  if (ts.isSwitchStatement(p)) return p.expression === child ? { op: "switch" } : null;
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    if (op === ts.SyntaxKind.InstanceOfKeyword) return p.left === child ? { op: "instanceof" } : null;
    if (op === ts.SyntaxKind.InKeyword) return p.right === child && ts.isStringLiteral(p.left) ? { op: "in" } : null;
    if (EQUALITY.has(op)) return { op: "equal", other: p.left === child ? p.right : p.left };
    return TRUTH.has(op) && conditionOf(p) ? { op: "truth" } : null;
  }
  if (conditionOf(child)) return { op: "truth" };
  if (!ts.isCallExpression(p) || p.questionDotToken || !ts.isPropertyAccessExpression(p.expression)) return null;
  const [on, member] = [p.expression.expression, p.expression.name.text];
  if (!ts.isIdentifier(on) || !p.arguments.includes(child as ts.Expression)) return null;
  if (on.text === "console") return { op: "log" };
  return on.text === "JSON" && member === "stringify" && p.arguments[0] === child ? { op: "json" } : null;
}

/** Is `node` only asked whether it is truthy? */
function conditionOf(node: ts.Node): boolean {
  let child = node;
  let p = node.parent;
  while (p !== undefined && (ts.isParenthesizedExpression(p) || (ts.isBinaryExpression(p) && TRUTH.has(p.operatorToken.kind)))) [child, p] = [p, p.parent];
  if (p === undefined) return false;
  if (ts.isPrefixUnaryExpression(p)) return p.operator === ts.SyntaxKind.ExclamationToken;
  if (ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) return p.expression === child;
  return (ts.isForStatement(p) || ts.isConditionalExpression(p)) && p.condition === child;
}

/** Can the operator take a value of the un-narrowed type `t`? */
function operatorTakes(L: Lowerer, use: Operator, t: IrType): boolean {
  const arms = t.kind === "union" ? armsOf(L, t.unionId) : null;
  if (arms === null && t.kind !== "object") return false;
  switch (use.op) {
    case "instanceof":
      return arms === null || arms.every((a) => a.kind === "object" || PRIMITIVE_ARMS.has(a.kind));
    case "typeof":
      return arms === null || arms.every((a) => a.kind === "object" || a.kind === "record" || isUnitType(a));
    case "truth":
    case "switch":
    case "drop":
      return t.kind !== "union" || L.eqComparableUnion(t.unionId);
    case "equal": {
      // The other operand compares as an arm of the union (or as any
      // instance); a second, different union has no comparison.
      const { other } = use;
      const o = L.mapTypeOf(L.typeOf(other));
      const slot = unnarrowedTypeOf(L, other);
      if (t.kind === "object") return o === null || isUnitType(o) || o.kind === "void" || (o.kind === "object" && slot?.kind !== "union");
      if (t.kind !== "union" || !L.eqComparableUnion(t.unionId)) return false;
      if (other.kind === ts.SyntaxKind.NullKeyword || o?.kind === "void" || (o !== null && isUnitType(o))) return true;
      if (o === null || (slot?.kind === "union" && !typeEquals(slot, t))) return false;
      if (o.kind === "union") return typeEquals(o, t);
      return L.armTag(t.unionId, o) >= 0 || (o.kind === "object" && nearestClassArm(L, t.unionId, o.className) >= 0);
    }
    case "in":
      return arms !== null && arms.every((a) => {
        const shape = a.kind === "record" ? L.shapes.get(a.shapeId) : undefined;
        const maybeAbsent = (f: IrType): boolean => f.kind === "union" && armsOf(L, f.unionId).some((x) => x.kind === "undefinedT");
        return shape !== undefined && !shape.tuple && !shape.indexValue && !shape.fields.some((f) => maybeAbsent(f.type));
      });
    case "log":
      return arms !== null && inspectSupport(L, t, new Set(), { recursive: false }) === null;
    case "json":
      return arms !== null && L.jsonSafe(t);
  }
}

/** `e`, the operand at `node`, un-narrowed where the operator that takes it
 * asks nothing of the narrowing. */
export function operatorOperand(L: Lowerer, node: ts.Expression, e: IrExpr): IrExpr {
  if (e.kind !== "downcast" && e.kind !== "unionNarrow") return e;
  // Parentheses: their own lowering passes the operand's answer out.
  const use = classUnionsOn(L) ? operatorUse(node) : null;
  return use === null ? e : (widest(L, e, (wide) => (operatorTakes(L, use, wide.type) ? wide : null)) ?? e);
}

// ── Slots ───────────────────────────────────────────────────────────────

/** A narrowing that the slot then widens again (`let s: A | B = new A();
 * f(); g(s)`, where tsc still calls `s` an A and `g` takes `A | B`): the
 * value the narrowing read, with no check that could stop where Node only
 * passes the value on. Null where the slot does not hold everything the
 * un-narrowed value can be. */
export function unnarrowedInto(L: Lowerer, e: IrExpr, expected: IrType): IrExpr | null {
  if (e.kind !== "downcast" && e.kind !== "unionNarrow") return null;
  return widest(L, e, (wide) => {
    const t = wide.type;
    if (typeEquals(t, expected)) return wide;
    if (expected.kind === "dyn" || expected.kind === "jsval") {
      const boxed = L.coerceToExpected(wide, expected);
      return boxed.type.kind === expected.kind ? boxed : null;
    }
    if (t.kind === "object") {
      if (expected.kind === "object") return isOrBelow(L, t.className, expected.className) ? { kind: "upcast", value: wide, type: expected, loc: e.loc } : null;
      return expected.kind === "union" && nearestClassArm(L, expected.unionId, t.className) >= 0 ? wide : null;
    }
    if (t.kind !== "union") return null;
    if (expected.kind === "union") {
      const helper = L.unionRetagHelper(t.unionId, expected.unionId, e.loc);
      return helper === null ? null : { kind: "call", callee: helper, args: [wide], type: expected, loc: e.loc };
    }
    if (expected.kind !== "object") return null;
    const arms = armsOf(L, t.unionId);
    const all = arms.every((a) => a.kind === "object" && isOrBelow(L, a.className, expected.className));
    return all ? armsToBase(L, wide, expected, arms.map((_, i) => i)) : null;
  });
}

/** The slot type of an un-annotated variable initialized from a narrowed
 * reference, `type` being the checker's: what the un-narrowed reference can
 * hold, so that a read of the variable is a narrowing like the reference's
 * own, checked where a use needs it. */
export function unnarrowedSlot(L: Lowerer, decl: ts.VariableDeclaration, type: IrType): IrType {
  if (decl.type || !decl.initializer || (type.kind !== "object" && type.kind !== "record")) return type;
  const wide = classUnionsOn(L) ? unnarrowedTypeOf(L, decl.initializer) : null;
  return wide && narrows(L, wide, type) ? wide : type;
}

/** A destructured name's slot: as unnarrowedSlot, of the value read. */
export function unnarrowedBinding(L: Lowerer, value: IrType, type: IrType): IrType {
  return classUnionsOn(L) && (type.kind === "object" || type.kind === "record") && narrows(L, value, type) ? value : type;
}

/** Is `type` checked against `wide` (a descendant, or an ambiguous arm)? */
function narrows(L: Lowerer, wide: IrType, type: IrType): boolean {
  if (wide.kind === "object") return type.kind === "object" && L.isSubclassOf(type.className, wide.className);
  if (wide.kind !== "union") return false;
  const tag = type.kind === "object" ? nearestClassArm(L, wide.unionId, type.className) : L.armTag(wide.unionId, type);
  const arm = armsOf(L, wide.unionId)[tag];
  return arm !== undefined && (!typeEquals(arm, type) || armStructAmbiguous(armsOf(L, wide.unionId), tag));
}

/** The type of the storage a reference reads, where the checker narrows it
 * and the narrowing can go stale; null otherwise (a `const` narrowed by its
 * own test stays what the test found). */
function unnarrowedTypeOf(L: Lowerer, node: ts.Expression): IrType | null {
  if (ts.isParenthesizedExpression(node)) return unnarrowedTypeOf(L, node.expression);
  let wide: IrType | null = null;
  if (ts.isIdentifier(node)) {
    const sym = L.resolveValueSymbol(node);
    const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (!sym || !decl) return null;
    if (ts.isVariableDeclaration(decl)) {
      const declared = L.mapTypeOf(L.checker.getTypeOfSymbol(sym));
      const slot = declared && unnarrowedSlot(L, decl, declared);
      const fixed = (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) !== 0 && slot === declared;
      wide = fixed ? null : slot;
    } else if (ts.isParameter(decl)) {
      wide = L.mapTypeOf(L.checker.getTypeOfSymbol(sym));
    }
  } else if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
    const sym = L.checker.getSymbolAtLocation(node.name);
    wide = sym ? L.mapTypeOf(L.checker.getTypeOfSymbol(sym)) : null;
  }
  const type = wide && L.mapTypeOf(L.typeOf(node));
  return wide && type && narrows(L, wide, type) ? wide : null;
}
