/* Unions with class-instance arms (GH #171): `instanceof` against a
 * program class, narrowing to a class the union does not list, and member
 * reads through a union (or the part of one) tsc narrowed to.
 *
 * A class arm holds instances of its class AND of every descendant. Where
 * a union lists both a class and one of its descendants, the emitter boxes
 * each value under the MOST DERIVED arm its run-time class belongs to
 * (backend/wasm/union-classes.ts), so the tag of a value does not depend
 * on the static type it was wrapped from, and narrowing to the base arm
 * accepts the derived arms' values. */
import * as ts from "../ts7/adapter.js";
import { BOOL, isUnitType, typeEquals, typeKey, unionFuncSetArmsOk, type IrExpr, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { pureReemittable } from "./lower-exprs.js";
import type { ClassInfo } from "./lower-classes.js";
import type { Lowerer } from "./lowerer.js";

/** Arm kinds whose values are no class's instances. */
const PRIMITIVE_ARMS = new Set<IrType["kind"]>(["undefinedT", "nullT", "string", "f64", "bool", "bigint", "symbol"]);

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
function overOnce(L: Lowerer, value: IrExpr, f: (read: IrExpr) => IrExpr | null): IrExpr | null {
  if (pureReemittable(value)) return f(value);
  const { loc } = value;
  const t = L.declareHiddenLocal("%cls.u", value.type);
  const result = f({ kind: "varRef", localId: t.id, type: value.type, loc });
  return result === null ? null : { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: value, loc }], result, type: result.type, loc };
}

/** The WasmGC lanes: the legacy C and LLVM emitters box a class arm as the
 * static type names it, so there the constructs keep their refusals. */
export const classUnionsOn = (L: Lowerer): boolean => L.undefSlots === true;

const isOrBelow = (L: Lowerer, sub: string, sup: string): boolean => sub === sup || L.isSubclassOf(sub, sup);

/** The arm holding instances of `className`: its own arm, else the nearest
 * ancestor's; -1 when the union has neither. */
export function nearestClassArm(L: Lowerer, unionId: string, className: string): number {
  for (let c: ClassInfo | null = L.classes.get(className) ?? null; c; c = c.base) {
    const tag = L.armTag(unionId, { kind: "object", className: c.def.name });
    if (tag >= 0) return tag;
  }
  return -1;
}

/** A union value narrowed to a class that has no arm of its own (`x: Base
 * | Other` past `x instanceof Derived`): the nearest ancestor arm's
 * payload, downcast (checked — emitter.ts `downcast`). */
export function narrowToClassArm(L: Lowerer, value: IrExpr, className: string): IrExpr | null {
  if (value.type.kind !== "union" || !classUnionsOn(L)) return null;
  const unionId = value.type.unionId;
  const tag = nearestClassArm(L, unionId, className);
  if (tag < 0) return null;
  const arm = L.unions.get(unionId)!.arms[tag]!;
  const payload: IrExpr = { kind: "unionNarrow", unionId, tag, value, type: arm, loc: value.loc };
  const type: IrType = { kind: "object", className };
  return typeEquals(arm, type) ? payload : { kind: "downcast", value: payload, type, loc: value.loc };
}

/** `left instanceof target` over a union: per arm, the static class graph
 * answers (unrelated classes and primitives: false; the target or a
 * descendant: true) and only the nearest ancestor arm needs the run-time
 * test. Null when an arm's values cannot be judged this way (records,
 * dynamic values, builtin containers of a class that extends one) — the
 * caller keeps its refusal. */
export function classUnionInstanceOf(L: Lowerer, left: IrExpr, target: ClassInfo, loc: SrcLoc): IrExpr | null {
  if (left.type.kind !== "union" || !classUnionsOn(L)) return null;
  const unionId = left.type.unionId;
  const def = L.unions.get(unionId);
  if (!def) return null;
  const name = target.def.name;
  const near = nearestClassArm(L, unionId, name);
  const yes: number[] = [];
  for (const [i, arm] of def.arms.entries()) {
    if (arm.kind === "object") {
      if (isOrBelow(L, arm.className, name)) yes.push(i);
    } else if (!PRIMITIVE_ARMS.has(arm.kind) && !(BUILTIN_ARMS.has(arm.kind) && programRooted(target))) {
      return null;
    }
  }
  return overOnce(L, left, (read): IrExpr => {
    const tests: IrExpr[] = yes.map((tag) => ({ kind: "unionIsTag", unionId, tag, negated: false, value: read, type: BOOL, loc }));
    if (near >= 0 && !yes.includes(near)) {
      const arm = def.arms[near]!;
      tests.push({
        kind: "logical",
        op: "&&",
        left: { kind: "unionIsTag", unionId, tag: near, negated: false, value: read, type: BOOL, loc },
        right: { kind: "instanceOf", value: { kind: "unionNarrow", unionId, tag: near, value: read, type: arm, loc }, className: name, type: BOOL, loc },
        type: BOOL,
        loc,
      });
    }
    const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
    if (tests.length === 0) {
      // Every arm answers false; a read with effects still happens.
      return { kind: "logical", op: "&&", left: { kind: "unionIsTag", unionId, tag: 0, negated: false, value: read, type: BOOL, loc }, right: no, type: BOOL, loc };
    }
    return tests.reduce((l, r): IrExpr => ({ kind: "logical", op: "||", left: l, right: r, type: BOOL, loc }));
  });
}

