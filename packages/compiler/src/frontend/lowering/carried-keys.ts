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
 * and does the same to every copy of such a value (carried-copies.ts). Where a
 * copy or a reader cannot keep the keys, no shape is marked: a value whose
 * readers see keys that its copies lack would be worse than one without. The
 * same where a value is copied that Node shares and something in the program
 * can change an object's keys later (changesKeys).
 *
 * With no such shape it changes nothing, so that program's module is what it
 * was. It registers and reports no types (lowering-rounds.ts): a type it
 * needs is one the program has.
 *
 * What makes a record out of another, and what reads one: carried-helpers.ts. */
import {
  BOOL, DYN, F64, JSVAL, STRING,
  type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, type SrcLoc,
} from "../../ir/nodes.js";
import {
  canCarry, changesKeys, checked, convertsHeld, copyOnto, emptyDyn, helperCopy, lossIn, standsForSource, writeAll, writeNamed,
  type CarryCopy, type CarryFacts, type CopyAt,
} from "./carried-copies.js";
import { RECORD_COPIES, RECORD_READERS } from "./carried-helpers.js";
import type { Lowerer } from "./lowerer.js";

/** The IR kinds that turn a dynamic value into a typed one, and those that
 * show a typed value's keys without a helper. */
const FILLS = new Set(["dynCheck", "jsExit"]);
const SHOWS = new Set(["dynFrom", "jsMarshal", "jsonStringify"]);

/** The helpers that read a record's keys, by family; the record is their
 * first parameter, the inspect helper's too. */
const READER = new RegExp(`^%(${[...RECORD_READERS, ...Object.keys(RECORD_COPIES).filter((f) => RECORD_COPIES[f] === "carries")].join("|").replaceAll(".", "\\.")})\\.\\d+$`);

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

/** The shapes to mark, and the copies to finish; no shape where one of the
 * copies or readers cannot keep the keys. */
