/* A union variable read before its first assignment (SEMANTICS.md S119).
 *
 * A union's undefined is a box of its own, not null, so a `let` or `var`
 * without a value must be given that box: every other reference kind's
 * undefined is the null its slot starts with. TypeScript rules out most
 * such reads, but not one through `let x!: T`, `x!` or a closure.
 *
 * Only a variable that may be read first is given it, by a walk of its
 * function in evaluation order; where the walk can't tell, the variable
 * counts as read. A captured one gets it in its declaration, which makes
 * the pass's own box. Any other gets it once, where the function starts: a
 * loop body's declaration doesn't empty the variable again (S167).
 *
 * An array callback that is inlined (inline-hof.ts) is copied from a module
 * filled already, so its variables start empty at each of its calls,
 * whatever kind of function the copy lands in. */
import type { IrExpr, IrFunction, IrModule, IrStmt } from "../../ir/nodes.js";
import type { WModule } from "./smb/wir.js";

type Node = Record<string, unknown>;
/** The variables surely assigned at a point; null where control never is. */
type Assigned = ReadonlySet<string> | null;

/** Is this a function the resumable lowering takes apart? */
export const isResumable = (fn: IrFunction): boolean => fn.async === true || fn.generator !== undefined;

/** `mod` with the functions `which` picks given their unions' undefined. */
export function fillUnassignedUnions<M extends IrModule | WModule>(mod: M, which: (fn: IrFunction) => boolean): M {
  if (mod.undefSlots !== true) return mod;
  let changed = false;
  const functions = (mod.functions as IrFunction[]).map((fn) => {
    if (!which(fn)) return fn;
    const body = filled(fn);
    if (body === fn.body) return fn;
    changed = true;
    return { ...fn, body };
  });
  return changed ? { ...mod, functions } as M : mod;
}

function filled(fn: IrFunction): IrStmt[] {
  const unions = new Map(fn.locals.filter((l) => l.type.kind === "union" && l.tdz !== true).map((l) => [l.id, l]));
  if (unions.size === 0) return fn.body;
  const empty = new Map<string, IrStmt & { kind: "varDecl" }>();
  collectEmpty(fn.body, (d) => { if (unions.has(d.localId)) empty.set(d.localId, d); });
  if (empty.size === 0) return fn.body;
  const read = new FirstReads(new Set(empty.keys())).of(fn.body);
  if (read.size === 0) return fn.body;
  const undefinedOf = (d: IrStmt & { kind: "varDecl" }): IrExpr =>
    ({ kind: "slotUndef", type: unions.get(d.localId)!.type, loc: d.loc });
  const boxed = new Set([...read].filter((id) => unions.get(id)!.boxed === true));
  const body = boxed.size === 0 ? fn.body : withInits(fn.body, boxed, undefinedOf);
  const atStart = [...read].filter((id) => !boxed.has(id)).map((id): IrStmt => {
    const d = empty.get(id)!;
    return { kind: "assign", localId: id, value: undefinedOf(d), loc: d.loc };
  });
  return [...atStart, ...body];
}

const isEmptyDecl = (n: Node): boolean => n["kind"] === "varDecl" && n["init"] === null;

/** The values of a node that can hold other nodes. */
const partsOf = (n: Node): unknown[] =>
  Object.entries(n).filter(([key, v]) => key !== "loc" && key !== "type" && v !== null && typeof v === "object").map(([, v]) => v);

function collectEmpty(node: unknown, found: (d: IrStmt & { kind: "varDecl" }) => void): void {
  if (Array.isArray(node)) {
    for (const x of node) if (x !== null && typeof x === "object") collectEmpty(x, found);
    return;
  }
  const n = node as Node;
  if (isEmptyDecl(n)) found(n as unknown as IrStmt & { kind: "varDecl" });
  else for (const part of partsOf(n)) collectEmpty(part, found);
}

/** `node` with an initializer in the empty declarations of `ids`. The IR is
 * shared, so what changes is copied. */
function withInits<T>(node: T, ids: ReadonlySet<string>, init: (d: IrStmt & { kind: "varDecl" }) => IrExpr): T {
  if (node === null || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    const out = node.map((x: unknown) => withInits(x, ids, init));
    return out.some((x, i) => x !== node[i]) ? out as T : node;
  }
  const n = node as unknown as Node;
  if (isEmptyDecl(n)) {
    return ids.has(n["localId"] as string) ? { ...node, init: init(n as unknown as IrStmt & { kind: "varDecl" }) } : node;
  }
  let copy: Node | null = null;
  for (const [key, v] of Object.entries(n)) {
    if (key === "loc" || key === "type") continue;
    const next = withInits(v, ids, init);
    if (next !== v) (copy ??= { ...n })[key] = next;
  }
  return (copy ?? n) as T;
}

