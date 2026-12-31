/* Unions of two or more classes (GH #171): `instanceof` against a program
 * class (answered here for every union of program values, and for a plain
 * record), narrowing to a class the union does not list, and member reads,
 * writes and calls through a union (or the part of one) tsc narrowed to.
 *
 * Every function here answers only where the lowering was about to refuse,
 * and marks a node it builds (`classUnion`). A program holding one is
 * emitted with its class unions refined and checked (ir/class-unions.ts;
 * SEMANTICS.md S122); any other program is emitted as if this file did not
 * exist. JavaScript keeps its refusals: there they defer to run time, so a
 * program that met one could still run.
 *
 * A class arm holds instances of its class AND of every descendant. Where
 * a union lists both a class and one of its descendants, the emitter boxes
 * each value under the MOST DERIVED arm its run-time class belongs to
 * (backend/wasm/union-classes.ts), so the tag of a value does not depend
 * on the static type it was wrapped from, and narrowing to the base arm
 * accepts the derived arms' values. */
import * as ts from "../ts7/adapter.js";
import { isClassUnion } from "../../ir/class-unions.js";
import { BOOL, isUnitType, typeEquals, typeKey, unionFuncSetArmsOk, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { isJsSourceFileName } from "../shared.js";
import { pureReemittable } from "./exprs/operands.js";
import type { ClassInfo } from "./classes/class-info.js";
import type { Lowerer } from "./lowerer.js";
import { carriesTests, runTests, testsAhead } from "./exprs/carried-tests.js";

/** Arm kinds whose values are no class's instances. */
export const PRIMITIVE_ARMS = new Set<IrType["kind"]>(["undefinedT", "nullT", "string", "f64", "bool", "bigint", "symbol"]);

/** Arm kinds whose values are the builtins' own objects: no instances of a
 * program class that extends nothing but program classes. */
const BUILTIN_ARMS = new Set<IrType["kind"]>(["array", "func", "map", "set", "promise", "regex", "bytes", "arraybuffer"]);

/** The class chain is the program's own: no builtin at its root. */
function programRooted(target: ClassInfo): boolean {
  for (let c: ClassInfo | null = target; c; c = c.base) {
    if (c.decl === null || c.builtinError || c.builtinEmitter) return false;
    const heritage = c.decl.heritageClauses?.some((h) => h.token === ts.SyntaxKind.ExtendsKeyword) ?? false;
    if (heritage !== (c.base !== null)) return c.genericInstance !== undefined;
  }
  return true;
}

/** `f(read)` over `value` evaluated once: the value itself where reading it
 * again is free of effects, a hidden local otherwise. Null when `f` is. */
export function overOnce(L: Lowerer, value: IrExpr, f: (read: IrExpr) => IrExpr | null): IrExpr | null {
  if (pureReemittable(value)) return f(value);
  const { loc } = value;
  const t = L.declareHiddenLocal("%once", value.type);
  const result = f({ kind: "varRef", localId: t.id, type: value.type, loc });
  return result === null ? null : { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: value, loc }], result, type: result.type, loc };
}

/** The arms of a union these constructs are for: two or more classes, read
 * in TypeScript, on a WasmGC lane (the legacy C and LLVM emitters box a
 * class arm as the static type names it). Null otherwise. */
function classUnionArms(L: Lowerer, t: IrType | null, loc: SrcLoc): readonly IrType[] | null {
  if (t?.kind !== "union" || isJsSourceFileName(loc.file)) return null;
  const arms = L.unions.get(t.unionId)?.arms;
  return arms !== undefined && isClassUnion(arms) ? arms : null;
}

/** `value`'s payload at arm `tag`. */
function armOf(unionId: string, tag: number, value: IrExpr, type: IrType, loc: SrcLoc, marked = true): IrExpr {
  return { kind: "unionNarrow", unionId, tag, value, type, ...(marked ? { classUnion: true } : {}), loc };
}

