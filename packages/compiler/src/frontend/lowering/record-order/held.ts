/* Is the record there? (GH #1066, SEMANTICS.md S091 (b), S119)
 *
 * A slot typed as a record can hold undefined at run time (`m[id]!`,
 * `xs[i]!`). Asked for its key order such a record stops the program, and
 * asked for a field it throws. A field known as optional early brings code
 * that asks into programs that had none, so a pass is kept only where every
 * such ask is proven to meet a record (late-rounds.ts).
 *
 * The proof is made here, from the finished module, and not stated by the
 * code that builds an ask: nobody can forget it, or be wrong about it. A flow
 * analysis follows which locals hold a record at each point: after a test
 * (`isUndef`), a read or write that would have thrown, or a value made on the
 * spot. What it does not understand proves nothing, so the pass is dropped,
 * and the program stays as it was without the field.
 *
 * An ask of a helper's own parameter is a demand on the helper's callers.
 *
 * What it costs. Each function is read once, after those it calls, and each
 * of its nodes once; states grow with the nesting (held-state.ts). A helper
 * hands on a thing it does once per parameter it does it to, however often it
 * comes to it: a caller can't tell more. So its list is no longer than the
 * different things the program does times its parameters. But every call of a
 * helper repeats that list at its place, and every ask of a helper is one at
 * each place that comes to it. Those products are held to STEPS for each node
 * of the module: past that there is no proof. */
import type { RuntimeFacts } from "../lower-api.js";
import { undefStores } from "./absent-marks.js";
import { isEffect, type Around } from "./effects.js";
import { Assigned, eachNode, parts, State, type Node } from "./held-state.js";
import { typeEquals, type IrExpr, type IrFunction, type IrModule, type IrStmt } from "../../../ir/nodes.js";

/** Something that ends in a throw or a stop where a record is missing. */
export interface Ask {
  /** `order`: a key-order slot. `member`: a field, or a test that throws. */
  what: "order" | "member";
  /** "" where a throw does not say. */
  shapeId: string;
  /** The field's name; "" for a throw. */
  field: string;
  place: string;
}

export interface Held {
  /** The asks not proven to meet a record. */
  asks: Ask[];
  /** By function: where it does something the program can tell (effects.ts),
   * in the order it does. */
  effects: ReadonlyMap<string, ReadonlySet<string>>;
  /** Null: no `undef.fieldAbsent` of the module can stop it (S119 (i)), and
   * none is among the effects. Else the places that note a missing key or an
   * explicit undefined; it stops once both were noted. */
  notes: ReadonlySet<string> | null;
}

interface Seen { ask: Omit<Ask, "place">; param: number; place: string }
/** What a function does that the program can tell: `param` as in Seen. */
interface Effect { what: string; param: number; place: string }
interface Call { callee: string; caller: string; args: { held: boolean; param: number }[]; place: string }
interface Facts {
  asks: Seen[];
  /** Every value it returns is held. */
  givesHeld: boolean;
  /** No call of it returns. */
  ends: boolean;
  effects: Effect[];
}

const placeOf = (loc: Node["loc"]): string => `${loc?.file}\0${loc?.start}`;
function ofOnePlace(f: IrFunction): boolean {
  const place = placeOf(f.loc);
  let one = true;
  eachNode(f.body, (n) => (one &&= n.loc === undefined || placeOf(n.loc) === place));
  return one;
}

/** The functions something other than a plain call can run: with what
 * arguments is not known. */
function reachedOtherwise(mod: IrModule, names: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const left: unknown[] = Object.entries(mod).filter(([k]) => k !== "functions").map(([, v]) => v);
  for (const f of mod.functions) left.push(f.body, f.adapterOf, f.sole);
  while (left.length > 0) {
    const x = left.pop();
    if (typeof x === "string" && names.has(x)) out.add(x);
    if (x === null || typeof x !== "object") continue;
    const direct = (x as Node).kind === "call";
    for (const [k, y] of Object.entries(x)) if (k !== "loc" && !(direct && k === "callee")) left.push(y);
  }
  return out;
}

/** How many entries of helpers' lists may be handed on, for each node. */
const STEPS = 16;
/** ... and beside those, for a small module. */
const STEPS_FREE = 10_000;

/** The functions of `mod`, each after those it calls whose facts it uses
 * (but for a recursion). Without recursion of our own: a program can have
 * thousands of functions that each call the next. */
