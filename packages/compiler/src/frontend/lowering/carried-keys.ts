/* Keys a record's type does not name, kept by a checked conversion (GH #1428,
 * SEMANTICS.md S115 (d)).
 *
 * `JSON.parse(text) as T` with T = `{}` copies the value into a record that
 * has no field, and its keys were lost there without a word: handed on as
 * `unknown`, listed or written, the value was `{}`. This pass runs over the
 * finished functions. It finds the shapes without fields that a conversion
 * can fill AND whose keys a reader can meet, marks them (IrRecordShape.carries:
 * the backend then keeps the dynamic object, record/carried.ts), and puts
 * a question in front of the helpers that read a record's keys:
 *
 *   const c = recordExtras(r);
 *   if (c !== undefined) return <the same walk over the dynamic object>;
 *
 * With no such shape it changes nothing, so that program's module is what it
 * was. It registers and reports no types (lowering-rounds.ts): a type it
 * needs is one the program has.
 *
 * What makes a record out of another: carried-helpers.ts. */
import {
  BOOL, DYN, F64, JSVAL, STRING,
  type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, type SrcLoc,
} from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";

/** The IR kinds that turn a dynamic value into a typed one, and those that
 * show a typed value's keys without a helper. */
const FILLS = new Set(["dynCheck", "jsExit"]);
const SHOWS = new Set(["dynFrom", "jsMarshal", "jsonStringify"]);

/** The helpers that read a record's keys, by family; the record is their
 * first parameter, the inspect helper's too. */
const READER = /^%(obj\.keys|obj\.values|obj\.entries|obj\.hasOwn|view|jsin\.rec|util\.insp|rec\.other)\.\d+$/;

type Shapes = { get(id: string): IrRecordShape | undefined };

/** An `in` answered false at build time because the shape has no such key
 * (exprs/in-expr.ts), with its receiver. */
export interface CarrySite { recv: IrExpr; key: string }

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

/** Can a value of this shape keep other keys? Not a shape that means
 * something else than its fields say. */
export function canCarry(s: IrRecordShape): boolean {
  return s.fields.length === 0 && s.tuple !== true && s.indexValue === undefined;
}

/** Adds to `out` the shapes a value of type `t` can hold. A function takes
 * its arguments the other way than it goes itself: theirs go to `back` (as in
 * backend/wasm/missing-key-shapes.ts). */
export function shapesIn(t: IrType, shapes: Shapes, armsOf: (unionId: string) => readonly IrType[], out: Set<string>, back: Set<string>, seen = new Set<string>()): void {
  const into = (x: IrType): void => shapesIn(x, shapes, armsOf, out, back, seen);
  if (t.kind === "record") {
    if (out.has(t.shapeId)) return;
    out.add(t.shapeId);
    const s = shapes.get(t.shapeId);
    s?.fields.forEach((f) => into(f.type));
    if (s?.indexValue !== undefined) into(s.indexValue);
  } else if (t.kind === "union") {
    if (seen.has(t.unionId)) return;
    seen.add(t.unionId);
    armsOf(t.unionId).forEach(into);
  } else if (t.kind === "func") {
    for (const p of t.params) shapesIn(p, shapes, armsOf, back, out);
    into(t.ret);
  } else {
    // An array, a map, a promise: the types it is made of.
    for (const v of Object.values(t)) {
      if (Array.isArray(v)) v.forEach((x) => isType(x) && into(x));
      else if (isType(v)) into(v);
    }
  }
}

function isType(v: unknown): v is IrType {
  return v !== null && typeof v === "object" && typeof (v as { kind?: unknown }).kind === "string";
}

/** The shapes to mark. */
export function carryingShapes(functions: readonly IrFunction[], shapes: Shapes, armsOf: (unionId: string) => readonly IrType[], asked: (node: object) => string | undefined): Set<string> {
  const filled = new Set<string>();
  const shown = new Set<string>();
  for (const fn of functions) {
    const p = fn.params[0]?.type;
    if (p?.kind === "record" && READER.test(fn.name)) shown.add(p.shapeId);
    eachNode(fn.body, (e) => {
      const kind = e["kind"] as string;
      const fills = (t: IrType): void => shapesIn(t, shapes, armsOf, filled, shown);
      const shows = (t: IrType): void => shapesIn(t, shapes, armsOf, shown, filled);
      if (FILLS.has(kind)) fills(e["type"] as IrType);
      else if (SHOWS.has(kind)) shows((e["value"] as IrExpr).type);
      else if (kind === "jsUnview" && e["takesNew"] !== undefined) fills(e["type"] as IrType);
      else if (kind === "genResume" && e["dropRead"] !== undefined) fills((e["dropRead"] as { valueT: IrType }).valueT);
      else if (kind === "libCall" && e["fn"] === "emitter.emit") for (const a of (e["args"] as IrExpr[]).slice(2)) shows(a.type);
      const at = asked(e);
      if (at !== undefined) shown.add(at);
    });
  }
  return new Set([...filled].filter((id) => shown.has(id) && canCarry(shapes.get(id)!)));
}

