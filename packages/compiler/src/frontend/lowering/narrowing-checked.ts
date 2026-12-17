/* The checked residual (unit N2 of docs/design/narrowing-after-calls.md,
 * §5.3). A narrowed read the narrowing analysis does not prove fresh may
 * hold a value written after its narrowing. Where its use still needs the
 * narrowed type, the read's bridge (`downcast`, `unionNarrow`) is checked
 * at run time (ir/checked-narrowing.ts), and this module decides what the
 * use needs, so the check asks no more than that:
 *
 * - a member read, write or call asks only for the member. Through a
 *   class narrowing, the use is lowered at the root-most class declaring
 *   the member with the same type (`x.n` declared on `B` needs `B`, not the
 *   `D` the test narrowed to), so a method call dispatches virtually from
 *   there (memberClassType, the typeOf hook). Through a union narrowing,
 *   the arms that have the member at the same type each answer it, by tag
 *   (perArmMember); one such arm is the bridge's exact test. A member read
 *   or call on the union's null or undefined throws Node's own TypeError
 *   (`Cannot read properties of null (reading 'n')`);
 * - any other use tests the narrowed type exactly: the tag, the run-time
 *   class, never the layout. The slot's undefined passes (SEMANTICS.md
 *   S119);
 * - no fold answers from the narrowed type: a checked bridge is never
 *   pure (exprs/operands.ts pureReemittable), so a decided test keeps it in
 *   front of its constant.
 *
 * A read the overlay asserts (N4c, narrowing-exact.ts) is always tested
 * exactly: what TypeScript derived from its type must be true of the value.
 *
 * Anything else stops the program by name. Which reads are checked is the
 * caller's (CheckedReads): until unit N3, only narrowing assert mode's
 * stale reads (narrowing-assert.ts), so no normal build reaches this file. */
import * as ts from "../ts7/adapter.js";
import { BOOL, isUnitType, typeEquals, type IrExpr, type IrType, type SrcLoc } from "../../ir/nodes.js";
import type { CheckedNarrowing } from "../../ir/checked-narrowing.js";
import type { MemberTest } from "../../ir/member-test.js";
import { locOf } from "../program.js";
import { isWriteTarget } from "../narrowing/syntax.js";
import { assertedRecvGuardFor } from "./exprs/narrowing.js";
import type { ExactChecks } from "./narrowing-exact.js";
import { chainTailClaimed } from "./exprs/optional-chain.js";
import { memberRead } from "./lower-class-unions.js";
import type { ClassInfo } from "./classes/class-info.js";
import type { ParamShape } from "./calls/params.js";
import type { Lowerer } from "./lowerer.js";

type Bridge = Extract<IrExpr, { kind: "downcast" | "unionNarrow" }>;

/** Which narrowed reads are checked, and how their bridges are marked. */
export interface CheckedReads {
  /** Is the narrowed read at `node` checked? */
  isChecked(node: ts.Node): boolean;
  /** The reads whose check must decide their whole type (N4c): no use of
   * one is directed by its member. */
  readonly exact: ExactChecks;
  /** `e`, the bridge over the checked read at `node`, as the caller marks
   * it (assert mode adds its own mark and counts the read). */
  mark(node: ts.Node, e: Bridge): Bridge;
}

/** `node.m` (no `?.`) or `node["m"]` with a literal key: the member a use
 * of `node` reads, writes or calls; null for any other use. */
interface MemberUse {
  name: string;
  access: ts.PropertyAccessExpression | ts.ElementAccessExpression;
  /** assigned, updated or deleted, not read */
  write: boolean;
}

function memberUseOf(node: ts.Node): MemberUse | null {
  const p = node.parent;
  if (p === undefined) return null;
  let name: string | null = null;
  if (ts.isPropertyAccessExpression(p) && p.expression === node && p.questionDotToken === undefined) name = p.name.text;
  else if (ts.isElementAccessExpression(p) && p.expression === node && p.questionDotToken === undefined) {
    const k = p.argumentExpression;
    if (ts.isStringLiteral(k) || ts.isNoSubstitutionTemplateLiteral(k) || ts.isNumericLiteral(k)) name = k.text;
  }
  return name === null ? null : { name, access: p as MemberUse["access"], write: isWriteTarget(p) };
}

