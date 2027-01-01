/* TSINTER_CARRY_SCAN=1: which types could keep the keys they do not name (GH
 * #1428), on stderr. It ONLY PRINTS: no refusal and no byte of a module depends
 * on it. Off, nothing is noted and nothing here runs. Printed once, for the
 * lowering that is the answer of the build, a library's too
 * (driver/kept-defaults-build.ts).
 *
 * Two sets of types that can hold loaded data and whose other keys can be met:
 *
 *   without fields   what PR #1433 cures; found and judged as it does
 *   with fields too  an estimate for the steps after it: a declared field stays
 *                    in its slot, so only what it does not name is at stake
 *
 * and for each these verdicts:
 *
 *   the judge's     one reason takes the whole set out
 *   by type         a type falls by what its own values can meet, and with it
 *                   every type copied into it; what stays is judged again until
 *                   nothing more falls
 *   by the border   what was seen counts as by type; an operation that is not
 *                   followed takes out exactly the types of which a value or a
 *                   part becomes dynamic anywhere; asked once. And the same where
 *                   a cast out of a dynamic value counts too, other than one
 *                   straight from JSON.parse: that value is still there, and
 *                   shares what the undeclared keys hold
 *
 * Lines begin with "[carry]"; they have types, places and reasons, no source. */
import type { IrExpr, IrFunction, IrRecordShape, IrType, SrcLoc } from "../../ir/nodes.js";
import { canCarry, helperCopy, helperFamily, lossIn, mayCarry, type CarryCopy, type CarryNotes, type CopyAt } from "./carried-copies.js";
import { RECORD_COPIES, RECORD_READERS } from "./carried-helpers.js";
import { asUnknown } from "./carried-question.js";
import { shapesIn } from "./carried-shapes.js";
import { newJudge, type Reason } from "./carried-verdict.js";
import type { Lowerer } from "./lowerer.js";
import { isComposite, tkey } from "./width-copy-tables.js";

const FILLS = new Set(["dynCheck", "jsExit"]);
const SHOWS = new Set(["dynFrom", "jsMarshal", "jsonStringify"]);
const READER = new RegExp(`^%(${[...RECORD_READERS, ...Object.keys(RECORD_COPIES).filter((f) => RECORD_COPIES[f] === "carries")].join("|").replaceAll(".", "\\.")})\\.\\d+$`);

function eachNode(n: unknown, visit: (e: Record<string, unknown>) => void): void {
  if (n === null || typeof n !== "object") return;
  if (Array.isArray(n)) {
    for (const x of n) eachNode(x, visit);
    return;
  }
  const r = n as Record<string, unknown>;
  for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") eachNode(r[key], visit);
  if (typeof r["kind"] === "string") visit(r);
}

interface Found { set: Set<string>; copies: CopyAt[]; enters: Map<string, SrcLoc>; losses: Map<string, Reason[]>; all: Reason[] }

/** The types, the copies of their values, and the reasons that are no matter of
 * writes: `losses` of one type, `all` of the whole set. */
