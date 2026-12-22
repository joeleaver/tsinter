/* FunctionLowering part: a suspension under a condition (statemachine.ts's
 * CONDITIONAL POSITIONS): an operator that may skip an operand, rewritten
 * into the `if` statement the state split already explodes, so the skipped
 * operand neither runs nor suspends.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import { type IrExpr, type IrStmt, type IrType, type SrcLoc, BOOL, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { hasSuspension } from "./predicates.js";
import { HOIST_PREFIX, VOID_DONE } from "./frame-names.js";
import { widenExpr } from "./wir.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** The operators that evaluate an operand conditionally. */
export type ConditionalExpr = Extract<IrExpr, { kind: "logical" | "nullish" | "ternary" | "optChain" | "orDefault" }>;

export function isConditional(e: IrExpr): e is ConditionalExpr {
  return e.kind === "logical" || e.kind === "nullish" || e.kind === "ternary" || e.kind === "optChain" || e.kind === "orDefault";
}

/** The operand slot that always evaluates, first. */
function headSlot(e: ConditionalExpr): string {
  return e.kind === "ternary" ? "cond" : e.kind === "optChain" ? "receiver" : "left";
}

/** The operands that may not evaluate. */
function lazyOperands(e: ConditionalExpr): IrExpr[] {
  return e.kind === "ternary" ? [e.then, e.else_] : e.kind === "optChain" ? [e.body] : [e.right];
}

/** ToBoolean of a held value, spelled as the frontend spells a condition. A
 * bool stands for itself: an `if` reads its undefined as false. */
function truthy(value: IrExpr, loc: SrcLoc): IrExpr {
  switch (value.type.kind) {
    case "bool":
      return value;
    case "dyn":
      return { kind: "dynTest", test: "truthy", value, type: BOOL, loc };
    case "jsval":
      return { kind: "jsOp", op: "truthy", args: [value], type: BOOL, loc };
    default:
      return { kind: "toBool", operand: value, type: BOOL, loc };
  }
}

/** The undefined a skipped chain of result type `type` answers. */
function skippedValue(type: IrType, loc: SrcLoc): IrExpr {
  if (type.kind === "dyn") return { kind: "dynFrom", value: { kind: "unitLit", unit: "undefined", type: { kind: "undefinedT" }, loc }, type, loc };
  if (type.kind === "jsval") return { kind: "jsOp", op: "undefLit", args: [], type, loc };
  return { kind: "slotUndef", type, loc };
}

/** `body` with every read of chain `id`'s receiver replaced by a read of
 * local `bound`. The IR is shared and may be lowered again, so what changes
 * is copied; what does not is kept, and a node reached twice is rewritten
 * once. */
function bindChain(body: IrExpr, id: string, bound: string): IrExpr {
  const done = new Map<object, unknown>();
  const walk = (node: unknown): unknown => {
    if (node === null || typeof node !== "object") return node;
    const hit = done.get(node);
    if (hit !== undefined) return hit;
    let out: unknown = node;
    if (Array.isArray(node)) {
      const items = node.map(walk);
      if (items.some((item, i) => item !== node[i])) out = items;
    } else {
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "chainRecv" && rec["id"] === id) {
        out = { kind: "varRef", localId: bound, type: rec["type"], loc: rec["loc"] };
      } else {
        for (const key of Object.keys(rec)) {
          if (key === "loc" || key === "type") continue;
          const value = walk(rec[key]);
          if (value === rec[key]) continue;
          if (out === node) out = { ...rec };
          (out as Record<string, unknown>)[key] = value;
        }
      }
    }
    done.set(node, out);
    return out;
  };
  return walk(body) as IrExpr;
}