/** Is `value` at arm `tag`? */
function atArm(unionId: string, tag: number, value: IrExpr, loc: SrcLoc, marked = true): IrExpr {
  return { kind: "unionIsTag", unionId, tag, negated: false, value, type: BOOL, ...(marked ? { classUnion: true } : {}), loc };
}

export const isOrBelow = (L: Lowerer, sub: string, sup: string): boolean => sub === sup || L.isSubclassOf(sub, sup);

/** The arm holding instances of `className`: its own arm, else the nearest
 * ancestor's; -1 when the union has neither. */
export function nearestClassArm(L: Lowerer, unionId: string, className: string): number {
  for (let c: ClassInfo | null = L.classes.get(className) ?? null; c; c = c.base) {
    const tag = L.armTag(unionId, { kind: "object", className: c.def.name });
    if (tag >= 0) return tag;
  }
  return -1;
}

/** The one class arm of a union that is no class union, where it holds
 * `className`'s instances as an ancestor; null otherwise. */
export function soleAncestorArm(L: Lowerer, unionId: string, className: string): { tag: number; type: IrType } | null {
  const arms = L.unions.get(unionId)?.arms;
  if (arms === undefined || isClassUnion(arms)) return null;
  const tag = nearestClassArm(L, unionId, className);
  return tag < 0 ? null : { tag, type: arms[tag]! };
}

/** A union value narrowed to a class that has no arm of its own (`x: Base
 * | Other` past `x instanceof Derived`): the nearest ancestor arm's
 * payload, downcast (checked — emitter.ts `downcast`). */
export function narrowToClassArm(L: Lowerer, value: IrExpr, className: string): IrExpr | null {
  if (value.type.kind !== "union" || classUnionArms(L, value.type, value.loc) === null) return null;
  const unionId = value.type.unionId;
  const tag = nearestClassArm(L, unionId, className);
  if (tag < 0) return null;
  const arm = L.unions.get(unionId)!.arms[tag]!;
  const payload: IrExpr = armOf(unionId, tag, value, arm, value.loc);
  const type: IrType = { kind: "object", className };
  return typeEquals(arm, type) ? payload : { kind: "downcast", value: payload, classUnion: true, type, loc: value.loc };
}

/** `left instanceof target` over a union or a record: per arm, the static
 * class graph answers (unrelated classes, primitives and records: false;
 * the target or a descendant: true) and only the nearest ancestor arm
 * needs the run-time test. Null when an arm's values cannot be judged this
 * way (dynamic values, builtin containers and records of a class that
 * extends a builtin) — the caller keeps its refusal.
 *
 * A record arm's `false` is exact for every value built as that record. A
 * class instance COPIED into it (S125) would answer wrongly, so the arm is
 * noted as class-observed: the width judge refuses a typed copy
 * (judge-width-sites.ts), and the dynamic one refuses or stops a crossing
 * that would bring an instance in (judge-dyn-sites.ts). */
