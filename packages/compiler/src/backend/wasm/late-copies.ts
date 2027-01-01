/* A copied argument is copied after the later arguments have run (GH #1460,
 * SEMANTICS.md S125).
 *
 * In `f(o, change(o))` the slot of `o` may want another record type, and then
 * takes a copy (frontend/lowering/width-copies.ts). JavaScript hands on the
 * object itself, so `f` sees what `change` did to it. So the arguments run in
 * order and are held as they are, and the copies are made last:
 *
 *   f(copy(o), g())   ->   f({ t0 = o; t1 = g(); copy(t0) }, t1)
 *
 * All of it stands in the first copy's own place: a receiver or a callee is
 * read, and tested for a missing value, where it was.
 *
 * ONLY A TOTAL COPY MOVES: one that answers a value whatever the later
 * arguments wrote, told from its helper's code and that of all it calls
 * (`Totals`). Any other could stop on what they wrote, where the function may
 * never read it: it stays where it is. So does a copy with nothing behind it
 * that could write, and one inside an argument (`f({ part: o }, g())`).
 *
 * A helper may ask which keys its argument lacks (key-copies.ts, GH #1421).
 * The question stands beside the read, in the helper, so it is asked when the
 * copy is made: a key a later argument adds or deletes is seen. It is total
 * like the read beside it, and so is what a marked literal is emitted as
 * (assembler/record/lacking-copies.ts): null and type tests that branch
 * (`br_on_null`, `ref.test`), casts and reads only of records so tested,
 * `struct.new`, and calls of the compiler's own helpers for marks
 * (`%w.lack.*`), made of the same and calling no code of the program. A copy
 * nothing takes stops on a missing key (`runtimeFence`): it is not total.
 *
 * Runs on the module the frontend made and S125 has judged, with its copies of
 * keys marked and its missing-value checks in, and before functions that
 * suspend are split: what is held is an ordinary local, so it is kept across
 * an `await`. */
import { isCopyHelper } from "../../ir/copy-helpers.js";
import { type IrExpr, type IrFunction, type IrLocal, type IrModule, type IrStmt } from "../../ir/nodes.js";

type Node = Record<string, unknown> & { kind?: string };
type Call = Extract<IrExpr, { kind: "call" }>;

/** The helpers that put a value into another union, copying what an arm of it
 * needs. */
const RETAG = /^%(union|nullish)\.retag\b/;

/** Expressions that neither write nor run code of the program, given operands
 * that don't. (An error one throws keeps the call from being made.) */
const INERT: ReadonlySet<string> = new Set<IrExpr["kind"]>([
  "numLit", "strLit", "boolLit", "unitLit", "slotUndef", "varRef", "closure", "unionWrap", "upcast", "recordGet", "fieldGet",
  "arrayGet", "bin", "unary", "toBool", "isUndef", "strEq", "strConcat", "ternary", "logical", "recordLit",
]);

/** What a total helper is made of, beside what `Totals.body` looks into:
 * none of it stops or throws on any value of its type, a missing one among
 * them. */
const TOTAL: ReadonlySet<string> = new Set<(IrExpr | IrStmt)["kind"]>([
  "numLit", "strLit", "boolLit", "unitLit", "slotUndef", "varRef", "unionWrap", "unionIsTag", "isUndef", "bin", "unary", "toBool", "logical",
  "ternary", "recordLit", "seqExpr", "return", "varDecl", "exprStmt", "block", "for",
]);

const childrenOf = (n: Node): unknown[] => Object.keys(n).filter((key) => key !== "type" && key !== "loc").map((key) => n[key]);

/** Which conversions are total. */
class Totals {
  private readonly fns: Map<string, IrFunction>;
  private readonly tuples: Set<string>;
  private readonly known = new Map<string, boolean>();

  constructor(mod: IrModule) {
    this.fns = new Map(mod.functions.map((fn) => [fn.name, fn]));
    this.tuples = new Set((mod.records ?? []).filter((r) => r.tuple === true).map((r) => r.id));
  }

