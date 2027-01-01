/* May a type keep the keys it does not name, or could a copy of such a value
 * miss a later write (GH #1428; carried-keys.ts has the pass this is a part
 * of)?
 *
 * A value that keeps its keys is a dynamic object under a record type, and a
 * copy of it (into a Record, by a spread, by a width helper) is what a checked
 * conversion of an `unknown` is: the keys and all they hold are converted into
 * new objects where Node hands on the one there is. What a program writes and
 * compares, and which dynamic values may be one object, S125 already collects
 * (width-collect.ts, dyn-alias-classes.ts). So this file writes the program
 * down as it would be with those types `unknown`, has S125 collect from that,
 * and carried-verdict.ts judges it:
 *
 *   the type itself, a union with it      the dynamic type
 *   `{}` of the type                      a dynamic literal
 *   a copy out of it                      dynCheck into the copy's type
 *   a value of another type put into it   dynFrom
 *   Object.assign from or onto it         dyn.assign, or keyed writes of
 *                                         converted values onto a typed target
 *   delete, defineProperty                a keyed write (no write to S125)
 *
 * Any node this file does not translate hands a dynamic value to one that the
 * alias classes do not follow: "anything may happen to it".
 *
 * A type with fields (carried-scan.ts's second set) keeps them in its struct as
 * today: a read or write of one is a keyed one whose value is not converted.
 *
 * The written-down program is thrown away: it shares every node it does not
 * change with the real one, and S125 only reads them. */
import { BOOL, DYN, STRING, type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { helperFamily, type CopyAt } from "./carried-copies.js";
import { shapesIn } from "./carried-shapes.js";
import { RECORD_COPIES, RECORD_READERS } from "./carried-helpers.js";
import type { Lowerer } from "./lowerer.js";
import type { Written } from "./carried-verdict.js";
import { isCopyHelper, isDynType, isScalar, tkey } from "./width-copy-tables.js";
import { pairsOf } from "./width-reach.js";

/** Operations of dynamic code that change an object's keys and that S125 does
 * not count as writes. */
const KEY_CHANGES = /^om\.(delete|deleteDyn|defineProperty|defineProperties)$/;

type Node = Record<string, unknown>;
type Call = IrExpr & { kind: "call" };

const isNode = (v: unknown): v is Node => v !== null && typeof v === "object" && typeof (v as Node)["kind"] === "string";
const lib = (fn: string, args: IrExpr[], type: IrType, loc: SrcLoc): IrExpr => ({ kind: "libCall", fn, args, type, loc }) as IrExpr;
const str = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
/** A new object with the members of each source. */
const spread = (args: IrExpr[], loc: SrcLoc): IrExpr => ({ kind: "jsOp", op: "objSpread", args, type: DYN, loc }) as unknown as IrExpr;
const check = (value: IrExpr, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "dynCheck", value, type, loc });
const cross = (value: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "dynFrom", value, type: DYN, loc });

/** Any test that reads the value and lets nothing go. */
const test = (value: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "dynTest", test: "object", value, type: BOOL, loc });

/** `e` as a value of `type`, where one of the two became dynamic. */
function as(e: IrExpr, type: IrType, loc: SrcLoc): IrExpr {
  const [is, wants] = [isDynType(e.type), isDynType(type)];
  if (is === wants) return e;
  return is ? check(e, type, loc) : cross(e, loc);
}

class AsUnknown {
  private readonly types = new Map<string, IrType>();
  private readonly shapes = new Map<string, IrRecordShape | undefined>();
  private readonly crossing = new Map<string, boolean>();
  private readonly made = new WeakSet<object>();
  /** The values of the set, where each is; the copies INTO it, which take no
   * key along; the writes of Object.assign to a typed value. */
  readonly notes: Written = { kept: [], hollow: new Map(), plain: new Set(), given: [], views: [], touches: (t) => this.touches(t) };
  private fn = "";
  private readonly byName: Map<string, IrFunction>;
  private readonly copying: ReadonlySet<string>;
  private readonly literals: ReadonlyMap<object, CopyAt>;

