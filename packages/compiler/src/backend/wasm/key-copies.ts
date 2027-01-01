/* The copies of keys in a module, and the marks they hand on (GH #1421).
 *
 * A record that lacks the key of a plain field says so itself
 * (assembler/record/lacking.ts). What copies such a record field by field has
 * to say it again of the record it makes. The emitter cannot see that a field
 * of a literal is such a copy once an async function is split: the value then
 * sits in a local. So this pass runs before everything else, on the module as
 * the frontend made it. For each copied field of a literal
 *
 *   - it puts the question (`undef.fieldAbsent`) beside the read, its answer
 *     into a hidden bool local, an ordinary one that the split keeps like any
 *     other;
 *   - it names that local as the field's `absent`, which the literal reads
 *     once all its values are there.
 *
 * An earlier copy that waits in a local (`%sprEarlier`) has a bool of its own.
 * A dynamic object made member by member gets one with a missing key as a
 * spread that adds nothing. A copy that stands nowhere of the kind asks on the
 * spot, and a key that is really missing stops the program by name.
 * A field an index signature takes in has no such mark: a missing key is no
 * entry there. */
import type { IrExpr, IrFunction, IrLocal, IrModule, IrStmt, IrType, SrcLoc } from "../../ir/nodes.js";
import { handsOn, isPlainField } from "../../ir/copied-keys.js";
import { mapSame } from "../shared/missing/add-presence.js";
import { presentLocals, provenPresent } from "../shared/may-throw.js";

type Lit = IrExpr & { kind: "recordLit" };
type Entry = Lit["fields"][number];
type Obj = Record<string, unknown>;

/** A read that copies a key: the field `field` of the record `obj`. */
export interface KeyCopy {
  obj: IrExpr;
  shapeId: string;
  /** Is the key missing in `obj`? */
  question(obj: IrExpr): IrExpr;
}

const BOOL: IrType = { kind: "bool" };

/** The entry a value is for, where the value is the entry's own, with nothing
 * around it that makes another of it: the entry's name, or ANY for a value
 * that waits for its entry in a local. Null anywhere else. */
type For = string | typeof ANY | null;
const ANY = Symbol("any entry");

/** The copy `e` is, where it is one. (A copy of a key is under the key's own
 * name.) */
function keyCopy(e: IrExpr, own: For): KeyCopy | null {
  if (e.kind === "call" && e.copiesKey !== undefined) {
    const { shapeId, absent } = e.copiesKey;
    return { obj: e.args[0]!, shapeId, question: (obj) => ({ kind: "call", callee: absent, args: [obj], type: BOOL, loc: e.loc }) };
  }
  if (e.kind !== "recordGet" || !isPlainField(e.type) || !(e.spreadCopy === true || ((own === ANY || own === e.field) && e.written !== true))) return null;
  const question = (obj: IrExpr): IrExpr =>
    ({ kind: "libCall", fn: "undef.fieldAbsent", args: [{ kind: "isUndef", operand: { ...e, obj }, type: BOOL, loc: e.loc }], type: BOOL, loc: e.loc });
  return { obj: e.obj, shapeId: e.shapeId, question };
}

/** The entries of a literal that fill a plain field of its record, or hold a
 * value for a later one that does. */
export function fillsPlain(f: Entry, plain: ReadonlySet<string> | undefined): boolean {
  return f.drop === true || (f.overflow !== true && plain?.has(f.name) === true);
}

/** What the entry's value is for. */
const valueFor = (f: Entry): For => (f.drop === true ? ANY : f.name);

/** Visits the copies in an entry's value, whatever stands between: not those
 * of a literal inside it, which are that one's. Null for a key left out. */
export function visitCopies(f: Entry, seen: (copy: KeyCopy | null) => void): void {
  const visit = (n: unknown, own: For): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) visit(x, own);
      return;
    }
    const e = n as IrExpr;
    if (e.kind === "recordLit" || isQuestion(e)) return;
    if (e.kind === "slotUndef" && e.noKey === true) seen(null);
    const copy = keyCopy(e, own);
    if (copy !== null) seen(copy);
    for (const [key, x] of Object.entries(e)) if (key !== "type" && key !== "loc") visit(x, STORES.has(e.kind) ? ANY : handsOn(e.kind, key) ? own : null);
  };
  visit(f.value, valueFor(f));
}

/** What puts a value into a local, where a later entry may find it. */
const STORES: ReadonlySet<string> = new Set(["varDecl", "assign", "assignExpr"]);

/** What a copied value may stand in besides a literal: a store runs only
 * where the key is there, and a conversion has an undefined of its own. */
const TAKES_COPIES: ReadonlySet<string> = new Set(["recordSet", "unionWrap", "dynFrom", "jsMarshal", "dynFromJsval"]);

