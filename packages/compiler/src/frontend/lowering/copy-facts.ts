/* The facts that prove a copy of an object unseen (SEMANTICS.md S125), each a
 * question of its own over one place of copy-list.ts. An answer of null is a
 * proof; a string says what could not be shown. In doubt a copy is not proven:
 * nothing here falls back to a guess, and no fact leans on a judge's answer.
 *
 *   FACT A (onlyCopyHeld): nobody holds the original. It is new or this copy is
 *   its only use, every part the copy makes anew is new as well, and the copy
 *   keeps every key; or nothing is copied at all: the parts stay the objects
 *   they were, and no one can hold the list that is spread where it is made.
 *
 *   FACT C (unseenByType): somebody may hold both, but nothing in the whole
 *   program writes, compares, lists the keys of or copies on a value of either
 *   type, or of the types of any part that is copied. Asked through the keys
 *   isWritten uses, so that an object written under another of its types
 *   counts: a subclass through its superclass, a tuple as a list. A type is
 *   judged once, whatever the number of copies.
 *
 * MISSING ORIGINALS. A copy helper makes a record of a missing element
 * (`const b: B = xs[9]`, #1157) unless copiesOfMissing (width-copies.ts) is on,
 * which it is for no program that only prints. So both facts ask as well that
 * the original, and each of its parts where parts are copied, is surely there
 * (copy-present.ts), and say so in words of their own (MAY_BE_MISSING). */
import type { IrExpr, IrStmt, IrType } from "../../ir/nodes.js";
import { shapeHasReservedFields } from "../../ir/nodes.js";
import { buildsObject, type CopyPlace, holds, operands, restSources } from "./copy-list.js";
import { originalIsThere } from "./copy-present.js";
import { isCopyHelper, isDynType, tkey } from "./width-copy-tables.js";
import { deepFresh, fresh, isWritten, printDiffer, soleCopyUse, sourceBinding, sourceIsSole } from "./width-copy-fresh.js";
import type { WidthCx } from "./width-cx.js";
import { partPairsOf } from "./width-reach.js";
import { refsOf, rootOf } from "./width-uses.js";

type Node = Record<string, unknown>;
interface Pair { readonly from: IrType; readonly to: IrType }

export const MAY_BE_MISSING = "the original may be a missing value, which the copy makes a record of";

/** What the facts share for one program. */
export interface FactCx {
  readonly cx: WidthCx;
  /** By typeKey: why values of the type may be seen, or null. */
  readonly seen: Map<string, string | null>;
  /** Every type under which a value of the type goes, by typeKey. */
  readonly names: Map<string, IrType[]>;
  readonly met: Map<string, string>;
  readonly copiedFrom: Set<string>;
  readonly copiedTo: Set<string>;
  /** By function: is what it answers surely there (copy-present.ts)? */
  readonly answers: Map<string, boolean>;
  readonly pairs: Map<string, Pair[]>;
  readonly plain: Map<string, string | null>;
  readonly rests: readonly (ReadonlySet<string> | null)[];
}

/** Adds to `into` the types of everything a `t` can hold, a function's
 * parameters and result included. */
function reachAll(cx: WidthCx, t: IrType, why: string, into: Map<string, string>): void {
  if (into.has(tkey(t))) return;
  into.set(tkey(t), why);
  const go = (x: IrType): void => reachAll(cx, x, why, into);
  if (t.kind === "record") {
    const s = cx.L.shapes.get(t.shapeId);
    s?.fields.forEach((f) => go(f.type));
    if (s?.indexValue) go(s.indexValue);
  } else if (t.kind === "object") {
    for (let c = cx.L.classes.get(t.className); c; c = c.base ?? undefined) for (const f of c.fields.values()) go(f);
  } else if (t.kind === "union") cx.L.unions.get(t.unionId)?.arms.forEach(go);
  else {
    for (const v of Object.values(t as unknown as Node).flat()) {
      if (v !== null && typeof v === "object" && typeof (v as Node)["kind"] === "string") go(v as IrType);
    }
  }
}

/** The types that name one object, from the retypings of the program, the
 * tuples that open as lists, and the classes of one family. */