function find(L: Lowerer, N: CarryNotes, functions: readonly IrFunction[], named: boolean): Found {
  const { shapes } = L;
  const can = named ? mayCarry : canCarry;
  const armsOf = (id: string): readonly IrType[] => L.unions.get(id)?.arms ?? [];
  const shapeIds = (t: IrType): string[] => (t.kind === "record" ? [t.shapeId] : t.kind === "union" ? armsOf(t.unionId).flatMap(shapeIds) : []);
  const able = (ids: string[]): string[] => ids.filter((id) => can(shapes.get(id)));
  const filled = new Set<string>();
  const shown = new Set<string>();
  const copied = new Set(N.rests);
  const enters = new Map<string, SrcLoc>();
  const copies: CopyAt[] = [];
  const lists: IrFunction[] = [];
  const found = new Set<string>();
  const sourcesOf = (lit: CarryCopy): string[] => able(lit.sources.flatMap((s) => shapeIds(s.recv.type)));
  for (const fn of functions) {
    const p = fn.params[0]?.type;
    if (p?.kind === "record" && READER.test(fn.name)) {
      shown.add(p.shapeId);
      if (/^%obj\.(values|entries)\./.test(fn.name) && can(shapes.get(p.shapeId)) && !holdsAny(fn, (id) => shapes.get(id))) lists.push(fn);
    }
    if (/^%([a-z]+\.)*(width|capture|merge|declmerge|assign)\.\d+$/.test(fn.name)) for (const q of fn.params) shapeIds(q.type).forEach((id) => copied.add(id));
    const copy = helperCopy(fn, shapes, can);
    if (copy !== null) copies.push(copy);
    eachNode(fn.body, (e) => {
      const kind = e["kind"] as string;
      const loc = (e["loc"] as SrcLoc | undefined) ?? fn.loc;
      const fills = (t: IrType): void => {
        const out = new Set<string>();
        shapesIn(t, shapes, armsOf, out, shown);
        for (const id of out) {
          filled.add(id);
          if (!enters.has(id)) enters.set(id, loc);
        }
      };
      const shows = (t: IrType): void => shapesIn(t, shapes, armsOf, shown, filled);
      if (FILLS.has(kind)) {
        fills(e["type"] as IrType);
        const v = e["value"] as IrExpr | undefined;
        if (v?.kind === "seqExpr" && v.result.kind === "libCall" && v.result.fn === "dyn.assignAll") {
          const from: string[] = [];
          eachNode(v.stmts, (x) => { if (x["kind"] === "dynFrom") from.push(...able(shapeIds((x["value"] as IrExpr).type))); });
          copies.push({ from, to: e["type"] as IrType, loc, merged: true });
        }
      } else if (SHOWS.has(kind)) shows((e["value"] as IrExpr).type);
      else if (kind === "jsUnview" && e["takesNew"] !== undefined) fills(e["type"] as IrType);
      else if (kind === "genResume" && e["dropRead"] !== undefined) fills((e["dropRead"] as { valueT: IrType }).valueT);
      else if (kind === "libCall" && e["fn"] === "emitter.emit") for (const a of (e["args"] as IrExpr[]).slice(2)) shows(a.type);
      else if (kind === "recordGet" && e["spreadCopy"] === true) copied.add(e["shapeId"] as string);
      else if (e["carry"] !== undefined) {
        const lit = N.copies[e["carry"] as number]!;
        found.add(lit.at);
        copies.push({ from: sourcesOf(lit), to: e["type"] as IrType, loc, lit, node: e });
      }
      const at = N.sites.get(e)?.type;
      if (at?.kind === "record") shown.add(at.shapeId);
    });
  }
  const gone = new Set<string>();
  for (const lit of N.copies) {
    if (found.has(lit.at) || gone.has(lit.at)) continue;
    gone.add(lit.at);
    copies.push({ from: sourcesOf(lit), to: lit.to, loc: lit.loc, gone: true });
  }
  // A copy of a filled value is filled too, and shows its source's keys where
  // its own are read or its type names some.
  const names = (id: string): string[] => shapes.get(id)?.fields.map((f) => f.name) ?? [];
  for (let size = -1; size !== filled.size + shown.size;) {
    size = filled.size + shown.size;
    for (const c of copies) {
      if (c.from.some((id) => filled.has(id))) {
        const out = new Set<string>();
        shapesIn(c.to, shapes, armsOf, out, shown);
        for (const id of out) {
          filled.add(id);
          if (!enters.has(id)) enters.set(id, c.loc);
        }
      }
      if (c.to.kind !== "record" || !can(shapes.get(c.to.shapeId)) || shown.has(c.to.shapeId)) c.from.forEach((id) => shown.add(id));
      else for (const id of c.from) if (names(c.to.shapeId).some((n) => !names(id).includes(n))) shown.add(id);
    }
  }
  const set = new Set([...filled].filter((id) => shown.has(id) && can(shapes.get(id))));
  const mine = copies.filter((c) => c.from.some((id) => set.has(id)));
  const losses = new Map<string, Reason[]>();
  const lose = (id: string, what: string, loc: SrcLoc): void => void (set.has(id) && losses.set(id, [...(losses.get(id) ?? []), { what, how: "seen", loc }]));
  for (const fn of lists) lose((fn.params[0]!.type as { shapeId: string }).shapeId, "a list of its values without a type that holds any", fn.loc);
  for (const c of mine) {
    const loss = named ? lossNamed(c, (id) => shapes.get(id)) : lossIn({ shapes, unions: L.unions, notes: N }, c, (id) => shown.has(id) || copied.has(id));
    if (loss !== null) c.from.forEach((id) => lose(id, `a copy ${loss}`, c.loc));
  }
  return { set, copies: mine, enters, losses, all: named ? [] : N.lost.map((l) => ({ what: l.why, how: "seen", loc: l.loc })) };
}

/** What stays a loss after the steps that follow #1433 (design-extra-keys-2,
 * section 1): the helpers that read fields only, a literal taken apart, a type
 * that cannot carry. */
function lossNamed(c: CopyAt, shape: (id: string) => IrRecordShape | undefined): string | null {
  if (c.gone === true) return "by a step that took the literal apart";
  if (c.fn !== undefined && RECORD_COPIES[helperFamily(c.fn.name)!] === "loses") return "by a helper that reads fields only";
  const to = c.to.kind === "record" ? shape(c.to.shapeId) : undefined;
  return to === undefined || to.indexValue !== undefined || mayCarry(to) ? null : "into a type that cannot carry (accessors, a prototype's methods, a tuple)";
}