export function carryingShapes(functions: readonly IrFunction[], L: CarryFacts): { set: Set<string>; copies: CopyAt[] } {
  const { shapes } = L;
  const armsOf = (id: string): readonly IrType[] => L.unions.get(id)?.arms ?? [];
  const filled = new Set<string>();
  const shown = new Set<string>();
  const copied = new Set(L.carryRests);
  const copies: CopyAt[] = [];
  const lists: IrFunction[] = [];
  /** The shapes handed to dynamic code, and whether it hands values back as
   * copies; whether anything changes the keys of an object made earlier. */
  const crossed = new Set<string>();
  let converts = false;
  let changes = false;
  const shapeIds = (t: IrType): string[] =>
    t.kind === "record" ? [t.shapeId] : t.kind === "union" ? armsOf(t.unionId).flatMap(shapeIds) : [];
  const found = new Set<string>();
  const sourcesOf = (lit: CarryCopy): string[] => lit.sources.flatMap((s) => shapeIds(s.recv.type)).filter((id) => canCarry(shapes.get(id)));
  for (const fn of functions) {
    const p = fn.params[0]?.type;
    if (p?.kind === "record" && READER.test(fn.name)) {
      shown.add(p.shapeId);
      if (/^%obj\.(values|entries)\./.test(fn.name) && canCarry(shapes.get(p.shapeId)) && !holdsAny(fn, shapes)) lists.push(fn);
    }
    if (/^%([a-z]+\.)*(width|capture|merge|declmerge|assign)\.\d+$/.test(fn.name)) for (const q of fn.params) shapeIds(q.type).forEach((id) => copied.add(id));
    if (/^%(view|jsin\.rec)\./.test(fn.name)) for (const q of fn.params) shapesIn(q.type, shapes, armsOf, crossed, new Set());
    const copy = helperCopy(fn, shapes);
    if (copy !== null) copies.push(copy);
    eachNode(fn.body, (e) => {
      const kind = e["kind"] as string;
      const fills = (t: IrType): void => shapesIn(t, shapes, armsOf, filled, shown);
      const shows = (t: IrType): void => shapesIn(t, shapes, armsOf, shown, filled);
      changes ||= changesKeys(e);
      if (kind === "dynFrom" || kind === "jsMarshal") shapesIn((e["value"] as IrExpr).type, shapes, armsOf, crossed, new Set());
      if (FILLS.has(kind) || kind === "jsUnview") {
        const into = new Set<string>();
        shapesIn(e["type"] as IrType, shapes, armsOf, into, new Set());
        converts ||= convertsHeld(e, into, shapes);
      }
      if (FILLS.has(kind)) {
        fills(e["type"] as IrType);
        const v = e["value"] as IrExpr | undefined;
        if (v?.kind === "seqExpr" && v.result.kind === "libCall" && v.result.fn === "dyn.assignAll") {
          const from: string[] = [];
          eachNode(v.stmts, (x) => { if (x["kind"] === "dynFrom") from.push(...shapeIds((x["value"] as IrExpr).type).filter((id) => canCarry(shapes.get(id)))); });
          copies.push({ from, to: e["type"] as IrType, merged: true });
        }
      }
      else if (SHOWS.has(kind)) shows((e["value"] as IrExpr).type);
      else if (kind === "jsUnview" && e["takesNew"] !== undefined) fills(e["type"] as IrType);
      else if (kind === "genResume" && e["dropRead"] !== undefined) fills((e["dropRead"] as { valueT: IrType }).valueT);
      else if (kind === "libCall" && e["fn"] === "emitter.emit") for (const a of (e["args"] as IrExpr[]).slice(2)) shows(a.type);
      else if (kind === "recordGet" && e["spreadCopy"] === true) copied.add(e["shapeId"] as string);
      else if (e["carry"] !== undefined) {
        const lit = L.carryCopies[e["carry"] as number]!;
        found.add(lit.at);
        copies.push({ from: sourcesOf(lit), to: e["type"] as IrType, lit, node: e });
      }
      const at = L.carrySites.get(e)?.recv.type;
      if (at?.kind === "record") shown.add(at.shapeId);
    });
  }
  for (const lit of L.carryCopies) if (!found.has(lit.at)) copies.push({ from: sourcesOf(lit), to: lit.to, gone: true });
  // A copy of a filled value is filled too, and shows its source's keys where
  // its own are read or its type names some.
  for (let size = -1; size !== filled.size + shown.size;) {
    size = filled.size + shown.size;
    for (const c of copies) {
      if (c.from.some((id) => filled.has(id))) shapesIn(c.to, shapes, armsOf, filled, shown);
      if (c.to.kind !== "record" || !canCarry(shapes.get(c.to.shapeId)) || shown.has(c.to.shapeId)) c.from.forEach((id) => shown.add(id));
    }
  }
  const set = new Set([...filled].filter((id) => shown.has(id) && canCarry(shapes.get(id))));
  const mine = copies.filter((c) => c.from.some((id) => set.has(id)));
  const shared = mine.some(standsForSource) || (converts && [...set].some((id) => crossed.has(id)));
  const lost = L.carryLost || (changes && shared) || lists.some((fn) => set.has((fn.params[0]!.type as { shapeId: string }).shapeId)) ||
    mine.some((c) => lossIn(L, c, (id) => shown.has(id) || copied.has(id)) !== null);
  return lost ? { set: new Set(), copies: [] } : { set, copies: mine };
}

/** Can the list `fn` (Object.values or entries) answers hold any value? For
 * a type without fields TypeScript can infer `never` for them, which has no
 * slot of its own (a number's). */
function holdsAny(fn: IrFunction, shapes: Shapes): boolean {
  if (fn.returnType.kind !== "array") return false;
  const { elem } = fn.returnType;
  const held = fn.name.startsWith("%obj.values") ? elem : elem.kind === "record" ? shapes.get(elem.shapeId)?.fields.find((f) => f.name === "1")?.type : undefined;
  return held?.kind === "dyn" || held?.kind === "jsval";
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
    case "assert.deq": return lib("dyn.deepEqual", [c, { kind: "recordExtras", obj: param(1), shapeId: (fn.params[1]!.type as { shapeId: string }).shapeId, type: DYN, loc }], BOOL, loc);
    case "obj.hasOwn": return lib("dyn.hasOwn", [c, param(1)], BOOL, loc);
    case "view":
    case "jsin.rec": return { kind: "jsMarshal", value: c, type: JSVAL, loc };
    case "util.insp": return lib("insp.dyn", [c, param(1), param(2)], STRING, loc);
    // (a keyed read answers a declared field's type: none here)
    case "rec.other": return fn.returnType.kind === "bool" ? lib("dyn.hasKey", [c, param(1)], BOOL, loc) : null;
    default: return null;
  }
}

