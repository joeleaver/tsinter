/* Where a parameter's value goes while its function runs, for the adapters
 * that copy an argument (adapter-copy-judge.ts; SEMANTICS.md S125 (Q)).
 *
 * A copy handed to a function that only reads it, and lets go of it before
 * it returns, cannot be told from the original: nothing holds both, unless
 * the original changes during the call (write-reach.ts). So this follows the
 * parameter, and each part of it that is a copy, through the function and
 * whatever it hands them to, array loops and their callbacks (the array they
 * pass as a last argument included). A use not named here keeps the value. */
import type { IrExpr, IrFunction, IrType } from "../../ir/nodes.js";
import { innerTypes, isNode, type Node, placeOf, walked } from "./copy-uses.js";
import { type Given, type KnownClosures, NONE } from "./known-closures.js";
import type { Lowerer } from "./lowerer.js";
import { PASS_THROUGH, tkey } from "./width-copy-tables.js";

/** What becomes of a value: let go of, handed back by the function, or
 * perhaps kept (or written, or asked for its identity). */
type Fate = "gone" | "returned" | "kept";
interface Step { up: Node; key: string }
/** One mention of a local, with the nodes around it, outermost first. */
interface Mention { at: IrExpr; path: readonly Step[] }

/** The mentions of every local, capture and optional chain in a function. */
export class Mentions {
  private readonly byFn = new Map<string, Map<string, Mention[]>>();

  constructor(private readonly byName: ReadonlyMap<string, IrFunction>) {}

  of(fn: string, id: string): readonly Mention[] {
    let all = this.byFn.get(fn);
    if (all === undefined) this.byFn.set(fn, (all = this.scan(fn)));
    return all.get(id) ?? [];
  }

  private scan(fn: string): Map<string, Mention[]> {
    const out = new Map<string, Mention[]>();
    const path: Step[] = [];
    const add = (id: string, at: Node): void => {
      const had = out.get(id);
      const m = { at: at as unknown as IrExpr, path: [...path] };
      if (had === undefined) out.set(id, [m]);
      else had.push(m);
    };
    const go = (n: unknown, up: Node | null, key: string): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (const x of n) go(x, up, key);
        return;
      }
      const r = n as Node;
      const own = isNode(r);
      if (own && up !== null) path.push({ up, key });
      if (own && r["kind"] === "varRef") add(r["localId"] as string, r);
      if (own && r["kind"] === "chainRecv") add(chainId(r["id"] as string), r);
      if (own && r["kind"] === "closure") for (const id of r["captures"] as string[]) add(id, r);
      for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") go(r[k], own ? r : up, own ? k : key);
      if (own && up !== null) path.pop();
    };
    go(this.byName.get(fn)?.body, null, "");
    return out;
  }
}

const chainId = (id: string): string => `chain\0${id}`;

/** Nodes that answer their operand itself. */
const SAME_VALUE: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  unionWrap: ["value"], unionNarrow: ["value"], upcast: ["value"], ternary: ["then", "else_"], logical: ["left", "right"],
  nullish: ["left", "right"], orDefault: ["left", "right"], seqExpr: ["result"], optChain: ["body"], recordGet: ["obj"], arrayGet: ["arr"], unionDisc: ["value"],
}));
/** Nodes that look at their operand and are done with it. */
const LOOKS: ReadonlySet<string> = new Set(["exprStmt", "toBool", "isUndef", "unionIsTag", "tupleLength", "tupleCheck", "numLit", "bytesNew", "arrHasUndef", "recordOrder"]);

export class ArgumentFlow {
  private readonly fates = new Map<string, Fate>();
  private readonly holding = new Map<string, boolean>();

  /** `copies`: the type keys of the copied parts. `differs`: may a copy
   * print or list otherwise than its original? */
  constructor(
    private readonly L: Lowerer,
    private readonly byName: ReadonlyMap<string, IrFunction>,
    private readonly closures: KnownClosures,
    private readonly mentions: Mentions,
    private readonly copies: ReadonlySet<string>,
    private readonly differs: boolean,
  ) {}

