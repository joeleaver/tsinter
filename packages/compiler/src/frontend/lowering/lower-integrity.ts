/* `Object.freeze` / `seal` / `preventExtensions` and `Object.isFrozen` /
 * `isSealed` / `isExtensible` on statically typed values (SEMANTICS.md
 * S156). Calls whose operand is dynamic were answered before this
 * (objmodel/, units U3 + U4).
 *
 * A record, a tuple, a program class instance or an
 * array carries an integrity level (0 extensible, 1 not extensible, 2 sealed, 3 frozen;
 * the backend stores it only where something freezes AND something reads
 * it, assembler/integrity/live.ts). The mutators raise it (`typedIntegrity`)
 * and answer their operand; the writes they make refusable are guarded by
 * integrity-writes.ts. The queries compose the level with what the value
 * holds as own properties (a sealed object with no data property is also
 * frozen; a non-extensible one with no property at all is both):
 *
 *   isExtensible = lv == 0
 *   isSealed     = lv >= 2 || (lv == 1 && p == 0)
 *   isFrozen     = lv == 3 || (lv == 2 && p < 2) || (lv == 1 && p == 0)
 *
 * where p is 0 (no own property), 1 (accessors only) or 2 (a data
 * property; an array's elements are, integrity-arrays.ts). A primitive
 * answers as ES2015 has it (freeze answers it; frozen, sealed, not
 * extensible); a union answers per arm. Maps, Sets and byte arrays have
 * their own rules (integrity-containers.ts).
 *
 * A program class itself, or its prototype, has its own rules
 * (integrity-classes.ts). Out of tier, by name: functions, and class values
 * that could hold a subclass (GH #383), arrays of dynamic
 * values (their vector is the dynamic array's own, GH #362), a value that
 * may be a DataView or a typed array, classes rooted in a runtime class,
 * and JavaScript classes with a property first assigned past the
 * constructor's top level. */
import * as ts from "../ts7/adapter.js";
import { isClassUnion } from "../../ir/class-unions.js";
import { BOOL, F64, isUnitType, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { levelOf, presenceHelper } from "./integrity-helpers.js";
import { arrayPresenceHelper } from "./integrity-arrays.js";
import { bytesElemsOf, containerQuery, containerRaise, isContainer, type BytesElems } from "./integrity-containers.js";
import { mayHoldSlotUndef } from "./exprs/undef-values.js";
import { lowerClassIntegrity } from "./integrity-classes.js";
import { pureReemittable } from "./exprs/operands.js";
import type { ClassInfo } from "./classes/class-info.js";
import { noteBelow } from "./classes/late-classes.js";
import type { Lowerer } from "./lowerer.js";
import { afterStmts, runTests } from "./exprs/carried-tests.js";

/** The level each mutator asks for (the stored level is one more). */
const MUTATORS: Readonly<Record<string, 0 | 1 | 2>> = { preventExtensions: 0, seal: 1, freeze: 2 };
const QUERIES = new Set(["isFrozen", "isSealed", "isExtensible"]);

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const bool = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
const cmp = (op: "===" | ">=" | "<", left: IrExpr, n: number, loc: SrcLoc): IrExpr => ({ kind: "bin", op, left, right: num(n, loc), type: BOOL, loc });
const and = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
const or = (...parts: IrExpr[]): IrExpr => parts.reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc: left.loc }));
const ternary = (cond: IrExpr, then: IrExpr, else_: IrExpr, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "ternary", cond, then, else_, type, loc });
const seq = (stmts: IrStmt[], result: IrExpr): IrExpr => afterStmts(stmts, result, result.loc);

/** A value that carries its own level. */
const composite = (t: IrType): boolean => t.kind === "record" || t.kind === "object" || t.kind === "array";

const isPrimitive = (t: IrType): boolean =>
  t.kind === "string" || t.kind === "f64" || t.kind === "bool" || t.kind === "symbol" || t.kind === "bigint" || isUnitType(t);

/** `value` bound once: itself when reading it again is free, else a hidden
 * local (its declaration appended to `stmts`). */
