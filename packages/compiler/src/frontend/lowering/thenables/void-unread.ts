/* Which of the lowered program's calls answer a value that nothing reads
 * (void-never.ts: only there may a value be dropped without a stop).
 *
 * Every value is taken to be read until each way out of its place is
 * followed and found dead. A `Demand` says what is asked of a value: the
 * places that read it in full ask for `ALL`, an expression statement for
 * nothing, and a variable, a parameter, a function's result, an element or
 * a field for what its own readers ask, which is a fact of the whole
 * program found by going round until nothing is added. A node this file has
 * no case for asks ALL of everything in it, and a name in it counts as a
 * read, so a kind of place that is not known here is one that reads.
 *
 * What is followed: variables, module globals and captures; the parameters
 * of functions, constructors, methods and function values; the results of
 * functions that are only called; the fields and elements of a literal that
 * one variable holds. What is not, and so counts as read: a class field, a
 * method's result, a Map's or a Set's value, what is yielded, thrown or
 * passed to the runtime. */
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType } from "../../../ir/nodes.js";

type Call = IrExpr & { kind: "call" };

/** What is asked of a value: that it is looked at (`SEEN`), what it answers
 * when called (`CALLED`), the value itself, anywhere (`ESCAPES`), or one of
 * these of a field or an element (`.name seen`, `[] called`). */
type Demand = ReadonlySet<string>;
const SEEN = "seen";
const CALLED = "called";
const ESCAPES = "escapes";
const ELEMENT = "[]";
/** A promise or a thenable in it is adopted, and nothing else is looked at:
 * an async function's result, or an operand of `await`, that is not read. */
const ADOPTED = "adopted";
/** The same of what a function answers when called. */
const AWAITED = "awaited";
const EVERY: readonly string[] = [SEEN, CALLED, ESCAPES, ADOPTED, AWAITED];
/** Not a demand but a fact of a variable: it may hold a function that is
 * none of the program's closures (a promise's `resolve`, one out of an
 * `any`), whose parameters nothing here shows. */
const FOREIGN = "foreign";
const NOTHING: Demand = new Set();
const LOOK: Demand = new Set([SEEN]);
const CALL: Demand = new Set([SEEN, CALLED]);
const ALL: Demand = new Set([SEEN, CALLED, ESCAPES]);
const ADOPT: Demand = new Set([ADOPTED]);
const AWAIT: Demand = new Set([SEEN, AWAITED]);
/** Whether nothing reads a value of which `demand` is asked, but for what a
 * promise adopts. */
const unread = (demand: Demand): boolean => [...demand].every((d) => d === ADOPTED);
const NOT_OURS: Demand = new Set([FOREIGN]);
const fieldOf = (name: string): string => `.${name}`;

/** The expressions that show nothing when they are evaluated for nothing. */
function idle(e: IrExpr): boolean {
  switch (e.kind) {
    case "numLit":
    case "strLit":
    case "boolLit":
    case "unitLit":
    case "slotUndef":
    case "varRef":
      return true;
    case "unionIsTag":
    case "unionNarrow":
    case "unionWrap":
      return idle(e.value);
    case "isUndef":
      return idle(e.operand);
    case "ternary":
      return idle(e.cond) && idle(e.then) && idle(e.else_);
    default:
      return false;
  }
}

/** The variables of `fn` whose value nothing but `fn`'s own statements in
 * order can see: no capture, and no `try` that a throw could leave for. */
function plainLocals(fn: IrFunction): ReadonlySet<string> {
  let tries = false;
  const captured = new Set<string>();
  each(fn.body, (n) => {
    if (n["kind"] === "tryCatch") tries = true;
    if (n["kind"] === "closure") for (const id of n["captures"] as string[]) captured.add(id);
  });
  if (tries || fn.async === true || fn.generator !== undefined) return new Set();
  return new Set(fn.locals.filter((l) => l.boxed !== true && !captured.has(l.id)).map((l) => l.id));
}

function each(node: unknown, visit: (n: Record<string, unknown>) => void): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) return node.forEach((n) => each(n, visit));
  const rec = node as Record<string, unknown>;
  if (typeof rec["kind"] === "string") visit(rec);
  for (const key of Object.keys(rec)) if (key !== "type" && key !== "loc") each(rec[key], visit);
}

const JUMPS: ReadonlySet<string> = new Set(["break", "continue"]);