/** The IR type the reference `node` is declared with (a variable, a
 * parameter, a property), or null when it is no such reference. */
function declaredIr(L: Lowerer, node: ts.Node): IrType | null {
  const at = ts.isPropertyAccessExpression(node) ? node.name : ts.isIdentifier(node) ? node : null;
  const sym = at === null ? undefined : L.checker.getSymbolAtLocation(at);
  return sym === undefined ? null : L.mapTypeOf(L.checker.getTypeOfSymbol(sym));
}

/** What the member `name` of a class or record arm is, for comparing arms:
 * a data member (field or getter) of its type, or a method of its
 * signature. Null when the arm has no such member this file can read. */
type Member = { kind: "data"; type: IrType } | { kind: "method"; params: readonly ParamShape[]; ret: IrType };

function memberOf(L: Lowerer, arm: IrType, name: string): Member | null {
  if (arm.kind === "record") {
    const t = L.shapes.get(arm.shapeId)?.fields.find((f) => f.name === name)?.type;
    return t === undefined ? null : { kind: "data", type: t };
  }
  if (arm.kind !== "object") return null;
  const info = L.classes.get(arm.className);
  if (info === undefined || !programClass(info)) return null;
  const field = info.fields.get(name);
  if (field !== undefined) return { kind: "data", type: field };
  const get = L.findMethodOn(info, `get:${name}`);
  if (get !== null) return { kind: "data", type: get.sig.ret };
  const m = L.findMethodOn(info, name);
  if (m === null || (m.sig.abstract === true && !L.overrideBelow(info, name))) return null;
  return { kind: "method", params: m.sig.params, ret: m.sig.ret };
}

/** A class of the program's own, with no runtime-provided root (the Error
 * hierarchy, EventEmitter, streams keep their own surfaces). */
function programClass(info: ClassInfo): boolean {
  for (let c: ClassInfo | null = info; c !== null; c = c.base) {
    if (c.builtinError === true || c.builtinEmitter === true || c.builtinStream !== undefined || c.decl === null) return false;
  }
  return true;
}

function sameMember(a: Member, b: Member): boolean {
  if (a.kind === "data" || b.kind === "data") return a.kind === "data" && b.kind === "data" && typeEquals(a.type, b.type);
  return (
    typeEquals(a.ret, b.ret) &&
    a.params.length === b.params.length &&
    a.params.every((p, i) => p.mode === b.params[i]!.mode && typeEquals(p.type, b.params[i]!.type))
  );
}

/** The class a member use through a checked class narrowing needs: from
 * `narrowed` up, the root-most class whose `name` is the same member
 * (`x.n` with `n` declared on `B` needs `B`; an override of another
 * signature stops the climb). */
function memberClass(L: Lowerer, narrowed: ClassInfo, name: string): ClassInfo {
  const own = memberOf(L, { kind: "object", className: narrowed.def.name }, name);
  if (own === null) return narrowed;
  let need = narrowed;
  for (let c = narrowed.base; c !== null; c = c.base) {
    const m = memberOf(L, { kind: "object", className: c.def.name }, name);
    if (m === null || !sameMember(own, m)) break;
    need = c;
  }
  return need;
}

/** Lowerer.typeOf's hook: the checker type a checked read `node` answers
 * when its use is a member of a class narrowing — the class the member
 * needs (memberClass), so the member's lowering (field slot, accessor,
 * devirtualization) is that class's and the bridge checks only it. Null
 * where the read's own type stands. */