export function classUnionInstanceOf(L: Lowerer, left: IrExpr, target: ClassInfo, loc: SrcLoc): IrExpr | null {
  if (isJsSourceFileName(loc.file)) return null;
  const arms = left.type.kind === "union" ? L.unions.get(left.type.unionId)?.arms : left.type.kind === "record" ? [left.type] : undefined;
  if (arms === undefined) return null;
  const name = target.def.name;
  const yes: number[] = [];
  const records: IrType[] = [];
  for (const [i, arm] of arms.entries()) {
    if (arm.kind === "object") {
      if (isOrBelow(L, arm.className, name)) yes.push(i);
    } else if (arm.kind === "record" && programRooted(target)) {
      records.push(arm);
    } else if (!PRIMITIVE_ARMS.has(arm.kind) && !(BUILTIN_ARMS.has(arm.kind) && programRooted(target))) {
      return null;
    }
  }
  // A union of two or more classes beside primitives and containers is the
  // answer GH #171 always gave; every other one is new (S157's amendment).
  const marked = left.type.kind === "union" && isClassUnion(arms);
  if (!marked || records.length > 0) L.answeredClassQuestion = true;
  L.classObservedTypes.push(...records);
  const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
  if (left.type.kind !== "union") return overOnce(L, left, () => no);
  const unionId = left.type.unionId;
  const near = nearestClassArm(L, unionId, name);
  return overOnce(L, left, (read): IrExpr => {
    const tests: IrExpr[] = yes.map((tag) => atArm(unionId, tag, read, loc, marked));
    if (near >= 0 && !yes.includes(near)) {
      const arm = arms[near]!;
      tests.push({
        kind: "logical",
        op: "&&",
        left: atArm(unionId, near, read, loc, marked),
        right: { kind: "instanceOf", value: armOf(unionId, near, read, arm, loc, marked), className: name, type: BOOL, loc },
        type: BOOL,
        loc,
      });
    }
    if (tests.length === 0) {
      // Every arm answers false. Over a class union the test stays, as the
      // construct that turns the program's class-union checks on
      // (`overOnce` runs the operand).
      return marked ? { kind: "logical", op: "&&", left: atArm(unionId, 0, read, loc), right: no, type: BOOL, loc } : no;
    }
    return tests.reduce((l, r): IrExpr => ({ kind: "logical", op: "||", left: l, right: r, type: BOOL, loc }));
  });
}

/** One member read on a class instance or a record: field or accessor. */
export function memberRead(L: Lowerer, obj: IrExpr, expr: ts.PropertyAccessExpression, loc: SrcLoc): IrExpr | null {
  const field = expr.name.text;
  if (obj.type.kind === "object") {
    const className = obj.type.className;
    const info = L.classes.get(className);
    const fieldType = info?.fields.get(field);
    if (fieldType) return L.fieldGetExpr({ container: "class", obj, className, field, fieldType }, loc, expr);
    const get = info ? L.findMethodOn(info, `get:${field}`) : null;
    return get ? L.fieldGetExpr({ container: "accessor", obj, className, field, fieldType: get.sig.ret }, loc, expr) : null;
  }
  if (obj.type.kind !== "record") return null;
  const shapeId = obj.type.shapeId;
  const fieldType = L.shapes.get(shapeId)?.fields.find((f) => f.name === field)?.type;
  return fieldType ? L.fieldGetExpr({ container: "record", obj, shapeId, field, fieldType }, loc, expr) : null;
}

/** `x.field` over a union with class arms: each arm the checker still
 * admits here answers its own member (its type may differ per arm; the
 * answers join), so a partly narrowed union (`A | B` left of `A | B | C`)
 * reads members C lacks. A value of an arm the checker ruled out reaching
 * the read is unionNarrow's fence (SEMANTICS.md S122). Null when an
 * admitted arm has no such member or the answers have no join. */