/** One member read on a class instance or a record: field or accessor. */
function memberRead(L: Lowerer, obj: IrExpr, expr: ts.PropertyAccessExpression, loc: SrcLoc): IrExpr | null {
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
  if (value.type.kind !== "union" || !classUnionsOn(L)) return null;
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
    const payload: IrExpr = { kind: "unionNarrow", unionId, tag, value: u, type: arm, loc };
    return memberRead(L, typeEquals(arm, type) ? payload : { kind: "downcast", value: payload, type, loc }, expr, locOf(expr));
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
        cond: { kind: "unionIsTag", unionId, tag: answers[k]!.tag, negated: false, value: u, type: BOOL, loc },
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
function joinOf(L: Lowerer, types: IrType[]): IrType | null {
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
  if (value.type.kind !== "union" || target.kind !== "object" || !classUnionsOn(L)) return null;
  const unionId = value.type.unionId;
  const def = L.unions.get(unionId);
  if (!def) return null;
  const below = def.arms.flatMap((a, i) => (a.kind === "object" && isOrBelow(L, a.className, target.className) ? [i] : []));
  if (below.length === 0) return null;
  const site = L.mapTypeOf(L.typeOf(node));
  const live = site?.kind === "union" ? (L.unions.get(site.unionId)?.arms ?? []) : site ? [site] : [];
  const ok = live.length > 0 && live.every((t) => t.kind === "object" && isOrBelow(L, t.className, target.className));
  return ok ? overOnce(L, value, (u) => {
    const widen = (tag: number): IrExpr => {
      const arm = def.arms[tag]!;
      const payload: IrExpr = { kind: "unionNarrow", unionId, tag, value: u, type: arm, loc: value.loc };
      return typeEquals(arm, target) ? payload : { kind: "upcast", value: payload, type: target, loc: value.loc };
    };
    return below.slice(0, -1).reduceRight<IrExpr>(
      (rest, tag) => ({
        kind: "ternary",
        cond: { kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc: value.loc },
        then: widen(tag),
        else_: rest,
        type: target,
        loc: value.loc,
      }),
      widen(below[below.length - 1]!),
    );
  }) : null;
}

/** The receiver type a member access goes through: `t` itself, except a
 * union of classes with a common ancestor of their own program (`Leaf |
 * Base` left by `x instanceof Base`; `Circle | Square` extending `Shape`),
 * which is that ancestor — a member it declares is dispatched on the
 * run-time class either way. */
export function classReceiverType(L: Lowerer, t: IrType | null): IrType | null {
  if (t?.kind !== "union" || !classUnionsOn(L)) return t;
  const arms = L.unions.get(t.unionId)?.arms ?? [];
  const infos = arms.map((a) => (a.kind === "object" ? (L.classes.get(a.className) ?? null) : null));
  if (infos.length === 0) return t;
  for (let c = infos[0]!; c; c = c.base!) {
    const name = c.def.name;
    if (infos.every((i) => i !== null && isOrBelow(L, i.def.name, name))) return { kind: "object", className: name };
  }
  return t;
}

/** The receiver lowered at classReceiverType's answer. */
export function lowerClassReceiver(L: Lowerer, node: ts.Expression, receiver: IrType): IrExpr {
  const value = L.lowerExpr(node);
  if (value.type.kind !== "union") return value;
  return classUnionToBase(L, node, value, receiver) ?? L.unsupported("SC1090", node, `member access through '${L.fmt(value.type)}'`);
}

/** A narrowing that the slot then widens again (`let s: A | B = new A();
 * f(); g(s)`, where tsc still calls `s` an A and `g` takes `A | B`): the
 * value the narrowing read, with no check that could stop where Node only
 * passes the value on. Null where the slot does not hold everything the
 * un-narrowed value can be. */
export function unnarrowed(L: Lowerer, expr: IrExpr, expected: IrType): IrExpr | null {
  if (!classUnionsOn(L)) return null;
  if (expr.kind === "downcast" && expr.type.kind === "object") {
    const from = expr.value.type;
    const viaInner = unnarrowed(L, expr.value, expected);
    if (viaInner !== null) return viaInner;
    if (from.kind !== "object") return null;
    if (expected.kind === "object" && isOrBelow(L, from.className, expected.className)) {
      return typeEquals(from, expected) ? expr.value : { kind: "upcast", value: expr.value, type: expected, loc: expr.loc };
    }
    return expected.kind === "union" && nearestClassArm(L, expected.unionId, from.className) >= 0 ? expr.value : null;
  }
  if (expr.kind !== "unionNarrow" || (expr.type.kind !== "object" && expr.type.kind !== "record")) return null;
  if (expected.kind !== "union") return null;
  if (expr.unionId === expected.unionId) return expr.value;
  const helper = L.unionRetagHelper(expr.unionId, expected.unionId, expr.loc);
  return helper === null ? null : { kind: "call", callee: helper, args: [expr.value], type: expected, loc: expr.loc };
}
