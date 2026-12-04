/* S125 amendment (M), part B (SEMANTICS.md S125): GH #118's fresh-result
 * rule reaches a call through a `const` binding of an arrow or function
 * expression. Such a binding holds one function for its whole life (the
 * language forbids reassigning it), so a call through it runs exactly that
 * function, as a direct call of a declaration does, and the function's
 * returns are judged the same way (width-copy-fresh.ts returnsFresh). A
 * `let` or `var` binding, a parameter, a field or anything else that could
 * hold another function by the time of the call is not followed. */
import type { IrExpr } from "../../ir/nodes.js";
import type { WidthCx } from "./width-cx.js";
import { bkey } from "./width-uses.js";

/** S119 (a)'s guard around a callee that may hold its slot's `undefined`
 * (lower-exprs.ts undefIterGuard): it answers its argument or throws. */
const UNDEF_GUARD = /^%undef\.iter\.\d+$/;

/** The function each `callValue` node of the program sits in, built once
 * per pass (a local binding is keyed by its function, width-uses.ts bkey). */
function homeOf(cx: WidthCx, e: IrExpr): string | undefined {
  let homes = cx.callValueHomes;
  if (homes === null) {
    const map = new Map<IrExpr, string>();
    const walk = (n: unknown, fn: string): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (const x of n) walk(x, fn);
        return;
      }
      const r = n as Record<string, unknown>;
      if (r["kind"] === "callValue") map.set(r as unknown as IrExpr, fn);
      for (const key of Object.keys(r)) {
        if (key === "type" || key === "loc") continue;
        walk(r[key], fn);
      }
    };
    for (const f of cx.functions) walk(f.body, f.name);
    homes = cx.callValueHomes = map;
  }
  return homes.get(e);
}

/** The program function a call through a value runs, when the callee is a
 * `const` binding (a module global or a local of the calling function)
 * whose one and only assignment is a closure: that closure's function.
 * Null otherwise. */
export function constClosureCallee(cx: WidthCx, e: IrExpr & { kind: "callValue" }): string | null {
  let callee = e.callee;
  if (callee.kind === "call" && UNDEF_GUARD.test(callee.callee) && callee.args.length === 1) callee = callee.args[0]!;
  if (callee.kind !== "varRef") return null;
  const id = callee.localId;
  let key: string;
  if (cx.globals.has(id)) {
    const g = cx.L.globalsList.find((x) => x.id === id);
    if (!g || g.mutable) return null;
    key = bkey(cx, "", id);
  } else {
    // A local of the function the call sits in. A binding captured from
    // an enclosing function has no assignment there and is not followed.
    const home = homeOf(cx, e);
    const local = home === undefined ? undefined : cx.byName.get(home)?.locals.find((l) => l.id === id);
    if (home === undefined || !local || local.mutable) return null;
    key = bkey(cx, home, id);
  }
  const b = cx.bindings.get(key);
  if (!b || b.assigns.length !== 1) return null;
  const init = b.assigns[0]!;
  return init.kind === "closure" ? init.fnName : null;
}