/** Can the list `fn` (Object.values or entries) answers hold any value? */
function holdsAny(fn: IrFunction, shape: (id: string) => IrRecordShape | undefined): boolean {
  if (fn.returnType.kind !== "array") return false;
  const { elem } = fn.returnType;
  const held = fn.name.startsWith("%obj.values") ? elem : elem.kind === "record" ? shape(elem.shapeId)?.fields.find((f) => f.name === "1")?.type : undefined;
  return held?.kind === "dyn" || held?.kind === "jsval";
}

/** The first place where a value of each type, or a part of one, becomes dynamic,
 * and the first where one is cast out of a dynamic value. */
function dynamicPlaces(L: Lowerer, functions: readonly IrFunction[], set: ReadonlySet<string>): { into: Map<string, SrcLoc>; outOf: Map<string, SrcLoc> } {
  const armsOf = (id: string): readonly IrType[] => L.unions.get(id)?.arms ?? [];
  const into = new Map<string, SrcLoc>();
  const outOf = new Map<string, SrcLoc>();
  /** The parts of each type that are objects of their own, by key. */
  const users = new Map<string, string[]>();
  const walk = (t: IrType, visit: (x: IrType) => void, seen = new Set<string>()): void => {
    const k = tkey(t);
    if (seen.has(k)) return;
    seen.add(k);
    visit(t);
    const s = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
    const of = s !== undefined ? [...s.fields.map((f) => f.type), ...(s.indexValue === undefined ? [] : [s.indexValue])] : t.kind === "union" ? armsOf(t.unionId)
      : t.kind === "object" ? [...(L.classes.get(t.className)?.fields.values() ?? [])]
        : (Object.values(t).flat() as unknown[]).filter((v): v is IrType => v !== null && typeof v === "object" && typeof (v as IrType).kind === "string");
    for (const x of of) walk(x, visit, seen);
  };
  for (const id of set) walk({ kind: "record", shapeId: id }, (x) => void (isComposite(x) && x.kind !== "union" && users.set(tkey(x), [...(users.get(tkey(x)) ?? []), id])));
  const note = (to: Map<string, SrcLoc>, t: IrType, loc: SrcLoc): void => walk(t, (x) => {
    for (const id of users.get(tkey(x)) ?? []) if (!to.has(id)) to.set(id, loc);
  });
  for (const fn of functions) {
    eachNode(fn.body, (e) => {
      const kind = e["kind"] as string;
      const loc = (e["loc"] as SrcLoc | undefined) ?? fn.loc;
      if (kind === "dynFrom" || kind === "jsMarshal" || kind === "jsView") note(into, (e["value"] as IrExpr).type, loc);
      else if (kind === "call" && /^(jsin\.rec|view)$/.test(helperFamily(e["callee"] as string) ?? "")) for (const a of e["args"] as IrExpr[]) note(into, a.type, loc);
      else if (FILLS.has(kind) || kind === "jsUnview") {
        const v = e["value"] as IrExpr;
        if (v.kind !== "libCall" || v.fn !== "json.parse") note(outOf, e["type"] as IrType, loc);
      }
    });
  }
  return { into, outOf };
}