/** Whether the statements of `list` from `from` on write `id` before any of
 * them could read it or jump past the write. (A `return` or a throw leaves
 * the function, and `id` is one of its plainLocals.) */
function overwritten(list: readonly IrStmt[], from: number, id: string): boolean {
  for (let i = from; i < list.length; i++) {
    const s = list[i]!;
    let names = false;
    let jumps = false;
    each(s.kind === "assign" && s.localId === id ? s.value : s, (n) => {
      if (Object.keys(n).some((k) => n[k] === id)) names = true;
      if (JUMPS.has(n["kind"] as string)) jumps = true;
    });
    if (names || jumps) return false;
    if (s.kind === "assign" && s.localId === id) return true;
  }
  return false;
}

class Readers {
  private facts = new Map<string, Set<string>>();
  private grew = false;
  /** What this round found asked of each wanted call. */
  readonly found = new Map<IrExpr, Demand>();
  private readonly byName: ReadonlyMap<string, IrFunction>;
  private readonly globals: ReadonlySet<string>;
  /** The functions some closure is made of: what a function value may be. */
  private readonly values: readonly IrFunction[];
  private readonly plain = new Map<IrFunction, ReadonlySet<string>>();
  /** The variables that only ever hold a literal written there. */
  private readonly literals = new Map<string, boolean>();

  constructor(
    L: Lowerer,
    private readonly functions: readonly IrFunction[],
    private readonly wanted: (call: IrExpr) => boolean,
    /** The wanted calls are void: what is asked of one before a constant
     * that stands for its value (`(g(), undefined)`) is what is asked of
     * the constant. */
    private readonly plainVoid = false,
  ) {
    this.byName = new Map(functions.map((f) => [f.name, f]));
    this.globals = new Set(L.globalsList.map((g) => g.id));
    const made = new Set<string>();
    for (const fn of functions) {
      this.plain.set(fn, plainLocals(fn));
      const holds = (id: string, value: IrExpr | null): void => {
        const key = this.key(fn, id);
        const literal = value === null || value.kind === "arrayLit" || value.kind === "recordLit";
        this.literals.set(key, literal && (this.literals.get(key) ?? true));
      };
      for (const p of [...fn.params, ...(fn.captures ?? [])]) this.literals.set(this.key(fn, p.localId), false);
      each(fn.body, (n) => {
        if (n["kind"] === "closure") made.add(n["fnName"] as string);
        if (n["kind"] === "varDecl") holds(n["localId"] as string, n["init"] as IrExpr | null);
        if (n["kind"] === "assign" || n["kind"] === "assignExpr") holds(n["localId"] as string, n["value"] as IrExpr);
      });
    }
    this.values = functions.filter((f) => made.has(f.name));
    const classes = [...L.classes.keys()].map((c) => `%${c}.`);
    const isMember = (name: string): boolean => classes.some((c) => name.startsWith(c));
    // (A method is also run through a view, a getter or `toString`; an ES5
    // constructor through `new`; a library's export by its host. A
    // generator's result is read off the object its call gives.)
    for (const root of L.externalFns) {
      this.ask(this.result(root), ALL);
      this.handedOut(this.byName.get(root));
    }
    for (const f of functions) if (L.es5 !== null || isMember(f.name)) {
      this.ask(this.result(f.name), ALL);
      this.handedOut(f);
    }
  }

  private key(fn: IrFunction, id: string): string {
    return this.globals.has(id) ? id : `${fn.name} ${id}`;
  }
  private result(name: string): string {
    return `${name} ->`;
  }

  private ask(key: string, demand: Demand): void {
    let of = this.facts.get(key);
    if (of === undefined) this.facts.set(key, (of = new Set()));
    for (const d of demand) {
      if (of.has(d)) continue;
      of.add(d);
      this.grew = true;
    }
  }
  private asked(key: string): Demand {
    return this.facts.get(key) ?? NOTHING;
  }

