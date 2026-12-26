/* Which typed values of a finished program can hold an undefined their type
 * does not say, or a hole (SEMANTICS.md S119). Dynamic code that lists or
 * prints one of those may stop, so a rest does not carry them
 * (rest-uses.ts). */
import { type IrExpr, type IrFunction, type IrType, isUnitType, typeKey } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { isDynType } from "../width-copy-tables.js";
import { armsOf } from "./carried.js";
import { eachNode } from "./rest-parts.js";

/** Values that are never undefined, whatever they are made of. */
const DEFINED: ReadonlySet<string> = new Set([
  "numLit", "strLit", "boolLit", "regexLit", "recordLit", "arrayLit", "closure", "new", "bin", "unary", "strConcat", "strEq", "strCmp", "toString", "mapNew", "setNew", "unionWrap",
]);
/** Dynamic writes, which may reach a typed value through its view. */
const STORES = /^dyn\.(keySet|assign|assignAll|assignExcept|defineProps)$/;
/** Functions that write only to what they make (a format's own list of
 * specifiers), to a record's own list of its key order, or to the value of a view a dynamic write reached (counted at
 * that write). */
const OWN_WRITES = /^%(rest\.(over|own)|c?view|ord|util\.fmt[a-z]*)\./;
const MADE: ReadonlySet<string> = new Set(["objLit", "arrLit", "objSpread"]);

const isPlainSlot = (t: IrType): boolean => t.kind !== "union" && t.kind !== "dyn" && t.kind !== "jsval" && !isUnitType(t);

/** Is `e` a dynamic object or array made there? */
const isMade = (e: IrExpr): boolean => e.kind === "dynObjLit" || e.kind === "dynArrLit" || (e.kind === "jsOp" && MADE.has(e.op)) || (e.kind === "dynFromJsval" && isMade(e.value)) || (e.kind === "jsMarshal" && isMade(e.value));

/** `e` without the steps between dynamic code's two forms of a value. */
const bare = (e: IrExpr): IrExpr => (e.kind === "dynFromJsval" || (e.kind === "jsMarshal" && isDynType(e.value.type)) ? bare(e.value) : e);

/** A binding's name in the whole program. */
const nameIn = (f: IrFunction, id: string): string => (id.startsWith("%g.") ? id : `${f.name}\0${id}`);

/** The bindings that only ever hold a dynamic object the program makes where
 * it gives it to them: a write to one reaches no typed value. */
function madeIn(functions: readonly IrFunction[]): ReadonlySet<string> {
  const made = new Set<string>();
  const other = new Set<string>();
  for (const f of functions) {
    eachNode(f.body, (node) => {
      // (A function that takes a binding along may give it another value.)
      if (node.kind === "closure") for (const id of node.captures) other.add(nameIn(f, id));
      const n = node as unknown as { kind: string; localId?: unknown; init?: IrExpr | null; value?: IrExpr | null };
      if (typeof n.localId !== "string" || n.kind === "varRef") return;
      const v = n.kind === "varDecl" ? n.init : n.value;
      (v !== null && v !== undefined && isMade(v) ? made : other).add(nameIn(f, n.localId));
    });
  }
  for (const id of other) made.delete(id);
  return made;
}

/** The shapes of the records a field of which `e` can be, where it is surely
 * defined but for those; null where it may be undefined otherwise. */
function fieldsIn(e: IrExpr): readonly string[] | null {
  if (DEFINED.has(e.kind)) return [];
  if (e.kind === "recordGet") return [e.shapeId];
  if (e.kind !== "ternary") return null;
  const [a, b] = [fieldsIn(e.then), fieldsIn(e.else_)];
  return a === null || b === null ? null : [...a, ...b];
}

export class Slots {
  /** Shapes a record of which may lack a key, or hold undefined, where the
   * type has none; `every`: any shape. */
  private readonly lacking = new Set<string>();
  private every = false;
  /** The element types of arrays that may have holes; `anywhere`: any. */
  private readonly holed = new Set<string>();
  private anywhere = false;

