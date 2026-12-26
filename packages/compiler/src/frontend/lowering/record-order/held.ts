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
import { typeEquals, type IrExpr, type IrFunction, type IrModule, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";

/** The IR nodes that ask a record (their `obj`) for its order slots. The
 * emitter gives the slot to no other node (OrderSlot, backend
 * assembler/state.ts), so a new one does not compile until it is listed, and
 * is then checked like these. */
export const ORDER_ASKS = { recordOrder: true, recordOrderSet: true } as const;
export type OrderAsk = keyof typeof ORDER_ASKS;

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
  /** By the place of a function: where it throws, calls or asks, in the
   * order it does. */
  effects: Map<string, string[]>;
}

type Node = { kind: string; loc?: SrcLoc } & Record<string, unknown>;
type State = Set<string>;
interface Seen { ask: Omit<Ask, "place">; param: number; place: string }
interface Call { callee: string; caller: string; args: { held: boolean; param: number }[]; place: string }
interface Facts {
  asks: Seen[];
  /** Every value it returns is held. */
  givesHeld: boolean;
  /** It has a `throw` of its own. */
  throws: boolean;
  /** No call of it returns. */
  ends: boolean;
  effects: string[];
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

/** The locals `v` assigns or declares. */
function assigned(v: unknown): Set<string> {
  const out = new Set<string>();
  eachNode(v, (n) => {
    if (n.kind === "varRef") return;
    for (const k of ["localId", "catchLocalId"]) if (typeof n[k] === "string") out.add(n[k] as string);
  });
  return out;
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
    const out: Facts = { asks: [], givesHeld: true, throws: false, ends: false, effects: [] };
    let returns = false;
    // A boxed local can change in another function.
    const steady = new Map(fn.locals.map((l) => [l.id, l.boxed !== true || !l.mutable] as const));
    const follows = (id: string): boolean => steady.get(id) ?? constGlobals.has(id);
    // Only the compiler's own helpers hand an ask on to their callers.
    const handsOn = fn.name.startsWith("%") && !otherwise.has(fn.name);
    const changed = assigned(fn.body);
    const params = new Map(fn.params.map((p, i) => [p.localId, handsOn && !changed.has(p.localId) ? i : -1] as const));
    const paramOf = (e: unknown): number => ((e as Node).kind === "varRef" ? params.get((e as Node)["localId"] as string) ?? -1 : -1);
    const effect = (n: Node, what: string): void => void out.effects.push(`${what}\0${placeOf(n.loc)}`);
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
        if (what === "member") effect(n, "ask");
      }
      gain(obj, s);
    };
    /** The parts of a node whose order of evaluation is not known here: each
     * on its own, and nothing learned from them. */
    const apart = (v: unknown, s: State): void => {
      if (v === null || typeof v !== "object") return;
      if (!Array.isArray(v) && typeof (v as Node).kind === "string" && "loc" in v) {
        without(s, assigned(v));
        const t = new Set(s);
        if (isStmt(v as Node)) stmt(v as Node, t);
        else expr(v as Node, t);
        return;
      }
      for (const x of Array.isArray(v) ? v : parts(v)) apart(x, s);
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
        const no = new Set(s);
        if (!held) gain(n["operand"], no);
        return { yes: new Set(s), no };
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
          effect(n, "new");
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
        case "call": {
          const callee = n["callee"] as string;
          const args = (n["args"] as Node[]).map((a) => ({ held: expr(a, s), param: paramOf(a) }));
          if (!callers.has(callee)) callers.set(callee, []);
          callers.get(callee)!.push({ callee, caller: fn.name, args, place: placeOf(n.loc) });
          const f = fns.get(callee);
          const known = callee.startsWith("%") ? factsOf(callee) : null;
          if (known?.throws === true) {
            // A helper that throws where its record is missing, or always.
            const missing = args.findIndex((a, i) => !a.held && f!.params[i]?.type.kind === "record");
            if (known.ends || missing >= 0) {
              const t = f!.params[missing]?.type;
              out.asks.push({ ask: { what: "member", shapeId: t?.kind === "record" ? t.shapeId : "", field: "" }, param: args[missing]?.param ?? -1, place: placeOf(n.loc) });
              effect(n, "ask");
            }
          } else if (known === null) effect(n, "call");
          if (f === undefined || f.async === true || f.generator !== undefined || (n["type"] as Node).kind !== "record") return false;
          return typeEquals(f.returnType, n["type"] as never) && factsOf(callee)?.givesHeld === true;
        }
        default:
          if (Object.hasOwn(ORDER_ASKS, n.kind)) {
            const obj = n["obj"] as Node;
            ask(n, obj, expr(obj, s), "order", n["shapeId"] as string, "", s);
            return false;
          }
          if (/^(callValue|virtualCall|libCall|awaitExpr|yieldExpr)$/.test(n.kind)) effect(n, n.kind);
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
          return e.kind === "call" && facts.get(e["callee"] as string)?.ends === true;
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
          if (n["update"] !== null) stmt(n["update"] as Node, new Set(t));
        });
        case "forOf": return loop(n, s, () => {
          expr(n["iterable"], s);
          stmts(n["body"] as Node[], new Set(s));
        });
        case "switch": return loop(n, s, () => {
          expr(n["disc"], s);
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
          return true;
        case "throw":
          expr(n["value"], s);
          out.throws = true;
          // (a helper's is counted where it is called)
          if (!fn.name.startsWith("%")) {
            out.asks.push({ ask: { what: "member", shapeId: "", field: "" }, param: -1, place: placeOf(n.loc) });
            effect(n, "ask");
          }
          return true;
        case "rethrow": case "break": case "continue": return true;
        case "runtimeFence": return true;
        case "recordSet": {
          const obj = n["obj"] as Node;
          const held = expr(obj, new Set(s));
          apart([obj, n["value"]], s);
          ask(n, obj, held, "member", n["shapeId"] as string, n["field"] as string, s);
          return false;
        }
        default:
          if (Object.hasOwn(ORDER_ASKS, n.kind)) {
            const obj = n["obj"] as Node;
            const held = expr(obj, s);
            ask(n, obj, held, "order", n["shapeId"] as string, "", s);
          }
          apart(parts(n), s);
          return false;
      }
    };
    const ended = stmts(fn.body as unknown as Node[], new Set());
    if (!ended || !returns) out.givesHeld = false;
    out.ends = ended && !returns;
    return out;
  };

  for (const f of mod.functions) factsOf(f.name);
  const asks: Ask[] = [];
  for (const [name, f] of facts) {
    for (const a of f!.asks) {
      const met = new Set<string>();
      const from = (fn: string, param: number, place: string): void => {
        if (param < 0) {
          asks.push({ ...a.ask, place });
          return;
        }
        if (met.has(`${fn}\0${param}`)) return;
        met.add(`${fn}\0${param}`);
        for (const c of callers.get(fn) ?? []) {
          const arg = c.args[param] ?? { held: false, param: -1 };
          if (!arg.held) from(c.caller, arg.param, c.place);
        }
      };
      from(name, a.param, a.place);
    }
  }
  const effects = new Map<string, string[]>();
  for (const f of mod.functions) {
    if (f.name.startsWith("%ord.")) continue;
    const at = placeOf(f.loc);
    effects.set(at, [...(effects.get(at) ?? []), ...facts.get(f.name)!.effects]);
  }
  return { asks, effects };
}

const STMTS: Record<IrStmt["kind"], true> = {
  varDecl: true, assign: true, exprStmt: true, if: true, while: true, doWhile: true, switch: true, for: true, arraySet: true, bytesSet: true,
  forOf: true, return: true, fieldSet: true, recordSet: true, recordKeySet: true, recordKeyDelete: true, recordOrderSet: true, break: true,
  continue: true, block: true, throw: true, runtimeFence: true, rethrow: true, tryCatch: true,
};
const isStmt = (n: Node): boolean => Object.hasOwn(STMTS, n.kind);
