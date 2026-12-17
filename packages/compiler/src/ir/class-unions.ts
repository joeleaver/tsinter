/* Unions of class instances (GH #171; SEMANTICS.md S122). */
import type { IrExpr, IrType } from "./nodes.js";

/** Does the union list two or more classes? Everything GH #171 adds is for
 * these; a union with one class arm is no class union. */
export function isClassUnion(arms: readonly IrType[] | undefined): boolean {
  return (arms?.filter((a) => a.kind === "object").length ?? 0) >= 2;
}

/** A narrowing node: what tsc's control flow proved, taken as read. */
export type Narrowing = Extract<IrExpr, { kind: "unionNarrow" | "downcast" }>;

/** Does the emitter check this narrowing where it checks class unions
 * (SEMANTICS.md S122)? A narrowing of a class union to one of its arms
 * (or of another union, where marked `classUnion`) compares the box's tag,
 * and a class instance taken as a descendant
 * (`downcast` marked `classUnion`) compares the run-time class; either
 * stops the program by name when a write the checker did not track
 * replaced the value. No other narrowing is checked: an ordinary union's
 * is the trust-the-checker read main always made. The one answer for both
 * the emitter (which checks) and the lowering (which therefore never folds
 * such a narrowing away, lowering/exprs/operands.ts pureReemittable), so the two agree.
 * `armsOf` gives a union's arms by id. */
export function checksNarrowing(e: Narrowing, armsOf: (unionId: string) => readonly IrType[] | undefined): boolean {
  return e.classUnion === true || (e.kind === "unionNarrow" && isClassUnion(armsOf(e.unionId)));
}

interface Scanned {
  functions: readonly { name: string; body: unknown }[];
  unions?: readonly { id: string; arms: readonly IrType[] }[];
}

/** Does reachable code use a construct only GH #171 accepts: a node the
 * frontend marked `classUnion` (lowering/lower-class-unions.ts, and the
 * narrowings lowering/exprs/narrowing.ts has checked), or a shared
 * field read over a class union? Before #171 such a program did not build.
 *
 * The answer gates every change to how a class union is represented or
 * checked, program-wide: unionNarrow cannot tell an `instanceof` narrowing
 * from one by assignment, and the second was accepted, unchecked, before. So
 * a program without these constructs is emitted exactly as it was. */
export function usesClassUnions(mod: Scanned, reachable: () => ReadonlySet<string>): boolean {
  const classUnions = new Set((mod.unions ?? []).filter((u) => isClassUnion(u.arms)).map((u) => u.id));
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
