/* What a dynamic value of the finished program can be, of all a rest over a
 * copied record now carries (carried.ts): the rest itself, a list of its
 * values or entries, or a value of one of its fields' types.
 *
 * It follows a value through the bindings that hold it, the functions that
 * return it and the members read from it. Where it loses the trail it says
 * so (null), and the value may be anything carried. */
import type { IrExpr, IrFunction, IrType } from "../../../ir/nodes.js";
import { F64, STRING, typeEquals } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { isDynType, PASS_THROUGH } from "../width-copy-tables.js";
import type { DynAliasClasses, WidthCx } from "../width-cx.js";
import { bkey } from "../width-uses.js";
import { armsOf, type Carried } from "./carried.js";

export type Part =
  | { kind: "rest"; carried: Carried }
  /** A dynamic array of such values (Object.values), and one `[key, value]`. */
  | { kind: "list"; of: readonly Part[] }
  | { kind: "pair"; value: readonly Part[] }
  /** An object or array the program made, which may hold anything; `array`:
   * surely an array. */
  | { kind: "made"; array?: true }
  /** Dynamic code's view of an object or array of type `type`, no carried one. */
  | { kind: "typed"; type: IrType }
  | { kind: "value"; type: IrType };

/** Every node of a function's body, with the one that holds it, outer first. */
export function eachNode(body: unknown, visit: (node: IrExpr, parent: IrExpr | null) => void, parent: IrExpr | null = null): void {
  if (body === null || typeof body !== "object") return;
  if (Array.isArray(body)) return body.forEach((x) => eachNode(x, visit, parent));
  const node = body as IrExpr;
  const kinded = typeof node.kind === "string";
  if (kinded) visit(node, parent);
  for (const [key, x] of Object.entries(node)) if (key !== "type" && key !== "loc") eachNode(x, visit, kinded ? node : parent);
}

type Source = { value: IrExpr; fn: string } | { outer: string } | { elementOf: IrExpr; fn: string };

/** Array methods that call a function with (element, index, array). */
export const CALLS_BACK: ReadonlySet<string> = new Set(["map", "filter", "forEach", "some", "every", "find", "findIndex"]);

/** `e` without the steps between dynamic code's two forms of a value. */
const bare = (e: IrExpr): IrExpr => ((e.kind === "jsMarshal" || e.kind === "dynFrom" || e.kind === "dynFromJsval" || e.kind === "dynDestrCheck") ? bare(e.value) : e);

/** The receiver and the arguments of a method called on a dynamic value. */
const invokedOn = (n: IrExpr): { recv: IrExpr; method: string; args: readonly IrExpr[] } | null =>
  n.kind === "dynInvoke" ? { recv: n.recv, method: n.method, args: n.args }
    : n.kind === "jsOp" && n.op === "callMethod" ? { recv: n.args[0]!, method: n.name ?? "", args: n.args.slice(1) } : null;

/** Is `e` surely an array, one a listing of an object made there? */
function isListing(e: IrExpr): boolean {
  const list = bare(e);
  const on = invokedOn(list);
  if (on !== null) return (on.method === "filter" || on.method === "slice") && isListing(on.recv);
  return list.kind === "libCall" && /^dyn\.obj(Keys|Values|Entries)$/.test(list.fn);
}

export class RestParts {
  /** What each binding is given; none for one that something else fills. */
  private readonly given = new Map<string, Source[] | null>();
  /** The functions of collectCalledBack. */
  private readonly calledBack = new Set<string>();
  private readonly returned = new Map<string, IrExpr[]>();
  private readonly open = new Set<IrExpr>();
  private readonly chains = new Map<string, IrExpr>();

  /** `stored`: may a carried value be stored in an object the program made?
   * Then no such object is known by what it was made of. `mutated`: or in a
   * rest, or in what one holds? Then a rest's members are not known. `texts`:
   * may one become a text of the program's? */
  constructor(
    private readonly L: Lowerer,
    private readonly cx: WidthCx,
    private readonly alias: DynAliasClasses,
    private readonly carriedBy: (callee: string) => Carried | null,
    private readonly stored: () => boolean,
    private readonly mutated: () => boolean,
    private readonly texts: () => boolean,
  ) {
    this.collectCalledBack();
    for (const f of cx.functions) this.collect(f);
    for (const f of cx.functions) this.collectArguments(f);
  }

