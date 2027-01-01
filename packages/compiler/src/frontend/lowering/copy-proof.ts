/* TSINTER_COPY_PROOF=1: which copies of objects (SEMANTICS.md S125) are proven
 * unseen, on stderr, for whoever works on the lift that will ask for the proof.
 * It ONLY PRINTS: no refusal, no program and no byte of a module depends on it.
 * Off, nothing is noted and no line is made.
 *
 * Printed once, for the lowering whose module or refusals are the answer of the
 * build (driver/kept-defaults-build.ts), also with TSINTER_FIRST_BUILD_ONLY=1.
 * Lines, all beginning with "[copies]":
 *
 *   one for each place that copies (copy-list.ts): file:line:column (with the
 *   function, for a place in one of the lowering's helpers), kind, the two
 *   types, and "proven by A", "proven by C" (copy-facts.ts) or "not proven"
 *   with what each fact could not show;
 *   where something else than a copy was refused, how often: such a statement
 *   is not in the lowered program, so "proven by C" leaves it out of account,
 *   and each such line says "if the N refused uses are harmless";
 *   at how many places the lowering may have left a generic function out of an
 *   `any` slot (GH #870): C has not seen what such a function does either;
 *   totals by kind, and the number of places that lack a proof only because
 *   their original may be missing.
 *
 * A copy made inside a helper is proven with its callers: where every call of
 * the helper is given something nobody else holds, nobody holds its parts. */
import { MAY_BE_MISSING, newFactCx, nothingCopied, onlyCopyHeld, unseenByType } from "./copy-facts.js";
import type { CopyKind, CopyPlace } from "./copy-list.js";
import type { IrExpr, IrType, SrcLoc } from "../../ir/nodes.js";
import { deepFresh } from "./width-copy-fresh.js";
import { isCopyHelper } from "./width-copy-tables.js";
import type { WidthCx } from "./width-cx.js";

export const copyProofOn = (): boolean => process.env["TSINTER_COPY_PROOF"] === "1";

/** Why a copy is unseen, or what no fact could show. `whole`: nobody holds any
 * part of its original either, so what a helper copies inside is as unseen. */
export type Verdict = { readonly by: "A" | "C"; readonly whole: boolean } 
  /** `missing`: proven but for an original that may be missing. */
  | { readonly by: null; readonly why: string; readonly missing: boolean };

/** The verdict of every place. */
export function judgeCopies(cx: WidthCx): Map<CopyPlace, Verdict> {
  const notes = cx.copyNotes!;
  const fx = newFactCx(cx);
  const out = new Map<CopyPlace, Verdict>();
  const open = new Set<CopyPlace>();
  const verdict = (p: CopyPlace): Verdict => {
    const known = out.get(p);
    if (known !== undefined) return known;
    if (open.has(p)) return { by: null, why: "it is made inside itself", missing: false };
    open.add(p);
    const v = judge(p);
    open.delete(p);
    out.set(p, v);
    return v;
  };
  const judge = (p: CopyPlace): Verdict => {
    const arg = p.site?.arg ?? (p.node["args"] as IrExpr[] | undefined)?.[0];
    const a = p.callee !== undefined && isCopyHelper(p.callee) ? onlyCopyHeld(fx, p) : nothingCopied(fx, p);
    if (a === null) return { by: "A", whole: deepFresh(cx, arg) };
    const c = unseenByType(fx, p);
    if (c === null) return { by: "C", whole: false };
    let missing = a === MAY_BE_MISSING || c === MAY_BE_MISSING;
    if (p.kind === "union retag") {
      const inside = notes.within.get(p.callee!) ?? [];
      if (inside.length > 0 && inside.every((q) => verdict(q).by === "C")) return { by: "C", whole: false };
      missing ||= inside.length > 0 && inside.every((q) => { const v = verdict(q); return v.by === "C" || (v.by === null && v.missing); });
    }
    // The helper's own keys were asked of its caller, for the pairs inside.
    if (p.kind === "inside a copy" && isCopyHelper(p.where)) {
      const callers = notes.callers.get(p.where) ?? [];
      if (callers.length > 0 && callers.every((q) => { const v = verdict(q); return v.by === "A" && v.whole; })) return { by: "A", whole: true };
      // The same for its parts being there.
      if (c === MAY_BE_MISSING && callers.length > 0 && callers.every((q) => { const v = verdict(q); return v.by === "C" || (v.by === "A" && v.whole); })) return { by: "C", whole: false };
    }
    return { by: null, why: `A: ${a}; C: ${c}`, missing };
  };
  for (const p of notes.places) verdict(p);
  return out;
}

/** The lines on the copies of the program `cx` collected, which had `refused`
 * refusals before its copies were judged. */
export function proveCopies(cx: WidthCx, refused: number): string[] {
  const { L } = cx;
  const type = (t: IrType | undefined): string => (t === undefined ? "?" : L.fmt(t));
  const placed = (p: CopyPlace): string => {
    const loc = p.node["loc"] as SrcLoc | undefined;
    const at = loc === undefined ? undefined : L.program.getSourceFile(loc.file)?.getLineAndCharacterOfPosition(loc.start);
    const where = p.where.startsWith("%") ? ` in ${p.where}` : "";
    return loc === undefined ? where.trim() || p.where : `${loc.file}${at === undefined ? `@${loc.start}` : `:${at.line + 1}:${at.character + 1}`}${where}`;
  };
  const lines: string[] = [];
  const totals = new Map<CopyKind, { A: number; C: number; not: number }>();
  let missing = 0;
  for (const [p, v] of judgeCopies(cx)) {
    let t = totals.get(p.kind);
    if (t === undefined) totals.set(p.kind, (t = { A: 0, C: 0, not: 0 }));
    t[v.by ?? "not"]++;
    if (v.by === null && v.missing) missing++;
    lines.push(`[copies] ${placed(p)} | ${p.kind}${p.callee === undefined ? ` (${p.node["kind"] as string})` : ` (${p.callee})`} | ${type(p.from)} -> ${type(p.to)} | ${v.by === null ? `not proven: ${v.why}` : `proven by ${v.by}${v.by === "C" && refused > 0 ? `, if the ${refused} refused uses are harmless` : ""}`}`);
  }
  const places = lines.length;
  const all = [...totals.values()];
  const sum = (k: "A" | "C" | "not"): number => all.reduce((n, t) => n + t[k], 0);
  for (const [kind, t] of [...totals].sort(([a], [b]) => (a < b ? -1 : 1))) lines.push(`[copies] total ${kind}: ${t.A + t.C + t.not}, by A ${t.A}, by C ${t.C}, not proven ${t.not}`);
  lines.push(`[copies] total: ${places}, by A ${sum("A")}, by C ${sum("C")}, not proven ${sum("not")} (${missing} of them only for an original that may be missing)`);
  if (refused > 0) lines.push(`[copies] ${refused} refusals of other uses: what they refuse is not lowered, and no proof by C has seen it`);
  // (Each place where a lowering with such functions would differ from this one.)
  const left = Math.max(L.generics.values ? 0 : L.generics.sites.size, L.generics.leftOut.size);
  if (left > 0) lines.push(`[copies] generic functions left out of 'any' slots, not seen (GH #870): at ${left} places or fewer; no proof by C counts what they do`);
  return lines;
}