export const smbConditionalPart = {
  /** A conditional operator holding a suspension, as a value that holds
   * none (or VOID_DONE). With the suspension in the head alone the operator
   * stays, over the head's temp: the rest runs after the resumption anyway.
   * Otherwise the operator becomes statements in `out`: the head, then an
   * `if` whose arms write the result into one local. */
  hoistConditional(this: FunctionLowering, e: ConditionalExpr, out: IrStmt[]): IrExpr {
    if (!lazyOperands(e).some((operand) => hasSuspension(operand))) return this.hoistParts(e, [headSlot(e)], out);
    const loc = e.loc;
    const result = e.type.kind === "void" ? null : this.hoistLocal(e.type);
    const branch = (cond: IrExpr, then: IrStmt[], else_: IrStmt[]): void => {
      out.push({ kind: "if", cond, then, else_: else_.length === 0 ? null : else_, loc });
    };
    switch (e.kind) {
      case "ternary": {
        const cond = hasSuspension(e.cond) ? this.hoistValue(e.cond, out) : e.cond;
        branch(cond, this.hoistArm(e.then, result), this.hoistArm(e.else_, result));
        break;
      }
      case "logical": {
        if (result === null) return this.decline("fn:async:hoist-void");
        out.push(...this.hoistArm(e.left, result));
        const right = this.hoistArm(e.right, result);
        if (e.op === "&&") branch(truthy(result, loc), right, []);
        else branch(truthy(result, loc), [], right);
        break;
      }
      case "nullish": {
        const left = this.hoistHead(e.left, out);
        const kept = typeEquals(e.type, left.type) ? left : this.narrowTo(left, e.type, loc);
        branch(widenExpr({ kind: "%isNullish", value: left, type: BOOL, loc }), this.hoistArm(e.right, result), this.hoistArm(kept, result));
        break;
      }
      case "orDefault": {
        const left = this.hoistHead(e.left, out);
        const kept: IrExpr = e.retag === undefined ? this.narrowTo(left, e.type, loc) : { kind: "call", callee: e.retag, args: [left], type: e.type, loc };
        branch(truthy(left, loc), this.hoistArm(kept, result), this.hoistArm(e.right, result));
        break;
      }
      case "optChain": {
        const receiver = this.hoistHead(e.receiver, out);
        const arms = receiver.type.kind === "union" ? this.unionArms(receiver.type.unionId).filter((a) => !isUnitType(a)) : [];
        const taken: IrStmt[] = [];
        let bound = receiver.localId;
        if (arms.length === 1) {
          // One arm besides null and undefined binds as its payload.
          const payload = this.hoistLocal(arms[0]!);
          bound = payload.localId;
          taken.push({ kind: "assign", localId: bound, value: this.narrowTo(receiver, payload.type, loc), loc });
        }
        taken.push(...this.hoistArm(bindChain(e.body, e.id, bound), result));
        const skipped = result === null ? [] : this.hoistArm(skippedValue(e.type, loc), result);
        const nullish = widenExpr({ kind: "%isNullish", value: receiver, type: BOOL, loc });
        branch({ kind: "unary", op: "!", operand: nullish, type: BOOL, loc }, taken, skipped);
        break;
      }
    }
    return result ?? (VOID_DONE as unknown as IrExpr);
  },

  /** One arm as statements: what it hoists, then its value written into
   * `result` (a void arm just runs). A suspension at the arm's root stays
   * there: both statements can host the split. */
  hoistArm(this: FunctionLowering, e: IrExpr, result: Extract<IrExpr, { kind: "varRef" }> | null): IrStmt[] {
    const arm: IrStmt[] = [];
    const value = this.hoistRoot(e, arm);
    const done = value === (VOID_DONE as unknown as IrExpr);
    if (result === null) {
      if (!done) arm.push({ kind: "exprStmt", expr: value, loc: e.loc });
      return arm;
    }
    if (done || value.type.kind === "void") this.decline("fn:async:hoist-void");
    arm.push({ kind: "assign", localId: result.localId, value, loc: e.loc });
    return arm;
  },

  /** The head of an operator, in a temp: its test and its value both read
   * it. */
  hoistHead(this: FunctionLowering, e: IrExpr, out: IrStmt[]): Extract<IrExpr, { kind: "varRef" }> {
    const held = this.toTemp(this.hoistRoot(e, out), out);
    if (held.kind !== "varRef") return this.decline("fn:async:hoist-void");
    return held;
  },

  /** A fresh hoist local with no declaration statement: each path to its
   * read assigns it first. */
  hoistLocal(type: IrType): Extract<IrExpr, { kind: "varRef" }> {
    const id = `${HOIST_PREFIX}${++this.hoisted}`;
    this.locals.push({ id, name: id, type, mutable: true });
    return { kind: "varRef", localId: id, type, loc: this.loc };
  },

  unionArms(unionId: string): IrType[] {
    const def = (this.mod.unions ?? []).find((u) => u.id === unionId);
    if (def === undefined) throw new Error(`async lowering: unknown union "${unionId}"`);
    return def.arms;
  },

  /** The payload of a held union whose test proved the arm of type `type`. */
  narrowTo(value: IrExpr, type: IrType, loc: SrcLoc): IrExpr {
    if (value.type.kind !== "union") throw new Error("async lowering: narrowing a non-union");
    const tag = this.unionArms(value.type.unionId).findIndex((arm) => typeEquals(arm, type));
    if (tag < 0) throw new Error("async lowering: narrowed outside the union");
    return { kind: "unionNarrow", unionId: value.type.unionId, tag, value, type, loc };
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    hoistConditional: (typeof smbConditionalPart)["hoistConditional"];
    hoistArm: (typeof smbConditionalPart)["hoistArm"];
    hoistHead: (typeof smbConditionalPart)["hoistHead"];
    hoistLocal: (typeof smbConditionalPart)["hoistLocal"];
    unionArms: (typeof smbConditionalPart)["unionArms"];
    narrowTo: (typeof smbConditionalPart)["narrowTo"];
  }
}