  /** Finds the functions only such a method of a listing calls: their first
   * parameter is one of its elements. */
  private collectCalledBack(): void {
    const made = new Map<string, number>();
    const elements = new Map<string, Source>();
    for (const f of this.cx.functions) {
      eachNode(f.body, (n) => {
        if (n.kind === "closure") made.set(n.fnName, (made.get(n.fnName) ?? 0) + 1);
        if (n.kind === "call") made.set(n.callee, 2);
        const on = invokedOn(n);
        const back = on !== null && CALLS_BACK.has(on.method) && on.args.length === 1 ? bare(on.args[0]!) : null;
        if (back?.kind === "closure" && isListing(on!.recv)) elements.set(back.fnName, { elementOf: on!.recv, fn: f.name });
      });
    }
    for (const [name, source] of elements) {
      const g = this.cx.byName.get(name);
      if (g === undefined || made.get(name) !== 1 || g.params.length === 0 || g.params.length > 2) continue;
      this.calledBack.add(name);
      this.given.set(bkey(this.cx, name, g.params[0]!.localId), [source]);
      if (g.params.length === 2) this.given.set(bkey(this.cx, name, g.params[1]!.localId), []);
    }
  }

  private collect(f: IrFunction): void {
    const giveTo = (k: string, s: Source | null): void => {
      const had = this.given.get(k);
      if (had === null) return;
      this.given.set(k, s === null ? null : [...(had ?? []), s]);
    };
    const give = (id: string, s: Source | null): void => giveTo(bkey(this.cx, f.name, id), s);
    // (What its calls pass, where all are known: collectArguments.)
    if (!this.alias.followed(f.name) && !this.calledBack.has(f.name)) for (const p of f.params) give(p.localId, null);
    eachNode(f.body, (node) => {
      if (node.kind === "optChain") this.chains.set(`${f.name}:${node.id}`, node.receiver);
      if (node.kind === "closure") {
        const g = this.cx.byName.get(node.fnName);
        node.captures.forEach((id, i) => {
          const inner = g?.captures?.[i];
          if (g === undefined || inner === undefined) return;
          // (A closure that writes its capture writes the outer binding.)
          const from = bkey(this.cx, f.name, id);
          const to = bkey(this.cx, g.name, inner.localId);
          if (from === to) return;
          giveTo(to, { outer: from });
          giveTo(from, { outer: to });
        });
        return;
      }
      const n = node as unknown as { kind: string; localId?: unknown; init?: IrExpr | null; value?: IrExpr | null };
      if (n.kind === "return" && n.value) this.returned.set(f.name, [...(this.returned.get(f.name) ?? []), n.value]);
      if (typeof n.localId !== "string" || n.kind === "varRef") return;
      if (n.kind === "varDecl") {
        if (n.init) give(n.localId, { value: n.init, fn: f.name });
      } else give(n.localId, (n.kind === "assign" || n.kind === "assignExpr") && n.value ? { value: n.value, fn: f.name } : null);
    });
  }

  /** Gives every parameter what the calls of its function pass. */
  private collectArguments(f: IrFunction): void {
    const pass = (names: readonly string[], args: readonly IrExpr[]): void => {
      for (const g of names.map((name) => this.cx.byName.get(name))) {
        g?.params.forEach((p, i) => {
          const key = bkey(this.cx, g.name, p.localId);
          const had = this.given.get(key);
          if (had === null) return;
          const arg = args[i];
          if (arg !== undefined) this.given.set(key, [...(had ?? []), { value: arg, fn: f.name }]);
        });
      }
    };
    eachNode(f.body, (n) => {
      if (n.kind === "call") pass([n.callee], n.args);
      else if (n.kind === "callValue") pass(this.alias.callees(n.callee, f.name) ?? [], n.args);
    });
  }

  /** What `e` can be of the carried values, besides what it was without
   * them; null: anything. */
  of(e: IrExpr, fn: string): readonly Part[] | null {
    if (this.open.has(e)) return null; // (`c = c.next`: at any depth)
    this.open.add(e);
    try {
      return this.find(e, fn);
    } finally {
      this.open.delete(e);
    }
  }

  private any(es: readonly IrExpr[], fn: string): readonly Part[] | null {
    const out: Part[] = [];
    for (const e of es) {
      const parts = this.of(e, fn);
      if (parts === null) return null;
      out.push(...parts);
    }
    return out;
  }