function calleesFirst(fns: ReadonlyMap<string, IrFunction>, isHelper: (name: string) => boolean): IrFunction[] {
  const uses = (f: IrFunction): string[] => {
    const out: string[] = [];
    eachNode(f.body, (n) => {
      const c = (n.kind === "exprStmt" ? n["expr"] : n) as Node;
      if (c.kind === "call" && (n !== c || isHelper(c["callee"] as string) || (c["type"] as Node).kind === "record")) out.push(c["callee"] as string);
    });
    return out;
  };
  const out: IrFunction[] = [];
  const met = new Set<string>();
  for (const root of fns.keys()) {
    const open: { f: IrFunction; uses: string[]; at: number }[] = [];
    const enter = (name: string): void => {
      const f = fns.get(name);
      if (f === undefined || met.has(name)) return;
      met.add(name);
      open.push({ f, uses: uses(f), at: 0 });
    };
    enter(root);
    while (open.length > 0) {
      const top = open[open.length - 1]!;
      if (top.at < top.uses.length) enter(top.uses[top.at++]!);
      else out.push(open.pop()!.f);
    }
  }
  return out;
}

const NOTHING_KNOWN: RuntimeFacts = { throws: () => true, checksCanNote: () => true };

/** What `mod` asks of records that may be missing; null: too much to follow
 * for a module of its size. `known`: LowerOptions.runtimeFacts. */