  /** Is the helper `name` total? `held`: for one and the same argument, which
   * is there or not whatever was written; else also for a missing one. */
  of(name: string, held: boolean): boolean {
    const key = `${held ? "=" : "?"}${name}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    // One that comes back to itself has no end on a value that holds itself.
    this.known.set(key, false);
    const fn = this.fns.get(name);
    const answer = fn !== undefined && fn.params.length === 1 && fn.async !== true && this.body(fn, held);
    this.known.set(key, answer);
    return answer;
  }

  private body(fn: IrFunction, held: boolean): boolean {
    // The locals that surely hold a value: what the helper itself makes, and
    // the argument where it is `held`.
    const there = new Set<string>(held ? [fn.params[0]!.localId] : []);
    for (const s of fn.body) if (s.kind === "varDecl" && (s.init?.kind === "arrayLit" || s.init?.kind === "recordLit")) there.add(s.localId);
    const safe = (e: IrExpr): boolean => e.kind === "varRef" && there.has(e.localId);
    /** The union arms known where the walk stands, as "<local>\0<tag>". */
    const arms = new Set<string>();
    const node = (n: unknown): boolean => {
      if (n === null || typeof n !== "object") return true;
      if (Array.isArray(n)) return n.every(node);
      const e = n as IrExpr | IrStmt;
      if (typeof e.kind !== "string") return childrenOf(n as Node).every(node);
      switch (e.kind) {
        case "recordGet":
          // (A tuple may have lost elements; a spread of a missing record is empty.)
          return !this.tuples.has(e.shapeId) && e.obj.kind === "varRef" && (e.spreadCopy === true || safe(e.obj));
        case "fieldGet":
          return safe(e.obj);
        case "arrayGet":
          return safe(e.arr) && node(e.index);
        case "arrIntrinsic":
          return (e.method === "length" || e.method === "push") && safe(e.receiver) && e.args.every(node);
        case "arrayLit":
          return e.spreads === undefined && e.elems.every(node);
        case "call":
          return e.args.length === 1 && node(e.args[0]) && this.of(e.callee, false);
        case "libCall":
          // (Is the key missing? Of a read that is total itself.)
          return e.fn === "undef.fieldAbsent" && e.args.every(node);
        case "assign":
          return !there.has(e.localId) && node(e.value);
        case "recordKeySet":
          return e.overflowOnly === true && e.checked === undefined && e.key.kind === "strLit" && safe(e.obj) && node(e.value);
        case "if": {
          const arm = e.cond.kind === "unionIsTag" && !e.cond.negated && e.cond.value.kind === "varRef" ? `${e.cond.value.localId}\0${e.cond.tag}` : null;
          if (arm === null || arms.has(arm)) return node(e.cond) && node(e.then) && node(e.else_);
          arms.add(arm);
          const then = node(e.then);
          arms.delete(arm);
          return then && node(e.else_);
        }
        case "unionNarrow":
          return e.value.kind === "varRef" && arms.has(`${e.value.localId}\0${e.tag}`);
        default:
          return TOTAL.has(e.kind) && childrenOf(n as Node).every(node);
      }
    };
    return node(fn.body);
  }
}

/** `mod` with its copied arguments copied late. Shares what doesn't change. */
export function copyLate(mod: IrModule): IrModule {
  if (!mod.functions.some((fn) => isCopyHelper(fn.name))) return mod;
  const totals = new Totals(mod);
  const byName = new Map(mod.functions.map((fn) => [fn.name, fn]));
  const copies = (name: string, seen = new Set<string>()): boolean => {
    if (isCopyHelper(name)) return true;
    if (!RETAG.test(name) || seen.has(name)) return false;
    seen.add(name);
    const inside = (n: unknown): boolean =>
      n !== null && typeof n === "object" && (((n as Node).kind === "call" && copies((n as Call).callee, seen)) || childrenOf(n as Node).some(inside));
    return inside(byName.get(name)?.body);
  };
  const isCopy = (e: IrExpr): e is Call => e.kind === "call" && e.args.length === 1 && copies(e.callee);
  /** The value that a copied argument is made of; null for any other one, and
   * where a step of the way can fail. */
  const original = (e: IrExpr, copied = false): IrExpr | null => {
    if (e.kind === "unionWrap") return original(e.value, copied);
    if (!isCopy(e)) return copied ? e : null;
    return totals.of(e.callee, !isCopy(e.args[0]!)) ? original(e.args[0]!, true) : null;
  };
  const inert = (n: unknown): boolean => {
    if (n === null || typeof n !== "object") return true;
    if (Array.isArray(n)) return n.every(inert);
    const e = n as IrExpr;
    if (typeof e.kind !== "string") return childrenOf(n as Node).every(inert);
    if (e.kind === "call") return isCopy(e) && totals.of(e.callee, false) && inert(e.args[0]);
    return INERT.has(e.kind) && childrenOf(n as Node).every(inert);
  };

  const functions = mod.functions.map((fn) => {
    const added: IrLocal[] = [];
    const fixed = new Set(fn.locals.filter((l) => l.mutable !== true && l.boxed !== true && l.tdz !== true).map((l) => l.id));
    const stays = (e: IrExpr): boolean =>
      ["numLit", "strLit", "boolLit", "unitLit", "slotUndef", "closure"].includes(e.kind) || (e.kind === "varRef" && fixed.has(e.localId));

    const late = (args: IrExpr[], from: number): IrExpr[] => {
      const first = args.findIndex((a, i) => i >= from && original(a) !== null);
      if (first < 0) return args;
      const last = args.findLastIndex((a) => !inert(a));
      if (last <= first || args.slice(first, last + 1).some((a) => a.type.kind === "void")) return args;
      const stmts: IrStmt[] = [];
      const hold = (e: IrExpr): IrExpr => {
        if (stays(e)) return e;
        const id = `arg%c${added.length}`;
        added.push({ id, name: id, type: e.type, mutable: false });
        stmts.push({ kind: "varDecl", localId: id, init: e, loc: e.loc });
        return { kind: "varRef", localId: id, type: e.type, loc: e.loc };
      };
      const put = (e: IrExpr, value: IrExpr): IrExpr =>
        e.kind === "unionWrap" ? { ...e, value: put(e.value, value) }
          : isCopy(e) ? { ...e, args: [put(e.args[0]!, value)] }
            : value;
      const now = args.map((a, i) => {
        if (i < first || i > last) return a;
        const from = original(a);
        return from === null ? hold(a) : put(a, hold(from));
      });
      const result = now[first]!;
      now[first] = { kind: "seqExpr", stmts, result, type: result.type, loc: result.loc };
      return now;
    };

    const rewrite = (n: unknown): unknown => {
      if (n === null || typeof n !== "object") return n;
      let out = n as Node;
      for (const key of Object.keys(n)) {
        if (key === "type" || key === "loc") continue;
        const now = rewrite((n as Node)[key]);
        if (Object.is(now, (n as Node)[key])) continue;
        if (out === n) out = (Array.isArray(n) ? [...n] : { ...n }) as Node;
        out[key] = now;
      }
      const e = out as unknown as IrExpr;
      if (e.kind !== "call" && e.kind !== "virtualCall" && e.kind !== "callValue" && e.kind !== "new" && e.kind !== "newValue") return out;
      // (A receiver is tested where it stands.)
      const receiver = e.kind === "virtualCall" || (e.kind === "call" && byName.get(e.callee)?.params[0]?.localId === "this.0");
      const args = late(e.args, receiver ? 1 : 0);
      return args === e.args ? out : { ...e, args };
    };
    const body = rewrite(fn.body) as IrFunction["body"];
    return body === fn.body ? fn : { ...fn, body, locals: [...fn.locals, ...added] };
  });
  return functions.every((fn, i) => fn === mod.functions[i]) ? mod : { ...mod, functions };
}