function isQuestion(e: IrExpr): boolean {
  return e.kind === "libCall" && e.fn === "undef.fieldAbsent";
}

/** A record's expression that can be read twice. */
function readsAlone(e: IrExpr): boolean {
  switch (e.kind) {
    case "varRef":
      return true;
    case "recordGet":
      return readsAlone(e.obj);
    case "unionNarrow":
    case "upcast":
    case "present":
      return readsAlone(e.value);
    default:
      return false;
  }
}

/** `e` with the copy of a key that it converts made `f` of; null where it
 * converts none. */
function withCopy(e: IrExpr, f: (read: IrExpr, copy: KeyCopy) => IrExpr): IrExpr | null {
  const copy = keyCopy(e, null);
  if (copy !== null) return f(e, copy);
  if (e.kind === "jsMarshal") {
    const value = withCopy(e.value, f);
    return value === null ? null : { ...e, value };
  }
  if (e.kind !== "call" || e.args.length !== 1) return null;
  const arg = withCopy(e.args[0]!, f);
  return arg === null ? null : { ...e, args: [arg] };
}

/** The module with its copies marked, for the shapes in `lacking`. Into
 * `assumed` go the shapes copied from as if none of their records lacked a
 * key, into `strays` the copies nothing around takes (none, in any program of
 * the tests). */
export function markKeyCopies(mod: IrModule, lacking: ReadonlySet<string>, assumed: Set<string>, strays: string[] = []): IrModule {
  const plainFields = plainFieldsOf(mod);
  const functions = mapSame(mod.functions, (fn) => markFunction(fn, plainFields, lacking, assumed, strays));
  return functions === mod.functions ? mod : { ...mod, functions };
}

/** By shape, the names of its plain fields. */
export function plainFieldsOf(mod: IrModule): Map<string, ReadonlySet<string>> {
  return new Map((mod.records ?? []).map((r) => [r.id, new Set(r.fields.filter((f) => isPlainField(f.type)).map((f) => f.name))]));
}