export function classUnionMember(L: Lowerer, expr: ts.PropertyAccessExpression, value: IrExpr): IrExpr | null {
  if (value.type.kind !== "union" || classUnionArms(L, value.type, value.loc) === null) return null;
  const unionId = value.type.unionId;
  const def = L.unions.get(unionId);
  if (!def?.arms.some((a) => a.kind === "object")) return null;
  const site = L.mapTypeOf(L.typeOf(expr.expression));
  const live = site?.kind === "union" ? (L.unions.get(site.unionId)?.arms ?? []) : site ? [site] : [];
  const loc = value.loc;
  // Which arms the checker admits, and the class to read each one at.
  const at = new Map<number, IrType>();
  const admit = (tag: number, type: IrType): void => {
    const prior = at.get(tag);
    // Two narrowed classes under one ancestor arm: read both at the arm.
    at.set(tag, prior && !typeEquals(prior, type) ? def.arms[tag]! : type);
  };
  for (const t of live) {
    const own = L.armTag(unionId, t);
    if (own >= 0) admit(own, def.arms[own]!);
    if (t.kind !== "object") {
      if (own < 0) return null;
      continue;
    }
    def.arms.forEach((a, i) => {
      if (a.kind === "object" && L.isSubclassOf(a.className, t.className)) admit(i, a);
    });
    const near = own < 0 ? nearestClassArm(L, unionId, t.className) : -1;
    if (near >= 0) admit(near, t);
    else if (own < 0 && ![...at.values()].some((a) => a.kind === "object" && L.isSubclassOf(a.className, t.className))) return null;
  }
  const admitted = [...at.entries()].filter(([i]) => !isUnitType(def.arms[i]!));
  if (admitted.length === 0 || admitted.length < at.size) return null;
  const read = (tag: number, type: IrType, u: IrExpr): IrExpr | null => {
    const arm = def.arms[tag]!;
    const payload: IrExpr = armOf(unionId, tag, u, arm, loc);
    return memberRead(L, typeEquals(arm, type) ? payload : { kind: "downcast", value: payload, classUnion: true, type, loc }, expr, locOf(expr));
  };
  return overOnce(L, value, (u) => {
    const reads: { tag: number; get: IrExpr }[] = [];
    for (const [tag, type] of admitted) {
      const get = read(tag, type, u);
      if (get === null || get.type.kind === "void" || isUnitType(get.type)) return null;
      reads.push({ tag, get });
    }
    const type = joinOf(L, reads.map((r) => r.get.type));
    if (type === null) return null;
    const answers = reads.map((r) => ({ tag: r.tag, get: L.coerceInto(expr, r.get, type) }));
    if (!answers.every((a) => typeEquals(a.get.type, type))) return null;
    let result = answers[answers.length - 1]!.get;
    for (let k = answers.length - 2; k >= 0; k--) {
      result = {
        kind: "ternary",
        cond: atArm(unionId, answers[k]!.tag, u, loc),
        then: answers[k]!.get,
        else_: result,
        type,
        loc,
      };
    }
    return result;
  });
}

/** The type holding every answer: the one type, else their union where the
 * IR has one; null otherwise. */
export function joinOf(L: Lowerer, types: IrType[]): IrType | null {
  const byKey = new Map<string, IrType>();
  for (const t of types) {
    for (const arm of t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? [t]) : [t]) byKey.set(typeKey(arm), arm);
  }
  const arms = [...byKey.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((e) => e[1]);
  if (arms.length === 1) return arms[0]!;
  const bad = new Set<IrType["kind"]>(["map", "dyn", "jsval", "generator", "caught", "promise"]);
  if (!unionFuncSetArmsOk(arms) || arms.some((a) => bad.has(a.kind))) return null;
  return { kind: "union", unionId: L.unions.intern(arms) };
}

/** A union every admitted arm of which is (a descendant of) `target`,
 * flowing into a slot of that class: the arms' payloads, widened. Interned
 * per (union, class); another arm's value (one the checker ruled out, or a
 * write it did not track) is the fence, undefined rides (SEMANTICS.md
 * S119). Null when the checker's type at `node` admits another arm. */
export function classUnionToBase(L: Lowerer, node: ts.Node, value: IrExpr, target: IrType): IrExpr | null {
  if (value.type.kind !== "union" || target.kind !== "object" || classUnionArms(L, value.type, value.loc) === null) return null;
  const unionId = value.type.unionId;
  const def = L.unions.get(unionId);
  if (!def) return null;
  const below = def.arms.flatMap((a, i) => (a.kind === "object" && isOrBelow(L, a.className, target.className) ? [i] : []));
  if (below.length === 0) return null;
  const site = L.mapTypeOf(L.typeOf(node));
  const live = site?.kind === "union" ? (L.unions.get(site.unionId)?.arms ?? []) : site ? [site] : [];
  // A class with no arm of its own has instances in its ancestor's arm too:
  // where that is above `target`, the arms below are not all there is.
  const held = (className: string): boolean => {
    const near = nearestClassArm(L, unionId, className);
    return near < 0 || below.includes(near);
  };
  const fits = (t: IrType): t is IrType & { kind: "object" } => t.kind === "object" && isOrBelow(L, t.className, target.className);
  if (live.length === 0 || !live.every(fits)) return null;
  return live.every((t) => held(t.className)) ? armsToBase(L, value, target, below) : narrowToClassArm(L, value, target.className);
}