const local = (id: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId: id, type, loc });
const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const lib = (fn: string, args: IrExpr[], type: IrType, loc: SrcLoc): IrExpr => ({ kind: "libCall", fn, args, type, loc }) as IrExpr;

/** The walk over the dynamic object `c` that answers what the helper does,
 * or null for one that does not read keys. */
function answerOf(fn: IrFunction, c: IrExpr): IrExpr | null {
  const { loc } = fn;
  const family = READER.exec(fn.name)?.[1];
  const list = (walk: string): IrExpr => ({ kind: "dynCheck", value: lib(walk, [c], DYN, loc), type: fn.returnType, loc });
  const param = (i: number): IrExpr => local(fn.params[i]!.localId, fn.params[i]!.type, loc);
  switch (family) {
    case "obj.keys": return list("dyn.objKeys");
    case "obj.values": return list("dyn.objValues");
    case "obj.entries": return list("dyn.objEntries");
    case "obj.hasOwn": return lib("dyn.hasOwn", [c, param(1)], BOOL, loc);
    case "view":
    case "jsin.rec": return { kind: "jsMarshal", value: c, type: JSVAL, loc };
    case "util.insp": return lib("insp.dyn", [c, param(1), param(2)], STRING, loc);
    // (a keyed read answers a declared field's type: none here)
    case "rec.other": return fn.returnType.kind === "bool" ? lib("dyn.hasKey", [c, param(1)], BOOL, loc) : null;
    default: return null;
  }
}

/** The statement that answers for a value with such keys, or null. For a type
 * without fields TypeScript can infer `never` for the values of
 * Object.values and entries, which has no slot of its own (a number's). A list
 * that does not fit it is not answered here: the helper's own body gives the
 * empty one it always gave. */
function answerStmt(fn: IrFunction, c: IrExpr, shapes: Shapes): IrStmt | null {
  const { loc } = fn;
  const value = answerOf(fn, c);
  if (value === null) return null;
  const give: IrStmt = { kind: "return", value, loc };
  if (!/^%obj\.(values|entries)\./.test(fn.name) || fn.returnType.kind !== "array" || value.kind !== "dynCheck") return give;
  const elem = fn.returnType.elem;
  const held = fn.name.startsWith("%obj.values") ? elem : elem.kind === "record" ? shapes.get(elem.shapeId)?.fields.find((f) => f.name === "1")?.type : undefined;
  if (held?.kind === "dyn" || held?.kind === "jsval") return give;
  const list = value.value;
  return { kind: "if", cond: { kind: "jsFits", value: { kind: "jsMarshal", value: list, type: JSVAL, loc }, target: fn.returnType, type: BOOL, loc }, then: [give], else_: null, loc };
}

/** `const c = recordExtras(r); if (c !== undefined) <then>` in front of the
 * function's body. */
function askFirst(fn: IrFunction, shapeId: string, then: (c: IrExpr) => IrStmt): void {
  const { loc } = fn;
  const id = "carried.0";
  const c = local(id, DYN, loc);
  const r = local(fn.params[0]!.localId, fn.params[0]!.type, loc);
  fn.locals.push({ id, name: "carried", type: DYN, mutable: false });
  fn.body.unshift(
    { kind: "varDecl", localId: id, init: { kind: "recordExtras", obj: r, shapeId, type: DYN, loc }, loc },
    { kind: "if", cond: { kind: "dynTest", test: "undefined", negated: true, value: c, type: BOOL, loc }, then: [then(c)], else_: null, loc },
  );
}