  constructor(private readonly L: Lowerer, functions: readonly IrFunction[]) {
    const checked = new Set<string>();
    const followed = new Set<string>();
    const stored: { shapeId: string; name: string; value: IrExpr }[] = [];
    const made = madeIn(functions);
    let writes = false;
    let indexed = false;
    for (const f of functions) {
      const own = OWN_WRITES.test(f.name);
      const toMade = (target: IrExpr | undefined): boolean => {
        const e = target === undefined ? undefined : bare(target);
        return own || (e !== undefined && (isMade(e) || (e.kind === "varRef" && made.has(nameIn(f, e.localId)))));
      };
      eachNode(f.body, (n) => {
        switch (n.kind) {
          case "dynCheck": case "jsExit": this.shapesIn(n.type, checked, followed); break;
          case "dynFrom": case "jsMarshal":
            if (n.value.type.kind === "func") for (const p of n.value.type.params) this.shapesIn(p, checked, followed);
            break;
          case "recordLit": {
            const { type } = n;
            if (type.kind === "record") for (const x of n.fields) stored.push({ shapeId: type.shapeId, name: x.name, value: x.value });
            break;
          }
          case "arrayLit":
            if (n.holes === true && n.type.kind === "array") this.holed.add(typeKey(n.type.elem));
            break;
          case "arrayNewLen":
            if (n.type.kind === "array") this.holed.add(typeKey(n.type.elem));
            break;
          case "jsOp":
            if ((n.op !== "setProp" && n.op !== "setIdx") || toMade(n.args[0])) break;
            writes = true;
            indexed ||= n.op === "setIdx";
            break;
          case "libCall":
            if (!toMade(n.args[0]) && STORES.test(n.fn)) {
              writes = true;
              indexed ||= n.fn !== "dyn.keySet" || n.args[1]?.kind !== "strLit";
            }
            break;
          default: this.statement(n, own, stored);
        }
      });
    }
    this.anywhere = indexed;
    if (checked.size === 0) return;
    // A value that lacks a key can be stored on, and a slot may hold an
    // undefined of the program's own once one was.
    this.every ||= writes;
    for (const s of checked) this.lacking.add(s);
    // By shape, those a field of it is stored in.
    const fills = new Map<string, Set<string>>();
    for (const s of stored) {
      if (!this.plainSlot(s.shapeId, s.name)) continue;
      const from = fieldsIn(s.value);
      if (from === null) this.lacking.add(s.shapeId);
      else for (const shape of from) fills.set(shape, (fills.get(shape) ?? new Set()).add(s.shapeId));
    }
    // (What is added on the way is gone through too.)
    for (const s of this.lacking) for (const shape of fills.get(s) ?? []) this.lacking.add(shape);
  }

  private statement(n: unknown, own: boolean, stored: { shapeId: string; name: string; value: IrExpr }[]): void {
    const s = n as { kind: string; arr?: IrExpr; shapeId?: string; field?: string; value?: IrExpr };
    if (s.kind === "arraySet" && !own) {
      if (s.arr?.type.kind === "array") this.holed.add(typeKey(s.arr.type.elem));
      else this.anywhere = true;
    }
    if (s.kind === "recordSet" && s.shapeId !== undefined && s.value !== undefined && !own) stored.push({ shapeId: s.shapeId, name: s.field ?? "", value: s.value });
  }

  private plainSlot(shapeId: string, name: string): boolean {
    const type = this.L.shapes.get(shapeId)?.fields.find((f) => f.name === name)?.type;
    return type === undefined || isPlainSlot(type);
  }

  /** The shapes with a plain slot in values of type `t`; `seen`: the types
   * gone through before. */
  private shapesIn(t: IrType, out: Set<string>, seen: Set<string>): void {
    const open = [t];
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      if (seen.has(typeKey(at))) continue;
      seen.add(typeKey(at));
      switch (at.kind) {
        case "union": for (const a of armsOf(this.L, at)) open.push(a); break;
        case "array": case "set": open.push(at.elem); break;
        case "map": open.push(at.key, at.value); break;
        case "promise": open.push(at.inner); break;
        // (What an instance holds is not followed.)
        case "object": this.every = true; out.add(typeKey(at)); break;
        case "record": {
          const shape = this.L.shapes.get(at.shapeId);
          if (shape === undefined) break;
          if (shape.fields.some((f) => isPlainSlot(f.type))) out.add(at.shapeId);
          for (const f of shape.fields) open.push(f.type);
          if (shape.indexValue !== undefined) open.push(shape.indexValue);
        }
      }
    }
  }

  /** Can a record of this shape hold an undefined its type does not say? */
  mayLack(shapeId: string): boolean {
    const plain = this.L.shapes.get(shapeId)?.fields.some((f) => isPlainSlot(f.type)) === true;
    return plain && (this.every || this.lacking.has(shapeId));
  }

  /** Can the program make a hole, in any array? Reading an undefined out of
   * a dynamic array then stops. */
  get holes(): boolean {
    return this.anywhere || this.holed.size > 0;
  }

  /** Can an array of `elem` hold a hole, or an undefined that may be one? */
  mayHole(elem: IrType): boolean {
    return this.holes && (this.anywhere || this.holed.has(typeKey(elem)) || armsOf(this.L, elem).some((a) => a.kind === "undefinedT" || a.kind === "dyn" || a.kind === "jsval"));
  }
}