/** The arms `below` of the union `value`, widened to `target`. */
export function armsToBase(L: Lowerer, value: IrExpr, target: IrType & { kind: "object" }, below: readonly number[]): IrExpr | null {
  if (value.type.kind !== "union") return null;
  const unionId = value.type.unionId;
  const def = L.unions.get(unionId)!;
  return overOnce(L, value, (u) => {
    const widen = (tag: number): IrExpr => {
      const arm = def.arms[tag]!;
      const payload: IrExpr = armOf(unionId, tag, u, arm, value.loc);
      return typeEquals(arm, target) ? payload : { kind: "upcast", value: payload, type: target, loc: value.loc };
    };
    return below.slice(0, -1).reduceRight<IrExpr>(
      (rest, tag) => ({
        kind: "ternary",
        cond: atArm(unionId, tag, u, value.loc),
        then: widen(tag),
        else_: rest,
        type: target,
        loc: value.loc,
      }),
      widen(below[below.length - 1]!),
    );
  });
}

/** `value`, a class union the checker types `node` as one class, at that
 * class: an arm or ancestor of arms (widened), or a descendant of one
 * (downcast, checked). Null when it is neither. */
function classUnionAt(L: Lowerer, node: ts.Node, value: IrExpr, className: string): IrExpr | null {
  return classUnionToBase(L, node, value, { kind: "object", className }) ?? narrowToClassArm(L, value, className);
}

/** coerceInto's last step, where the value would be refused: `value`, a
 * class union, into a class slot or another union. Null where it stays
 * refused. */
export function classUnionInto(L: Lowerer, node: ts.Node, value: IrExpr, expected: IrType): IrExpr | null {
  if (value.type.kind !== "union" || typeEquals(value.type, expected)) return null;
  const from = value.type.unionId;
  const arms = classUnionArms(L, value.type, value.loc);
  if (arms === null) return null;
  const site = L.mapTypeOf(L.typeOf(node));
  const one = site?.kind === "object" ? narrowToClassArm(L, value, site.className) : null;
  if (expected.kind === "object") {
    const base = classUnionToBase(L, node, value, expected);
    if (base !== null) return base;
    return one !== null && site?.kind === "object" && isOrBelow(L, site.className, expected.className) ? L.coerceToExpected(one, expected) : null;
  }
  if (expected.kind !== "union") return null;
  // Arms the checker ruled out here may be missing from the destination.
  const live = site?.kind === "union" ? (L.unions.get(site.unionId)?.arms ?? []) : site ? [site] : [];
  const admitted = (arm: IrType): boolean =>
    live.length === 0 || live.some((t) => typeEquals(t, arm) ||
      (t.kind === "object" && arm.kind === "object" && (isOrBelow(L, t.className, arm.className) || isOrBelow(L, arm.className, t.className))));
  const ruledOut = new Set(arms.flatMap((arm, i) => (admitted(arm) ? [] : [i])));
  const helper = L.unionRetagHelper(from, expected.unionId, value.loc, ruledOut, true);
  if (helper !== null) return { kind: "call", callee: helper, args: [value], type: expected, loc: value.loc };
  return one === null ? null : L.coerceToExpected(one, expected);
}

/** The nearest ancestor of all the arms of `t`, a union of classes only
 * (`Circle | Square` extending `Shape`): a member it declares is dispatched
 * on the run-time class either way. Null otherwise. */
