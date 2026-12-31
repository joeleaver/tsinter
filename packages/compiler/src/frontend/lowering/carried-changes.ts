/* Can a copy of an object miss a later change of its keys (GH #1428;
 * carried-keys.ts has the pass this is a part of)?
 *
 * A slot of a wider type, a Record or a cast from `unknown` gets a copy where
 * Node hands on the object itself. Beside kept keys the two part when something
 * changes the keys of either: Object.assign, or delete and defineProperty in
 * dynamic code. (Other writes beside a copy S125 refuses.) One such change and
 * one such copy in a program say little, so this file asks whether they can
 * meet in ONE object.
 *
 * It follows objects by the type they are held under. A place is a record
 * shape, `CLASS` (any instance) or `DYNAMIC` (any dynamic value); a step leads
 * from one place to another where Node keeps the object: a width helper, a value
 * that enters dynamic code, one that a checked conversion takes out of it. All
 * else keeps the shape: variables, fields, lists, closures, generic functions,
 * generators and promises hold an object under the type it has. So the places
 * that can hold the SAME object as a place P are those reached from any place
 * P is reached from (`sameObject`), and a change matters only where it is made
 * at one of them and a step between two of them copies.
 *
 * Two values are nobody else's, and their copy is no such step: what JSON.parse
 * just made, and an object literal written at the copy (`won ?? {}`). */
import type { IrExpr, IrFunction, IrType, SrcLoc } from "../../ir/nodes.js";
import { canCarry, helperFamily, type CarryFacts, type CopyAt } from "./carried-copies.js";

const DYNAMIC = "(dynamic)";
const CLASS = "(class)";

/** The helpers that make a new record of a record or an instance; those over
 * lists, tuples and functions call these for what they hold. */
const WIDTH = new Set(["rec.width", "rec.capture", "obj.width", "cls.width"]);

/** Operations of dynamic code that add or take away a key and that S125's
 * judgement of copies does not count as writes (it refuses a program whose
 * other writes could reach a copied value: width-copy-tables.ts DYN_WRITER). */
const KEY_CHANGES = new Set(["om.delete", "om.deleteDyn", "om.defineProperty", "om.defineProperties"]);

/** A change of the keys of an object made earlier: where the object is held,
 * and the shape its new keys come from (`only`: it matters for those alone). */
interface Change { place: string; from?: string; only?: true; loc: SrcLoc }

const placeOf = (loc: SrcLoc): string => `${loc.file}:${loc.start}`;

/** An object literal written here, or a choice between such: held by nobody
 * else. (One with a noted spread is not: its call is another node.) */
function fresh(e: IrExpr): boolean {
  if (e.kind === "recordLit") return e.carry === undefined && e.fields.every((f) => !(f.value.kind === "recordGet" && f.value.spreadCopy === true));
  if (e.kind === "dynObjLit" || (e.kind === "jsOp" && e.op === "objLit")) return true;
  if (e.kind === "unionWrap" || e.kind === "dynFromJsval") return fresh(e.value);
  if (e.kind === "ternary") return fresh(e.then) && fresh(e.else_);
  return (e.kind === "nullish" || e.kind === "logical" || e.kind === "orDefault") && fresh(e.left) && fresh(e.right);
}

export class KeyChanges {
  private readonly changes: Change[] = [];
  private readonly widths: { name: string; from: string[]; to: string[] }[] = [];
  /** The width helpers called, and whether with a value something else holds. */
  private readonly calls = new Map<string, boolean>();
  /** Shapes that enter dynamic code (by a copy: true) and that leave it. */
  private readonly enter = new Map<string, boolean>();
  private readonly leave = new Set<string>();

  constructor(private readonly L: CarryFacts) {}

  /** Every place a value of type `t` can hold an object under. A function
   * takes its arguments the other way than it goes itself. */
  private each(t: IrType, visit: (place: string, forth: boolean) => void, forth = true, seen = new Set<string>()): void {
    const into = (x: IrType, way = forth): void => this.each(x, visit, way, seen);
    const first = (id: string): boolean => {
      const key = `${forth}:${id}`;
      return !seen.has(key) && seen.add(key) !== undefined;
    };
    if (t.kind === "record") {
      if (!first(t.shapeId)) return;
      visit(t.shapeId, forth);
      const s = this.L.shapes.get(t.shapeId);
      s?.fields.forEach((f) => into(f.type));
      if (s?.indexValue !== undefined) into(s.indexValue);
    } else if (t.kind === "union") {
      if (first(t.unionId)) this.L.unions.get(t.unionId)?.arms.forEach((a) => into(a));
    } else if (t.kind === "func") {
      t.params.forEach((p) => into(p, !forth));
      into(t.ret);
    } else if (t.kind === "object" || t.kind === "classval") {
      if (!first(`class ${t.className}`)) return;
      visit(CLASS, forth);
      // An instance can be one of a subclass.
      for (const c of this.L.classes.values()) {
        for (let b: typeof c | null = c; b !== null; b = b.base) if (b.def.name === t.className) c.def.fields.forEach((f) => into(f.type));
      }
    } else if (t.kind === "dyn" || t.kind === "jsval") {
      visit(DYNAMIC, forth);
    } else {
      // An array, a map, a promise: the types it is made of.
      for (const v of Object.values(t)) if (v !== null && typeof v === "object" && typeof (v as { kind?: unknown }).kind === "string") into(v as IrType);
    }
  }

  private enters(t: IrType, copies: boolean): void {
    this.each(t, (p, forth) => {
      if (forth) this.enter.set(p, copies || this.enter.get(p) === true);
      else this.leave.add(p);
    });
  }

  private leaves(t: IrType): void {
    this.each(t, (p, forth) => (forth ? this.leave.add(p) : this.enter.set(p, this.enter.get(p) === true)));
  }

