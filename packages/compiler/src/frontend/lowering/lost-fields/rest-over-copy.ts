/* An object rest that takes every declared field of a record (GH #312,
 * SEMANTICS.md S125).
 *
 * `const { n, ...r } = q` with `q: { n: number }` leaves no declared field,
 * so the rest is an empty object. But `q` may be a copy of an object with
 * more fields (`const q: { n: number } = { n: 1, e: 2 }` through a binding):
 * JavaScript's `q` is that object, and its rest is `{ e: 2 }`.
 *
 * So the rest asks the copy for its original (IR `copyOrigin`, thenables/
 * copy-origins.ts), back to the first one, and takes that one's own
 * properties but the taken ones, as they are at that moment, in its key
 * order. An object that is no copy keeps the empty rest.
 *
 * This is on in a lowering of its own (LowererMode.lostFields), made only for
 * a program where some copy could lose a field to such a rest (`shownLoss`,
 * asked of the finished plain lowering) and used only if it is as whole as
 * the plain one (lowering-choice.ts). What it cannot carry (a function or a
 * Map with no dynamic form, a getter that may stop the program, a class field
 * that may not be there), or a use of the rest that could stop the program for
 * what it now holds (rest-uses.ts), makes it give up: the program stays the
 * plain one. */
import { accessorSlotProp, BOOL, DYN, F64, type IrExpr, type IrFunction, type IrStmt, type IrType, JSVAL, type SrcLoc, STRING, typeKey, UNDEFINED_T } from "../../../ir/nodes.js";
import { accessorEnumBlocker, accessorMemberOrder } from "../accessor-members.js";
import { builtField, isBuiltAs } from "../class-construction.js";
import { copiedByRest } from "../class-rest.js";
import { chainOf } from "../class-views.js";
import type { ClassInfo } from "../classes/class-info.js";
import { plainFieldPresent } from "../exprs/holes.js";
import { isUndefExpr } from "../exprs/undef-values.js";
import { liftField } from "../island-views/slots.js";
import type { Lowerer } from "../lowerer.js";
import { arrLen, assign, bin, decl, type Field, getF, ifThen, not, num, ret, STRS, whileLoop } from "../record-order/ir.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { noteSpreadRead } from "../record-order/live.js";
import { fastPresent, orderedShape, orderFields } from "../record-order/shape.js";
import { addedFields, mayLackField, subclassesOf } from "../rest-keys.js";
import { HelperFn, type VarRef } from "../thenables/helper-fn.js";
import { isCopyOf, noteOriginal, originalOf } from "../thenables/stored-then.js";
import type { Carried } from "./carried.js";
import { PlainCode } from "./plain-code.js";
import { Copies, someLoses, type TakesAll } from "./detect.js";
import { usesFit } from "./rest-uses.js";

type Obj = IrType & { kind: "record" | "object" };
type Pending = { fn: IrFunction; from: Obj; known: ReadonlySet<string>; top: boolean };

type Own = Carried & { readonly asks: Set<string>; readonly getters: Set<string> };

interface Rests {
  /** Every such rest of this pass. */
  readonly uses: TakesAll[];
  /** The helpers called so far, by source type and taken keys. */
  readonly helpers: Map<string, string>;
  /** Those of them without a body yet. */
  readonly pending: Pending[];
  /** What each helper takes itself, the helpers it asks, and the getters it
   * can run, which may throw. */
  readonly carried: Map<string, Own>;
  /** Something cannot be carried. */
  gaveUp: boolean;
}

const registry = new WeakMap<Lowerer, Rests>();

function restsOf(L: Lowerer): Rests {
  let r = registry.get(L);
  if (r === undefined) registry.set(L, (r = { uses: [], helpers: new Map(), pending: [], carried: new Map(), gaveUp: false }));
  return r;
}

/** The rest of a record of type `from` whose every declared field `known`
 * names: `empty`, the plain lowering's empty object, or what the copy's
 * original has more. */
export function restOverCopy(L: Lowerer, empty: IrExpr, from: IrType & { kind: "record" }, known: ReadonlySet<string>, src: () => IrExpr): IrExpr {
  if (!L.sharedDynamic || L.engine) return empty;
  restsOf(L).uses.push({ from, known });
  if (!L.lostFields) return empty;
  return { kind: "call", callee: helperFor(L, from, known, true, empty.loc), args: [src(), empty], type: DYN, loc: empty.loc };
}

/** `%rest.over.<n>(copy, empty)`, or `%rest.own.<n>(original)`: declared
 * here, given its body by `fillRests`, when every copy is known. */
