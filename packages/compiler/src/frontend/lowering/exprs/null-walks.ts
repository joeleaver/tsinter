/* The test of a read that goes through narrowings, `o.n.n === null`, for a
 * null the checker does not know of (GH #1132, null-stores.ts).
 *
 * Each narrowing on the way may not hold any more, so the read is made one
 * step after the other and ends at the first that does not. A place of the
 * program has several such tests, and one written out has every step of its
 * path; so the steps are a function of the program, one for each path and
 * question, and a test is a call of it with the variable the path starts at.
 *
 * Until every pass has run a test is the plain read in the program, which the
 * passes rewrite like any other, marked with its question; placeTests
 * (carried-tests.ts) then puts the call there. */
import { BOOL, type IrExpr, type IrFunction, type IrLocal, type IrStmt } from "../../../ir/nodes.js";
import { copied, parts } from "./carried-tests.js";

/** Where a test holds: where the read finds null, where it goes through a
 * member its object no longer holds, or both. */
export type Walk = "null" | "lost" | "null or lost";

type IsTag = IrExpr & { kind: "unionIsTag" };
type Narrowing = IrExpr & { kind: "unionNarrow" | "downcast" };
type Step = Narrowing | (IrExpr & { kind: "recordGet" | "fieldGet" | "upcast" });

const WALK = Symbol("where a test holds");

/** `test`, which asks for the null, for a walk to its value. */
export const walked = (test: IrExpr, when: Walk): IrExpr => Object.assign(test, { [WALK]: when });

const isNarrowing = (e: IrExpr): e is Narrowing => e.kind === "unionNarrow" || e.kind === "downcast";
const isStep = (e: IrExpr): e is Step => isNarrowing(e) || e.kind === "recordGet" || e.kind === "fieldGet" || e.kind === "upcast";
const from = (step: Step): IrExpr => (step.kind === "recordGet" || step.kind === "fieldGet" ? step.obj : step.value);
const stepOver = (step: Step, value: IrExpr): IrExpr => (step.kind === "recordGet" || step.kind === "fieldGet" ? { ...step, obj: value } : { ...step, value });

/** Does the plain read `e` go through a narrowing? */
export const narrowsWithin = (e: IrExpr): boolean => isNarrowing(e) || (isStep(e) && narrowsWithin(from(e)));

/** Does `value` hold the member `step` narrows it to? */
function holds(step: Narrowing, value: IrExpr): IrExpr {
  const { loc } = step;
  if (step.kind === "unionNarrow") return { kind: "unionIsTag", unionId: step.unionId, tag: step.tag, negated: false, value, type: BOOL, loc };
  return { kind: "instanceOf", value, className: (step.type as IrExpr["type"] & { kind: "object" }).className, type: BOOL, loc };
}

/** That each narrowing in `e`, inner ones first, holds: for a part of a path a
 * pass has made something else of. */
function allHold(e: unknown): IrExpr[] {
  if (e === null || typeof e !== "object") return [];
  const within = parts(e).flatMap((k) => allHold((e as Record<string, unknown>)[k]));
  const n = e as IrExpr;
  return isNarrowing(n) ? [...within, holds(n, copied(n.value))] : within;
}

/** The functions the marked tests of one program call. */
export class NullWalks {
  readonly functions: IrFunction[] = [];
  private readonly names = new Map<string, string>();

  /** What stands for `e` in the program: a call where it is a marked test. */
  placed(e: IrExpr): IrExpr {
    const when = (e as { [WALK]?: Walk })[WALK];
    if (when === undefined || e.kind !== "unionIsTag") return e;
    const steps: Step[] = [];
    let start = e.value;
    for (; isStep(start); start = from(start)) steps.unshift(start);
    const { loc } = e;
    const call: IrExpr = { kind: "call", callee: this.walk(e, steps, start.type, when), args: [start], type: BOOL, loc };
    return allHold(start).reduceRight<IrExpr>((then, held) => (when === "null"
      ? { kind: "logical", op: "&&", left: held, right: then, type: BOOL, loc }
      : { kind: "logical", op: "||", left: { kind: "unary", op: "!", operand: held, type: BOOL, loc }, right: then, type: BOOL, loc }), call);
  }

  private walk(test: IsTag, steps: readonly Step[], type: IrExpr["type"], when: Walk): string {
    const { loc } = test;
    const locals: IrLocal[] = [{ id: "r.0", name: "r", type, mutable: false }];
    const body: IrStmt[] = [];
    const answer = (value: boolean): IrStmt => ({ kind: "return", value: { kind: "boolLit", value, type: BOOL, loc }, loc });
    let at: IrExpr = { kind: "varRef", localId: "r.0", type, loc };
    for (const step of steps) {
      if (isNarrowing(step)) {
        if (at.kind !== "varRef") {
          const localId = `s.${locals.length}`;
          locals.push({ id: localId, name: "s", type: at.type, mutable: false });
          body.push({ kind: "varDecl", localId, init: at, loc });
          at = { kind: "varRef", localId, type: at.type, loc };
        }
        body.push({ kind: "if", cond: { kind: "unary", op: "!", operand: holds(step, { ...at }), type: BOOL, loc }, then: [answer(when !== "null")], else_: null, loc });
      }
      at = stepOver(step, at);
    }
    body.push(when === "lost" ? answer(false) : { kind: "return", value: { ...test, value: at }, loc });
    const key = JSON.stringify([type, body], (k, v: unknown) => (k === "loc" ? undefined : v));
    let name = this.names.get(key);
    if (name === undefined) {
      name = `%null.walk.${this.functions.length}`;
      this.names.set(key, name);
      this.functions.push({ name, params: [{ localId: "r.0", name: "r", type }], returnType: BOOL, locals, body, loc });
    }
    return name;
  }
}