  private binding(key: string, seen = new Set<string>()): readonly Part[] | null {
    if (seen.has(key)) return [];
    seen.add(key);
    const given = this.given.get(key);
    if (given === undefined || given === null) return null;
    const out: Part[] = [];
    for (const s of given) {
      const parts = "outer" in s ? this.binding(s.outer, seen) : "elementOf" in s ? this.member(this.of(s.elementOf, s.fn), null) : this.of(s.value, s.fn);
      if (parts === null) return null;
      out.push(...parts);
    }
    return out;
  }

  private results(names: readonly string[] | null): readonly Part[] | null {
    const out: Part[] = [];
    for (const name of names ?? []) {
      const f = this.cx.byName.get(name);
      if (f === undefined || f.generator !== undefined) return null;
      const parts = this.any(this.returned.get(name) ?? [], name);
      if (parts === null) return null;
      out.push(...parts);
    }
    return names === null || names.length === 0 ? null : out;
  }

  private find(e: IrExpr, fn: string): readonly Part[] | null {
    switch (e.kind) {
      case "varRef": return this.binding(bkey(this.cx, fn, e.localId));
      case "optChain": return this.of(e.body, fn);
      case "chainRecv": {
        const receiver = this.chains.get(`${fn}:${e.id}`);
        return receiver === undefined ? null : this.of(receiver, fn);
      }
      case "dynFromJsval": case "dynDestrCheck": return this.of(e.value, fn);
      case "awaitExpr": case "jsBridgePromise": return this.of(e.value, fn);
      case "jsMarshal": case "dynFrom":
        if (e.value.type.kind === "dyn" || e.value.type.kind === "jsval") return this.of(e.value, fn);
        // (An array of dynamic values takes any.)
        if (e.value.type.kind === "array" && isDynType(e.value.type.elem)) return [{ kind: "made", array: true }];
        return this.alias.inside(e.value.type).length === 0 ? [] : [{ kind: "typed", type: e.value.type }];
      case "seqExpr": return this.of(e.result, fn);
      case "ternary": return this.any([e.then, e.else_], fn);
      case "logical": case "nullish": case "orDefault": return this.any([e.left, e.right], fn);
      case "dynArrLit": return this.literal(e.elems, fn, true);
      case "dynObjLit": return this.literal((e.fields ?? []).map((f) => f.value), fn);
      case "dynKeyGet": return this.member(this.of(e.value, fn), e.key.kind === "strLit" ? e.key.value : null);
      case "dynInvoke": return this.invoked(e.recv, e.method, fn);
      case "callValue": return this.results(this.alias.callees(e.callee, fn));
      case "call": {
        const carried = this.carriedBy(e.callee);
        if (carried !== null) return [{ kind: "rest", carried }];
        if (/^%view\./.test(e.callee) && !isDynType(e.args[0]!.type)) return [{ kind: "typed", type: e.args[0]!.type }];
        if (PASS_THROUGH.test(e.callee)) return this.of(e.args[0]!, fn);
        if (/^%idx\.inherited\./.test(e.callee)) return this.member(this.of(e.args[0]!, fn), null);
        return this.results([e.callee]);
      }
      case "jsOp": return this.island(e, fn);
      case "libCall": return this.library(e, fn);
      default: return null;
    }
  }

  /** A new object made of `values`: nothing carried, if none is. */
  private literal(values: readonly IrExpr[], fn: string, array = false): readonly Part[] {
    return !this.stored() && this.any(values, fn)?.length === 0 ? [] : [array ? { kind: "made", array } : { kind: "made" }];
  }

  private island(e: IrExpr & { kind: "jsOp" }, fn: string): readonly Part[] | null {
    switch (e.op) {
      case "undefLit": case "nullLit": case "globalGet": return [];
      case "objLit": case "arrLit": return this.literal(e.args, fn, e.op === "arrLit");
      case "objSpread": {
        const parts = this.any(e.args, fn);
        // (A spread array gives its elements, which `rest` does not say.)
        return parts === null || parts.some((p) => p.kind !== "rest") ? [{ kind: "made" }] : parts;
      }
      case "getProp": return this.member(this.of(e.args[0]!, fn), e.name ?? null);
      case "getIdx": {
        const key = e.args[1]!;
        const lit = key.kind === "jsMarshal" ? key.value : key;
        return this.member(this.of(e.args[0]!, fn), lit.kind === "strLit" ? lit.value : null);
      }
      case "add":
        return e.args.some((a) => a.kind === "jsMarshal" && a.value.type.kind === "string") ? [{ kind: "value", type: STRING }] : this.sum(e.args, fn);
      case "sub": case "mul": case "div": case "mod": case "pow": case "neg": case "plus":
        return this.sum(e.args, fn);
      case "callMethod": return this.invoked(e.args[0]!, e.name ?? "", fn);
      default: return null;
    }
  }