/** Expressions that evaluate every operand (those `visit` doesn't list in
 * their order: here an operand doesn't count for another). */
const EVERY_OPERAND: ReadonlySet<string> = new Set([
  "unary", "toBool", "toString", "present", "unionWrap", "unionNarrow", "unionIsTag", "unionEq", "isUndef",
  "callValue", "arrIntrinsic", "strIntrinsic",
]);

/** A construct a `break` or `continue` can name, with what was assigned at
 * each jump to it. */
interface Target {
  labels: readonly string[];
  loop: boolean;
  /** A labeled block takes only the breaks that name it. */
  bare: boolean;
  breaks: Assigned;
  continues: Assigned;
}

const both = (a: Assigned, b: Assigned): Assigned => {
  if (a === null) return b;
  if (b === null || a === b) return a;
  return new Set([...a].filter((id) => b.has(id)));
};

const either = (a: Assigned, b: Assigned): Assigned => {
  if (a === null || b === null) return null;
  return b.size === 0 || a === b ? a : new Set([...a, ...b]);
};

/** Which of `ids` may be read before they are assigned. */
class FirstReads {
  private readonly found = new Set<string>();
  private readonly targets: Target[] = [];

  constructor(private readonly ids: ReadonlySet<string>) {}

  of(body: readonly IrStmt[]): ReadonlySet<string> {
    this.list(body, new Set());
    return this.found;
  }

  private read(id: string, at: Assigned): void {
    if (this.ids.has(id) && at !== null && !at.has(id)) this.found.add(id);
  }

  private wrote(id: string, at: Assigned): Assigned {
    return at === null || !this.ids.has(id) || at.has(id) ? at : new Set([...at, id]);
  }

  private list(stmts: readonly unknown[], at: Assigned): Assigned {
    for (const s of stmts) at = this.visit(s, at);
    return at;
  }

  /** Every node of `parts` starts from `at`: their order isn't known here. */
  private all(parts: readonly unknown[], at: Assigned): Assigned {
    let out = at;
    for (const p of parts) out = either(out, Array.isArray(p) ? this.all(p, at) : this.visit(p, at));
    return out;
  }

