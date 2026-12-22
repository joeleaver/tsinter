/* Drops the empty-slot tests (ir/empty-use.ts) no undefined can reach, so
 * that a program which never leaves a Map, a regex, a Buffer or a bigint
 * slot empty pays nothing for them (SEMANTICS.md S119 (a)).
 *
 * Over the whole lowered program, a type kind is EMPTIABLE when some
 * expression makes an undefined of it: a declaration without a value, an
 * array read, a write that can leave holes, `x!`. A test on a value of any other kind goes; so does one
 * on a variable every write of which is known to hold a value. */
import { EMPTY_CHECK, emptyUse } from "../../ir/empty-use.js";
import { slotKind } from "./exprs/empty-use.js";
import type { IrExpr, IrFunction, IrLocal, IrType } from "../../ir/nodes.js";

type Rec = Record<string, unknown>;

/** Expressions whose value is undefined only where their operand is. */
const CARRIES: ReadonlySet<string> = new Set(["awaitExpr", "upcast", "downcast"]);

/** Expressions that build a value, or prove one there: never undefined. */
const FRESH: ReadonlySet<string> = new Set([
  "mapNew", "setNew", "regexLit", "bytesNew", "classRef", "new", "newPromise", "libCall", "bytesIntrinsic", "strIntrinsic",
  "recordLit", "arrayLit", "closure", "caughtCheck", "caughtNarrow",
]);

/** Expressions that hand on a value made elsewhere: of a variable, a
 * function's return, a field written by its literal or constructor, or
 * their own operands. Every expression kind in neither list counts as one
 * that can make an undefined. */
const HANDS_ON: ReadonlySet<string> = new Set([
  "varRef", "call", "callValue", "virtualCall", "fieldGet", "recordGet", "ternary", "logical", "nullish", "orDefault", "seqExpr",
  "assignExpr", "chainRecv", "selfRef", "mapIntrinsic", "setIntrinsic", "promiseVoidWiden",
]);

export interface EmptySlotFacts {
  /** Module globals that hold undefined until their first write. */
  readonly emptyGlobals: Iterable<{ id: string; type: IrType }>;
  readonly unionArms: (unionId: string) => readonly IrType[];
  readonly shape: (shapeId: string) => { readonly fields: readonly { name: string; type: IrType }[]; readonly indexValue?: IrType | undefined } | undefined;
}