/** The statement that answers for a value with such keys, or null. */
function answerStmt(fn: IrFunction, c: IrExpr): IrStmt | null {
  const { loc } = fn;
  const value = answerOf(fn, c);
  if (value === null) return null;
  const give: IrStmt = { kind: "return", value, loc };
  // A key it lacks: the helper's own body asks for the prototype's names.
  return fn.name.startsWith("%rec.other") ? { kind: "if", cond: value, then: [{ kind: "return", value: { kind: "boolLit", value: true, type: BOOL, loc }, loc }], else_: null, loc } : give;
}

/** `const c = recordExtras(<parameter i>); if (c !== undefined) <then>`. */
function asked(fn: IrFunction, i: number, shapeId: string, then: (c: IrExpr) => IrStmt[], obj?: IrExpr): IrStmt[] {
  const { loc } = fn;
  const id = `carried${fn.locals.length}.0`;
  const c = local(id, DYN, loc);
  fn.locals.push({ id, name: id.slice(0, -2), type: DYN, mutable: false });
  return [
    { kind: "varDecl", localId: id, init: { kind: "recordExtras", obj: obj ?? local(fn.params[i]!.localId, fn.params[i]!.type, loc), shapeId, type: DYN, loc }, loc },
    { kind: "if", cond: { kind: "dynTest", test: "undefined", negated: true, value: c, type: BOOL, loc }, then: then(c), else_: null, loc },
  ];
}

/** The question in front of the function's body. */
function askFirst(fn: IrFunction, shapeId: string, then: (c: IrExpr) => IrStmt): void {
  fn.body.unshift(...asked(fn, 0, shapeId, (c) => [then(c)]));
}

/** The copy's own part of a helper that copies. */
function finishHelper(L: Lowerer, fn: IrFunction, set: ReadonlySet<string>): void {
  const { loc } = fn;
  const to = L.shapes.get((fn.returnType as { shapeId: string }).shapeId)!;
  if (/^%rec\.(width|capture)\./.test(fn.name)) {
    askFirst(fn, (fn.params[0]!.type as { shapeId: string }).shapeId, (c) => ({ kind: "return", value: checked(c, fn.returnType, loc), loc }));
    return;
  }
  const merge = fn.name.startsWith("%rec.merge.");
  fn.params.forEach((p, i) => {
    if (p.type.kind !== "record" || !set.has(p.type.shapeId) || (!merge && i === 0)) return;
    const t = merge ? local("out.0", fn.returnType, loc) : local(fn.params[0]!.localId, fn.returnType, loc);
    const copy = asked(fn, i, p.type.shapeId, (c) => {
      if (to.indexValue !== undefined) return writeAll(fn, i, t, to, c, loc);
      if (to.fields.length > 0) return writeNamed(t, to, c, new Set(), loc);
      return [{ kind: "exprStmt", expr: lib("dyn.assign", [{ kind: "recordExtras", obj: t, shapeId: to.id, type: DYN, loc }, c], DYN, loc), loc }];
    });
    const at = merge ? fn.body.indexOf(L.carryAnchors.get(`${fn.name} ${p.localId}`)!) + 1 : 0;
    fn.body.splice(at, 0, ...copy);
  });
}

/** A function that makes the literal's copy: its parameters are the sources,
 * then, for a type with fields, the literal itself. */