  private jump(n: Node, at: Assigned, to: "breaks" | "continues"): void {
    const label = n["label"] as string | undefined;
    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i]!;
      if (label === undefined ? t.bare && (to === "breaks" || t.loop) : t.labels.includes(label)) {
        t[to] = both(t[to], at);
        return;
      }
    }
  }

  private inside(n: Node, loop: boolean, bare: boolean, walk: (t: Target) => void): Target {
    const t: Target = { labels: (n["labels"] as string[] | undefined) ?? [], loop, bare, breaks: null, continues: null };
    this.targets.push(t);
    walk(t);
    this.targets.pop();
    return t;
  }

  /** What is assigned after the test `cond` came out true, and false. */
  private test(cond: unknown, at: Assigned): { yes: Assigned; no: Assigned } {
    const n = cond as Node;
    switch (n["kind"]) {
      case "boolLit":
        return n["value"] === true ? { yes: at, no: null } : { yes: null, no: at };
      case "toBool":
        return this.test(n["operand"], at);
      case "unary": {
        if (n["op"] !== "!") break;
        const { yes, no } = this.test(n["operand"], at);
        return { yes: no, no: yes };
      }
      case "logical": {
        const left = this.test(n["left"], at);
        if (n["op"] === "&&") {
          const right = this.test(n["right"], left.yes);
          return { yes: right.yes, no: both(left.no, right.no) };
        }
        const right = this.test(n["right"], left.no);
        return { yes: both(left.yes, right.yes), no: right.no };
      }
    }
    const out = this.visit(n, at);
    return { yes: out, no: out };
  }

  /** A loop that tests `cond` ahead of each pass. */
  private loop(n: Node, at: Assigned, update: unknown): Assigned {
    const { yes, no } = n["cond"] === null ? { yes: at, no: null } : this.test(n["cond"], at);
    const t = this.inside(n, true, true, (own) => {
      this.visit(update, both(this.list(n["body"] as IrStmt[], yes), own.continues));
    });
    return both(no, t.breaks);
  }

  private switch_(n: Node, at: Assigned): Assigned {
    const cases = n["cases"] as { test: IrExpr | null; body: IrStmt[] }[];
    const start = this.visit(n["disc"], at);
    for (const c of cases) this.visit(c.test, start);
    let through: Assigned = null;
    const t = this.inside(n, false, true, () => {
      for (const c of cases) through = this.list(c.body, both(start, through));
    });
    if (!cases.some((c) => c.test === null)) through = both(through, start);
    return both(through, t.breaks);
  }

  private tryCatch(n: Node, at: Assigned): Assigned {
    let out = this.list(n["tryBody"] as IrStmt[], at);
    if (n["catchBody"] !== null) out = both(out, this.list(n["catchBody"] as IrStmt[], at));
    return n["finallyBody"] === null ? out : either(out, this.list(n["finallyBody"] as IrStmt[], at));
  }

  /** What is assigned after `node`, which starts with `at` assigned. */
  private visit(node: unknown, at: Assigned): Assigned {
    if (node === null || typeof node !== "object") return at;
    const n = node as Node;
    const id = n["localId"] as string;
    switch (n["kind"]) {
      case "varRef":
      case "incDec":
        this.read(id, at);
        return at;
      case "closure":
        for (const c of n["captures"] as string[]) this.read(c, at);
        return at;
      case "varDecl":
        // An empty one takes nothing back: the first pass through it comes
        // before every assignment, but for a copied callback's undefined.
        return n["init"] === null ? at : this.wrote(id, this.visit(n["init"], at));
      case "assign":
      case "assignExpr":
        return this.wrote(id, this.visit(n["value"], at));
      case "seqExpr":
        return this.visit(n["result"], this.list(n["stmts"] as IrStmt[], at));
      case "exprStmt":
        return this.visit(n["expr"], at);
      case "logical": {
        const { yes, no } = this.test(n, at);
        return both(yes, no);
      }
      case "bin":
      case "strEq":
      case "strCmp":
        return this.visit(n["right"], this.visit(n["left"], at));
      case "strConcat":
        this.visit(n["undefNaN"], at);
        return this.visit(n["right"], this.visit(n["left"], at));
      case "call":
      case "virtualCall":
      case "new":
      case "intrinsic":
        return this.list(n["args"] as IrExpr[], at);
      case "arrayLit":
        this.visit(n["sameTuple"], at);
        return this.list(n["elems"] as IrExpr[], at);
      case "recordLit":
        return this.list((n["fields"] as { value: IrExpr }[]).map((f) => f.value), at);
      case "nullish":
      case "orDefault": {
        const left = this.visit(n["left"], at);
        this.visit(n["right"], left);
        return left;
      }
      case "if":
      case "ternary": {
        const { yes, no } = this.test(n["cond"], at);
        const branch = (b: unknown, from: Assigned): Assigned => (Array.isArray(b) ? this.list(b, from) : this.visit(b, from));
        return both(branch(n["then"], yes), branch(n["else_"], no));
      }
      case "block": {
        let out: Assigned = null;
        const t = this.inside(n, false, false, () => { out = this.list(n["body"] as IrStmt[], at); });
        return both(out, t.breaks);
      }
      case "while":
        return this.loop(n, at, null);
      case "for":
        return this.loop(n, this.visit(n["init"], at), n["update"]);
      case "doWhile": {
        let ended: Assigned = null;
        const t = this.inside(n, true, true, (own) => {
          ended = this.test(n["cond"], both(this.list(n["body"] as IrStmt[], at), own.continues)).no;
        });
        return both(ended, t.breaks);
      }
      case "forOf": {
        const start = this.visit(n["iterable"], at);
        const t = this.inside(n, true, true, () => { this.list(n["body"] as IrStmt[], start); });
        return both(start, t.breaks);
      }
      case "switch":
        return this.switch_(n, at);
      case "tryCatch":
        return this.tryCatch(n, at);
      case "break":
        this.jump(n, at, "breaks");
        return null;
      case "continue":
        this.jump(n, at, "continues");
        return null;
      case "return":
      case "throw":
        this.all(partsOf(n), at);
        return null;
      default: {
        const out = this.all(partsOf(n), at);
        return EVERY_OPERAND.has(n["kind"] as string) ? out : at;
      }
    }
  }
}