function namesOf(cx: WidthCx): Map<string, IrType[]> {
  const groups = new Map<string, IrType[]>();
  const group = (t: IrType): IrType[] => {
    let g = groups.get(tkey(t));
    if (g === undefined) groups.set(tkey(t), (g = [t]));
    return g;
  };
  const join = (a: IrType, b: IrType): void => {
    const x = group(a);
    const y = group(b);
    if (x === y) return;
    for (const t of y) {
      x.push(t);
      groups.set(tkey(t), x);
    }
  };
  for (const [a, b] of cx.copyNotes!.same) join(a, b);
  for (const name of cx.L.classes.keys()) join({ kind: "object", className: rootOf(cx, name) }, { kind: "object", className: name });
  for (const shape of cx.L.shapes.shapes) {
    if (shape.opens !== undefined) join({ kind: "array", elem: shape.fields[0]!.type }, { kind: "record", shapeId: shape.id });
  }
  return groups;
}

export function newFactCx(cx: WidthCx): FactCx {
  const notes = cx.copyNotes!;
  const met = new Map<string, string>();
  for (const { t, why } of notes.met) reachAll(cx, t, why, met);
  for (const s of cx.dynSites) reachAll(cx, s.t, "it crosses between typed and dynamic", met);
  for (const p of notes.places) {
    if (p.kind === "width" || p.kind === "inside a copy" || p.kind === "union retag" || p.kind === "await") continue;
    for (const t of [p.from, p.to]) if (t !== undefined) reachAll(cx, t, `it is in a copy of the kind '${p.kind}'`, met);
    // A rest or a copy written out in fields: its sources are in its parts.
    if (p.kind === "built in place") {
      for (const e of operands(p.node).flatMap(operands)) if (holds(cx, e.type)) reachAll(cx, e.type, "it is taken apart where no literal stands", met);
    }
  }
  for (const { t } of cx.mergeArgs) reachAll(cx, t, "it is merged into another record", met);
  for (const { from } of cx.recordRests) reachAll(cx, from, "the program takes a rest of it", met);
  for (const { lit } of cx.classRests) for (const e of operands(lit as unknown as Node)) reachAll(cx, e.type, "the program takes a rest of it", met);
  const fx: FactCx = { cx, seen: new Map(), names: namesOf(cx), met, copiedFrom: new Set(), copiedTo: new Set(), answers: new Map(), pairs: new Map(), plain: new Map(), rests: restSources(cx) };
  for (const p of notes.places) {
    if (p.from !== undefined) for (const t of allNames(fx, p.from)) fx.copiedFrom.add(tkey(t));
    if (p.to !== undefined) for (const t of allNames(fx, p.to)) fx.copiedTo.add(tkey(t));
  }
  return fx;
}

/** `t`, a union's arms, and every other name of each. */
function allNames(fx: FactCx, t: IrType): IrType[] {
  const arms = t.kind === "union" ? [t, ...(fx.cx.L.unions.get(t.unionId)?.arms ?? [])] : [t];
  return arms.filter((a) => holds(fx.cx, a)).flatMap((a) => [a, ...(fx.names.get(tkey(a)) ?? [])]);
}

const KINDS: ReadonlySet<string> = new Set<(IrExpr | IrStmt)["kind"]>([
  "return", "varDecl", "assign", "for", "forOf", "while", "block", "if", "exprStmt", "varRef", "numLit", "boolLit", "strLit", "unitLit", "slotUndef",
  "recordLit", "arrayLit", "arrayNewLen", "recordGet", "fieldGet", "arrayGet", "recordSet", "arraySet", "arrIntrinsic", "bin", "unary", "incDec", "ternary",
  "unionWrap", "unionNarrow", "unionIsTag", "isUndef", "toBool", "upcast", "present", "seqExpr", "tupleLength", "arrHasUndef", "recordOrder", "recordOrderSet", "copyOrigin",
]);

/** Why copy helper `name` does more than move parts and copy them with helpers
 * like itself (a crossing, a method bound to the original), or null. */