function once(L: Lowerer, value: IrExpr, stmts: IrStmt[]): IrExpr {
  if (pureReemittable(value)) return value;
  const t = L.declareHiddenLocal("%ti.v", value.type);
  stmts.push({ kind: "varDecl", localId: t.id, init: value, loc: value.loc });
  return { kind: "varRef", localId: t.id, type: value.type, loc: value.loc };
}

/** What makes `t` out of this unit's tier, or null when it is in. */
export function integrityOutOfTier(L: Lowerer, t: IrType): string | null {
  switch (t.kind) {
    case "record":
    case "union":
      return null;
    case "object": {
      for (let c: ClassInfo | null = L.classes.get(t.className) ?? null; c !== null; c = c.base) {
        if (c.def.runtime === true || c.builtinError || c.builtinEmitter || c.builtinStream !== undefined || c.decl === null) {
          return `an instance of '${t.className}' (its hierarchy is rooted in the runtime class '${c.def.name}')`;
        }
      }
      const root = L.classes.get(t.className)!;
      const all = [root, ...wholeHierarchy(root)];
      noteBelow(L, all[1]!, "a property first assigned past its constructor's top level", () => wholeHierarchy(root).some(assignsLate));
      const late = all.find(assignsLate);
      if (late !== undefined) return `an instance of '${t.className}' (the JavaScript class '${late.def.name}' first assigns a property past its constructor's top level)`;
      return null;
    }
    case "array":
      // GH #362: a vector of dynamic values is the dynamic array's own
      // representation, whose level is that unit's.
      return t.elem.kind === "dyn" || t.elem.kind === "jsval" ? `an array of '${L.fmt(t.elem)}' elements (GH #362)` : null;
    case "map":
    case "set":
    case "bytes":
      return null;
    default:
      return isPrimitive(t) ? null : `a '${L.fmt(t)}' value`;
  }
}

const assignsLate = (c: ClassInfo): boolean => c.fieldOrder.some((f) => f.late === true);

/** Every class below `info` and every base above it: a frozen instance's
 * whole hierarchy (one level slot, at its root). */
function wholeHierarchy(info: ClassInfo): ClassInfo[] {
  let root = info;
  while (root.base !== null) root = root.base;
  const out: ClassInfo[] = [];
  for (let level = [root]; level.length > 0; level = level.flatMap((c) => c.subclasses)) out.push(...level);
  return out;
}

/** The refusal for a function, a class value that could hold a subclass,
 * or a prototype other than an exact class's (their integrity is GH #383's),
 * or nothing. */
function refuseFunctionLike(L: Lowerer, arg: ts.Expression, member: string): void {
  let inner: ts.Expression = arg;
  while (ts.isParenthesizedExpression(inner) || ts.isAsExpression(inner) || ts.isSatisfiesExpression(inner) || ts.isNonNullExpression(inner)) inner = inner.expression;
  const t = L.typeOf(inner);
  const callable = L.checker.getCallSignatures(t).length > 0 || L.checker.getConstructSignatures(t).length > 0;
  const proto = ts.isPropertyAccessExpression(inner) && inner.name.text === "prototype";
  if (callable || proto) {
    L.unsupported("SC1090", arg, `Object.${member} of a function, a runtime class, or a class value that could hold a subclass, or its prototype (GH #383)`);
  }
}

/** The answer of query `member` for a primitive (or the slot's undefined). */
const primitiveAnswer = (member: string, loc: SrcLoc): IrExpr => bool(member !== "isExtensible", loc);