  constructor(private readonly L: Lowerer, private readonly functions: readonly IrFunction[], private readonly set: ReadonlySet<string>, copies: readonly CopyAt[]) {
    this.byName = new Map(functions.map((f) => [f.name, f]));
    this.copying = new Set(copies.flatMap((c) => (c.fn === undefined ? [] : [c.fn.name])));
    this.literals = new Map(copies.flatMap((c) => (c.node === undefined ? [] : [[c.node, c] as const])));
  }

  /** `t` with the types of the set dynamic. A record or a class keeps its
   * name: what its fields hold, `lowerer` answers. */
  type(t: IrType): IrType {
    if (t.kind === "record") return this.set.has(t.shapeId) ? DYN : t;
    if (t.kind === "union") {
      const hit = this.types.get(t.unionId);
      if (hit !== undefined) return hit;
      this.types.set(t.unionId, t);
      const mapped = this.L.unions.get(t.unionId)?.arms.some((a) => isDynType(this.type(a)) && !isDynType(a)) === true ? DYN : t;
      this.types.set(t.unionId, mapped);
      return mapped;
    }
    let out: Node | null = null;
    for (const [key, v] of Object.entries(t)) {
      const mapped = Array.isArray(v) ? this.list(v, (x) => (isNode(x) ? this.type(x as unknown as IrType) : x)) : isNode(v) ? this.type(v as unknown as IrType) : v;
      if (mapped !== v) (out ??= { ...t })[key] = mapped;
    }
    return (out as unknown as IrType | null) ?? t;
  }

  private list<T>(xs: readonly T[], by: (x: T) => T): readonly T[] {
    const out = xs.map(by);
    return out.some((x, i) => x !== xs[i]) ? out : xs;
  }

  /** The lowering's state as S125 asks for it: the same types. */
  lowerer(): Lowerer {
    const { L } = this;
    const shape = (id: string): IrRecordShape | undefined => {
      if (this.shapes.has(id)) return this.shapes.get(id);
      const s = L.shapes.get(id);
      const mapped = s === undefined ? undefined : { ...s, fields: s.fields.map((f) => ({ ...f, type: this.type(f.type) })), ...(s.indexValue === undefined ? {} : { indexValue: this.type(s.indexValue) }) };
      this.shapes.set(id, mapped);
      return mapped;
    };
    type Info = NonNullable<ReturnType<typeof L.classes.get>>;
    const infos = new Map<Info, Info>();
    const info = (c: Info): Info => {
      let hit = infos.get(c);
      if (hit === undefined) {
        infos.set(c, (hit = { ...c, fields: new Map([...c.fields].map(([n, t]) => [n, this.type(t)])) }));
        if (c.base) hit.base = info(c.base);
      }
      return hit;
    };
    const own = {
      shapes: { get: shape, shapes: L.shapes.shapes },
      classes: new Map([...L.classes].map(([n, c]) => [n, info(c)])),
      // S125 notes here that it asked: not for this program.
      tupleArms: Object.assign(Object.create(Object.getPrototypeOf(L.tupleArms) as object), L.tupleArms) as typeof L.tupleArms,
    };
    return Object.create(L, Object.fromEntries(Object.entries(own).map(([k, value]) => [k, { value }]))) as Lowerer;
  }