  /** What a method of `recv` answers, where that is known by its name. */
  private invoked(recv: IrExpr, method: string, fn: string): readonly Part[] | null {
    if (method === "join") return [{ kind: "value", type: STRING }];
    if (method === "map") return [{ kind: "made" }];
    if (method !== "filter" && method !== "slice" && method !== "push") return null;
    const parts = this.of(recv, fn);
    if (method === "push") return parts !== null && parts.length > 0 && parts.every((p) => p.kind === "made" && p.array === true) ? [{ kind: "value", type: F64 }] : null;
    return parts !== null && parts.every((p) => p.kind === "list") ? parts : [{ kind: "made" }];
  }

  private sum(args: readonly IrExpr[], fn: string): readonly Part[] | null {
    return args.every((a) => this.isNumber(a, fn)) ? [{ kind: "value", type: F64 }] : null;
  }

  private isNumber(e: IrExpr, fn: string): boolean {
    if (e.kind === "jsMarshal" && e.value.type.kind === "f64") return true;
    const parts = this.of(e, fn);
    return parts !== null && parts.length > 0 && parts.every((p) => p.kind === "value" && p.type.kind === "f64");
  }

  private library(e: IrExpr & { kind: "libCall" }, fn: string): readonly Part[] | null {
    const from = (): readonly Part[] | null => this.of(e.args[0]!, fn);
    switch (e.fn) {
      case "dyn.objKeys": case "om.forInKeys": return [{ kind: "list", of: [{ kind: "value", type: STRING }] }];
      case "dyn.structuredClone": case "dyn.iterLive": case "dyn.iterPack": case "dyn.assign": case "dyn.assignAll": return from();
      case "dyn.objValues": case "dyn.objEntries": {
        const values = this.member(from(), null);
        if (values === null || this.of(e.args[0]!, fn)!.some((p) => p.kind !== "rest")) return null;
        return [{ kind: "list", of: e.fn === "dyn.objValues" ? values : [{ kind: "pair", value: values }] }];
      }
      // (A text made of a carried value can give any.)
      case "json.parse": return this.texts() && e.args[0]!.kind !== "strLit" ? null : [];
      case "om.integrity": return from();
      case "dyn.arrAt": return this.member(from(), null);
      default: return null;
    }
  }

  /** The member `name` (null: one the run names) of one of `parts`. */
  private member(parts: readonly Part[] | null, name: string | null): readonly Part[] | null {
    if (parts === null) return null;
    const out: Part[] = [];
    const add = (types: Iterable<IrType>): void => {
      for (const t of types) for (const type of armsOf(this.L, t)) if (!out.some((p) => p.kind === "value" && typeEquals(p.type, type))) out.push({ kind: "value", type });
    };
    for (const p of parts) {
      switch (p.kind) {
        case "made":
          if (p.array !== true || name !== "length") return null;
          add([F64]);
          break;
        case "typed": return null;
        case "rest":
          if (this.mutated()) return null;
          add(p.carried.keyed);
          add(name === null ? [...p.carried.fields.values()].flat() : p.carried.fields.get(name) ?? []);
          break;
        case "list":
          if (name === "length") add([F64]);
          else out.push(...p.of);
          break;
        case "pair":
          if (name !== "1") add([name === "length" ? F64 : STRING]);
          if (name === "1" || name === null) out.push(...p.value);
          break;
        case "value": {
          const { type: t } = p;
          if (t.kind === "array") add([name === "length" ? F64 : t.elem]);
          else if (t.kind === "string") add([name === "length" ? F64 : STRING]);
          else if (t.kind === "record") {
            const shape = this.L.shapes.get(t.shapeId);
            if (shape === undefined) return null;
            if (name === "length" && shape.tuple === true) add([F64]);
            else add(shape.fields.filter((f) => name === null || f.name === name).map((f) => f.type));
            if (shape.indexValue !== undefined) add([shape.indexValue]);
          } else if (!["f64", "bool", "undefinedT", "nullT"].includes(t.kind)) return null;
        }
      }
    }
    return out;
  }
}