/** Query `member` over `r` (read freely) of a record, class or array type. */
function compositeQuery(L: Lowerer, member: string, r: IrExpr, loc: SrcLoc, stmts: IrStmt[]): IrExpr {
  const lvLocal = L.declareHiddenLocal("%ti.lv", F64);
  stmts.push({ kind: "varDecl", localId: lvLocal.id, init: levelOf(r, loc), loc });
  const lv: IrExpr = { kind: "varRef", localId: lvLocal.id, type: F64, loc };
  if (member === "isExtensible") return cmp("===", lv, 0, loc);
  const t = r.type;
  let p: IrExpr;
  if (t.kind === "object") {
    // A class instance's own properties are the public fields defined so
    // far (integrity-presence.ts records them): 2 once there is one.
    p = ternary({ kind: "typedLevel", value: r, anyDefined: true, type: BOOL, loc }, num(2, loc), num(0, loc), F64, loc);
  } else if (t.kind === "record") {
    p = { kind: "call", callee: presenceHelper(L, t.shapeId, loc), args: [r], type: F64, loc };
  } else if (t.kind === "array") {
    p = { kind: "call", callee: arrayPresenceHelper(L, t, loc), args: [r], type: F64, loc };
  } else {
    throw new Error("lowerer bug: compositeQuery of a non-composite");
  }
  // Each presence read sits in its own exclusive branch: the helper runs
  // at most once, and never when the level alone answers.
  if (member === "isSealed") return or(cmp(">=", lv, 2, loc), and(cmp("===", lv, 1, loc), cmp("===", p, 0, loc), loc));
  return or(cmp("===", lv, 3, loc), and(cmp("===", lv, 2, loc), cmp("<", p, 2, loc), loc), and(cmp("===", lv, 1, loc), cmp("===", p, 0, loc), loc));
}

/** Mutator `level` over `r` (read freely) of a record, class or array type: the
 * statement raising its level (the emitter leaves a slot holding its
 * undefined as it is, as freeze leaves a primitive, and a representation
 * nothing observes untouched). */
function compositeRaise(r: IrExpr, level: 0 | 1 | 2, loc: SrcLoc): IrStmt {
  return { kind: "exprStmt", expr: { kind: "typedIntegrity", value: r, level, type: r.type, loc }, loc };
}

/** Query `member` over `r` with the slot's undefined answered first. */
function guardedQuery(L: Lowerer, member: string, r: IrExpr, elems: BytesElems, loc: SrcLoc): IrExpr {
  const stmts: IrStmt[] = [];
  const answer = isContainer(r.type) ? containerQuery(member, r, elems, loc) : seq(stmts, compositeQuery(L, member, r, loc, stmts));
  if (!mayHoldSlotUndef(r)) return answer;
  return ternary({ kind: "isUndef", operand: r, type: BOOL, loc }, primitiveAnswer(member, loc), answer, BOOL, loc);
}

/** A byte array's mutator over `r`, with the slot's undefined (which
 * freeze answers as it is) passed by. */
function guardedRaise(L: Lowerer, r: IrExpr, level: 0 | 1 | 2, elems: BytesElems, loc: SrcLoc): IrStmt[] {
  const raise = containerRaise(L, r, level, elems, loc);
  if (!mayHoldSlotUndef(r)) return raise;
  return [{ kind: "if", cond: { kind: "unary", op: "!", operand: { kind: "isUndef", operand: r, type: BOOL, loc }, type: BOOL, loc }, then: raise, else_: null, loc }];
}

