/* A class value in a record slot (`const r: { x: number } = C`) is a record
 * built of the class's statics (lowererb/width-helpers.ts
 * classStaticsProjection): a COPY where JavaScript has the one class object
 * (SEMANTICS.md S125 (b)). Equality over unions answers false for a class
 * value beside a record, which is right until such a record is the class.
 * So a program that makes one, and compares a value that can hold it with a
 * value that can hold the class, is refused where it makes it. */
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import type { IrExpr, IrFunction, IrType, SrcLoc } from "../../ir/nodes.js";
import { isOrBelow } from "./lower-class-unions.js";
import type { Lowerer } from "./lowerer.js";
import { IDENTITY, tkey, UNION_SAME } from "./width-copy-tables.js";
import type { WidthCx } from "./width-cx.js";
import { pairsOf } from "./width-reach.js";

/** Calls `at` on every IR node of the functions' bodies. */
function eachNode(functions: readonly IrFunction[], at: (n: Record<string, unknown>) => void): void {
  const walk = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    const r = n as Record<string, unknown>;
    at(r);
    for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") walk(r[key]);
  };
  for (const f of functions) walk(f.body);
}

interface Compared {
  classes: string[];
  records: Set<string>;
}

/** The class values and the records a union comparison may meet; null when
 * the node compares no class value with a record. */
function comparedAt(L: Lowerer, n: Record<string, unknown>): Compared | null {
  const sides = n["kind"] === "unionEq" ? [n["left"], n["right"]]
    : n["kind"] === "call" && UNION_SAME.test(n["callee"] as string) ? (n["args"] as IrExpr[]) : [];
  const arms = (sides as IrExpr[]).flatMap(({ type: t }): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]));
  const classes = arms.flatMap((a) => (a.kind === "classval" ? [a.className] : []));
  const records = new Set(arms.filter((a) => a.kind === "record").map(tkey));
  return classes.length > 0 && records.size > 0 ? { classes, records } : null;
}

export function judgeStaticsCopies(cx: WidthCx): void {
  const { L } = cx;
  if (!L.staticsCopyNoted) return;
  const copies: { className: string; to: IrType; loc: SrcLoc }[] = [];
  const compared: Compared[] = [];
  eachNode(cx.functions, (n) => {
    const className = L.staticsCopies.get(n);
    if (className !== undefined) copies.push({ className, to: n["type"] as IrType, loc: n["loc"] as SrcLoc });
    const at = comparedAt(L, n);
    if (at !== null) compared.push(at);
  });
  if (copies.length === 0 || compared.length === 0) return;
  // The record may be copied on, into a slot of another shape.
  const onward = new Map<string, { from: IrType; to: IrType }>();
  for (const s of cx.sites) pairsOf(cx, s.callee, onward);
  for (const { className, to, loc } of copies) {
    const held = new Set([tkey(to)]);
    for (let size = 0; size !== held.size; ) {
      size = held.size;
      for (const p of onward.values()) if (held.has(tkey(p.from))) held.add(tkey(p.to));
    }
    const met = compared.some((c) => c.classes.some((k) => isOrBelow(L, className, k)) && [...c.records].some((r) => held.has(r)));
    if (!met) continue;
    L.pushDiag(
      unsupportedDiag(
        "SC1090",
        loc,
        `a '${L.fmt({ kind: "classval", className })}' value where '${L.fmt(to)}' is expected: the slot would hold a COPY where JavaScript shares the object, and ${IDENTITY} (SEMANTICS.md S125)`,
        "give the slot the class's own type (typeof C)",
      ),
    );
  }
}