function commonBase(L: Lowerer, t: IrType | null, loc: SrcLoc): (IrType & { kind: "object" }) | null {
  const infos = classUnionArms(L, t, loc)?.map((a) => (a.kind === "object" ? (L.classes.get(a.className) ?? null) : null));
  for (let c = infos?.[0] ?? null; c; c = c.base) {
    const name = c.def.name;
    if (infos!.every((i) => i !== null && isOrBelow(L, i.def.name, name))) return { kind: "object", className: name };
  }
  return null;
}

/** The common ancestor a write or a call through `node` goes to, when it
 * declares the member; null otherwise. */
export function classUnionReceiver(L: Lowerer, access: ts.PropertyAccessExpression): (IrType & { kind: "object" }) | null {
  const t = commonBase(L, L.mapTypeOf(L.typeOf(access.expression)), locOf(access));
  const info = t === null ? null : (L.classes.get(t.className) ?? null);
  const name = access.name.text;
  const has = info !== null && (info.fields.has(name) || ["", "get:", "set:"].some((p) => L.findMethodOn(info, p + name) !== null));
  return has ? t : null;
}

/** `node`, a member access's receiver the checker types as `receiver`, at
 * that class: a class union's arms widened or narrowed, a descendant's
 * instance widened; as lowered otherwise. A member of a record that is a
 * dynamic value as a whole (it has an `any` field) reads as a dynamic value
 * whatever its declared class: it leaves into that class first (GH #736). */
export function lowerClassReceiver(L: Lowerer, node: ts.Expression, receiver: IrType & { kind: "object" }): IrExpr {
  const value = L.lowerExpr(node);
  if (L.sharedDynamic && (value.type.kind === "jsval" || value.type.kind === "dyn")) return L.coerceInto(node, value, receiver);
  const at = classUnionAt(L, node, value, receiver.className);
  if (at !== null) return at;
  // One class of a union already (a generic bounded by it, instantiated):
  // a write or call through the union's common ancestor goes to that
  // ancestor's slot.
  const t = value.type;
  return t.kind === "object" && t.className !== receiver.className && L.isSubclassOf(t.className, receiver.className)
    ? { kind: "upcast", value, type: receiver, loc: value.loc }
    : value;
}

/** A condition whose answer the lowering decided while keeping operands it
 * must still evaluate: where class unions are checked, a fold keeps a
 * class-union narrowing in front of its constant (`toBool(g) && false` for
 * `g === null` with `g` narrowed to a class; exprs/comparisons.ts
 * foldKeepingOperand, exprs/operands.ts pureReemittable), and a ternary built over such a
 * condition is in turn a seqExpr yielding the constant. The answer, with
 * the statements that evaluate what was kept, in order; null for any other
 * condition. A ternary over one evaluates them and then only the arm the
 * answer chose, as it lowers only that arm over a plain constant: its
 * value is the arm's, so `typeof (g === null ? "s" : 1)` is "number" once
 * the narrowing has run (SEMANTICS.md S122). */
export function decidedKeeping(cond: IrExpr): { value: boolean; effects: IrStmt[] } | null {
  if (cond.kind === "boolLit") return { value: cond.value, effects: runTests(cond) };
  if (cond.kind === "unary" && cond.op === "!") {
    const inner = decidedKeeping(cond.operand);
    return inner === null ? null : { value: !inner.value, effects: [...testsAhead(cond), ...inner.effects] };
  }
  if (cond.kind === "seqExpr") {
    const inner = decidedKeeping(cond.result);
    return inner === null ? null : { value: inner.value, effects: [...testsAhead(cond), ...cond.stmts, ...inner.effects] };
  }
  // `x && false` is false and `x || true` true whatever `x` is, once `x`
  // has run. Only a plain constant on the right: one that keeps effects of
  // its own runs only for some `x`.
  if (cond.kind === "logical" && cond.right.kind === "boolLit" && cond.right.value === (cond.op === "||")) {
    const kept = carriesTests(cond.right) ? { ...cond } : cond.left;
    return { value: cond.right.value, effects: [...testsAhead(cond), { kind: "exprStmt", expr: kept, loc: cond.loc }] };
  }
  return null;
}