  /** Does `fn` only read its parameter `id`, and let go of it? */
  letsGo(fn: string, id: string): boolean {
    return this.enter(fn, id, NONE) === "gone";
  }

  /** Is a copy a value of type `t`, or inside one? */
  private holds(t: IrType): boolean {
    const k = tkey(t);
    const had = this.holding.get(k);
    if (had !== undefined) return had;
    this.holding.set(k, false);
    const seen = new Set<string>();
    const queue = [t];
    let found = false;
    for (let x = queue.pop(); x !== undefined && !found; x = queue.pop()) {
      if (seen.has(tkey(x))) continue;
      seen.add(tkey(x));
      found = this.copies.has(tkey(x));
      queue.push(...innerTypes(this.L, x));
    }
    this.holding.set(k, found);
    return found;
  }

  private enter(fn: string, id: string, env: Given): Fate {
    const f = this.byName.get(fn);
    if (f === undefined || f.async === true || f.generator !== undefined) return "kept";
    const key = `${fn}\0${id}\0${[...env].map(([k, v]) => `${k}=${v.join()}`).join(";")}`;
    const had = this.fates.get(key);
    if (had !== undefined) return had;
    // (Asked again inside itself: the strictest answer but `kept`. A `kept`
    // found further on is the answer of all that led to it, up to letsGo's
    // own, so no weaker one is remembered for a judgement that succeeds.)
    this.fates.set(key, "returned");
    const fate = this.follow(fn, id, env, new Set());
    this.fates.set(key, fate);
    return fate;
  }

  /** Every mention of the local `id`, and of those it is assigned to. */
  private follow(fn: string, id: string, env: Given, seen: Set<string>): Fate {
    if (seen.has(id)) return "gone";
    seen.add(id);
    let worst: Fate = "gone";
    for (const m of this.mentions.of(fn, id)) {
      const fate = m.at.kind === "closure" ? this.captured(id, m) : this.use(fn, m, env, seen);
      if (fate === "kept") return fate;
      if (fate === "returned") worst = fate;
    }
    return worst;
  }

  /** A closure over the value: only one that runs now and then never again. */
  private captured(id: string, { at, path }: Mention): Fate {
    const c = at as IrExpr & { kind: "closure" };
    const step = path[path.length - 1];
    if (step === undefined) return "kept";
    const { up, key } = step;
    const callee = up["kind"] === "call" && key === "args" ? this.byName.get(up["callee"] as string) : undefined;
    const param = callee?.params[(up["args"] as IrExpr[]).indexOf(at)];
    const runsNow = (up["kind"] === "callValue" && key === "callee") ||
      (callee !== undefined && param !== undefined && walked(this.L, callee.name, this.byName) && callee.async !== true && callee.generator === undefined && this.onlyCalled(callee.name, param.localId, new Set()));
    const inner = this.byName.get(c.fnName)?.captures?.[c.captures.indexOf(id)];
    if (!runsNow || inner === undefined) return "kept";
    return this.enter(c.fnName, inner.localId, NONE) === "gone" ? "gone" : "kept";
  }

  /** Does `fn` do nothing with its function parameter `id` but call it? */
  private onlyCalled(fn: string, id: string, seen: Set<string>): boolean {
    if (seen.has(`${fn}\0${id}`)) return true;
    seen.add(`${fn}\0${id}`);
    return this.mentions.of(fn, id).every(({ at, path }) => {
      const step = path[path.length - 1];
      if (step === undefined || at.kind === "closure") return false;
      if (step.up["kind"] === "callValue") return step.key === "callee";
      if (step.up["kind"] !== "call") return false;
      const callee = this.byName.get(step.up["callee"] as string);
      const param = callee?.params[(step.up["args"] as IrExpr[]).indexOf(at)];
      return callee !== undefined && param !== undefined && callee.async !== true && callee.generator === undefined && this.onlyCalled(callee.name, param.localId, seen);
    });
  }