  /** The places of a value of type `t` itself, not of what it holds. */
  private own(t: IrType): string[] {
    if (t.kind === "union") return (this.L.unions.get(t.unionId)?.arms ?? []).flatMap((a) => this.own(a));
    return t.kind === "record" ? [t.shapeId] : t.kind === "object" ? [CLASS] : [];
  }

  noteFunction(fn: IrFunction): void {
    const fam = helperFamily(fn.name) ?? "";
    if (WIDTH.has(fam)) this.widths.push({ name: fn.name, from: fn.params.flatMap((p) => this.own(p.type)), to: this.own(fn.returnType) });
    if (fam === "view" || fam === "jsin.rec") fn.params.forEach((p) => this.enters(p.type, false));
  }

  noteNode(e: IrExpr): void {
    switch (e.kind) {
      case "call": {
        const fam = helperFamily(e.callee) ?? "";
        if (WIDTH.has(fam)) this.calls.set(e.callee, this.calls.get(e.callee) === true || !e.args.every(fresh));
        if (fam !== "obj.assign") return;
        // Onto a literal written there it makes a new object, and onto the
        // answer of another it changes what that one did.
        const [onto, from] = e.args as [IrExpr, IrExpr];
        if (onto.kind === "recordLit" || (onto.kind === "call" && helperFamily(onto.callee) === "obj.assign")) return;
        for (const place of this.own(onto.type)) this.changes.push({ place, ...(from.type.kind === "record" ? { from: from.type.shapeId } : {}), loc: e.loc });
        return;
      }
      case "libCall":
        if (KEY_CHANGES.has(e.fn)) this.changes.push({ place: DYNAMIC, loc: e.loc });
        // S125 judges this write, but not one of a source that names no key.
        if (e.fn === "dyn.assign" && e.args[1]?.kind === "dynFrom" && !fresh(e.args[0]!)) {
          for (const from of this.own(e.args[1].value.type)) this.changes.push({ place: DYNAMIC, from, only: true, loc: e.loc });
        }
        // (a listener can be given another type than the event's arguments)
        if (e.fn.startsWith("emitter.")) e.args.forEach((a) => this.enters(a.type, false));
        return;
      case "dynFrom":
        return this.enters(e.value.type, true);
      case "jsMarshal":
      case "jsView":
        return this.enters(e.value.type, false);
      case "jsBridgePromise":
        this.enters(e.value.type, false);
        return this.leaves(e.type);
      case "genResume":
        if (e.dropRead !== undefined) this.leaves(e.dropRead.valueT);
        return;
      case "dynCheck":
      case "jsExit":
      case "jsUnview":
        if (!(e.value.kind === "libCall" && e.value.fn === "json.parse")) this.leaves(e.type);
        return;
      default:
        // A thrown value is dynamic to the code that catches it.
        if ((e as { kind: string }).kind === "throw") this.enters((e as unknown as { value: IrExpr }).value.type, false);
    }
  }

  /** Why a copy can miss a change, with its place, or null. `set`: the shapes
   * that keep keys; `copies`: the copies of their values. */
  reason(set: ReadonlySet<string>, copies: readonly CopyAt[]): string | null {
    if (this.changes.length === 0 || set.size === 0) return null;
    const { shapes } = this.L;
    const steps: { from: string; to: string; copies: boolean }[] = [];
    for (const w of this.widths) {
      if (this.calls.get(w.name) !== false) for (const from of w.from) for (const to of w.to) steps.push({ from, to, copies: true });
    }
    // A shape of the set shares its dynamic object, both ways.
    for (const [p, copied] of this.enter) if (p !== DYNAMIC) steps.push({ from: p, to: DYNAMIC, copies: copied && !set.has(p) });
    for (const p of this.leave) if (p !== DYNAMIC) steps.push({ from: DYNAMIC, to: p, copies: p !== CLASS && !canCarry(shapes.get(p)) });
    // What the kept keys hold: a copy converts it into the types its own type
    // names, and dynamic code that has the object has it too.
    const held = copies.map((c, i) => {
      const place = `(held by copy ${i})`;
      const own = new Set(this.own(c.to));
      this.each(c.to, (p, forth) => {
        if (forth && !own.has(p)) steps.push({ from: place, to: p, copies: p !== DYNAMIC && p !== CLASS && !canCarry(shapes.get(p)) });
      });
      if (c.from.some((id) => this.enter.has(id))) steps.push({ from: place, to: DYNAMIC, copies: false });
      return place;
    });
    const closure = (start: Iterable<string>, a: "from" | "to", b: "from" | "to"): Set<string> => {
      const out = new Set(start);
      for (let size = -1; size !== out.size;) {
        size = out.size;
        for (const s of steps) if (out.has(s[a])) out.add(s[b]);
      }
      return out;
    };
    const sameObject = (p: string): Set<string> => closure(closure([p], "to", "from"), "from", "to");
    const parts = (group: ReadonlySet<string>, by: (c: Change) => boolean): string | null => {
      if (!steps.some((s) => s.copies && group.has(s.from) && group.has(s.to))) return null;
      const change = this.changes.find((c) => group.has(c.place) && by(c));
      return change === undefined ? null : `beside a change of the keys of an object a copy stands for, at ${placeOf(change.loc)}`;
    };
    for (const p of [...set, ...held]) {
      const why = parts(sameObject(p), (c) => c.only !== true);
      if (why !== null) return why;
    }
    // Object.assign of a value that keeps keys gives them to an object of any type.
    for (const place of new Set(this.changes.filter((c) => c.from !== undefined && set.has(c.from)).map((c) => c.place))) {
      const why = parts(sameObject(place), (c) => c.place === place);
      if (why !== null) return why;
    }
    return null;
  }
}