function markFunction(fn: IrFunction, plainFields: ReadonlyMap<string, ReadonlySet<string>>, lacking: ReadonlySet<string>, assumed: Set<string>, strays: string[]): IrFunction {
  const added: IrLocal[] = [];
  let present: ReadonlySet<string> | null = null;
  const isThere = (e: IrExpr): boolean => provenPresent(e, (present ??= presentLocals(fn)));
  /** By a local that holds a copy, the bool that says its key is missing. */
  const held = new Map<string, string>();

  const local = (type: IrType): string => {
    const id = `key%k${added.length}`;
    added.push({ id, name: id, type, mutable: true });
    return id;
  };
  const bool = (localId: string, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type: BOOL, loc });
  const set = (localId: string, value: IrExpr): IrStmt => ({ kind: "assign", localId, value, loc: value.loc });
  const no = (loc: SrcLoc): IrExpr => ({ kind: "boolLit", value: false, type: BOOL, loc });
  const seq = (stmts: IrStmt[], result: IrExpr): IrExpr => ({ kind: "seqExpr", stmts, result, type: result.type, loc: result.loc });

  /** The read `e` of a copy, and what goes before it: `ask` with the
   * question. The record is read twice, so a computed one waits in a local. */
  const asking = (e: IrExpr, copy: KeyCopy, ask: (question: IrExpr) => IrStmt): { pre: IrStmt[]; read: IrExpr } => {
    if (readsAlone(copy.obj)) return { pre: [ask(copy.question(copy.obj))], read: e };
    const id = local(copy.obj.type);
    const obj: IrExpr = { kind: "varRef", localId: id, type: copy.obj.type, loc: e.loc };
    return { pre: [set(id, copy.obj), ask(copy.question(obj))], read: (e.kind === "call" ? { ...e, args: [obj] } : { ...e, obj }) as IrExpr };
  };

  /** `value` with its copies' answers going into one bool, made when the
   * first of them needs it; null where none does. */
  const withFlag = (value: IrExpr, whose: For): { value: IrExpr; flag: string | null } => {
    let flag: string | null = null;
    const into = (): string => (flag ??= local(BOOL));

    const copyOf = (e: IrExpr, copy: KeyCopy): IrExpr => {
      const { shapeId } = copy;
      if (!lacking.has(shapeId)) {
        assumed.add(shapeId);
        if (e.kind !== "recordGet" || e.spreadCopy !== true || isThere(e.obj)) return e;
      }
      const { pre, read } = asking(e, copy, (question) => set(into(), question));
      return seq(pre, read);
    };

    const rewrite = (n: unknown, own: For): unknown => {
      if (n === null || typeof n !== "object") return n;
      if (Array.isArray(n)) return mapSame(n, (x) => rewrite(x, own));
      const e = n as IrExpr;
      if (e.kind === "recordLit") return visit(e);
      if (isQuestion(e)) return visit(e);
      if (STORES.has(e.kind)) return store(n as Obj, own !== null);
      let out = n as Obj;
      for (const key of Object.keys(out)) {
        if (key === "type" || key === "loc") continue;
        const now = rewrite(out[key], handsOn(e.kind, key) ? own : null);
        if (!Object.is(now, out[key])) out = { ...out, [key]: now };
      }
      const now = settled(out) as IrExpr;
      if (now.kind === "slotUndef" && now.noKey === true) return seq([set(into(), { kind: "boolLit", value: true, type: BOOL, loc: now.loc })], now);
      if (now.kind === "varRef" && own !== null && held.has(now.localId)) return seq([set(into(), bool(held.get(now.localId)!, now.loc))], now);
      const copy = keyCopy(now, own);
      return copy === null ? now : copyOf(now, copy);
    };

    /** A value put into a local: its copies' answers go with the local. */
    const store = (n: Obj, direct: boolean): unknown => {
      const slot = n["kind"] === "varDecl" ? "init" : "value";
      const was = n[slot] as IrExpr | null;
      if (was === null) return n;
      const kept = withFlag(was, ANY);
      if (kept.flag === null) return kept.value === was ? n : { ...n, [slot]: kept.value };
      const id = n["localId"] as string;
      held.set(id, kept.flag);
      const now = { ...n, [slot]: seq([set(kept.flag, no(was.loc))], kept.value) } as unknown as IrExpr;
      return now.kind === "assignExpr" && direct ? seq([{ kind: "exprStmt", expr: now, loc: now.loc }, set(into(), bool(kept.flag, now.loc))], { kind: "varRef", localId: id, type: now.type, loc: now.loc }) : now;
    };

    const out = rewrite(value, whose) as IrExpr;
    return { value: out, flag };
  };

  const entry = (f: Entry, plain: ReadonlySet<string> | undefined): Entry => {
    if (!fillsPlain(f, plain)) {
      const value = visit(f.value, true) as IrExpr;
      return value === f.value ? f : { ...f, value };
    }
    const { value, flag } = withFlag(f.value, valueFor(f));
    if (value === f.value) return f;
    if (flag === null || f.drop === true) return { ...f, value };
    return { ...f, value: seq([set(flag, no(value.loc))], value), absent: bool(flag, value.loc) };
  };

  /** Whether records of the copy's shape can lack a key. */
  const asks = (copy: KeyCopy): boolean => {
    if (!lacking.has(copy.shapeId)) assumed.add(copy.shapeId);
    return lacking.has(copy.shapeId);
  };

  /** A question answered here, and what is known by it. */
  const answers = new Set<IrExpr>();
  const answer = (value: boolean, loc: SrcLoc): IrExpr => {
    const e: IrExpr = { kind: "boolLit", value, type: BOOL, loc };
    answers.add(e);
    return e;
  };
  const answered = (e: IrExpr): boolean | null => (answers.has(e) && e.kind === "boolLit" ? e.value : null);

  /** `n` without its test of an answer, which would cost code that does
   * nothing. */
  const settled = (n: Obj): unknown => {
    const e = n as unknown as IrExpr | IrStmt;
    if (e.kind === "unary" && e.op === "!") {
      const is = answered(e.operand);
      return is === null ? n : answer(!is, e.loc);
    }
    if (e.kind === "if") {
      const is = answered(e.cond);
      return is === null ? n : { kind: "block", body: (is ? e.then : e.else_) ?? [], loc: e.loc };
    }
    if (e.kind !== "logical") return n;
    const [left, right, neutral] = [answered(e.left), answered(e.right), e.op === "&&"];
    if (left !== null) return left === neutral ? e.right : e.left;
    return right === neutral ? e.left : n;
  };

  /** Is the question of a key that is there in every record of the shape? */
  const lacksNothing = (question: IrExpr): boolean => {
    const arg = (question as IrExpr & { kind: "libCall" }).args[0]!;
    const read = arg.kind === "isUndef" ? arg.operand : null;
    if (read?.kind !== "recordGet" || lacking.has(read.shapeId) || (read.spreadCopy === true && !isThere(read.obj))) return false;
    assumed.add(read.shapeId);
    return true;
  };

  /** A copy nothing takes. */
  const stray = (e: IrExpr, copy: KeyCopy): IrExpr => {
    const field = e.kind === "recordGet" ? e.field : "";
    strays.push(`${fn.name}: ${field}`);
    const message = `copying the key '${field}' of a record that lacks it is not supported here yet (SEMANTICS.md S119 (i))`;
    const { pre, read } = asking(e, copy, (cond) => ({ kind: "if", cond, then: [{ kind: "runtimeFence", code: "SC1090", message, loc: e.loc }], else_: null, loc: e.loc }));
    return seq(pre, read);
  };

  /** A dynamic object's members: from the first copy of a key that may be
   * missing on, they are spread into it one after the other. */
  const members = (lit: IrExpr & { kind: "jsOp" }): IrExpr => {
    const op = (name: "objSpread" | "objLit" | "undefLit", args: IrExpr[]): IrExpr => ({ kind: "jsOp", op: name, args, type: lit.type, loc: lit.loc });
    let made: IrExpr | null = null;
    let run: IrExpr[] = [];
    const flush = (): IrExpr => {
      const next = op("objLit", run);
      run = [];
      return made === null ? next : op("objSpread", [made, next]);
    };
    for (let i = 0; i < lit.args.length; i += 2) {
      const [key, value] = [visit(lit.args[i]!, true) as IrExpr, visit(lit.args[i + 1]!, true) as IrExpr];
      const cond: IrExpr[] = [];
      const read = withCopy(value, (e, copy) => {
        if (!asks(copy)) return e;
        const missing = local(BOOL);
        const asked = asking(e, copy, (question) => set(missing, question));
        cond.push(seq(asked.pre, bool(missing, e.loc)));
        return asked.read;
      });
      if (read === null || cond.length === 0) {
        run.push(key, value);
        continue;
      }
      made = op("objSpread", [flush(), { kind: "ternary", cond: cond[0]!, then: op("undefLit", []), else_: op("objLit", [key, read]), type: lit.type, loc: value.loc }]);
    }
    if (made === null) return run.every((x, i) => x === lit.args[i]) ? lit : { ...lit, args: run };
    return run.length > 0 ? flush() : made;
  };

  /** The node with every literal in it marked. */
  const visit = (n: unknown, taken = false): unknown => {
    if (n === null || typeof n !== "object") return n;
    if (Array.isArray(n)) return mapSame(n, (x) => visit(x, taken));
    let out = n as Obj;
    if (out["kind"] === "recordLit") {
      const lit = n as Lit;
      const plain = lit.type.kind === "record" ? plainFields.get(lit.type.shapeId) : undefined;
      const fields = mapSame(lit.fields, (f) => entry(f, plain));
      return fields === lit.fields ? lit : { ...lit, fields };
    }
    if (out["kind"] === "jsOp" && out["op"] === "objLit") return members(n as IrExpr & { kind: "jsOp" });
    if (isQuestion(n as IrExpr) && lacksNothing(n as IrExpr)) return answer(false, (n as IrExpr).loc);
    const takes = taken || TAKES_COPIES.has(out["kind"] as string) || isQuestion(n as IrExpr);
    for (const key of Object.keys(out)) {
      if (key === "type" || key === "loc") continue;
      const now = visit(out[key], takes);
      if (!Object.is(now, out[key])) out = { ...out, [key]: now };
    }
    out = settled(out) as Obj;
    const copy = taken ? null : keyCopy(out as unknown as IrExpr, null);
    return copy !== null && asks(copy) ? stray(out as unknown as IrExpr, copy) : out;
  };

  const body = visit(fn.body) as IrStmt[];
  if (body === fn.body) return fn;
  markByField(body);
  return { ...fn, body, locals: [...fn.locals, ...added] };
}

