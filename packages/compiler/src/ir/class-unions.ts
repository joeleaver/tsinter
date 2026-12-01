/* Unions of class instances (GH #171; SEMANTICS.md S122). */
import { BOOL, type IrExpr, type IrType } from "./nodes.js";

/** Does the union list two or more classes? Everything GH #171 adds is for
 * these; a union with one class arm is no class union. */
export function isClassUnion(arms: readonly IrType[] | undefined): boolean {
  return (arms?.filter((a) => a.kind === "object").length ?? 0) >= 2;
}

interface Scanned {
  functions: readonly { name: string; body: unknown }[];
  unions?: readonly { id: string; arms: readonly IrType[] }[];
}

/** Does reachable code use a construct only GH #171 accepts: a node the
 * frontend marked `classUnion` (lowering/lower-class-unions.ts), or a shared
 * field read over a class union? Before #171 such a program did not build.
 *
 * The answer gates every change to how a class union is represented or
 * checked, program-wide: unionNarrow cannot tell an `instanceof` narrowing
 * from one by assignment, and the second was accepted, unchecked, before. So
 * a program without these constructs is emitted exactly as it was. */
export function usesClassUnions(mod: Scanned, reachable: () => ReadonlySet<string>): boolean {
  const classUnions = new Set((mod.unions ?? []).filter((u) => isClassUnion(u.arms)).map((u) => u.id));
  if (classUnions.size === 0) return false;
  const marked = (v: unknown): boolean => {
    if (v === null || typeof v !== "object") return false;
    if (Array.isArray(v)) return v.some(marked);
    const n = v as { kind?: unknown; classUnion?: unknown; unionId?: unknown };
    if (n.classUnion === true) return true;
    if (n.kind === "unionDisc" && classUnions.has(n.unionId as string)) return true;
    return Object.values(v).some(marked);
  };
  const users = mod.functions.filter((f) => marked(f.body));
  if (users.length === 0) return false;
  const live = reachable();
  return users.some((f) => live.has(f.name));
}

/** A constant's key for the operand it was folded over. A symbol, so that
 * no walk over a node's children sees the operand of a program the fold
 * stands in. */
const FOLDED: unique symbol = Symbol("classUnionOperand");
type Folded = IrExpr & { [FOLDED]?: IrExpr };

/** `lit`, the answer the checker's type gave for a comparison of `operand`
 * (`h === null` where `h` was narrowed to a class), to become one that
 * evaluates it in a program using class unions: the narrowing may be stale,
 * and then only the evaluation says so. */
export function foldedOver<T extends IrExpr>(lit: T, operand: IrExpr, arms: (unionId: string) => readonly IrType[] | undefined): T {
  const narrowed = (v: unknown): boolean => {
    if (v === null || typeof v !== "object") return false;
    const n = v as { kind?: unknown; unionId?: string };
    if (n.kind === "unionNarrow" && isClassUnion(arms(n.unionId!))) return true;
    return Object.values(v).some(narrowed);
  };
  return narrowed(operand) ? { ...lit, [FOLDED]: operand } : lit;
}

/** The key for a condition such a constant was, where the lowering kept
 * only the arm it chose (`h === null ? a : b` is `b`): the program has to
 * evaluate it first. */
const CHOSEN: unique symbol = Symbol("classUnionChosenArm");
type Chosen = { [CHOSEN]?: IrExpr };

/** `node`, the arm (an expression, or a block of statements) chosen by
 * `cond`; marked to evaluate `cond` first where it is a constant folded over
 * a class union (foldedOver). */
export function chosenBy<T extends object>(cond: IrExpr, node: T): T {
  return cond.kind === "boolLit" && (cond as Folded)[FOLDED] !== undefined ? { ...node, [CHOSEN]: cond } : node;
}

/** Puts the evaluation back in front of every such constant, in place. */
export function evaluateFolded(v: unknown): void {
  if (v === null || typeof v !== "object") return;
  const c = v as Chosen & { kind?: string; body?: unknown[]; loc?: unknown; type?: unknown };
  const cond = c[CHOSEN];
  if (cond !== undefined) {
    delete c[CHOSEN];
    const first = { kind: "exprStmt", expr: cond, loc: cond.loc };
    if (c.kind === "block") {
      c.body = [first, ...c.body!];
    } else {
      const arm = { ...c };
      for (const k of Object.keys(c)) delete (c as Record<string, unknown>)[k];
      delete (c as Folded)[FOLDED];
      Object.assign(c, { kind: "seqExpr", stmts: [first], result: arm, type: arm.type, loc: arm.loc });
    }
  }
  const n = v as Folded;
  const operand = n[FOLDED];
  if (operand !== undefined && n.kind === "boolLit") {
    const right: IrExpr = { kind: "boolLit", value: n.value, type: BOOL, loc: n.loc };
    delete n[FOLDED];
    Object.assign(n, { kind: "logical", op: n.value ? "||" : "&&", left: { kind: "toBool", operand, type: BOOL, loc: n.loc }, right });
    evaluateFolded(operand);
    return;
  }
  for (const child of Object.values(v)) evaluateFolded(child);
}
