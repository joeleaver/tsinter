/* The record types a value may lose keys on its way into inside a function's
 * own conversion (GH #1168, SEMANTICS.md S162; for fieldless-key.ts).
 *
 * A typed function made dynamic converts the arguments dynamic code gives it,
 * and a dynamic one taken at a function type converts its result. The emitter
 * makes those conversions (backend dyn/fn-boundary.ts), so no expression of the
 * program has the record's type: only the function's type tells. It is asked
 * wherever a function may change sides, whatever the expression: where one
 * that is not known to pass on what it was given (`KEEPS_KEYS`) has a function
 * in its type, or has dynamic values and a typed function to do with each
 * other. An expression kind added later is one of those until it is listed. */
import type { Lowerer } from "../lowerer.js";
import { typeKey, type IrType } from "../../../ir/nodes.js";

const isType = (v: unknown): v is IrType => typeof v === "object" && v !== null && typeof (v as { kind?: unknown }).kind === "string";
const isDynamic = (t: unknown): boolean => isType(t) && (t.kind === "dyn" || t.kind === "jsval");

/** Collects the types of a program's expressions, one `note` each. */
export class FunctionCrossings {
  /** The ids of the record types found. */
  readonly shapes = new Set<string>();
  private readonly seen = new Set<string>();

  constructor(private readonly L: Lowerer) {}

  /** An expression; `keeps`: its kind hands on a value it was given. */
  note(node: Record<string, unknown>, keeps: boolean): void {
    if (keeps && node["kind"] !== "dynFrom") return;
    const type = node["type"];
    if (isType(type)) this.visit(type, true, false);
    const operands: IrType[] = [];
    const operand = (v: unknown): void => {
      if (typeof v !== "object" || v === null) return;
      if (Array.isArray(v) || !isType(v)) return Object.values(v).forEach(operand); // `{ name, value }` too
      const { type: t } = v as { type?: unknown };
      if (isType(t)) operands.push(t);
    };
    for (const key of Object.keys(node)) if (key !== "type" && key !== "loc") operand(node[key]);
    if (isDynamic(type) || operands.some(isDynamic)) for (const t of operands) this.visit(t, false, false);
  }

  /** `typed`: does a value of `t` come out of dynamic code here (else it goes
   * in)? `inFunction`: is `t` part of a function's type? */
  private visit(t: IrType, typed: boolean, inFunction: boolean): void {
    const key = `${typed} ${inFunction} ${typeKey(t)}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    switch (t.kind) {
      case "func":
        for (const p of t.params) this.visit(p, !typed, true);
        this.visit(t.ret, typed, true);
        return;
      case "record": {
        if (typed && inFunction) this.shapes.add(t.shapeId);
        const shape = this.L.shapes.get(t.shapeId);
        for (const f of shape?.fields ?? []) this.visit(f.type, typed, inFunction);
        if (shape?.indexValue) this.visit(shape.indexValue, typed, inFunction);
        return;
      }
      case "union":
        for (const arm of this.L.unions.get(t.unionId)?.arms ?? []) this.visit(arm, typed, inFunction);
        return;
      default:
        for (const v of Object.values(t)) if (isType(v)) this.visit(v, typed, inFunction);
    }
  }
}