  /** The functions, without the helpers whose every call was translated: one
   * that nothing calls would count as called by anything. */
  program(): IrFunction[] {
    const out = this.functions.map((fn) => {
      this.fn = fn.name;
      const body = this.node(fn.body) as IrStmt[];
      const params = this.list(fn.params, (p) => { const type = this.type(p.type); return type === p.type ? p : { ...p, type }; });
      const returnType = this.type(fn.returnType);
      return body === fn.body && params === fn.params && returnType === fn.returnType ? fn : { ...fn, body, params: [...params], returnType };
    });
    const called = new Set<unknown>();
    const scan = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(scan);
      const r = n as Node;
      if (r["kind"] === "call") called.add(r["callee"]);
      else if (r["kind"] === "closure") called.add(r["fnName"]);
      for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") scan(r[key]);
    };
    for (const fn of out) scan(fn.body);
    const replaced = (fn: IrFunction): boolean => helperFamily(fn.name) !== undefined && !called.has(fn.name) &&
      (this.copying.has(fn.name) || this.byName.get(fn.name)!.params.some((p) => !isDynType(p.type) && isDynType(this.type(p.type))));
    const left = out.filter((fn) => !replaced(fn));
    const names = new Set(left.map((fn) => fn.name));
    this.notes.kept = this.notes.kept.filter((k) => names.has(k.fn));
    return left;
  }

  /** Does this copy helper convert a value of the set somewhere inside? */
  private crosses(name: string): boolean {
    let hit = this.crossing.get(name);
    if (hit === undefined) {
      const pairs = new Map<string, { from: IrType; to: IrType }>();
      pairsOf({ byName: this.byName }, name, pairs);
      hit = [...pairs.values()].some((p) => isDynType(this.type(p.from)) !== isDynType(this.type(p.to)));
      this.crossing.set(name, hit);
    }
    return hit;
  }

  private node(n: unknown): unknown {
    if (n === null || typeof n !== "object") return n;
    if (Array.isArray(n)) return this.list(n, (x) => this.node(x));
    const from = n as Node;
    let out: Node | null = null;
    for (const [key, v] of Object.entries(from)) {
      if (key === "loc") continue;
      const mapped = key === "type" && isNode(v) ? this.type(v as unknown as IrType) : this.node(v);
      if (mapped !== v) (out ??= { ...from })[key] = mapped;
    }
    if (typeof from["kind"] !== "string") return out ?? from;
    const made = this.step(from, out ?? from);
    if (isNode(from["type"]) && !isDynType(from["type"] as unknown as IrType) && isDynType((made as IrExpr).type)) this.notes.kept.push({ e: made as IrExpr, fn: this.fn, of: this.shapesOf(from["type"] as unknown as IrType) });
    return made;
  }

  /** `r` with its parts translated, and what stands for it. */
  private step(from: Node, r: Node): unknown {
    const e = r as unknown as IrExpr;
    const loc = from["loc"] as SrcLoc;
    const dyn = (x: unknown): boolean => isDynType((x as IrExpr | undefined)?.type);
    if (from["kind"] === "recordSet") {
      const { obj, field, value } = r as unknown as IrStmt & { kind: "recordSet" };
      return dyn(obj) ? { kind: "exprStmt", expr: lib("dyn.keySet", [obj, str(field, loc), this.slot(as(value, DYN, loc))], DYN, loc), loc } : r;
    }
    switch (e.kind) {
      case "call":
        return this.call(from as unknown as Call, e);
      case "recordLit":
        return this.literal(from, e);
      case "recordGet":
        return dyn(e.obj) ? this.slot(as({ kind: "dynKeyGet", key: str(e.field, loc), value: e.obj, type: DYN, loc }, e.type, loc)) : r;
      case "jsOp": {
        // The rest or spread of a dynamic slot, whose sources are in its note.
        const sources = this.sources(from, loc);
        return sources.length > 0 ? as(spread([...sources, e], loc), e.type, loc) : r;
      }
      case "slotUndef":
        // No value yet.
        return isDynType(e.type) && r !== from ? { kind: "dynObjLit", fields: [], type: DYN, loc } : r;
      case "assignExpr":
        // The alias classes follow the statement, not its value.
        return dyn(e) ? { kind: "seqExpr", stmts: [{ kind: "assign", localId: e.localId, value: e.value, loc }], result: { kind: "varRef", localId: e.localId, type: e.type, loc }, type: e.type, loc } : r;
      case "dynFrom":
      case "jsMarshal":
      case "jsView":
      case "dynCheck":
      case "jsExit":
      case "jsUnview": {
        // One of the set is its dynamic object: nothing crosses.
        const was = isDynType((from["value"] as IrExpr).type) !== isDynType(from["type"] as IrType);
        if (was && dyn(e.value) === isDynType(e.type)) return e.value;
        if (e.kind === "jsMarshal" && isScalar(e.value.type)) return cross(e.value, loc);
        // Dynamic code's name for the same object.
        if (e.kind === "jsMarshal" && isDynType(e.value.type)) return { kind: "dynFromJsval", value: e.value, type: e.type, loc };
        if (e.kind === "jsMarshal" || e.kind === "jsView") this.notes.views.push({ e, fn: this.fn, of: e.value.type });
        return r;
      }
      case "unionWrap":
      case "unionNarrow":
        return r === from ? r : dyn(e) || dyn(e.value) ? as(e.value, e.type, loc) : r;
      case "copyOrigin":
        return r !== from && e.op !== "is" && dyn(e.value) ? e.value : r;
      case "isUndef":
      case "toBool":
        return dyn(e.operand) ? test(e.operand, loc) : r;
      case "unionIsTag":
        return dyn(e.value) ? test(e.value, loc) : r;
      case "bin": {
        const [l, rt] = [e.left, e.right];
        const unit = (x: IrExpr): boolean => x.kind === "unitLit";
        return r !== from && ((dyn(l) && unit(rt)) || (dyn(rt) && unit(l))) ? test(unit(rt) ? l : rt, loc) : r;
      }
      case "ternary": {
        const [then, else_] = [as(e.then, e.type, loc), as(e.else_, e.type, loc)];
        return then === e.then && else_ === e.else_ ? r : { ...e, then, else_ };
      }
      case "libCall":
        return KEY_CHANGES.test(e.fn) ? lib("dyn.keySet", e.args, e.type, loc) : r;
      default:
        return r;
    }
  }

  private call(from: Call, e: Call): IrExpr {
    const { loc, callee } = e;
    const fam = helperFamily(callee) ?? "";
    const p = this.byName.get(callee)?.params[0]?.type;
    if (fam === "obj.assign") return this.assign(from, e);
    if (this.copying.has(callee) && !isCopyHelper(callee)) return as(spread(e.args.map((a) => as(a, DYN, loc)), loc), e.type, loc);
    if (isCopyHelper(callee) && this.crosses(callee)) return this.convert(from, e);
    if (RECORD_COPIES[fam] === "carries" && e.args.length > 0 && !isDynType(e.args[0]!.type) && isDynType(e.type)) this.notes.views.push({ e, fn: this.fn, of: e.args[0]!.type });
    if (p === undefined || isDynType(p) || !isDynType(this.type(p)) || p.kind !== "record") return e;
    if (RECORD_COPIES[fam] === "carries" && isDynType(e.type)) return e.args[0]!;
    // The values it lists are the object's own; the list is new.
    if (fam === "obj.values" || fam === "obj.entries") return check({ kind: "dynInvoke", recv: e.args[0]!, method: "slice", calleeName: "", args: [], type: DYN, loc }, e.type, loc);
    return RECORD_COPIES[fam] === "carries" || (RECORD_READERS as readonly string[]).includes(fam) ? lib("insp.dyn", e.args, e.type, loc) : e;
  }

  private convert(from: Call, e: Call): IrExpr {
    const { loc } = e;
    const crossed = as(e.args[0]!, DYN, loc);
    if (isDynType(e.type) && !isDynType(this.type(from.args[0]!.type))) this.notes.hollow.set(crossed, this.shapesOf(from.type));
    return as(crossed, e.type, loc);
  }

  /** The types of the set a value of type `t` can hold. */
  private touches(t: IrType): string[] {
    const k = tkey(t);
    let hit = this.touched.get(k);
    if (hit === undefined) {
      const out = new Set<string>();
      shapesIn(t, this.L.shapes, (id) => this.L.unions.get(id)?.arms ?? [], out, out);
      this.touched.set(k, (hit = [...this.set].filter((id) => out.has(id))));
    }
    return hit;
  }
  private readonly touched = new Map<string, string[]>();

  /** The types of the set a value of type `t` can be. */
  private shapesOf(t: IrType): string[] {
    if (t.kind === "union") return this.L.unions.get(t.unionId)?.arms.flatMap((a) => this.shapesOf(a)) ?? [];
    return t.kind === "record" && this.set.has(t.shapeId) ? [t.shapeId] : [];
  }

  /** A declared field of a type of the set: its slot is the struct's, as
   * today, so its value is not converted. */
  private slot(e: IrExpr): IrExpr {
    this.notes.plain.add(e);
    return e;
  }

  /** Object.assign: `%obj.assign` answers its target. */
  private assign(from: Call, e: Call): IrExpr {
    const { loc } = e;
    const [onto, source] = e.args as [IrExpr, IrExpr];
    if (isDynType(onto.type)) return isDynType(from.args[0]!.type) ? e : lib("dyn.assign", [onto, as(source, DYN, loc)], DYN, loc);
    // Onto a new object it is a copy; onto another it writes that one (the
    // helper's own writes count for no call: carried-verdict.ts).
    const fresh = onto.kind === "recordLit" || this.made.has(onto);
    const kept = isDynType(source.type) && !isDynType(from.args[1]!.type);
    if (fresh && !kept) {
      this.made.add(e);
      return e;
    }
    if (fresh) {
      const lit = check(spread([cross(onto, loc), source], loc), e.type, loc);
      this.made.add(lit);
      return lit;
    }
    const shape = onto.type.kind === "record" ? this.L.shapes.get(onto.type.shapeId) : undefined;
    if (shape === undefined) return check(lib("dyn.assign", [cross(onto, loc), source], DYN, loc), e.type, loc);
    if (kept) this.notes.given.push({ k: tkey(onto.type), loc, of: this.shapesOf(from.args[1]!.type) });
    const value = (type: IrType): IrExpr => !kept ? str("", loc) : as({ kind: "dynKeyGet", key: str("*", loc), value: source, type: DYN, loc }, this.type(type), loc);
    const stmts: IrStmt[] = shape.fields.map((f) => ({ kind: "recordSet", obj: onto, shapeId: shape.id, field: f.name, value: value(f.type), loc }));
    if (shape.indexValue !== undefined) stmts.push({ kind: "recordKeySet", obj: onto, shapeId: shape.id, key: str("*", loc), value: value(shape.indexValue), loc });
    return { kind: "seqExpr", stmts, result: kept ? onto : e, type: e.type, loc };
  }

  /** What a literal's note says it is spread from. */
  private sources(from: Node, loc: SrcLoc): IrExpr[] {
    return (this.literals.get(from)?.lit?.sources ?? []).filter((s) => this.touches(s.recv.type).length > 0).map((s) => as(this.node(s.recv) as IrExpr, DYN, loc));
  }

  /** `{}` of a type of the set, or a literal with a noted spread. */
  private literal(from: Node, e: IrExpr & { kind: "recordLit" }): IrExpr {
    const { loc } = e;
    const copy = this.literals.get(from);
    const empty = isDynType(e.type);
    if (copy === undefined && !empty) return e;
    const parts = this.sources(from, loc);
    if (!empty && e.fields.length > 0) parts.push(cross(e, loc));
    const named = new Set(from["type"] !== undefined && e.fields.length > 0 ? this.shapesOf(from["type"] as unknown as IrType).flatMap((id) => this.L.shapes.get(id)?.fields.map((f) => f.name) ?? []) : []);
    const own = empty ? e.fields.filter((f) => f.drop !== true && named.has(f.name)) : [];
    const first = empty ? e.fields.filter((f) => !own.includes(f)).map((f): IrStmt => ({ kind: "exprStmt", expr: f.value, loc })) : [];
    if (own.length > 0) parts.push({ kind: "dynObjLit", fields: own.map((f) => ({ key: str(f.name, loc), value: this.slot(as(f.value, DYN, loc)) })), type: DYN, loc } as IrExpr);
    const made = as(parts.length > 0 ? spread(parts, loc) : { kind: "dynObjLit", fields: [], type: DYN, loc }, e.type, loc);
    return first.length === 0 ? made : { kind: "seqExpr", stmts: first, result: made, type: e.type, loc };
  }
}

/** The program with the types of `set` written as `unknown`. `copies`: the
 * copies of their values (carried-scan.ts). */
export function asUnknown(L: Lowerer, functions: readonly IrFunction[], set: ReadonlySet<string>, copies: readonly CopyAt[]): { L: Lowerer; functions: IrFunction[]; notes: Written } {
  const as = new AsUnknown(L, functions, set, copies);
  const program = as.program();
  return { L: as.lowerer(), functions: program, notes: as.notes };
}
