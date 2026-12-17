/* GH #683: when a thrown typed value's lifter (frontend
 * lowering/stmts/throw-value.ts) can run. A lifter makes the value's
 * dynamic form when a catch reads it dynamically, which only a module with
 * dynamic values can do. The backend reaches the lifters only then
 * (backend/wasm/assembler/reach/core.ts), and the width-copy pass counts
 * what a lifter exposes only then (frontend lowering/width-collect.ts):
 * both ask `readsDynamically` of the same nodes, so a program the pass
 * judges unable to see a thrown value never carries a lifter that shows it. */

/** A thrown value's lifter, or one of its opaque view's accessors. */
export const THROWN_LIFTER = /^%thrown\.(lift\.\d+|opaque\.\d+\.\w+)$/;

type Typed = { type?: { kind?: unknown } } | undefined;
const kindOf = (x: unknown): unknown => (x as Typed)?.type?.kind;

/** A primitive's kinds: boxing one as a dynamic value reads nothing. */
const PRIMITIVE = new Set(["f64", "bool", "string", "nullT", "undefinedT"]);

/** Could `rec` read a thrown typed value's dynamic form? A caught value
 * reaches dynamic code as a dynamic value (a catch's own conversion, a
 * promise's reason met by dynamic code), through `String()`, or as a
 * runtime library call's argument. A dynamic value that only boxes a
 * primitive (a thrown `undefined`, a number handed to `console.log`)
 * reads none. */
export function readsDynamically(rec: Record<string, unknown>): boolean {
  const t = kindOf(rec);
  if (t === "dyn" || t === "jsval") return !(rec["kind"] === "dynFrom" && PRIMITIVE.has(kindOf(rec["value"]) as string));
  if (rec["kind"] === "toString") return kindOf(rec["operand"]) === "caught";
  if (rec["kind"] === "libCall") return ((rec["args"] as unknown[] | undefined) ?? []).some((a) => kindOf(a) === "caught");
  return false;
}

/** Does any of `bodies` (the lifters' own aside) hold such a node? */
export function liftersLive(fns: readonly { name: string; body: unknown }[]): boolean {
  const scan = (n: unknown): boolean => {
    if (n === null || typeof n !== "object") return false;
    if (Array.isArray(n)) return n.some(scan);
    const r = n as Record<string, unknown>;
    if (readsDynamically(r)) return true;
    for (const [k, v] of Object.entries(r)) if (k !== "type" && k !== "loc" && scan(v)) return true;
    return false;
  };
  return fns.some((f) => !THROWN_LIFTER.test(f.name) && scan(f.body));
}