export function heldRecords(mod: IrModule, known: RuntimeFacts = NOTHING_KNOWN): Held | null {
  const fns = new Map(mod.functions.map((f) => [f.name, f] as const));
  const otherwise = reachedOtherwise(mod, new Set(fns.keys()));
  const constGlobals = new Set((mod.globals ?? []).filter((g) => !g.mutable).map((g) => g.id));
  const facts = new Map<string, Facts>();
  const callers = new Map<string, Call[]>();
  /** The copies of records that may be missing. */
  const lacking: Node[] = [];

  // Only the compiler's own helpers hand an ask on to their callers. (Code of
  // the program can have such a name, a module's or a method's, but a helper
  // is all of one place.)
  const helpers = new Set(mod.functions.filter((f) => f.name.startsWith("%") && !otherwise.has(f.name) && ofOnePlace(f)).map((f) => f.name));
  const isHelper = (name: string): boolean => helpers.has(name);

  /** Undefined: not a function of the module, or not read yet, a recursion. */
  const factsOf = (name: string): Facts | undefined => facts.get(name);
  let nodes = 0;
  for (const f of mod.functions) eachNode(f.body, () => nodes++);
  let left = STEPS_FREE + STEPS * nodes;

  const readFunction = (fn: IrFunction): Facts => {
    const out: Facts = { asks: [], givesHeld: true, ends: false, effects: [] };
    let returns = false;
    // A boxed local can change in another function.
    const steady = new Map(fn.locals.map((l) => [l.id, l.boxed !== true || !l.mutable] as const));
    const follows = (id: string): boolean => steady.get(id) ?? constGlobals.has(id);
    const handsOn = isHelper(fn.name);
    const assigned = new Assigned();
    const changed = assigned.in(fn.body);
    const params = new Map(fn.params.map((p, i) => [p.localId, handsOn && !changed.has(p.localId) ? i : -1] as const));
    const paramOf = (e: unknown): number => ((e as Node).kind === "varRef" ? params.get((e as Node)["localId"] as string) ?? -1 : -1);
    // A helper's callers see what it does, and to which parameter; elsewhere
    // what is done at each place counts.
    const done = new Set<string>();
    const around: Around = {
      own: handsOn ? new Set(fn.locals.map((l) => l.id).filter((id) => !params.has(id))) : null,
      checked: new Set(fn.locals.filter((l) => l.tdz === true).map((l) => l.id)),
      throws: known.throws,
    };
    const effect = (n: Node, what = `${n.kind} ${[n["callee"], n["fn"], n["method"]].find((x) => typeof x === "string") ?? ""}`, param = -1): void => {
      const place = placeOf(n.loc);
      const key = `${what}\0${handsOn ? param : place}`;
      if (done.has(key)) return;
      done.add(key);
      out.effects.push({ what, param, place });
    };

    /** Whoever comes past a use of `e` that fails on undefined has it. */
    const gain = (e: unknown, s: State): void => {
      const n = e as Node;
      if ((n.kind === "varRef" || n.kind === "assignExpr") && follows(n["localId"] as string)) s.set(n["localId"] as string, true);
      else if (n.kind === "seqExpr") gain(n["result"], s);
    };
    /** `n` asks its record `obj`, whose heldness is `held`. */
    const ask = (n: Node, obj: Node, held: boolean, what: Ask["what"], shapeId: string, field: string, s: State): void => {
      if (!held) {
        out.asks.push({ ask: { what, shapeId, field }, param: paramOf(obj), place: placeOf(n.loc) });
        if (what === "member") effect(n, `ask ${field}`, paramOf(obj));
      }
      gain(obj, s);
    };
    /** The parts of a node whose order of evaluation is not known here: each
     * on its own, and nothing learned from them. */
    const apart = (v: unknown, s: State): void => {
      s.without(assigned.in(v));
      each(v, s);
    };
    const each = (v: unknown, s: State): void => {
      if (v === null || typeof v !== "object") return;
      if (!Array.isArray(v) && typeof (v as Node).kind === "string" && "loc" in v) {
        const t = s.branch();
        if (isStmt(v as Node)) stmt(v as Node, t);
        else expr(v as Node, t);
        return;
      }
      for (const x of Array.isArray(v) ? v : parts(v)) each(x, s);
    };
    const set = (id: string, held: boolean, s: State): void => s.set(id, held && follows(id));

    /** The states where `e`, a condition, is true and where it is false. */
    const cond = (e: unknown, s: State): { yes: State; no: State } => {
      const n = e as Node;
      if (n.kind === "isUndef") {
        const held = expr(n["operand"], s);
        const [yes, no] = [s.branch(), s.branch()];
        if (!held) gain(n["operand"], no);
        if (paramOf(n["operand"]) >= 0) yes.set(`!${(n["operand"] as Node)["localId"]}`, true);
        return { yes, no };
      }
      if (n.kind === "unary" && n["op"] === "!") {
        const { yes, no } = cond(n["operand"], s);
        return { yes: no, no: yes };
      }
      if (n.kind === "logical") {
        const l = cond(n["left"], s);
        const and = n["op"] === "&&";
        const r = cond(n["right"], and ? l.yes : l.no);
        return and ? { yes: r.yes, no: s.both(l.no, r.no) } : { yes: s.both(l.yes, r.yes), no: r.no };
      }
      if (n.kind === "seqExpr") {
        stmts(n["stmts"] as Node[], s);
        return cond(n["result"], s);
      }
      expr(n, s);
      return { yes: s.branch(), no: s.branch() };
    };

    /** Evaluates `e`; is its value surely not undefined? */
    const expr = (e: unknown, s: State): boolean => {
      const n = e as Node;
      if (!OWN.has(n.kind) && isEffect(n, around)) effect(n);
      switch (n.kind) {
        case "varRef": return s.has(n["localId"] as string) || n["localId"] === "this.0";
        case "new":
          effect(n);
          apart(parts(n), s);
          return true;
        case "closure": case "arrayLit":
          apart(parts(n), s);
          return true;
        case "recordLit":
          for (const f of n["fields"] as { value: IrExpr }[]) expr(f.value, s);
          return true;
        case "assignExpr": {
          const held = expr(n["value"], s);
          set(n["localId"] as string, held, s);
          return held;
        }
        case "seqExpr":
          stmts(n["stmts"] as Node[], s);
          return expr(n["result"], s);
        case "isUndef": case "logical": case "unary": {
          if (n.kind === "unary" && n["op"] !== "!") {
            expr(n["operand"], s);
            return true;
          }
          const { yes, no } = cond(n, s);
          s.take(s.both(yes, no));
          return false;
        }
        case "ternary": {
          const { yes, no } = cond(n["cond"], s);
          const a = expr(n["then"], yes);
          const b = expr(n["else_"], no);
          s.take(s.both(yes, no));
          return a && b;
        }
        case "nullish": case "orDefault": case "optChain": {
          // (the second part may not run)
          const [first, second] = n.kind === "optChain" ? [n["receiver"], n["body"]] : [n["left"], n["right"]];
          const a = expr(first, s);
          const t = s.branch();
          const b = expr(second, t);
          s.take(s.both(s, t));
          return n.kind === "nullish" && a && b;
        }
        case "recordGet": {
          const obj = n["obj"] as Node;
          const held = expr(obj, s);
          if (n["spreadCopy"] === true) {
            if (!held) lacking.push(n);
          } else ask(n, obj, held, "member", n["shapeId"] as string, n["field"] as string, s);
          return false;
        }
        case "recordOrder": {
          const obj = n["obj"] as Node;
          ask(n, obj, expr(obj, s), "order", n["shapeId"] as string, "", s);
          return false;
        }
        case "call": {
          const callee = n["callee"] as string;
          const args = (n["args"] as Node[]).map((a) => ({ held: expr(a, s), param: paramOf(a) }));
          if (!callers.has(callee)) callers.set(callee, []);
          callers.get(callee)!.push({ callee, caller: fn.name, args, place: placeOf(n.loc) });
          const f = fns.get(callee);
          const known = isHelper(callee) ? factsOf(callee) : undefined;
          if (known === undefined) effect(n);
          left -= known?.effects.length ?? 0;
          if (left >= 0) for (const x of known?.effects ?? []) if (x.param < 0 || !args[x.param]!.held) effect(n, x.what, x.param < 0 ? -1 : args[x.param]!.param);
          if (f === undefined || f.async === true || f.generator !== undefined || (n["type"] as Node).kind !== "record") return false;
          return typeEquals(f.returnType, n["type"] as never) && factsOf(callee)?.givesHeld === true;
        }
        default:
          apart(parts(n), s);
          return false;
      }
    };

    /** Runs statements; does control never come past them? */
    const stmts = (list: readonly Node[], s: State): boolean => list.some((x) => stmt(x, s));
    /** A body that runs any number of times, from `s` less what it changes. */
    const loop = (n: Node, s: State, run: () => void): boolean => {
      s.without(assigned.in(n));
      run();
      return false;
    };

    const stmt = (n: Node, s: State): boolean => {
      if (!OWN.has(n.kind) && isEffect(n, around)) effect(n);
      switch (n.kind) {
        case "varDecl": case "assign": {
          const v = n["init"] ?? n["value"];
          set(n["localId"] as string, v !== null && v !== undefined && expr(v, s), s);
          return false;
        }
        case "exprStmt": {
          const e = n["expr"] as Node;
          expr(e, s);
          return e.kind === "call" && factsOf(e["callee"] as string)?.ends === true;
        }
        case "if": {
          const { yes, no } = cond(n["cond"], s);
          const a = stmts(n["then"] as Node[], yes);
          const b = stmts((n["else_"] as Node[] | null) ?? [], no);
          s.take(a ? no : b ? yes : s.both(yes, no));
          return a && b;
        }
        case "while": return loop(n, s, () => {
          const { yes, no } = cond(n["cond"], s.branch());
          stmts(n["body"] as Node[], yes);
          if (!assigned.breaks(n["body"])) s.take(no);
        });
        case "doWhile": return loop(n, s, () => {
          stmts(n["body"] as Node[], s.branch());
          cond(n["cond"], s.branch());
        });
        case "for": return loop(n, s, () => {
          const t = s.branch();
          if (n["init"] !== null) stmt(n["init"] as Node, t);
          t.without(assigned.in([n["cond"], n["update"], n["body"]]));
          const yes = n["cond"] === null ? t : cond(n["cond"], t).yes;
          stmts(n["body"] as Node[], yes.branch());
          t.without(assigned.in(n["body"]));
          if (n["update"] !== null) stmt(n["update"] as Node, t);
        });
        case "forOf": return loop(n, s, () => {
          expr(n["iterable"], s);
          s.without(assigned.in(n));
          stmts(n["body"] as Node[], s.branch());
        });
        case "switch": return loop(n, s, () => {
          expr(n["disc"], s);
          s.without(assigned.in(n["cases"]));
          for (const c of n["cases"] as { test: Node | null; body: Node[] }[]) {
            if (c.test !== null) expr(c.test, s.branch());
            stmts(c.body, s.branch());
          }
        });
        case "tryCatch": return loop(n, s, () => {
          for (const b of ["tryBody", "catchBody", "finallyBody"]) stmts((n[b] as Node[] | null) ?? [], s.branch());
        });
        case "block": {
          if (((n["labels"] as string[] | undefined) ?? []).length === 0) return stmts(n["body"] as Node[], s);
          return loop(n, s, () => void stmts(n["body"] as Node[], s.branch()));
        }
        case "return":
          returns = true;
          if (n["value"] === null || !expr(n["value"], s)) out.givesHeld = false;
          apart(n["park"], s);
          return true;
        case "throw": {
          expr(n["value"], s);
          // (not reached where a parameter known to be missing is there)
          const param = fn.params.findIndex((p) => s.has(`!${p.localId}`));
          out.asks.push({ ask: { what: "member", shapeId: "", field: "" }, param, place: placeOf(n.loc) });
          effect(n, "ask", param);
          return true;
        }
        case "rethrow": case "break": case "continue": return true;
        case "runtimeFence":
          apart(parts(n), s);
          return n["underClassUnions"] === undefined && n["underSharedArm"] === undefined;
        case "recordSet": case "recordOrderSet": {
          const obj = n["obj"] as Node;
          const held = expr(obj, s);
          // The value runs before the write fails, and can set the local.
          expr(n["value"], s);
          if (n.kind === "recordSet") ask(n, obj, held, "member", n["shapeId"] as string, n["field"] as string, s);
          else ask(n, obj, held, "order", n["shapeId"] as string, "", s);
          s.without(assigned.in(n["value"]));
          return false;
        }
        default:
          apart(parts(n), s);
          return false;
      }
    };
    const ended = stmts(fn.body as unknown as Node[], new State());
    if (!ended || !returns) out.givesHeld = false;
    out.ends = ended && !returns && fn.async !== true && fn.generator === undefined;
    return out;
  };

  for (const f of calleesFirst(fns, isHelper)) {
    facts.set(f.name, readFunction(f));
    if (left < 0) return null;
  }
  /** The places outside the helpers that come to an ask of `fn` whose record
   * is its parameter `param`; -1: come to it whatever they give. */
  const comeFrom = (fn: string, param: number, place: string): string[] => {
    const out: string[] = [];
    const met = new Set<string>();
    const open = [{ fn, param, place }];
    while (open.length > 0 && left >= 0) {
      const at = open.pop()!;
      if (!isHelper(at.fn)) {
        out.push(at.place);
        continue;
      }
      const key = `${at.fn}\0${at.param}`;
      if (met.has(key)) continue;
      met.add(key);
      const calls = callers.get(at.fn) ?? [];
      left -= calls.length;
      for (const c of calls) {
        const arg = at.param < 0 ? undefined : c.args[at.param];
        if (arg?.held !== true) open.push({ fn: c.caller, param: arg?.param ?? -1, place: c.place });
      }
    }
    return out;
  };
  const asks: Ask[] = [];
  for (const [name, f] of facts) {
    const known = new Map<number, string[]>();
    for (const { ask, param, place } of f.asks) {
      if (!known.has(param)) known.set(param, isHelper(name) ? comeFrom(name, param, place) : []);
      const at = isHelper(name) ? known.get(param)! : [place];
      left -= at.length;
      if (left < 0) return null;
      for (const p of at) asks.push({ ...ask, place: p });
    }
  }
  const stored = undefStores(mod, otherwise);
  const stops = known.checksCanNote(mod) || (lacking.length > 0 && stored.length > 0);
  const notes = stops ? new Set([...lacking, ...stored].map((n) => `${n.kind}\0${placeOf(n.loc)}`)) : null;
  const effects = new Map<string, Set<string>>();
  for (const f of mod.functions) {
    // (a helper's are where it is called)
    if (isHelper(f.name)) continue;
    // (a pass numbers its functions as it makes them)
    const at = `${placeOf(f.loc)}\0${f.name.replace(/\d+$/, "")}`;
    if (!effects.has(at)) effects.set(at, new Set());
    for (const x of facts.get(f.name)!.effects) if (stops || x.what !== "libCall undef.fieldAbsent") effects.get(at)!.add(`${x.what}\0${x.place}`);
  }
  return { asks, effects, notes };
}

/** The nodes whose effect is noted where they are read. */
const OWN: ReadonlySet<string> = new Set<IrExpr["kind"] | IrStmt["kind"]>(["new", "call", "recordGet", "recordOrder", "recordSet", "recordOrderSet", "throw"]);
const STMTS: Record<IrStmt["kind"], true> = {
  varDecl: true, assign: true, exprStmt: true, if: true, while: true, doWhile: true, switch: true, for: true, arraySet: true, bytesSet: true,
  forOf: true, return: true, fieldSet: true, recordSet: true, recordKeySet: true, recordKeyDelete: true, recordOrderSet: true, break: true,
  continue: true, block: true, throw: true, runtimeFence: true, rethrow: true, tryCatch: true,
};
const isStmt = (n: Node): boolean => Object.hasOwn(STMTS, n.kind);