/** Fills `N.lines` and takes the notes off the literals. */
export function carryScan(L: Lowerer, N: CarryNotes, functions: IrFunction[]): void {
  const where = (loc: SrcLoc | undefined): string => {
    const at = loc === undefined ? undefined : L.program.getSourceFile(loc.file)?.getLineAndCharacterOfPosition(loc.start);
    return loc === undefined ? "no place" : `${loc.file.replace(`${process.cwd()}/`, "")}:${at === undefined ? `@${loc.start}` : `${at.line + 1}:${at.character + 1}`}`;
  };
  const lines: string[] = [];
  const say = (depth: number, text: string): void => void lines.push(`[carry] ${"  ".repeat(depth)}${text}`);
  const name = (id: string): string => L.fmt({ kind: "record", shapeId: id });
  /** Every reason once, with all its places. */
  const list = (depth: number, rs: readonly { what: string; how?: string; loc: SrcLoc | undefined }[]): void => {
    const by = new Map<string, Map<string, number>>();
    for (const r of rs) {
      const key = `${r.how === undefined ? "" : `[${r.how}] `}${r.what}`;
      const at = by.get(key) ?? new Map<string, number>();
      by.set(key, at.set(where(r.loc), (at.get(where(r.loc)) ?? 0) + 1));
    }
    for (const [key, at] of [...by].sort((a, b) => b[1].size - a[1].size)) say(depth, `${key} (${at.size} place${at.size === 1 ? "" : "s"}): ${[...at.keys()].join(", ")}`);
  };
  const border = (set: ReadonlySet<string>, copies: readonly CopyAt[], judge: ReturnType<typeof newJudge>, other: (id: string) => Reason[]): void => {
    const open = judge.unfollowed.some((u) => !u.unit);
    const { into, outOf } = dynamicPlaces(L, functions, set);
    for (const casts of [false, true]) {
      const out = new Map<string, string>();
      for (const id of set) {
        const seen = [...other(id), ...judge.of(id).filter((r) => r.how === "seen")];
        const at = into.get(id) ?? (casts ? outOf.get(id) : undefined);
        const why = [...new Set(seen.map((r) => `${r.what} at ${where(r.loc)}`)), ...(open && at !== undefined ? [`${into.has(id) ? "a value or a part becomes dynamic" : "cast out of a dynamic value"} at ${where(at)}`] : [])];
        if (why.length > 0) out.set(id, why.join("; "));
      }
      for (let size = -1; size !== out.size;) {
        size = out.size;
        for (const c of copies) {
          const lossy = shapeIdsOf(L, c.to).find((id) => out.has(id));
          if (lossy !== undefined) for (const id of c.from) if (set.has(id) && !out.has(id)) out.set(id, `copied into ${name(lossy)}, which falls out`);
        }
      }
      say(0, `by the border${casts ? ", casts out of dynamic values counted too" : ""} (${open ? "there are" : "no"} operations that are not followed): ${set.size - out.size} stay, ${out.size} fall out`);
      for (const id of set) say(1, out.has(id) ? `falls out: ${name(id)}: ${out.get(id)!}` : `stays: ${name(id)}`);
    }
  };
  for (const isNamed of [false, true]) {
    const { set, copies, enters, losses, all } = find(L, N, functions, isNamed);
    const title = isNamed ? "types with fields too (estimate for the steps after #1433)" : "types without fields (#1433)";
    say(0, `== ${title}: ${set.size} can hold loaded data, ${copies.length} copies`);
    if (set.size === 0) continue;
    const judgeOf = (of: ReadonlySet<string>): ReturnType<typeof newJudge> => {
      const w = asUnknown(L, functions, of, copies.filter((c) => c.from.some((id) => of.has(id))));
      return newJudge(w.L, w.functions, w.notes);
    };
    const first = judgeOf(set);
    const whole = [...all, ...[...losses.values()].flat(), ...first.whole()];
    say(0, `the judge as it is: ${whole.length === 0 ? `all ${set.size} stay` : `all ${set.size} fall out, by:`}`);
    list(1, whole);
    // By type, to a fixpoint.
    const out = new Map<string, { round: number; reasons: Reason[]; into?: string }>();
    let judge = first;
    for (let round = 1; ; round++) {
      const left = new Set([...set].filter((id) => !out.has(id)));
      if (left.size === 0) break;
      if (round > 1) judge = judgeOf(left);
      const before = out.size;
      for (const id of left) {
        const reasons = [...(round === 1 ? [...all, ...(losses.get(id) ?? [])] : []), ...judge.of(id)];
        if (reasons.length > 0) out.set(id, { round, reasons });
      }
      for (let size = -1; size !== out.size;) {
        size = out.size;
        for (const c of copies) {
          const into = shapeIdsOf(L, c.to).find((id) => out.has(id));
          if (into !== undefined) for (const id of c.from) if (left.has(id) && !out.has(id)) out.set(id, { round, reasons: [], into });
        }
      }
      if (out.size === before) break;
    }
    say(0, `by type: ${set.size - out.size} stay, ${out.size} fall out`);
    for (const id of set) {
      const o = out.get(id);
      say(1, `${o === undefined ? "stays" : "falls out"}: ${name(id)}, filled at ${where(enters.get(id))}${o === undefined || o.round === 1 ? "" : `, in round ${o.round}`}${o?.into === undefined ? "" : `, copied into ${name(o.into)}, which falls out`}`);
      if (o === undefined) continue;
      list(2, o.reasons);
      if (o.reasons.some((r) => r.how === "not followed")) for (const [last, { n, way }] of first.waysOut(id)) {
        const steps = way.map((w) => w.replace(/@(.+):(\d+)$/, (_, file: string, start: string) => `@${where({ file, start: Number(start), end: 0 })}`));
        say(2, `its values get to what is not followed by ${last} (${n} expressions); shortest: ${(steps.length > 8 ? [...steps.slice(0, 4), "...", ...steps.slice(-3)] : steps).join(" -> ")}`);
      }
    }
    border(set, copies, first, (id) => [...all, ...(losses.get(id) ?? [])]);
    say(0, `operations that are not followed: ${first.unfollowed.length}`);
    list(1, first.unfollowed);
  }
  for (const fn of functions) eachNode(fn.body, (e) => delete e["carry"]);
  N.lines = lines;
}

const shapeIdsOf = (L: Lowerer, t: IrType): string[] => (t.kind === "record" ? [t.shapeId] : t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []).flatMap((a) => shapeIdsOf(L, a)) : []);