export function memberClassType(L: Lowerer, reads: CheckedReads, node: ts.Node): ts.Type | null {
  if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return null;
  if (reads.exact.owed(node)) return null;
  const use = memberUseOf(node);
  if (use === null || !ts.isPropertyAccessExpression(use.access)) return null;
  const declared = declaredIr(L, node);
  if (declared?.kind !== "object") return null;
  const narrowed = L.mapTypeOf(L.checker.getTypeAtLocation(node));
  // Only a narrowing: a read the checker types as declared lowers as a
  // normal build lowers it (devirtualized at its own class).
  if (narrowed?.kind !== "object" || narrowed.className === declared.className || !L.isSubclassOf(narrowed.className, declared.className)) return null;
  if (!reads.isChecked(node)) return null;
  const info = L.classes.get(narrowed.className);
  if (info === undefined || !programClass(info)) return null;
  const need = memberClass(L, info, use.name);
  if (need === info || need.decl === null) return null;
  const sym = need.decl.name === undefined ? undefined : L.checker.getSymbolAtLocation(need.decl.name);
  return sym === undefined ? null : L.checker.getDeclaredTypeOfSymbol(sym);
}

/** The arms of `unionId` answering the member `name` as arm `tag` does,
 * `tag` first; just `[tag]` when no other arm does, or the arm's member is
 * nothing this file reads per arm (a primitive's, an array's). A private
 * `#name` is each class's own (class members are keyed by their spelling,
 * so another class's `#x` would look the same): only the narrowed arm has
 * it, and any other value stops at the exact test, where Node throws. */
function sameMemberArms(L: Lowerer, unionId: string, tag: number, name: string): number[] {
  const arms = L.unions.get(unionId)?.arms ?? [];
  const own = memberOf(L, arms[tag]!, name);
  if (own === null || name.startsWith("#")) return [tag];
  const others = arms.flatMap((a, i) => {
    if (i === tag || isUnitType(a)) return [];
    const m = memberOf(L, a, name);
    return m !== null && sameMember(own, m) ? [i] : [];
  });
  return [tag, ...others];
}

/** maybeNarrow's bridge `e` over the checked read at `node`: marked with
 * what its stop names, and for a member read or call through a union,
 * behind Node's TypeError on the union's unit arms. */
export function checkedBridge(L: Lowerer, reads: CheckedReads, node: ts.Node, e: Bridge, test?: MemberTest): Bridge {
  const checked: CheckedNarrowing = { ref: node.getText(), assumed: L.checker.typeToString(L.typeOf(node)) };
  if (test !== undefined && test.fields.length > 0) checked.test = test;
  const use = memberUseOf(node);
  if (e.kind === "unionNarrow" && use !== null && !use.write) {
    return reads.mark(node, { ...e, value: assertedRecvGuardFor(L, e.value, use.name, e.loc), checked });
  }
  return reads.mark(node, { ...e, checked });
}

/** Lowerer.lowerExprUntagged's hook: `x.m` or `x.m(args)` where `x` is a
 * checked read narrowed to one arm of a union and other arms have the same
 * member: each such arm answers by its tag, the narrowed arm last through
 * its checked bridge (so any other value stops there), Node's TypeError on
 * a unit arm first. Null for every other expression. `raw(node)` lowers a
 * read without its narrowing. */