/** Finds the shapes, finishes the helpers and answers the shapes to mark. */
export function carryKeysPass(L: Lowerer, functions: IrFunction[]): void {
  const shapes = L.shapes;
  const siteOf = (n: object): CarrySite | undefined => L.carrySites.get(n);
  const set = carryingShapes(functions, shapes, (id) => L.unions.get(id)?.arms ?? [], (n) => {
    const t = siteOf(n)?.recv.type;
    return t?.kind === "record" ? t.shapeId : undefined;
  });
  if (set.size === 0) return;
  for (const id of set) L.carryingShapes.add(id);
  const made = new Map<string, string>();
  /** A helper of this pass's own, over the record `r.0`. */
  const helper = (key: string, shapeId: string, more: { id: string; type: IrType }[], returnType: IrType, loc: SrcLoc, body: (r: IrExpr) => IrStmt[], then: (c: IrExpr) => IrStmt): string => {
    const hit = made.get(key);
    if (hit !== undefined) return hit;
    const name = `%carried.${key.split(":")[0]!}.${made.size}`;
    made.set(key, name);
    const type: IrType = { kind: "record", shapeId };
    const ps = [{ id: "r.0", type }, ...more];
    const fn: IrFunction = {
      name, returnType, loc,
      params: ps.map((p) => ({ localId: p.id, name: p.id.slice(0, -2), type: p.type })),
      locals: ps.map((p) => ({ id: p.id, name: p.id.slice(0, -2), type: p.type, mutable: false })),
      body: body(local("r.0", type, loc)),
    };
    askFirst(fn, shapeId, then);
    added.push(fn);
    return name;
  };
  const added: IrFunction[] = [];
  const replace = (e: Record<string, unknown>, by: IrExpr): void => {
    for (const k of Object.keys(e)) delete e[k];
    Object.assign(e, by);
  };
  for (const fn of functions) {
    eachNode(fn.body, (e) => {
      const site = siteOf(e);
      if (site !== undefined && site.recv.type.kind === "record" && set.has(site.recv.type.shapeId)) {
        const loc = e["loc"] as SrcLoc;
        const callee = helper(`has:${site.recv.type.shapeId}`, site.recv.type.shapeId, [{ id: "k.0", type: STRING }], BOOL, loc,
          () => [{ kind: "return", value: { kind: "boolLit", value: false, type: BOOL, loc }, loc }],
          (c) => ({ kind: "return", value: lib("dyn.hasKey", [c, local("k.0", STRING, loc)], BOOL, loc), loc }));
        replace(e, { kind: "call", callee, args: [site.recv, { kind: "strLit", value: site.key, type: STRING, loc }], type: BOOL, loc });
      } else if (e["kind"] === "typedIntegrity") {
        const node = e as unknown as IrExpr & { kind: "typedIntegrity" };
        const t = node.value.type;
        if (t.kind !== "record" || !set.has(t.shapeId)) return;
        const { loc, level } = node;
        const callee = helper(`raise:${t.shapeId}:${level}`, t.shapeId, [], node.type, loc,
          (r) => [{ kind: "return", value: { kind: "typedIntegrity", value: r, level, type: node.type, loc }, loc }],
          (c) => ({ kind: "exprStmt", expr: lib("om.integrity", [{ kind: "jsMarshal", value: c, type: JSVAL, loc }, num(level, loc)], JSVAL, loc), loc }));
        replace(e, { kind: "call", callee, args: [node.value], type: node.type, loc });
      } else if (e["kind"] === "typedLevel") {
        // The object's own level: it can have been frozen from dynamic code.
        const node = e as unknown as IrExpr & { kind: "typedLevel" };
        const t = node.value.type;
        if (t.kind !== "record" || !set.has(t.shapeId) || node.defined !== undefined || node.anyDefined === true) return;
        const { loc } = node;
        const callee = helper(`level:${t.shapeId}`, t.shapeId, [], F64, loc,
          (r) => [{ kind: "return", value: { kind: "typedLevel", value: r, type: F64, loc }, loc }],
          (c) => {
            const is = (level: number): IrExpr => lib("om.isIntegrity", [{ kind: "jsMarshal", value: c, type: JSVAL, loc }, num(level, loc)], BOOL, loc);
            const pick = (cond: IrExpr, then: IrExpr, else_: IrExpr): IrExpr => ({ kind: "ternary", cond, then, else_, type: F64, loc });
            return { kind: "return", value: pick(is(2), num(3, loc), pick(is(1), num(2, loc), pick(is(0), num(0, loc), num(1, loc)))), loc };
          });
        const level: IrExpr = { kind: "call", callee, args: [node.value], type: F64, loc };
        replace(e, node.nonzero === true ? { kind: "bin", op: ">", left: level, right: num(0, loc), type: BOOL, loc } : level);
      }
    });
    const p = fn.params[0]?.type;
    if (p?.kind !== "record" || !set.has(p.shapeId)) continue;
    const answer = answerStmt(fn, local("carried.0", DYN, fn.loc), shapes);
    if (answer !== null) askFirst(fn, p.shapeId, () => answer);
    // What isSealed and isFrozen ask besides the level: 2, a writable property.
    if (L.retagHelpers.get(`ti.p:${p.shapeId}`) === fn.name) askFirst(fn, p.shapeId, () => ({ kind: "return", value: num(2, fn.loc), loc: fn.loc }));
  }
  functions.push(...added);
}

/** The finished module's shapes, with the marks. */
export function stampCarries(L: Lowerer, records: IrRecordShape[]): IrRecordShape[] {
  return L.carryingShapes.size === 0 ? records : records.map((r) => (L.carryingShapes.has(r.id) ? { ...r, carries: true as const } : r));
}
