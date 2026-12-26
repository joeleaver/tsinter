/* Which function a value of a lowered module may be, read backwards from a
 * use of it to the places it can come from. */
import type { IrFunction, IrModule } from "../../../ir/nodes.js";
import { eachEdge, type Node, unguarded } from "./handed-on.js";

/** `yes`: one of the asked functions may get there. `no`: none can.
 * `unknown`: the value comes from somewhere this file does not follow. */
export type Answer = "yes" | "no" | "unknown";

const either = (answers: Iterable<Answer>): Answer => {
  let all: Answer = "no";
  for (const a of answers) {
    if (a === "yes") return "yes";
    if (a === "unknown") all = "unknown";
  }
  return all;
};

type Site = [fn: IrFunction, value: Node];

/** The writes and calls of a module, by what they give a value to. */
export class Sources {
  private readonly functions: Map<string, IrFunction>;
  /** By local (`function local`) or global. */
  private readonly writes = new Map<string, Site[]>();
  /** Locals whose writes are not all in `writes`. */
  private readonly open = new Set<string>();
  /** The argument lists a function is called with by its name. */
  private readonly calls = new Map<string, [IrFunction, Node[]][]>();
  /** Functions that may be called in other ways too. */
  private readonly loose = new Set<string>();
  /** The closures over a function, with the function that makes each. */
  private readonly made = new Map<string, Site[]>();
  /** What a record's field is given, by shape and field. */
  private readonly fields = new Map<string, Site[]>();
  private readonly globals: ReadonlySet<string>;

  constructor(mod: IrModule) {
    this.functions = new Map(mod.functions.map((f) => [f.name, f]));
    this.globals = new Set((mod.globals ?? []).map((g) => g.id));
    const add = <T>(to: Map<string, T[]>, key: string, value: T): void => void (to.get(key)?.push(value) ?? to.set(key, [value]));
    for (const fn of mod.functions) {
      const mutable = new Set(fn.locals.filter((l) => l.mutable).map((l) => l.id));
      const seen = new Set<Node>();
      eachEdge(fn, (n, parent, key) => {
        // (A closure that is called where it is made has no other callers.)
        if (n.kind === "closure" && !(parent?.kind === "callValue" && key === "callee")) this.loose.add(n["fnName"] as string);
        if (seen.has(n)) return;
        seen.add(n);
        const place = (id: unknown): string => this.keyOf(fn, id as string);
        const callee = n["callee"];
        switch (n.kind) {
          case "varDecl":
          case "assign":
          case "assignExpr": {
            const value = (n["init"] ?? n["value"]) as Node | null;
            if (value !== null) add(this.writes, place(n["localId"]), [fn, value]);
            return;
          }
          case "call":
            return add(this.calls, callee as string, [fn, n["args"] as Node[]]);
          case "callValue":
            if ((callee as Node).kind === "closure") add(this.calls, (callee as Node)["fnName"] as string, [fn, n["args"] as Node[]]);
            return;
          case "closure":
            add(this.made, n["fnName"] as string, [fn, n]);
            // A captured variable is written on both sides of the closure.
            for (const c of n["captures"] as string[]) if (mutable.has(c)) this.open.add(place(c));
            return;
          case "recordLit":
            for (const f of n["fields"] as { name: string; value: Node }[]) add(this.fields, `${(n["type"] as { shapeId?: string }).shapeId} ${f.name}`, [fn, f.value]);
            return;
          case "recordSet":
            return add(this.fields, `${n["shapeId"] as string} ${n["field"] as string}`, [fn, n["value"] as Node]);
          case "varRef":
            return;
          default:
            // A loop's variable, a caught value: not followed.
            if (typeof n["localId"] === "string") this.open.add(place(n["localId"]));
            if (typeof n["catchLocalId"] === "string") this.open.add(place(n["catchLocalId"]));
        }
      });
    }
    // `new`, a class value and a virtual call name no function. (The host
    // gives a library's exports no function.)
    for (const fn of mod.functions) if (fn.params[0]?.name === "this" || fn.name.endsWith(".constructor")) this.loose.add(fn.name);
  }

  private keyOf(fn: IrFunction, id: string): string {
    return this.globals.has(id) ? id : `${fn.name} ${id}`;
  }

  /** Whether the function `n`, a value in `fn`, may be one that `is` says yes
   * to. `is` answers undefined where it has nothing to say. */
  mayBe(fn: IrFunction, n: Node, is: (fn: IrFunction, n: Node) => Answer | undefined): Answer {
    const seen = new Map<string, Answer>();
    const at = (of: IrFunction, node: Node): Answer => {
      const e = unguarded(node);
      const known = is(of, e);
      if (known !== undefined) return known;
      switch (e.kind) {
        case "closure": {
          // An adapter is the function it calls.
          const target = this.functions.get(e["fnName"] as string);
          const i = target?.captures?.findIndex((c) => c.localId === target.adapterOf) ?? -1;
          return i < 0 ? "no" : local(of, (e["captures"] as string[])[i]!);
        }
        case "varRef":
          return local(of, e["localId"] as string);
        case "unionNarrow":
        case "unionWrap":
        case "arityWiden":
          return at(of, e["value"] as Node);
        case "ternary":
          return either([at(of, e["then"] as Node), at(of, e["else_"] as Node)]);
        case "recordGet": {
          // (What else gives the field a value is not followed.)
          const given = (this.fields.get(`${e["shapeId"] as string} ${e["field"] as string}`) ?? []).map(([f, v]) => memo(`${f.name} ${e["shapeId"] as string} ${e["field"] as string}`, () => at(f, v)));
          return given.includes("yes") ? "yes" : "unknown";
        }
        case "unitLit":
        case "slotUndef":
          return "no";
        case "libCall":
          return (e["fn"] as string).startsWith("error.") ? "no" : "unknown";
        case "call": {
          const target = this.functions.get(e["callee"] as string);
          if (target === undefined) return "unknown";
          return memo(`result ${target.name}`, () => {
            const results: Answer[] = [];
            eachEdge(target, (r) => {
              if (r.kind === "return" && r["value"] !== null) results.push(at(target, r["value"] as Node));
            });
            return either(results);
          });
        }
        default:
          return "unknown";
      }
    };
    const memo = (key: string, answer: () => Answer): Answer => {
      const known = seen.get(key);
      if (known !== undefined) return known;
      seen.set(key, "no");
      const a = answer();
      seen.set(key, a);
      return a;
    };
    const local = (of: IrFunction, id: string): Answer => {
      const key = this.keyOf(of, id);
      return memo(key, () => {
        const answers: Answer[] = (this.writes.get(key) ?? []).map(([f, v]) => at(f, v));
        if (this.open.has(key)) answers.push("unknown");
        const param = of.params.findIndex((p) => p.localId === id);
        const capture = of.captures?.findIndex((c) => c.localId === id) ?? -1;
        if (param >= 0) {
          if (this.loose.has(of.name) || !this.calls.has(of.name)) answers.push("unknown");
          for (const [f, args] of this.calls.get(of.name) ?? []) answers.push(args[param] === undefined ? "unknown" : at(f, args[param]));
        } else if (capture >= 0) {
          for (const [f, c] of this.made.get(of.name) ?? []) answers.push(local(f, (c["captures"] as string[])[capture]!));
        }
        return answers.length === 0 ? "unknown" : either(answers);
      });
    };
    return at(fn, n);
  }
}