export function dropNeedlessEmptyTests(functions: IrFunction[], facts: EmptySlotFacts): void {
  const emptiable = new Set<string>();
  const marked: { node: Rec; fn: string }[] = [];
  const carriers: Rec[] = [];
  /** Each variable's written values; null where one is not known. */
  const writes = new Map<string, Rec[] | null>();

  const boxed = new Set<string>();
  const key = (fn: string, id: string): string => (id.startsWith("%g.") ? id : `${fn}\0${id}`);
  const spoil = (k: string): void => void writes.set(k, null);
  const slot = (t: IrType): string => slotKind(t, (id) => facts.shape(id)?.indexValue !== undefined);
  const typeKind = (r: Rec): string | undefined => (r["type"] === undefined ? undefined : slot(r["type"] as IrType));

  const collect = (n: unknown, fn: string, locals: ReadonlyMap<string, IrLocal>, seen: Set<unknown>): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      for (const item of n) collect(item, fn, locals, seen);
      return;
    }
    const r = n as Rec;
    const kind = r["kind"] as string | undefined;
    if (hasMark(r)) marked.push({ node: r, fn });
    if (kind === "varDecl" || kind === "assign" || kind === "assignExpr") {
      const k = key(fn, r["localId"] as string);
      const value = (kind === "varDecl" ? r["init"] : r["value"]) as Rec | null;
      const had = writes.get(k);
      if (value === null) {
        spoil(k);
        // (a constant a closure reads early throws the ReferenceError)
        const local = locals.get(r["localId"] as string);
        if (local !== undefined && local.tdz !== true) emptiable.add(slot(local.type));
      } else if (had !== null) writes.set(k, [...(had ?? []), value]);
    } else if (kind !== "varRef") {
      // Any other node naming a variable (a `for…of`, a `catch`) writes it.
      for (const v of Object.values(r)) {
        if (typeof v === "string" && (v.startsWith("%g.") || locals.has(v))) spoil(key(fn, v));
      }
    }
    if (kind === "arraySet") {
      // (a write past the end leaves holes, which a `for…of` hands on)
      const t = (r["arr"] as { type: IrType }).type;
      if (t.kind === "array") emptiable.add(slot(t.elem));
    }
    if (kind !== undefined && typeof r["type"] === "object") source(r, kind);
    for (const [name, v] of Object.entries(r)) if (name !== "type" && name !== "loc") collect(v, fn, locals, seen);
  };

  const source = (r: Rec, kind: string): void => {
    const made = typeKind(r);
    if (CARRIES.has(kind)) {
      carriers.push(r);
      return;
    }
    if (kind === "arrayNewLen" || (kind === "arrayLit" && r["holes"] === true)) {
      emptiable.add(slot((r["type"] as IrType & { kind: "array" }).elem));
      return;
    }
    if (kind === "recordLit") {
      const given = new Set((r["fields"] as { name: string }[]).map((f) => f.name));
      const shapeId = (r["type"] as { shapeId?: string }).shapeId;
      if (shapeId !== undefined) for (const f of facts.shape(shapeId)?.fields ?? []) if (!given.has(f.name)) emptiable.add(slot(f.type));
      return;
    }
    if (made === undefined || FRESH.has(kind) || HANDS_ON.has(kind)) return;
    // The checker has ruled out a union's own undefined where it narrows
    // (`x!` goes through a helper that makes one); a union without that arm
    // can hold an undefined the checker does not know of.
    if (kind === "unionNarrow" && facts.unionArms(r["unionId"] as string).some((a) => a.kind === "undefinedT")) return;
    emptiable.add(made);
  };

  for (const f of functions) {
    // (a helper that tests for an undefined makes none)
    if (f.name.startsWith(EMPTY_CHECK)) continue;
    for (const l of f.locals) if (l.boxed === true) boxed.add(key(f.name, l.id));
    for (const p of [...f.params, ...(f.captures ?? [])]) spoil(key(f.name, p.localId));
    collect(f.body, f.name, new Map(f.locals.map((l) => [l.id, l])), new Set());
  }
  if (marked.length === 0) return;
  for (const g of facts.emptyGlobals) {
    spoil(g.id);
    emptiable.add(slot(g.type));
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const a of carriers) {
      const inner = typeKind(a);
      if (inner === undefined || emptiable.has(inner) || !emptiable.has(typeKind(a["value"] as Rec) ?? "")) continue;
      emptiable.add(inner);
      grew = true;
    }
  }

  const spoiled = new Set<string>();
  const present = (e: Rec, fn: string): boolean => {
    const kind = e["kind"] as string;
    if (!emptiable.has(typeKind(e) ?? "") || FRESH.has(kind)) return true;
    if (kind !== "varRef") return false;
    const k = key(fn, e["localId"] as string);
    return Array.isArray(writes.get(k)) && !boxed.has(k) && !spoiled.has(k);
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const [k, values] of writes) {
      if (values === null || spoiled.has(k)) continue;
      const fn = k.includes("\0") ? k.slice(0, k.indexOf("\0")) : "";
      if (values.every((v) => present(v, fn))) continue;
      spoiled.add(k);
      changed = true;
    }
  }
  const called = new Set<unknown>();
  for (const { node, fn } of marked) {
    dropMarks(node, (e) => present(e, fn), (kind) => emptiable.has(kind));
    if (emptyUse(node).undefAnswer !== undefined) called.add(node["callee"]);
  }
  for (let i = functions.length - 1; i >= 0; i--) {
    const { name } = functions[i]!;
    if (name.startsWith(EMPTY_CHECK) && !called.has(name)) functions.splice(i, 1);
  }
}

function hasMark(r: Rec): boolean {
  const m = emptyUse(r);
  return m.undefThrow !== undefined || m.undefLate !== undefined || m.undefStop !== undefined || m.undefMix !== undefined || m.undefAnswer !== undefined;
}

function dropMarks(node: Rec, present: (e: Rec) => boolean, emptiable: (kind: string) => boolean): void {
  const m = emptyUse(node);
  if (m.undefAnswer !== undefined && !emptiable(m.undefAnswer)) {
    const kept = (node["kind"] === "ternary" ? node["else_"] : (node["args"] as unknown[])[0]) as Rec;
    for (const k of Object.keys(node)) delete node[k];
    Object.assign(node, kept);
    if (hasMark(node)) dropMarks(node, present, emptiable);
    return;
  }
  if ((m.undefThrow !== undefined || m.undefStop !== undefined) && present(node)) {
    delete m.undefThrow;
    delete m.undefStop;
  }
  if (m.undefLate !== undefined && present((node["receiver"] ?? node["arr"] ?? node["obj"] ?? node["callee"]) as Rec)) delete m.undefLate;
  if (m.undefMix !== undefined && (node["args"] as IrExpr[]).every((a) => present(a as unknown as Rec))) delete m.undefMix;
}