function literalCopy(L: Lowerer, at: CopyAt, set: ReadonlySet<string>, name: string, loc: SrcLoc): IrFunction {
  const to = at.to.kind === "record" ? L.shapes.get(at.to.shapeId) : undefined;
  const named = to !== undefined && to.fields.length > 0;
  const ps = [...at.lit!.sources.map((s, i) => ({ localId: `s${i}.0`, name: `s${i}`, type: s.recv.type })), ...(named ? [{ localId: "t.0", name: "t", type: at.to }] : [])];
  const fn: IrFunction = { name, returnType: at.to, loc, params: ps, locals: ps.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })), body: [] };
  const t = named ? local("t.0", at.to, loc) : local("o.0", DYN, loc);
  if (!named) {
    fn.locals.push({ id: "o.0", name: "o", type: DYN, mutable: false });
    fn.body.push({ kind: "varDecl", localId: "o.0", init: emptyDyn(loc), loc });
  }
  at.lit!.sources.forEach((s, i) => {
    const copy = (shapeId: string, obj?: IrExpr): IrStmt[] =>
      asked(fn, i, shapeId, (c) => (named ? writeNamed(t, to, c, s.later, loc) : [{ kind: "exprStmt", expr: copyOnto(t, c, loc), loc }]), obj);
    const type = s.recv.type;
    if (type.kind === "record") fn.body.push(...copy(type.shapeId));
    else if (type.kind === "union") {
      const u = local(ps[i]!.localId, type, loc);
      L.unions.get(type.unionId)!.arms.forEach((arm, tag) => {
        if (arm.kind !== "record" || !set.has(arm.shapeId)) return;
        fn.body.push({
          kind: "if", cond: { kind: "unionIsTag", unionId: type.unionId, tag, negated: false, value: u, type: BOOL, loc },
          then: copy(arm.shapeId, { kind: "unionNarrow", unionId: type.unionId, tag, value: u, type: arm, loc }), else_: null, loc,
        });
      });
    }
  });
  fn.body.push({ kind: "return", value: named ? t : at.to.kind === "jsval" ? { kind: "jsMarshal", value: t, type: JSVAL, loc } : checked(t, at.to, loc), loc });
  return fn;
}

/** Finds the shapes, finishes the helpers and answers the shapes to mark. */
export function carryKeysPass(L: Lowerer, functions: IrFunction[]): void {
  const siteOf = (n: object): CarrySite | undefined => L.carrySites.get(n);
  const { set, copies } = carryingShapes(functions, L);
  for (const fn of functions) if (L.carryCopies.length > 0) eachNode(fn.body, (e) => delete e["carry"]);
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
  const copyHelper = (at: CopyAt, loc: SrcLoc): string => {
    const make = literalCopy(L, at, set, `%carried.copy.${made.size}`, loc);
    made.set(make.name, make.name);
    added.push(make);
    return make.name;
  };
  const literals = new Map(copies.flatMap((c) => (c.node === undefined ? [] : [[c.node, c] as const])));
  for (const fn of functions) {
    eachNode(fn.body, (e) => {
      const copy = literals.get(e);
      if (e["kind"] === "jsOp" && copy !== undefined) {
        replace(e, { kind: "call", callee: copyHelper(copy, e["loc"] as SrcLoc), args: copy.lit!.sources.map((s) => s.recv), type: JSVAL, loc: e["loc"] as SrcLoc });
      } else if (e["kind"] === "recordLit") {
        // Every value of the shape is made with its dynamic object, so that
        // Object.assign and dynamic code can add to one written `{}`.
        const node = e as unknown as IrExpr & { kind: "recordLit" };
        const { loc, type } = node;
        const named = node.fields.some((f) => f.drop !== true);
        if (copy === undefined && (named || type.kind !== "record" || !set.has(type.shapeId))) return;
        let value: IrExpr = named ? { ...node } : checked(emptyDyn(loc), type, loc);
        if (copy !== undefined) {
          value = { kind: "call", callee: copyHelper(copy, loc), args: [...copy.lit!.sources.map((s) => s.recv), ...(named ? [value] : [])], type, loc };
        }
        const first = named ? [] : node.fields.map((f): IrStmt => ({ kind: "exprStmt", expr: f.value, loc }));
        replace(e, first.length === 0 ? value : { kind: "seqExpr", stmts: first, result: value, type, loc });
        return;
      }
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
    if (READER.test(fn.name)) askFirst(fn, p.shapeId, (c) => answerStmt(fn, c) ?? { kind: "block", body: [], loc: fn.loc });
    // What isSealed and isFrozen ask besides the level: 2, a writable property.
    if (L.retagHelpers.get(`ti.p:${p.shapeId}`) === fn.name) askFirst(fn, p.shapeId, () => ({ kind: "return", value: num(2, fn.loc), loc: fn.loc }));
  }
  for (const c of copies) if (c.fn !== undefined) finishHelper(L, c.fn, set);
  functions.push(...added);
}

/** The finished module's shapes, with the marks. */
export function stampCarries(L: Lowerer, records: IrRecordShape[]): IrRecordShape[] {
  return L.carryingShapes.size === 0 ? records : records.map((r) => (L.carryingShapes.has(r.id) ? { ...r, carries: true as const } : r));
}