  /** Whether `e` may be a FOREIGN function. */
  private foreign(fn: IrFunction, e: IrExpr): boolean {
    switch (e.kind) {
      case "closure":
      case "unitLit":
      case "slotUndef":
        return false;
      case "varRef":
        return this.asked(this.source(this.key(fn, e.localId))).has(FOREIGN);
      case "seqExpr":
        return this.foreign(fn, e.result);
      case "ternary":
        return this.foreign(fn, e.then) || this.foreign(fn, e.else_);
      case "unionWrap":
      case "unionNarrow":
      case "arityWiden":
      case "assignExpr":
        return this.foreign(fn, e.value);
      case "call":
        return !this.byName.has(e.callee) || this.asked(this.source(this.result(e.callee))).has(FOREIGN);
      default:
        return true;
    }
  }
  private source(key: string): string {
    return `${key} =`;
  }
  /** Notes that `value` goes into the variable, parameter or result `key`. */
  private flows(fn: IrFunction, value: IrExpr, key: string): void {
    if (this.foreign(fn, value)) this.ask(this.source(key), NOT_OURS);
  }
  /** `f` may be called from where no argument can be seen. */
  private handedOut(f: IrFunction | undefined): void {
    for (const p of f?.params ?? []) this.ask(this.source(this.key(f!, p.localId)), NOT_OURS);
  }

  /** Goes round the program until no round finds another reader. */
  settle(): void {
    do {
      this.grew = false;
      this.found.clear();
      for (const fn of this.functions) this.body(fn);
    } while (this.grew);
  }

  private body(fn: IrFunction): void {
    this.list(fn, fn.body);
  }

  /** Notes what is asked of the wanted call `e`. */
  private want(e: IrExpr, demand: Demand): void {
    if (this.wanted(e)) this.found.set(e, new Set([...(this.found.get(e) ?? []), ...demand]));
  }

  /** The statements `stmts`, those before a sequence's value with what is
   * asked of that value. */
  private list(fn: IrFunction, stmts: readonly IrStmt[], value: Demand = ALL): void {
    stmts.forEach((s, i) => {
      if (this.plainVoid && s.kind === "exprStmt" && s.gives !== true && s.expr.type.kind === "void" && this.holdsWanted(s.expr)) this.expr(fn, s.expr, value);
      else if (s.kind === "varDecl" || s.kind === "assign") {
        const value = s.kind === "varDecl" ? s.init : s.value;
        const dead = this.plain.get(fn)!.has(s.localId) && overwritten(stmts, i + 1, s.localId);
        if (value === null) return;
        this.flows(fn, value, this.key(fn, s.localId));
        this.expr(fn, value, dead ? NOTHING : this.asked(this.key(fn, s.localId)));
      } else this.stmt(fn, s);
    });
  }

  /** Whether the value of the void `e` is a wanted call's. */
  private holdsWanted(e: IrExpr): boolean {
    if (this.wanted(e)) return true;
    if (e.kind === "ternary") return this.holdsWanted(e.then) || this.holdsWanted(e.else_);
    return e.kind === "optChain" ? this.holdsWanted(e.body) : e.kind === "seqExpr" && this.holdsWanted(e.result);
  }

  private stmt(fn: IrFunction, s: IrStmt): void {
    switch (s.kind) {
      case "exprStmt":
        // (`gives`: the function's own result, though its type is void.)
        return this.expr(fn, s.expr, s.resolves === true ? ALL : s.gives === true ? this.answer(fn) : NOTHING);
      case "return":
        if (s.value !== null) {
          this.flows(fn, s.value, this.result(fn.name));
          this.expr(fn, s.value, this.answer(fn));
        }
        return this.rest(fn, s.park);
      case "recordSet":
        return this.write(fn, s.obj, fieldOf(s.field), [s.value]);
      case "arraySet":
        this.expr(fn, s.index, ALL);
        return this.write(fn, s.arr, ELEMENT, [s.value]);
      default:
        return this.children(fn, s);
    }
  }

  /** What is asked of a value `fn` returns. */
  private answer(fn: IrFunction): Demand {
    const demand = this.asked(this.result(fn.name));
    return fn.async === true ? new Set([...demand, ...ADOPT]) : demand;
  }

  /** `values` stored in `member` of the object `obj`. Another variable may
   * hold the same object, unless this one only holds its own literals:
   * whoever got one of those from it asked for it here. */
  private write(fn: IrFunction, obj: IrExpr, member: string, values: readonly IrExpr[]): void {
    this.expr(fn, obj, LOOK);
    const own = obj.kind === "varRef" && this.literals.get(this.key(fn, obj.localId)) === true;
    for (const v of values) this.expr(fn, v, own ? this.member(this.asked(this.key(fn, obj.localId)), member) : ALL);
  }

