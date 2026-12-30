/* What a type mismatch says where its reason is a function in the closed slot
 * of another, overloaded one (SEMANTICS.md S173): the two types print alike.
 *
 * `notItsFunction` only words a refusal, and is asked at every mismatch, also at those of
 * a lowering that is dropped while the program builds. So it must cost next to
 * nothing: no search without an overloaded member in the lowering, or where
 * the target holds no slot of one; else each pair of types is looked at once,
 * the outermost first, and each of the two searches ends after `MOST_STEPS`. */
import type * as ts from "../../ts7/adapter.js";
import { type IrType, typeEquals } from "../../../ir/nodes.js";
import type { SoleMembers } from "../../types/sole-member.js";
import type { Lowerer } from "../lowerer.js";

/** How many types deep a slot is looked for. */
const MOST_DEEP = 4;
/** How many arms, fields and pairs of types one search looks at. Past it the
 * mismatch is told as any other. */
const MOST_STEPS = 2000;

/** What to say where a value of type `from` does not enter a `to` because it
 * is, or holds, another function than the overloaded one that a slot in `to`
 * holds, both of one signature; else null. */
export function notItsFunction(L: Lowerer, from: IrType, to: IrType): string | null {
  const own = L.typeCtx.soleLiterals?.own;
  if (own === undefined || own.overloaded.size === 0 || !holdsSlot(L, own, to, MOST_DEEP, MOST_STEPS)) return null;
  const pairs: [IrType, IrType, number][] = [[from, to, 0]];
  const seen = new Set<string>();
  let steps = 0;
  // (The list grows while it is gone through.)
  for (const [a, b, depth] of pairs) {
    if (++steps > MOST_STEPS) return null;
    if (typeEquals(a, b)) continue;
    if (a.kind === "func" && b.kind === "func") {
      const only = b.sole === undefined ? null : (own.overloaded.get(b.sole) ?? null);
      if (only !== null && typeEquals({ ...a, sole: b.sole! }, b)) return otherFunction(a.sole === undefined ? null : (own.overloaded.get(a.sole) ?? null), only);
      continue;
    }
    if (depth === MOST_DEEP) continue;
    const look = (x: IrType, y: IrType): void => {
      if (!isOpen(x) || !isOpen(y)) return;
      const [p, q] = [idOf(x), idOf(y)];
      if (p !== null && q !== null) {
        const key = `${p} ${q}`;
        if (seen.has(key)) return;
        seen.add(key);
      }
      pairs.push([x, y, depth + 1]);
    };
    if (a.kind === "array" && b.kind === "array") look(a.elem, b.elem);
    else if (a.kind === "union" || b.kind === "union") {
      const into = armsOf(L, b);
      for (const x of armsOf(L, a)) {
        steps += into.length;
        if (steps > MOST_STEPS) break;
        if (!into.some((y) => typeEquals(x, y))) for (const y of into) look(x, y);
      }
    } else if (a.kind === "record" && b.kind === "record") {
      const [has, wants] = [a, b].map((t) => L.shapes.get(t.shapeId)?.fields ?? []);
      steps += has!.length + wants!.length;
      const types = new Map(has!.map((f) => [f.name, f.type]));
      for (const f of wants!) {
        const type = types.get(f.name);
        if (type !== undefined) look(type, f.type);
      }
    }
  }
  return null;
}

/** Is or holds `t`, at any depth, the slot of an overloaded function, in a
 * lowering where members of literals have such slots? (With those of
 * interfaces alone nothing asks: programs build that way today.) */
export function holdsLiteralsFunction(L: Lowerer, t: IrType): boolean {
  const own = L.typeCtx.soleLiterals?.own;
  return own?.ofLiterals === true && holdsSlot(L, own, t);
}

/** Does one of the union's `arms` differ from `target`, another of them, by
 * such a function? To the checker both are one type, so it proves nothing of
 * which one a value is that it calls a `target`. */
export function armsHoldOthers(L: Lowerer, arms: readonly IrType[], target: IrType): boolean {
  return holdsLiteralsFunction(L, target) && arms.some((arm) => notItsFunction(L, arm, target) !== null);
}

/** Does `to` hold the slot of an overloaded member, no deeper than `deep`, as
 * far as `most` steps tell? */
function holdsSlot(L: Lowerer, own: SoleMembers, to: IrType, deep = Infinity, most = Infinity): boolean {
  const types: [IrType, number][] = [[to, 0]];
  const seen = new Set<string>();
  let steps = 0;
  for (const [t, depth] of types) {
    if (t.kind === "func" && t.sole !== undefined && own.isBody(t.sole)) return true;
    if (depth === deep) continue;
    const parts = t.kind === "array" ? [t.elem] : t.kind === "union" ? armsOf(L, t) : t.kind === "record" ? (L.shapes.get(t.shapeId)?.fields ?? []).map((f) => f.type) : [];
    steps += 1 + parts.length;
    if (steps > most) return false;
    for (const p of parts) {
      const id = idOf(p);
      if (!isOpen(p) || (id !== null && seen.has(id))) continue;
      if (id !== null) seen.add(id);
      types.push([p, depth + 1]);
    }
  }
  return false;
}

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

/** Is `t` a function, or a type that this file looks into? */
const isOpen = (t: IrType): boolean => t.kind === "func" || t.kind === "array" || t.kind === "union" || t.kind === "record";

/** What names a record, a union, or a list of them; null for another type. */
function idOf(t: IrType): string | null {
  if (t.kind === "record") return `r${t.shapeId}`;
  if (t.kind === "union") return `u${t.unionId}`;
  const elem = t.kind === "array" ? idOf(t.elem) : null;
  return elem === null ? null : `[${elem}`;
}

/** `is`: the overloaded function that the value is, where that is known. */
function otherFunction(is: ts.FunctionDeclaration | null, only: ts.FunctionDeclaration): string {
  const [name, slot] = [is, only].map((fn) => fn?.name?.text);
  const [of, slotOf] = is !== null && name === slot ? filesApart(is, only) : ["", ""];
  return `${is === null ? "a function not known to be it" : `the function '${name}'${of}`} in a slot that holds only the overloaded function '${slot}'${slotOf} (SEMANTICS.md S173)`;
}

/** The files of two functions of one name, from where their paths part. */
function filesApart(...fns: [ts.Node, ts.Node]): [string, string] {
  const [a, b] = fns.map((fn) => fn.getSourceFile().fileName.split("/")) as [string[], string[]];
  const apart = a.findIndex((part, i) => part !== b[i]);
  return [` of '${a.slice(apart).join("/")}'`, ` of '${b.slice(apart).join("/")}'`];
}