function helperFor(L: Lowerer, from: Obj, known: ReadonlySet<string>, top: boolean, loc: SrcLoc): string {
  const rests = restsOf(L);
  const key = JSON.stringify([top, typeKey(from), [...known].sort()]);
  const hit = rests.helpers.get(key);
  if (hit !== undefined) return hit;
  const name = `%rest.${top ? "over" : "own"}.${rests.helpers.size}`;
  rests.helpers.set(key, name);
  rests.carried.set(name, { fields: new Map(), keyed: [], asks: new Set(), getters: new Set() });
  const fn: IrFunction = { name, params: [], returnType: DYN, locals: [], body: [], loc };
  L.liftedFns.push(fn);
  rests.pending.push({ fn, from, known, top });
  return name;
}

/** Gives the helpers their bodies. Before the views are made, so that the
 * values they carry get theirs like any other. */
export function fillRests(L: Lowerer, functions: () => readonly IrFunction[]): void {
  const rests = restsOf(L);
  if (rests.pending.length === 0) return;
  const all = functions();
  const copies = new Copies(L, all);
  const code = new PlainCode(all);
  for (let p = rests.pending.pop(); p !== undefined; p = rests.pending.pop()) {
    const { fn, from, known, top } = p;
    const { loc } = fn;
    const at = new HelperFn(L, fn.name, { closures: 0, locals: 0 }, loc);
    const params = (top ? [from, DYN] : [from]).map((t, i) => at.local(`p${i}`, t));
    const v = at.ref(params[0]!);
    const carried = rests.carried.get(fn.name)!;
    fn.params = params.map((l) => ({ localId: l.id, name: l.name, type: l.type }));
    fn.body = [
      ...originals(copies, from).map((a) => {
        const n = noteOriginal(L, from, a);
        const callee = helperFor(L, a, known, false, loc);
        carried.asks.add(callee);
        const own: IrExpr = { kind: "call", callee, args: [originalOf(v, n, a)], type: DYN, loc };
        return ifThen(isCopyOf(v, n), [ret(own, loc)], loc);
      }),
      ...(top ? [ret(at.ref(params[1]!), loc)] : new OwnWalk(L, all, code, at, known, carried).stmts(v)),
    ];
    fn.locals = at.locals;
    fn.throwsOnlyAs = [...carried.asks, ...carried.getters];
  }
}

/** The helper `name` and all it asks. */
function askedBy({ carried }: Rests, name: string): ReadonlySet<string> {
  const asked = new Set([name]);
  for (const helper of asked) for (const next of carried.get(helper)!.asks) asked.add(next);
  return asked;
}

/** What the rest that `%rest.over.<n>` answers can carry; null for any other
 * function. */
export function carriedBy(L: Lowerer, name: string): Carried | null {
  const rests = restsOf(L);
  const { carried } = rests;
  if (!name.startsWith("%rest.over.") || !carried.has(name)) return null;
  const keyed = new Map<string, IrType>();
  const fields = new Map<string, Map<string, IrType>>();
  for (const helper of askedBy(rests, name)) {
    const own = carried.get(helper)!;
    for (const t of own.keyed) keyed.set(typeKey(t), t);
    for (const [field, types] of own.fields) {
      let had = fields.get(field);
      if (had === undefined) fields.set(field, (had = new Map()));
      for (const t of types) had.set(typeKey(t), t);
    }
  }
  return { fields: new Map([...fields].map(([field, types]) => [field, [...types.values()]])), keyed: [...keyed.values()] };
}

/** The types an object of type `t` can be a direct copy of. */
function originals(copies: Copies, t: Obj): Obj[] {
  return [...new Map(copies.sources(t).map((from) => [typeKey(from), from as Obj])).values()];
}

/** The body that builds the rest of an object from its own properties. */
class OwnWalk {
  private readonly out: VarRef;
  private readonly loc: SrcLoc;

  constructor(
    private readonly L: Lowerer,
    private readonly functions: readonly IrFunction[],
    private readonly code: PlainCode,
    private readonly fn: HelperFn,
    private readonly known: ReadonlySet<string>,
    private readonly carried: Own,
  ) {
    this.loc = fn.loc;
    this.out = fn.ref(fn.local("out", JSVAL, true));
  }

  stmts(v: VarRef): IrStmt[] {
    const { loc } = this;
    return [
      decl(this.out.localId, { kind: "jsOp", op: "objLit", args: [], type: JSVAL, loc }, loc),
      ...(v.type.kind === "record" ? this.ofRecord(v, v.type.shapeId) : this.ofInstance(v, v.type as IrType & { kind: "object" })),
      this.done(),
    ];
  }