  /** What is asked of `member` of an object of which `demand` is asked. */
  private member(demand: Demand, member: string): Demand {
    return demand.has(ESCAPES) ? ALL : new Set(EVERY.filter((d) => demand.has(`${member} ${d}`)));
  }
  /** What is asked of an object of whose `member` `demand` is asked. */
  private holder(demand: Demand, member: string): Demand {
    // (A member's own members are not told apart.)
    return new Set([SEEN, ...[...demand].map((d) => `${member} ${EVERY.includes(d) ? d : ESCAPES}`)]);
  }

  private expr(fn: IrFunction, e: IrExpr, demand: Demand): void {
    if (demand.size === 0 && idle(e)) return;
    switch (e.kind) {
      case "varRef":
        return this.ask(this.key(fn, e.localId), demand);
      case "seqExpr":
        this.list(fn, e.stmts, demand);
        return this.expr(fn, e.result, demand);
      case "ternary":
        this.expr(fn, e.cond, ALL);
        this.expr(fn, e.then, demand);
        return this.expr(fn, e.else_, demand);
      case "logical":
      case "nullish":
        this.expr(fn, e.left, new Set([SEEN, ...demand]));
        return this.expr(fn, e.right, demand);
      case "unionWrap":
      case "unionNarrow":
      case "arityWiden":
        // (A void call marked as the source of its value gives it to the
        // mark's reader.)
        return this.expr(fn, e.value, e.kind === "unionWrap" && e.given === true && !this.plainVoid ? ALL : demand);
      case "optChain":
        if (!this.plainVoid || e.body.type.kind !== "void") return this.children(fn, e);
        this.expr(fn, e.receiver, ALL);
        return this.expr(fn, e.body, demand);
      case "unionIsTag":
        return this.expr(fn, e.value, LOOK);
      case "isUndef":
        return this.expr(fn, e.operand, LOOK);
      case "awaitExpr":
      case "awaitUnionExpr":
        return this.expr(fn, e.value, demand.size === 0 ? ADOPT : ALL);
      case "assignExpr":
        this.flows(fn, e.value, this.key(fn, e.localId));
        return this.expr(fn, e.value, new Set([...demand, ...this.asked(this.key(fn, e.localId))]));
      case "recordGet":
        return this.expr(fn, e.obj, this.holder(demand, fieldOf(e.field)));
      case "arrayGet":
        this.expr(fn, e.index, ALL);
        return this.expr(fn, e.arr, this.holder(demand, ELEMENT));
      case "arrIntrinsic":
        if (e.method === "length") return this.expr(fn, e.receiver, LOOK);
        if (e.method === "push") return this.write(fn, e.receiver, ELEMENT, e.args);
        return this.children(fn, e);
      case "recordLit":
        for (const f of e.fields) this.expr(fn, f.value, this.member(demand, fieldOf(f.name)));
        return;
      case "arrayLit":
        e.elems.forEach((el, i) => this.expr(fn, el, e.spreads?.includes(i) === true ? ALL : this.member(demand, ELEMENT)));
        return;
      case "closure": {
        const made = this.byName.get(e.fnName);
        if (demand.has(ESCAPES)) this.handedOut(made);
        if (demand.has(AWAITED)) this.ask(this.result(e.fnName), ADOPT);
        if (demand.has(CALLED) || demand.has(ESCAPES)) this.ask(this.result(e.fnName), ALL);
        if (e.heldIn !== undefined) this.expr(fn, e.heldIn, demand);
        // (A captured variable is one variable in both functions.)
        e.captures.forEach((id, i) => {
          const outer = this.key(fn, id);
          const inner = made?.captures?.[i];
          if (inner === undefined) return this.ask(outer, ALL);
          this.ask(outer, this.asked(this.key(made!, inner.localId)));
          this.ask(this.key(made!, inner.localId), this.asked(outer));
          this.ask(this.source(outer), this.asked(this.source(this.key(made!, inner.localId))));
          this.ask(this.source(this.key(made!, inner.localId)), this.asked(this.source(outer)));
        });
        return;
      }
      case "call":
        this.want(e, demand);
        this.ask(this.result(e.callee), demand);
        return this.args(fn, e.args, [this.byName.get(e.callee)], 0);
      case "new":
        return this.args(fn, e.args, [this.byName.get(`%${e.className}.constructor`)], 1);
      case "virtualCall":
        this.want(e, demand);
        // (An override in any class: the method's name is all they share.)
        return this.args(fn, e.args, this.functions.filter((f) => f.name.endsWith(`.${e.method}`)), 0);
      case "callValue":
        this.want(e, demand);
        this.expr(fn, e.callee, demand.size === 0 ? LOOK : unread(demand) ? AWAIT : CALL);
        if (this.foreign(fn, e.callee)) return e.args.forEach((arg) => this.expr(fn, arg, ALL));
        // (A function that takes fewer parameters never sees the rest.)
        return e.args.forEach((arg, i) => this.arg(fn, arg, this.values.filter((f) => f.params[i] !== undefined && sameKind(f.params[i]!.type, arg.type)), i));
      default:
        return this.children(fn, e);
    }
  }

