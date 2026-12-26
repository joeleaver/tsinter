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
 * An ask of a helper's own parameter is a demand on the helper's callers. */
import { MAY_THROW_LIB_FNS, typeEquals, type IrExpr, type IrFunction, type IrLibFn, type IrModule, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";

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
  /** By function: where it throws, calls or asks, in the order it does. */
  effects: Map<string, string[]>;
}

type Node = { kind: string; loc?: SrcLoc } & Record<string, unknown>;
/** The locals that hold a record; `!p` for a parameter known to hold none. */
type State = Set<string>;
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

const placeOf = (loc: SrcLoc | undefined): string => `${loc?.file}\0${loc?.start}`;
const both = (a: State, b: State): State => new Set([...a].filter((x) => b.has(x)));
const become = (s: State, to: State): void => {
  if (s === to) return;
  const next = [...to];
  s.clear();
  for (const x of next) s.add(x);
};
const parts = (n: object): unknown[] => Object.entries(n).filter(([k]) => k !== "loc" && k !== "type").map(([, v]) => v);

/** Every node in `v`, itself included. */
function eachNode(v: unknown, f: (n: Node) => void): void {
  const left = [v];
  while (left.length > 0) {
    const x = left.pop();
    if (x === null || typeof x !== "object") continue;
    if (!Array.isArray(x) && typeof (x as Node).kind === "string") f(x as Node);
    for (const y of Array.isArray(x) ? x : parts(x)) left.push(y);
  }
}

/** Runtime functions that build a printed text, ask for a mark or make an
 * error no one has thrown: the program can't tell when they run. */
const isQuiet = (n: Node): boolean => n.kind === "libCall" && /^(insp\.|undef\.fieldAbsent$|error\.new$)/.test(n["fn"] as string) && !MAY_THROW_LIB_FNS.has(n["fn"] as IrLibFn);

/** The locals `v` assigns or declares. */
function assigned(v: unknown): Set<string> {
  const out = new Set<string>();
  eachNode(v, (n) => {
    if (n.kind === "varRef") return;
    for (const k of ["localId", "catchLocalId"]) if (typeof n[k] === "string") out.add(n[k] as string);
  });
  return out;
}

function ofOnePlace(f: IrFunction): boolean {
  const place = placeOf(f.loc);
  let one = true;
  eachNode(f.body, (n) => (one &&= n.loc === undefined || placeOf(n.loc) === place));
  return one;
}

const breaks = (v: unknown): boolean => {
  let found = false;
  eachNode(v, (n) => (found ||= n.kind === "break"));
  return found;
};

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