  private done(): IrStmt {
    return ret({ kind: "dynFromJsval", value: this.out, type: DYN, loc: this.loc }, this.loc);
  }

  private giveUp(): IrStmt[] {
    restsOf(this.L).gaveUp = true;
    return [];
  }

  /** Adds an own property of the rest. (A spread, not a store: nothing but
   * this function holds the object, and S125 judges stores.) */
  private put(key: IrExpr, value: IrExpr): IrStmt {
    const { loc } = this;
    const one: IrExpr = { kind: "jsOp", op: "objLit", args: [{ kind: "jsMarshal", value: key, type: JSVAL, loc }, value], type: JSVAL, loc };
    return assign(this.out.localId, { kind: "jsOp", op: "objSpread", args: [this.out, one], type: JSVAL, loc }, loc);
  }

  /** Notes that the rest can have the property `name` of type `type`. */
  private note(name: string, type: IrType): void {
    const { fields } = this.carried;
    const had = fields.get(name);
    if (had === undefined) fields.set(name, [type]);
    else had.push(type);
  }

  private name(name: string): IrExpr {
    return { kind: "strLit", value: name, type: STRING, loc: this.loc };
  }

  /** Adds the property `name` with what `read` gives, read once. A slot of a
   * type without `undefined` may hold it for a key a checked value lacked
   * (SEMANTICS.md S119 (i)): then the rest has no such key either. (It has
   * none too where the program cannot tell: other readers stop there, but
   * this read is one the program without it did not make.) */
  private putRead(name: string, read: IrExpr): IrStmt[] {
    const { loc } = this;
    this.note(name, read.type);
    if (plainFieldPresent(read, loc) === null) return [this.put(this.name(name), liftField(this.L, read, name, loc))];
    const held = this.fn.ref(this.fn.local("f", read.type));
    return [
      decl(held.localId, read, loc),
      ifThen(not({ kind: "libCall", fn: "undef.fieldMaybeAbsent", args: [isUndefExpr(held, false, loc)], type: BOOL, loc }, loc), [this.put(this.name(name), liftField(this.L, held, name, loc))], loc),
    ];
  }