  /** The arguments of a call that runs one of `run` (undefined: a function
   * that is not known), the first of them its parameter `from`. */
  private args(fn: IrFunction, args: readonly IrExpr[], run: readonly (IrFunction | undefined)[], from: number): void {
    const known = run.filter((f) => f !== undefined);
    const all = run.length === 0 || known.length < run.length;
    args.forEach((arg, i) => {
      if (all || known.some((f) => f.params[i + from] === undefined)) this.expr(fn, arg, ALL);
      else this.arg(fn, arg, known, i + from);
    });
  }

  /** `arg`, passed as parameter `i` of any of `run`. */
  private arg(fn: IrFunction, arg: IrExpr, run: readonly IrFunction[], i: number): void {
    const demand = new Set<string>();
    for (const f of run) {
      const id = f.params[i]!.localId;
      this.flows(fn, arg, this.key(f, id));
      if (this.plain.get(f)!.has(id) && overwritten(f.body, 0, id)) continue;
      for (const d of this.asked(this.key(f, id))) demand.add(d);
    }
    this.expr(fn, arg, demand);
  }

  /** A node with no case of its own reads everything in it. */
  private children(fn: IrFunction, node: IrExpr | IrStmt): void {
    for (const key of Object.keys(node)) {
      if (key !== "kind" && key !== "type" && key !== "loc") this.rest(fn, (node as unknown as Record<string, unknown>)[key]);
    }
  }

  private rest(fn: IrFunction, value: unknown): void {
    if (typeof value === "string") {
      this.ask(this.key(fn, value), ALL);
      if (this.byName.has(value)) this.ask(this.result(value), ALL);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      if (value.length > 0 && value.every(isStmt)) return this.list(fn, value as IrStmt[]);
      return value.forEach((v) => this.rest(fn, v));
    }
    if (isStmt(value)) return this.stmt(fn, value);
    if (typeof (value as { kind?: unknown }).kind === "string") return this.expr(fn, value as IrExpr, ALL);
    for (const v of Object.values(value)) this.rest(fn, v);
  }
}

/** (Two unions are told apart by nothing here: a function value may be
 * called through a type that is not its own.) */
const sameKind = (a: IrType, b: IrType): boolean => a.kind === b.kind;

/** Whether `n` is a statement: an expression has a type. */
const isStmt = (n: unknown): n is IrStmt => typeof n === "object" && n !== null && typeof (n as { kind?: unknown }).kind === "string" && !("type" in n);

/** The calls in `functions`, the whole lowered program, of the functions
 * `wanted` names whose value is proven unread; `adopts`: except by a
 * promise, which adopts a promise or a thenable in it. */
export function unreadCalls(L: Lowerer, functions: readonly IrFunction[], wanted: (callee: string) => boolean): { call: Call; adopts: boolean }[] {
  let any = false;
  for (const fn of functions) each(fn.body, (n) => {
    if (n["kind"] === "call" && wanted(n["callee"] as string)) any = true;
  });
  if (!any) return [];
  const readers = new Readers(L, functions, (e) => e.kind === "call" && wanted(e.callee));
  readers.settle();
  return [...readers.found].filter(([, demand]) => unread(demand)).map(([call, demand]) => ({ call: call as Call, adopts: demand.size > 0 }));
}

/** Those of the void calls `calls` in `functions`, the whole lowered
 * program, whose value something may read. */
export function demandedCalls(L: Lowerer, functions: readonly IrFunction[], calls: ReadonlyMap<IrExpr, unknown>): IrExpr[] {
  const readers = new Readers(L, functions, (e) => calls.has(e), true);
  readers.settle();
  return [...calls.keys()].filter((call) => {
    const demand = readers.found.get(call);
    return demand === undefined || !unread(demand);
  });
}