  private use(fn: string, { at: ref, path }: Mention, env: Given, seen: Set<string>): Fate {
    let at = ref;
    for (let i = path.length - 1; i >= 0; i--) {
      if (!this.holds(at.type)) return "gone"; // a part that is no copy: the object JavaScript has
      const { up, key } = path[i]!;
      const kind = up["kind"] as string;
      if (kind === "recordGet" && up["spreadCopy"] === true && this.differs) return "kept";
      if (SAME_VALUE.get(kind)?.includes(key) === true) {
        at = up as unknown as IrExpr;
        continue;
      }
      if (LOOKS.has(kind)) return "gone";
      const next = this.step(fn, up, key, at, env, seen);
      if (next !== "same") return next;
      at = up as unknown as IrExpr;
    }
    return "kept";
  }

  /** What one node does with the value: `same` answers it on. */
  private step(fn: string, up: Node, key: string, at: IrExpr, env: Given, seen: Set<string>): Fate | "same" {
    const elemsGo = (): Fate => (at.type.kind === "array" && !this.holds(at.type.elem) ? "gone" : "kept");
    // (A captured variable outlives the function that assigns it.)
    const outer = (id: string): boolean => this.closures.isGlobal(id) || this.byName.get(fn)?.captures?.some((c) => c.localId === id) === true;
    const into = (id: string): Fate => (outer(id) ? "kept" : this.follow(fn, id, env, seen));
    switch (up["kind"]) {
      case "return":
        return "returned";
      case "varDecl":
      case "assign":
        return into(up["localId"] as string);
      case "assignExpr": {
        const fate = into(up["localId"] as string);
        return fate === "gone" ? "same" : "kept";
      }
      case "optChain": // (its receiver)
        return this.follow(fn, chainId(up["id"] as string), env, seen);
      case "forOf":
        return elemsGo() === "gone" ? "gone" : into(up["localId"] as string);
      case "arrayLit": {
        const spread = ((up["spreads"] as number[] | undefined) ?? []).includes((up["elems"] as IrExpr[]).indexOf(at));
        return spread ? elemsGo() : "kept";
      }
      case "arrIntrinsic":
        if (key !== "receiver" || placeOf(this.L, this.byName, up, key, at) !== "moves") return "kept";
        return up["method"] === "length" ? "gone" : elemsGo();
      case "bin":
      case "unionEq":
        return placeOf(this.L, this.byName, up, key, at) === "moves" ? "gone" : "kept";
      case "callValue": {
        const fns = key === "args" ? this.closures.of(up["callee"] as IrExpr, fn, env) : null;
        return fns === null ? "kept" : this.passed(fns, up["args"] as IrExpr[], at, fn, env);
      }
      case "call": {
        const callee = up["callee"] as string;
        if (PASS_THROUGH.test(callee)) return "same";
        if (walked(this.L, callee, this.byName)) return this.passed([callee], up["args"] as IrExpr[], at, fn, env);
        return this.listed(up, key, at);
      }
      default:
        return this.listed(up, key, at);
    }
  }

  /** A use that lists or prints the value, and keeps nothing of it. */
  private listed(up: Node, key: string, at: IrExpr): Fate {
    if (this.differs || placeOf(this.L, this.byName, up, key, at) !== "keys") return "kept";
    // (Object.values and entries hand the parts on; so may a keyed read.)
    const answer = up["type"] as IrType | undefined;
    return answer !== undefined && this.holds(answer) ? "kept" : "gone";
  }

  /** The value handed to functions of the program, at each place it stands
   * among the arguments. */
  private passed(fns: readonly string[], args: readonly IrExpr[], at: IrExpr, fn: string, env: Given): Fate | "same" {
    let out: Fate | "same" = "gone";
    for (const name of fns) {
      const f = this.byName.get(name);
      if (f === undefined) return "kept";
      const p = f.params[args.indexOf(at)];
      if (p === undefined) continue; // (a surplus argument: dropped)
      const fate = this.enter(name, p.localId, this.closures.envOf(f, args, fn, env));
      if (fate === "kept") return fate;
      if (fate === "returned") out = "same";
    }
    return out;
  }
}