/** The typed lowering. */
function lowerTyped(L: Lowerer, call: ts.CallExpression, member: string): IrExpr {
  const loc = locOf(call);
  if (call.arguments.length !== 1 || ts.isSpreadElement(call.arguments[0]!)) {
    L.noLowering(`Object.${member} with ${call.arguments.length} arguments`, call);
  }
  const argNode = call.arguments[0]!;
  const ofClass = lowerClassIntegrity(L, call, member, argNode);
  if (ofClass !== null) return ofClass;
  refuseFunctionLike(L, argNode, member);
  const value = L.lowerExpr(argNode);
  const level = MUTATORS[member];
  const t = value.type;
  const why = integrityOutOfTier(L, t);
  if (why !== null) {
    L.noLowering(`Object.${member} of ${why}`, call, "Object.freeze/seal/preventExtensions and their queries compile for records, tuples, arrays, Maps, Sets, typed arrays and program class instances (SEMANTICS.md S156)");
  }
  // Whether a byte array has elements, from its static type (a DataView
  // never has any).
  const hasBytes = t.kind === "bytes" || (t.kind === "union" && (L.unions.get(t.unionId)?.arms ?? []).some((a) => a.kind === "bytes"));
  const elemsOrWhy = hasBytes ? bytesElemsOf(L, argNode) : "byLength";
  if (elemsOrWhy !== "none" && elemsOrWhy !== "byLength") L.noLowering(`Object.${member} of ${elemsOrWhy}`, call);
  const elems: BytesElems = elemsOrWhy;
  const stmts: IrStmt[] = [];
  if (isPrimitive(t)) {
    if (level !== undefined) return value;
    stmts.push(...(pureReemittable(value) ? runTests(value) : [{ kind: "exprStmt" as const, expr: value, loc }]));
    return seq(stmts, primitiveAnswer(member, loc));
  }
  // The mutator evaluates its operand once and answers it: a freeze
  // nothing observes is the operand alone, as before this unit.
  // (A byte array's freeze or seal that may throw needs its operand bound
  // first; its level is 0/1, raised at 0.)
  const throws = t.kind === "bytes" && level !== undefined && level > 0 && elems === "byLength";
  if (t.kind !== "union" && level !== undefined && !throws) return { kind: "typedIntegrity", value, level: t.kind === "bytes" ? 0 : level, type: t, loc };
  const r = once(L, value, stmts);
  if (t.kind === "bytes" && level !== undefined) return seq([...stmts, ...guardedRaise(L, r, level, elems, loc)], r);
  if (t.kind !== "union") return seq(stmts, guardedQuery(L, member, r, elems, loc));
  const arms = L.unions.get(t.unionId)?.arms ?? [];
  const classes = isClassUnion(arms) ? { classUnion: true as const } : {};
  for (const arm of arms) {
    const armWhy = isPrimitive(arm) || composite(arm) || isContainer(arm) ? integrityOutOfTier(L, arm) : `a '${L.fmt(t)}' value (its arm '${L.fmt(arm)}')`;
    if (armWhy !== null) L.noLowering(`Object.${member} of ${armWhy}`, call);
  }
  const atArm = (tag: number): IrExpr => ({ kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: r, type: BOOL, ...classes, loc });
  const payload = (tag: number, arm: IrType): IrExpr => ({ kind: "unionNarrow", unionId: t.unionId, tag, value: r, type: arm, ...classes, loc });
  if (level !== undefined) {
    arms.forEach((arm, tag) => {
      if (!composite(arm) && !isContainer(arm)) return;
      const armStmts: IrStmt[] = [];
      const p = once(L, payload(tag, arm), armStmts);
      const raise = isContainer(arm) ? containerRaise(L, p, level, elems, loc) : [compositeRaise(p, level, loc)];
      stmts.push({ kind: "if", cond: atArm(tag), then: [...armStmts, ...raise], else_: null, loc });
    });
    return seq(stmts, r);
  }
  // Queries: a ternary chain over the arms, the last one unconditional.
  let answer: IrExpr | null = null;
  for (let tag = arms.length - 1; tag >= 0; tag--) {
    const arm = arms[tag]!;
    let armAnswer: IrExpr;
    if (composite(arm) || isContainer(arm)) {
      const armStmts: IrStmt[] = [];
      const p = once(L, payload(tag, arm), armStmts);
      armAnswer = seq(armStmts, guardedQuery(L, member, p, elems, loc));
    } else {
      armAnswer = primitiveAnswer(member, loc);
    }
    answer = answer === null ? armAnswer : ternary(atArm(tag), armAnswer, answer, BOOL, loc);
  }
  return seq(stmts, answer ?? primitiveAnswer(member, loc));
}

/** `Object.<member>(...)` over a statically typed operand, or null when
 * `member` is none of the six. */
export function lowerObjectIntegrity(L: Lowerer, call: ts.CallExpression, member: string): IrExpr | null {
  if (MUTATORS[member] === undefined && !QUERIES.has(member)) return null;
  return lowerTyped(L, call, member);
}