function plainHelper(fx: FactCx, name: string): string | null {
  const known = fx.plain.get(name);
  if (known !== undefined) return known;
  fx.plain.set(name, null); // one that calls itself is judged by the rest
  let why: string | null = null;
  const scan = (n: unknown): void => {
    if (why !== null || n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(scan);
    const r = n as Node;
    const k = r["kind"];
    if (k === "call" && isCopyHelper(r["callee"] as string)) why = plainHelper(fx, r["callee"] as string);
    else if (k === "call" ? !/^%ord\.\d+$/.test(r["callee"] as string) : typeof k === "string" && !KINDS.has(k)) {
      why = `its helper does more than copy fields ('${k as string}${k === "call" ? ` ${r["callee"] as string}` : ""}')`;
    }
    for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") scan(r[key]);
  };
  const f = fx.cx.byName.get(name);
  if (f === undefined) why = "its helper is not known";
  else scan(f.body);
  fx.plain.set(name, why);
  return why;
}

const shapeOf = (cx: WidthCx, t: IrType) => (t.kind === "record" ? cx.L.shapes.get(t.shapeId) : undefined);

/** A getter, a setter or an iterator, which a copy could lose. */
const accessor = (cx: WidthCx, t: IrType): boolean => {
  const s = shapeOf(cx, t);
  return s !== undefined && shapeHasReservedFields(s);
};

/** Does the copy hold every key and the class of its original, and no key that
 * the original lacks other than one that may be `undefined`? */
function keepsKeys(cx: WidthCx, { from, to }: Pair): boolean {
  if (to.kind === "array" || (from.kind === "union" && to.kind === "union")) return true;
  if (printDiffer(cx, from, to)) return false;
  const had = new Set(shapeOf(cx, from)?.fields.map((f) => f.name));
  return (shapeOf(cx, to)?.fields ?? []).every((f) => had.has(f.name) || f.optional === true);
}

const pairKey = (p: CopyPlace): string => p.callee!;

/** The pairs of types a copy helper copies between, its own first. */
function pairsIn(fx: FactCx, p: CopyPlace): Pair[] {
  let pairs = fx.pairs.get(pairKey(p));
  if (pairs === undefined) {
    const parts = new Map<string, Pair>();
    partPairsOf(fx.cx, p.callee!, parts);
    fx.pairs.set(pairKey(p), (pairs = [{ from: p.from!, to: p.to! }, ...parts.values()]));
  }
  return pairs;
}

/** A literal's own function has no name for the literal; one that came by a
 * binding or a call can hold the original and write it. */
const boundToOriginal = (cx: WidthCx, arg: IrExpr | undefined, t: IrType): boolean => arg?.kind !== "recordLit" && refsOf(cx, t).fns.length > 0;

/** Could the original of `p`, or a part that is copied with it, be missing? */
function maybeMissing(fx: FactCx, p: CopyPlace, pairs: readonly Pair[]): boolean {
  const arg = p.site?.arg ?? (p.node["args"] as IrExpr[] | undefined)?.[0];
  return !originalIsThere(fx.cx, fx.answers, arg, p.where, pairs.length > 1);
}

/** Fact A, for a call of a copy helper the collection knows. */
export function onlyCopyHeld(fx: FactCx, p: CopyPlace): string | null {
  const { cx } = fx;
  const s = p.site;
  if (s === undefined || p.from === undefined || p.to === undefined) return "not a copy the fact is about";
  const plain = plainHelper(fx, s.callee);
  if (plain !== null) return plain;
  const pairs = pairsIn(fx, p);
  if (pairs.some((q) => accessor(cx, q.from) || accessor(cx, q.to))) return "a getter, a setter or an iterator is on one side";
  if (s.spread === true && pairs.length === 1) return null;
  if (copiedBefore(cx, p)) return "the original may be a copy itself";
  if (!pairs.every((q) => keepsKeys(cx, q))) return "the copy loses keys or its class";
  if (!deepFresh(cx, s.arg)) {
    if (pairs.length > 1) return "a part is copied that something else may hold";
    if (!fresh(cx, s.arg) && !(sourceIsSole(cx, s) && soleCopyUse(cx, s))) return "something else may hold the original";
    if (boundToOriginal(cx, s.arg, p.from)) return "a function in it may hold the original";
  }
  return maybeMissing(fx, p, pairs) ? MAY_BE_MISSING : null;
}

/** Fact A, for a place that hands its value on as it is. */
export function nothingCopied(fx: FactCx, p: CopyPlace): string | null {
  const { cx } = fx;
  const value = (p.node["value"] as IrExpr | undefined)?.type;
  if (p.kind === "await") {
    if (p.node["kind"] === "awaitExpr" && value?.kind === "promise" && !isDynType(p.to) && tkey(Object.values(value).find((v): v is IrType => typeof v === "object" && v !== null)!) === tkey(p.to!)) return null;
    return "the awaited value may be converted";
  }
  if (p.kind === "union retag" && p.callee !== undefined) {
    return !buildsObject(cx, p.callee) && !cx.copyNotes!.within.has(p.callee) ? null : "an arm of the union is converted";
  }
  return `a copy of the kind '${p.kind}' is followed by no fact yet`;
}

/** May the program take a rest of a value of type `t`? By its field names: a
 * type of the checker is not mapped to one of the IR here, which could register
 * one. */
function restTaken(fx: FactCx, t: IrType): boolean {
  if (fx.rests.length === 0 || (t.kind !== "record" && t.kind !== "object")) return false;
  const fields = t.kind === "object" ? [...(fx.cx.L.classes.get(t.className)?.fields.keys() ?? [])] : (shapeOf(fx.cx, t)?.fields ?? []).filter((f) => f.internal !== true).map((f) => f.name);
  return fx.rests.some((names) => names === null || fields.every((f) => f.startsWith("%") || names.has(f)));
}

/** Is the original of `p` what another copy, or a function that makes one,
 * answered? Then the first original may still be held (#313), whoever holds
 * this one. */
function copiedBefore(cx: WidthCx, p: CopyPlace): boolean {
  const arg = p.site?.arg;
  const held = arg === undefined || p.site === undefined ? undefined : sourceBinding(cx, p.site)?.assigns[0];
  const copies = (n: unknown): boolean => {
    if (n === null || typeof n !== "object") return false;
    if (Array.isArray(n)) return n.some(copies);
    const r = n as Node;
    if (r["kind"] === "callValue" || r["kind"] === "virtualCall") return true; // which function is not asked
    if (r["kind"] === "call" && (isCopyHelper(r["callee"] as string) || cx.copyNotes!.within.has(r["callee"] as string))) return true;
    return Object.keys(r).some((k) => k !== "type" && k !== "loc" && copies(r[k]));
  };
  return copies(arg) || copies(held);
}

/** Why a value of type `t` may be seen to be another object, or null. */
function seenAs(fx: FactCx, t: IrType): string | null {
  const known = fx.seen.get(tkey(t));
  if (known !== undefined) return known;
  const { cx } = fx;
  let why: string | null = null;
  for (const n of allNames(fx, t)) {
    const k = tkey(n);
    why = isWritten(cx, n, undefined, null) ? "the program writes to values of the type"
      : cx.identity.has(k) ? "the program compares values of the type"
      : cx.reach.has(k) || cx.foldedKeys.has(k) || cx.foldedClass.has(k) ? "the program lists the keys of, prints or lets go of values of the type"
      : restTaken(fx, n) ? "the program may take a rest of values of the type"
      : accessor(cx, n) ? "a getter, a setter or an iterator is on one side"
      : fx.met.get(k) ?? null;
    if (why !== null) {
      why = `${why} '${cx.L.fmt(n)}'`;
      break;
    }
  }
  fx.seen.set(tkey(t), why);
  return why;
}

/** Fact C, for a call of a copy helper. */
export function unseenByType(fx: FactCx, p: CopyPlace): string | null {
  const { cx } = fx;
  if (p.callee === undefined || !isCopyHelper(p.callee) || p.from === undefined || p.to === undefined) return "not a copy the fact is about";
  const plain = plainHelper(fx, p.callee);
  if (plain !== null) return plain;
  const pairs = pairsIn(fx, p);
  for (const { from, to } of pairs) {
    const why = seenAs(fx, from) ?? seenAs(fx, to);
    if (why !== null) return why;
    if (refsOf(cx, from).fns.length > 0) return "a function in it may hold the original";
    if (allNames(fx, to).some((t) => fx.copiedFrom.has(tkey(t)))) return "the copy may be copied on";
    if (allNames(fx, from).some((t) => fx.copiedTo.has(tkey(t)))) return "the original may be a copy itself";
  }
  return maybeMissing(fx, p, pairs) ? MAY_BE_MISSING : null;
}