/** Where a use of a record by its fields names it. */
const BY_FIELD: ReadonlyMap<string, string> = new Map([["recordGet", "obj"], ["recordSet", "obj"], ["isUndef", "operand"]]);

/** Marks each literal with a copied key (made here, so nobody else's) that
 * goes into a local whose fields are read and written and which is handed to
 * functions, nothing else. (A write tests first that the record is there.) */
function markByField(body: IrStmt[]): void {
  const literals = new Map<string, Lit>();
  const otherwise = new Set<string>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const e = n as IrExpr | IrStmt;
    if (e.kind === "varDecl" && e.init?.kind === "recordLit" && e.init.fields.some((f) => f.absent !== undefined)) literals.set(e.localId, e.init);
    if (e.kind === "closure") for (const id of e.captures) otherwise.add(id);
    for (const [key, x] of Object.entries(e)) {
      if (key === "type" || key === "loc") continue;
      if (key === "localId" && e.kind !== "varDecl") otherwise.add(x as string);
      else if (e.kind === "call" && key === "args") visit(e.args.filter((a) => a.kind !== "varRef"));
      else if (!(BY_FIELD.get(e.kind) === key && (x as IrExpr).kind === "varRef")) visit(x);
    }
  };
  visit(body);
  for (const [id, lit] of literals) if (!otherwise.has(id)) lit.byField = true;
}