  private ofRecord(v: VarRef, shapeId: string): IrStmt[] {
    const { L, loc, known } = this;
    const shape = L.shapes.get(shapeId);
    if (shape === undefined || shape.tuple === true || shape.fields.some((f) => f.internal === true)) return this.giveUp();
    if (shape.fields.some((f) => accessorSlotProp(f.name) !== null)) {
      if (accessorEnumBlocker(shape) !== null) return this.giveUp();
      return accessorMemberOrder(shape).filter((name) => !known.has(name)).flatMap((name) => this.member(v, shape.fields, shapeId, name));
    }
    noteSpreadRead(L, v.type); // its keys' own order (GH #633)
    const each = (f: Field): IrStmt[] => (known.has(f.name) ? [] : this.putRead(f.name, getF(v, shapeId, f, loc)));
    const fast = orderFields(shape).flatMap((f) => {
      const present = f.optional === true && !known.has(f.name) ? fastPresent(f, v, shapeId, loc) : null;
      return present === null ? each(f) : [ifThen(present, each(f), loc)];
    });
    const index = shape.indexValue;
    if (index !== undefined) this.carried.keyed.push(index);
    const added = (key: IrExpr): IrStmt[] => {
      const k = this.fn.ref(this.fn.local("k", STRING));
      const value: IrExpr = { kind: "recordKeyGet", obj: v, shapeId, key: k, overflowOnly: true, type: index!, loc };
      const taken = [...known].map((name): IrExpr => ({ kind: "strEq", negated: false, left: k, right: this.name(name), type: BOOL, loc }));
      const put = [this.put(k, L.jsvalLiftExpr(value, loc))];
      return [decl(k.localId, key, loc), taken.length === 0 ? { kind: "block", body: put, loc } : ifThen(not(taken.reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc })), loc), put, loc)];
    };
    const local = (name: string, type: IrType): string => this.fn.local(name, type, true).id;
    const ordered = orderedShape(L, shapeId) !== null;
    const walk = orderedFieldStmts(L, v, shapeId, fast, each, local, loc, index === undefined ? undefined : added);
    if (index === undefined || ordered) return walk;
    // (No order of its own: the declared fields, then the added keys.)
    const keys = this.fn.ref(this.fn.local("ks", STRS));
    const i = local("i", F64);
    const at: IrExpr = { kind: "varRef", localId: i, type: F64, loc };
    return [
      ...walk,
      decl(keys.localId, { kind: "recordOvfKeys", obj: v, shapeId, type: STRS, loc } as IrExpr, loc),
      decl(i, num(0, loc), loc),
      whileLoop(bin("<", at, arrLen(keys, loc), loc), [
        ...added({ kind: "arrayGet", arr: keys, index: at, type: STRING, loc }),
        assign(i, bin("+", at, num(1, loc), loc), loc),
      ], loc),
    ];
  }

  /** A member of a record with accessors: its getter runs, once. */
  private member(v: VarRef, fields: readonly Field[], shapeId: string, name: string): IrStmt[] {
    const { loc } = this;
    // (A member that is data in one literal and a getter in another has a
    // field: dual-pass.ts makes the read run the getter.)
    const getters = this.code.inSlot(shapeId, `%get:${name}`);
    if (getters === null) return this.giveUp();
    for (const g of getters) this.carried.getters.add(g);
    const field = fields.find((f) => f.name === name);
    if (field !== undefined) return this.putRead(name, getF(v, shapeId, field, loc));
    const getter = fields.find((f) => f.name === `%get:${name}`);
    if (getter === undefined) {
      this.note(name, UNDEFINED_T);
      return [this.put(this.name(name), { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc })];
    }
    if (getter.type.kind !== "func" || getter.type.ret.kind === "void") return this.giveUp();
    return this.putRead(name, { kind: "callValue", callee: getF(v, shapeId, getter, loc), args: [], type: getter.type.ret, loc });
  }

  /** An instance: the fields of its class, a subclass included, root class
   * first. One still being built has only some of them, which nothing says:
   * its rest stays empty. */
  private ofInstance(v: VarRef, t: IrType & { kind: "object" }): IrStmt[] {
    const { L, loc } = this;
    const base = L.classes.get(t.className);
    if (base === undefined) return this.giveUp();
    const none = new Set<string>();
    const depth = (c: ClassInfo): number => chainOf(c).length;
    const classes = [...subclassesOf(L, base).filter((c) => addedFields(c, c.base!, none).length > 0).sort((a, b) => depth(b) - depth(a)), base];
    if (classes.some((c) => mayLackField(c)) || chainOf(base).some((c) => c.builtinError || c.builtinEmitter || c.builtinStream)) return this.giveUp();
    const built = builtField(L, this.functions, base);
    if (built === null) return this.giveUp();
    return classes.flatMap((c) => {
      const own: IrType = { kind: "object", className: c.def.name };
      const self: IrExpr = c === base ? v : { kind: "downcast", value: v, type: own, loc };
      const fields = new Map<string, IrType>();
      for (const at of chainOf(c)) {
        for (const f of at.fieldOrder) if (f.redeclared !== true && copiedByRest(f.name) && !fields.has(f.name)) fields.set(f.name, c.fields.get(f.name) ?? f.type);
      }
      const puts = [...fields].filter(([name]) => !this.known.has(name)).map(([name, type]) => {
        this.note(name, type);
        return this.put(this.name(name), liftField(L, { kind: "fieldGet", obj: self, className: c.def.name, field: name, type, loc }, name, loc));
      });
      const all = [ifThen(isBuiltAs(base, built, v, c, loc), puts, loc)];
      return c === base ? all : [ifThen({ kind: "instanceOf", value: v, className: c.def.name, type: BOOL, loc }, [...all, this.done()], loc)];
    });
  }
}

/** Can the rest helpers of the finished program reach a stop made for a value
 * without a dynamic form (class-views.ts fencedValue)? */
function reachesStop(functions: readonly IrFunction[]): boolean {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const reached = new Set(functions.map((f) => f.name).filter((name) => /^%rest\.(over|own)\.\d+$/.test(name)));
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const node = n as Record<string, unknown>;
    for (const k of ["callee", "fnName"]) if (typeof node[k] === "string") reached.add(node[k]);
    for (const [k, x] of Object.entries(node)) if (k !== "type" && k !== "loc") visit(x);
  };
  // (What is added on the way is gone through too.)
  for (const name of reached) {
    if (/^%fenced\.\d+$/.test(name)) return true;
    visit(byName.get(name)?.body);
  }
  return false;
}

/** What the finished pass says of its rests (LowerResult.lostFields). */
export function shownLoss(L: Lowerer, functions: readonly IrFunction[]): "shown" | "carried" | undefined {
  const rests = registry.get(L);
  if (rests === undefined) return undefined;
  if (L.lostFields) return rests.helpers.size === 0 || rests.gaveUp || reachesStop(functions) || !usesFit(L, functions, (name) => carriedBy(L, name)) ? undefined : "carried";
  return someLoses(L, functions, rests.uses) ? "shown" : undefined;
}