/** What `mod` asks of records that may be missing. */
export function heldRecords(mod: IrModule): Held {
  const fns = new Map(mod.functions.map((f) => [f.name, f] as const));
  const otherwise = reachedOtherwise(mod, new Set(fns.keys()));
  const constGlobals = new Set((mod.globals ?? []).filter((g) => !g.mutable).map((g) => g.id));
  const facts = new Map<string, Facts | null>();
  const callers = new Map<string, Call[]>();

  // Only the compiler's own helpers hand an ask on to their callers. (Code of
  // the program can have such a name, a module's or a method's, but a helper
  // is all of one place.)
  const helpers = new Set(mod.functions.filter((f) => f.name.startsWith("%") && !otherwise.has(f.name) && ofOnePlace(f)).map((f) => f.name));
  const isHelper = (name: string): boolean => helpers.has(name);

  const factsOf = (name: string): Facts | null => {
    const known = facts.get(name);
    if (known !== undefined) return known; // (null: being read, a recursion)
    const fn = fns.get(name);
    if (fn === undefined) return null;
    facts.set(name, null);
    const read = readFunction(fn);
    facts.set(name, read);
    return read;
  };

  const readFunction = (fn: IrFunction): Facts => {
    const out: Facts = { asks: [], givesHeld: true, ends: false, effects: [] };
    let returns = false;
    // A boxed local can change in another function.
    const steady = new Map(fn.locals.map((l) => [l.id, l.boxed !== true || !l.mutable] as const));
    const follows = (id: string): boolean => steady.get(id) ?? constGlobals.has(id);
    const handsOn = isHelper(fn.name);
    const changed = assigned(fn.body);
    const params = new Map(fn.params.map((p, i) => [p.localId, handsOn && !changed.has(p.localId) ? i : -1] as const));
    const paramOf = (e: unknown): number => ((e as Node).kind === "varRef" ? params.get((e as Node)["localId"] as string) ?? -1 : -1);
    const effect = (n: Node, what = `${n.kind} ${[n["callee"], n["fn"], n["method"]].find((x) => typeof x === "string") ?? ""}`, param = -1): void =>
      void out.effects.push({ what, param, place: placeOf(n.loc) });
    const without = (s: State, ids: ReadonlySet<string>): void => ids.forEach((id) => s.delete(id));

    /** Whoever comes past a use of `e` that fails on undefined has it. */
    const gain = (e: unknown, s: State): void => {
      const n = e as Node;
      if ((n.kind === "varRef" || n.kind === "assignExpr") && follows(n["localId"] as string)) s.add(n["localId"] as string);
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
      without(s, assigned(v));
      each(v, s);
    };
    const each = (v: unknown, s: State): void => {
      if (v === null || typeof v !== "object") return;
      if (!Array.isArray(v) && typeof (v as Node).kind === "string" && "loc" in v) {
        const t = new Set(s);
        if (isStmt(v as Node)) stmt(v as Node, t);
        else expr(v as Node, t);
        return;
      }
      for (const x of Array.isArray(v) ? v : parts(v)) each(x, s);
    };
    const set = (id: string, held: boolean, s: State): void => {
      if (held && follows(id)) s.add(id);
      else s.delete(id);
    };

    /** The states where `e`, a condition, is true and where it is false. */
    const cond = (e: unknown, s: State): { yes: State; no: State } => {
      const n = e as Node;
      if (n.kind === "isUndef") {
        const held = expr(n["operand"], s);
        const [yes, no] = [new Set(s), new Set(s)];
        if (!held) gain(n["operand"], no);
        if (paramOf(n["operand"]) >= 0) yes.add(`!${(n["operand"] as Node)["localId"]}`);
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
        return and ? { yes: r.yes, no: both(l.no, r.no) } : { yes: both(l.yes, r.yes), no: r.no };
      }
      if (n.kind === "seqExpr") {
        stmts(n["stmts"] as Node[], s);
        return cond(n["result"], s);
      }
      expr(n, s);
      return { yes: new Set(s), no: new Set(s) };
    };

    /** Evaluates `e`; is its value surely not undefined? */
    const expr = (e: unknown, s: State): boolean => {
      const n = e as Node;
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
          become(s, both(yes, no));
          return false;
        }
        case "ternary": {
          const { yes, no } = cond(n["cond"], s);
          const a = expr(n["then"], yes);
          const b = expr(n["else_"], no);
          become(s, both(yes, no));
          return a && b;
        }
        case "nullish": case "orDefault": case "optChain": {
          // (the second part may not run)
          const [first, second] = n.kind === "optChain" ? [n["receiver"], n["body"]] : [n["left"], n["right"]];
          const a = expr(first, s);
          const t = new Set(s);
          const b = expr(second, t);
          become(s, both(s, t));
          return n.kind === "nullish" && a && b;
        }
        case "recordGet": {
          const obj = n["obj"] as Node;
          const held = expr(obj, s);
          if (n["spreadCopy"] !== true) ask(n, obj, held, "member", n["shapeId"] as string, n["field"] as string, s);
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
          const known = isHelper(callee) ? factsOf(callee) : null;
          if (known === null) effect(n);
          for (const x of known?.effects ?? []) if (x.param < 0 || !args[x.param]!.held) effect(n, x.what, x.param < 0 ? -1 : args[x.param]!.param);
          if (f === undefined || f.async === true || f.generator !== undefined || (n["type"] as Node).kind !== "record") return false;
          return typeEquals(f.returnType, n["type"] as never) && factsOf(callee)?.givesHeld === true;
        }
        default:
          if (/^(callValue|virtualCall|libCall|awaitExpr|yieldExpr)$/.test(n.kind) && !isQuiet(n)) effect(n);
          apart(parts(n), s);
          return false;
      }
    };

    /** Runs statements; does control never come past them? */
    const stmts = (list: readonly Node[], s: State): boolean => list.some((x) => stmt(x, s));
    /** A body that runs any number of times, from `s` less what it changes. */
    const loop = (n: Node, s: State, run: () => void): boolean => {
      without(s, assigned(n));
      run();
      return false;
    };

    const stmt = (n: Node, s: State): boolean => {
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
          become(s, a ? no : b ? yes : both(yes, no));
          return a && b;
        }
        case "while": return loop(n, s, () => {
          const { yes, no } = cond(n["cond"], new Set(s));
          stmts(n["body"] as Node[], yes);
          if (!breaks(n["body"])) become(s, no);
        });
        case "doWhile": return loop(n, s, () => {
          stmts(n["body"] as Node[], new Set(s));
          cond(n["cond"], new Set(s));
        });
        case "for": return loop(n, s, () => {
          const t = new Set(s);
          if (n["init"] !== null) stmt(n["init"] as Node, t);
          without(t, assigned([n["cond"], n["update"], n["body"]]));
          const yes = n["cond"] === null ? t : cond(n["cond"], t).yes;
          stmts(n["body"] as Node[], new Set(yes));
          without(t, assigned(n["body"]));
          if (n["update"] !== null) stmt(n["update"] as Node, t);
        });
        case "forOf": return loop(n, s, () => {
          expr(n["iterable"], s);
          without(s, assigned(n));
          stmts(n["body"] as Node[], new Set(s));
        });
        case "switch": return loop(n, s, () => {
          expr(n["disc"], s);
          without(s, assigned(n["cases"]));
          for (const c of n["cases"] as { test: Node | null; body: Node[] }[]) {
            if (c.test !== null) expr(c.test, new Set(s));
            stmts(c.body, new Set(s));
          }
        });
        case "tryCatch": return loop(n, s, () => {
          for (const b of ["tryBody", "catchBody", "finallyBody"]) stmts((n[b] as Node[] | null) ?? [], new Set(s));
        });
        case "block": {
          if (((n["labels"] as string[] | undefined) ?? []).length === 0) return stmts(n["body"] as Node[], s);
          return loop(n, s, () => void stmts(n["body"] as Node[], new Set(s)));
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
          without(s, assigned(n["value"]));
          return false;
        }
        default:
          apart(parts(n), s);
          return false;
      }
    };
    const ended = stmts(fn.body as unknown as Node[], new Set());
    if (!ended || !returns) out.givesHeld = false;
    out.ends = ended && !returns && fn.async !== true && fn.generator === undefined;
    return out;
  };

  for (const f of mod.functions) factsOf(f.name);
  /** The places outside the helpers that come to an ask of `fn` whose record
   * is its parameter `param`; -1: come to it whatever they give. */
  const comeFrom = (fn: string, param: number, place: string, met: Set<string>): string[] => {
    if (!isHelper(fn)) return [place];
    if (met.has(`${fn}\0${param}`)) return [];
    met.add(`${fn}\0${param}`);
    return (callers.get(fn) ?? []).flatMap((c) => {
      const arg = param < 0 ? undefined : c.args[param];
      return arg?.held === true ? [] : comeFrom(c.caller, arg?.param ?? -1, c.place, met);
    });
  };
  const asks: Ask[] = [];
  for (const [name, f] of facts) {
    const known = new Map<number, string[]>();
    for (const { ask, param, place } of f!.asks) {
      if (!known.has(param)) known.set(param, comeFrom(name, param, place, new Set()));
      for (const at of isHelper(name) ? known.get(param)! : [place]) asks.push({ ...ask, place: at });
    }
  }
  const effects = new Map<string, string[]>();
  for (const f of mod.functions) {
    // (a helper's are where it is called)
    if (isHelper(f.name)) continue;
    // (a pass numbers its functions as it makes them)
    const at = `${placeOf(f.loc)}\0${f.name.replace(/\d+$/, "")}`;
    effects.set(at, [...new Set([...(effects.get(at) ?? []), ...facts.get(f.name)!.effects.map((x) => `${x.what}\0${x.place}`)])]);
  }
  return { asks, effects };
}

const STMTS: Record<IrStmt["kind"], true> = {
  varDecl: true, assign: true, exprStmt: true, if: true, while: true, doWhile: true, switch: true, for: true, arraySet: true, bytesSet: true,
  forOf: true, return: true, fieldSet: true, recordSet: true, recordKeySet: true, recordKeyDelete: true, recordOrderSet: true, break: true,
  continue: true, block: true, throw: true, runtimeFence: true, rethrow: true, tryCatch: true,
};
const isStmt = (n: Node): boolean => Object.hasOwn(STMTS, n.kind);