export function perArmMember(L: Lowerer, reads: CheckedReads, expr: ts.Expression, raw: (n: ts.Expression) => IrExpr): IrExpr | null {
  const call = ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) ? expr : null;
  const access = call !== null ? (call.expression as ts.PropertyAccessExpression) : ts.isPropertyAccessExpression(expr) ? expr : null;
  if (access === null || access.questionDotToken !== undefined || (call === null && isWriteTarget(access))) return null;
  if (call !== null && call.questionDotToken !== undefined) return null;
  // A read used as a callee is the call's (`x.m()`), never a data read.
  if (call === null && ts.isCallExpression(access.parent) && access.parent.expression === access) return null;
  // The tail of a chain (`o?.p.s`): the chain lowers first, and this again
  // inside its guard. Read here, a nullish `o` would be `p`'s undefined.
  if (chainTailClaimed(L, expr)) return null;
  const node = access.expression;
  if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return null;
  if (reads.exact.owed(node)) return null;
  const declared = declaredIr(L, node);
  if (declared?.kind !== "union") return null;
  const narrowedT = L.mapTypeOf(L.checker.getTypeAtLocation(node));
  if (narrowedT === null || narrowedT.kind === "union") return null;
  const tag = L.armTag(declared.unionId, narrowedT);
  if (tag < 0 || !reads.isChecked(node)) return null;
  const name = access.name.text;
  const tags = sameMemberArms(L, declared.unionId, tag, name);
  if (tags.length < 2) return null;
  const arms = L.unions.get(declared.unionId)!.arms;
  const kind = memberOf(L, arms[tag]!, name)!.kind;
  if ((kind === "method") !== (call !== null)) return null;
  const value = raw(node);
  if (value.type.kind !== "union" || value.type.unionId !== declared.unionId) {
    throw new Error(`lowerer bug: checked read '${node.getText()}' lowered to ${L.fmt(value.type)}, not its declared union`);
  }
  const unionId = declared.unionId;
  const loc = locOf(expr);
  const checked: CheckedNarrowing = { ref: node.getText(), assumed: L.checker.typeToString(L.checker.getTypeAtLocation(node)) };
  const u = L.declareHiddenLocal("%n2.u", value.type);
  const uRef: IrExpr = { kind: "varRef", localId: u.id, type: value.type, loc };
  const stmts: Extract<IrExpr, { kind: "seqExpr" }>["stmts"] = [{ kind: "varDecl", localId: u.id, init: assertedRecvGuardFor(L, value, name, value.loc), loc }];
  const payload = (i: number): IrExpr => {
    const e: Bridge = { kind: "unionNarrow", unionId, tag: i, value: uRef, type: arms[i]!, loc: value.loc };
    return i === tag ? reads.mark(node, { ...e, checked }) : e;
  };
  let answer: (recv: IrExpr) => IrExpr | null;
  if (call === null) {
    answer = (recv) => memberRead(L, recv, access, loc);
  } else {
    const m = memberOf(L, arms[tag]!, name) as Extract<Member, { kind: "method" }>;
    const args = L.completeArgs(call.arguments, [...m.params], loc, call).map((a) => {
      const t = L.declareHiddenLocal("%n2.a", a.type);
      stmts.push({ kind: "varDecl", localId: t.id, init: a, loc });
      return { kind: "varRef", localId: t.id, type: a.type, loc } as IrExpr;
    });
    answer = (recv) => methodCall(L, recv, name, args, m.ret, loc);
  }
  // The narrowed arm last: its checked bridge is what stops any other arm.
  let result = answer(payload(tag));
  if (result === null) return null;
  const type = result.type;
  for (const i of tags.slice(1).reverse()) {
    const then = answer(payload(i));
    if (then === null || !typeEquals(then.type, type)) return null;
    result = { kind: "ternary", cond: { kind: "unionIsTag", unionId, tag: i, negated: false, value: uRef, type: BOOL, loc }, then, else_: result, type, loc };
  }
  return { kind: "seqExpr", stmts, result, type, loc };
}

/** `recv.name(args)` on one class arm, as lowerObjectMethodCall builds it:
 * through the vtable where a subclass overrides, directly otherwise. */
function methodCall(L: Lowerer, recv: IrExpr, name: string, args: IrExpr[], ret: IrType, loc: SrcLoc): IrExpr | null {
  if (recv.type.kind !== "object") return null;
  const info = L.classes.get(recv.type.className);
  const found = info === undefined ? null : L.findMethodOn(info, name);
  if (info === undefined || found === null) return null;
  if (L.overrideBelow(info, name)) {
    L.noteVirtualEdge(info, name);
    return { kind: "virtualCall", className: info.def.name, method: name, args: [recv, ...args], type: ret, loc };
  }
  L.noteEdge(`%${found.declarer.def.name}.${name}`);
  return { kind: "call", callee: `%${found.declarer.def.name}.${name}`, args: [L.upcastTo(recv, found.declarer.def.name), ...args], type: ret, loc };
}
