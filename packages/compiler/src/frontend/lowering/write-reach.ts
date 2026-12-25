/* What can be written while a function runs, for the adapters that copy an
 * argument (adapter-copy-judge.ts; SEMANTICS.md S125 (Q)): the original must
 * not change between the copy and the last look at it.
 *
 * One graph over the whole program, walked once: a node per function, with
 * the types it writes, and an edge to everything it can run. A function
 * handed to another is an edge where it is handed over, so a loop's helper
 * is not taken to run every callback in the program; a call of an unknown
 * function runs any the program made a value of; a node this file does not
 * know may write anything. Each strongly connected part has one answer. */
import { type IrExpr, type IrFunction, type IrType, shapeHasReservedFields } from "../../ir/nodes.js";
import { armsOf, eachOperand, innerTypes, isFormatter, type Node, placeOf } from "./copy-uses.js";
import type { KnownClosures } from "./known-closures.js";
import type { Lowerer } from "./lowerer.js";
import { fillsItsOwn, isCopyHelper, isScalar, PURE_LIB, tkey } from "./width-copy-tables.js";

/** Node kinds that run nothing and write nothing beyond what placeOf says
 * of their operands. */
const INERT: ReadonlySet<string> = new Set([
  "varDecl", "assign", "exprStmt", "if", "while", "doWhile", "switch", "for", "return", "break", "continue", "block", "throw", "rethrow", "tryCatch", "runtimeFence",
  "arraySet", "bytesSet", "fieldSet", "recordKeySet", "recordKeyDelete", "recordOrderSet",
  "numLit", "strLit", "boolLit", "unitLit", "slotUndef", "isUndef", "arrHasUndef", "varRef", "selfRef", "classRef", "bin", "unary", "incDec", "fieldIncDec",
  "assignExpr", "toBool", "logical", "strEq", "strCmp", "ternary", "nullish", "orDefault", "optChain", "chainRecv",
  "seqExpr", "lengthHeld", "tupleLength", "tupleCheck", "upcast", "downcast", "arityWiden", "instanceOf", "fieldGet", "recordLit",
  "recordKeyGet", "recordOvfKeys", "recordOrder", "unionWrap", "unionNarrow", "unionDisc", "unionKeyGet", "unionIsTag", "unionEq",
  "awaitExpr", "strIntrinsic", "regexLit", "regexIntrinsic", "templateStrings", "arrayLit", "arrayNewLen", "arrayGet",
  "bytesNew", "bytesIntrinsic", "mapNew", "mapIntrinsic", "setNew", "setIntrinsic", "caughtTest", "caughtNarrow", "caughtCheck", "closure",
]);

const DATA: ReadonlySet<string> = new Set(["record", "array", "union"]);

/** Stands for everything the program made a value of, and for a write of
 * anything. */
const ANY_FUNCTION = "\0any";
const ANYTHING = "\0write";
const method = (name: string): string => `\0.${name}`;

export class WriteReach {
  private readonly runs = new Map<string, Set<string>>();
  private readonly writes = new Map<string, Set<string>>();
  private readonly answers = new Map<string, ReadonlySet<string>>();
  private readonly runsCode = new Map<string, boolean>();

  constructor(
    private readonly L: Lowerer,
    functions: readonly IrFunction[],
    private readonly byName: ReadonlyMap<string, IrFunction>,
    private readonly closures: KnownClosures,
    /** The type keys anyone asks about: the others are not kept. */
    private readonly asked: ReadonlySet<string>,
  ) {
    this.runs.set(ANY_FUNCTION, new Set());
    for (const f of functions) {
      this.runs.set(f.name, new Set());
      const dot = f.name.lastIndexOf(".");
      if (dot > 0) this.edge(method(f.name.slice(dot + 1)), f.name);
    }
    for (const f of functions) if (!isCopyHelper(f.name)) this.scan(f);
  }

  /** May a call of `fn` write to a value of one of `types`? */
  mayWrite(fn: string, types: ReadonlySet<string>): boolean {
    // (Its own function parameters are called as whatever its caller gave.)
    const given = this.byName.get(fn)?.params.some((p) => p.type.kind === "func") !== false;
    const roots = given ? [fn, ANY_FUNCTION] : [fn];
    return roots.some((root) => {
      const written = this.reach(root);
      return written.has(ANYTHING) || [...types].some((t) => written.has(t));
    });
  }

  private edge(from: string, to: string): void {
    const had = this.runs.get(from);
    if (had === undefined) this.runs.set(from, new Set([to]));
    else had.add(to);
  }

  private write(fn: string, key: string): void {
    const had = this.writes.get(fn);
    if (had === undefined) this.writes.set(fn, new Set([key]));
    else had.add(key);
  }

  private scan(f: IrFunction): void {
    const { L, byName } = this;
    const own = new Set(f.params.map((p) => p.localId).filter((id) => this.closures.given(f.name, id).length === 0));
    const building = fillsItsOwn(f.name) || isFormatter(f.name);
    /** Runs the function `e`, which this one calls or hands over. */
    const run = (e: IrExpr): void => {
      if (e.kind === "varRef" && own.has(e.localId)) return; // (the caller's edge)
      const fns = this.closures.of(e, f.name);
      if (fns === null) this.edge(f.name, ANY_FUNCTION);
      else for (const fn of fns) this.edge(f.name, fn);
    };
    eachOperand(f.body, (at, up, key) => {
      if (up === null || isScalar(at.type)) return;
      if (at.type.kind === "func" && (key === "args" || key === "callee")) run(at);
      const place = placeOf(L, byName, up, key, at);
      // (A helper's own body says what it writes.)
      const writes = place === "writes" || (place === "unknown" && up["kind"] !== "call");
      if (!building && writes && !this.isOwnNew(f, at)) {
        for (const t of armsOf(L, at.type)) if (this.asked.has(tkey(t))) this.write(f.name, tkey(t));
      }
    }, (n) => this.node(f.name, n));
  }

  private node(fn: string, n: Node): void {
    const kind = n["kind"] as string;
    switch (kind) {
      case "call":
        this.edge(fn, this.byName.has(n["callee"] as string) ? (n["callee"] as string) : ANYTHING);
        return;
      case "closure":
        this.edge(ANY_FUNCTION, n["fnName"] as string);
        return;
      case "callValue":
        return; // (its callee is an operand)
      case "virtualCall":
        this.edge(fn, this.runs.has(method(n["method"] as string)) ? method(n["method"] as string) : ANYTHING);
        return;
      case "new": {
        const ctor = `%${n["className"] as string}.constructor`;
        this.edge(fn, this.byName.has(ctor) ? ctor : ANYTHING);
        return;
      }
      case "recordGet":
      case "recordSet": {
        // (A member an accessor answers runs it.)
        const shape = this.L.shapes.get(n["shapeId"] as string);
        if (shape === undefined || shapeHasReservedFields(shape)) this.edge(fn, ANY_FUNCTION);
        return;
      }
      case "toString":
      case "strConcat":
      case "jsonStringify":
      case "arrIntrinsic":
        if (kind === "arrIntrinsic" && n["method"] !== "join") return;
        // (toString and toJSON may be the program's.)
        for (const key of ["operand", "left", "right", "value", "receiver"]) {
          const e = n[key] as IrExpr | undefined;
          if (e !== undefined && this.mayRunCode(e.type)) this.edge(fn, ANYTHING);
        }
        return;
      case "libCall":
        if (!PURE_LIB.test(n["fn"] as string)) this.edge(fn, ANYTHING);
        return;
      case "intrinsic":
        if (!/^console\.|^promise\.resolve$/.test(n["name"] as string)) this.edge(fn, ANYTHING);
        return;
      case "dynFrom":
        if (!isScalar((n["value"] as IrExpr).type)) this.edge(fn, ANYTHING);
        return;
      case "forOf": {
        const over = (n["iterable"] as IrExpr).type.kind;
        if (over !== "array" && over !== "string") this.edge(fn, ANYTHING);
        return;
      }
      default:
        if (!INERT.has(kind)) this.edge(fn, ANYTHING);
    }
  }

  /** Does a value of type `t` hold more than data (a class instance, a
   * function), whose own toString or toJSON a rendering may run? */
  private mayRunCode(t: IrType): boolean {
    const key = tkey(t);
    let may = this.runsCode.get(key);
    if (may === undefined) {
      this.runsCode.set(key, false); // (a type inside itself)
      may = !isScalar(t) && (!DATA.has(t.kind) || innerTypes(this.L, t).some((x) => this.mayRunCode(x)));
      this.runsCode.set(key, may);
    }
    return may;
  }

  /** Is `at` a local of `f` that only ever holds objects `f` made in this
   * call? The original of an argument was there before. */
  private isOwnNew(f: IrFunction, at: IrExpr): boolean {
    if (at.kind !== "varRef" || this.closures.isGlobal(at.localId)) return false;
    if (f.params.some((p) => p.localId === at.localId) || f.captures?.some((c) => c.localId === at.localId) === true) return false;
    const local = f.locals.find((l) => l.id === at.localId);
    if (local === undefined || (local.boxed === true && local.mutable)) return false;
    const values = this.closures.given(f.name, at.localId);
    return values.length > 0 && values.every((v) => v.kind === "arrayLit" || (v.kind === "recordLit" && this.L.writtenRecords.has(v)));
  }

  /** The asked types a run of `root` may write: Tarjan's walk, iterative. */
  private reach(root: string): ReadonlySet<string> {
    const done = this.answers.get(root);
    if (done !== undefined) return done;
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const stack: string[] = [];
    const onStack = new Set<string>();
    const work: { name: string; next: Iterator<string> }[] = [];
    const open = (name: string): void => {
      index.set(name, index.size);
      low.set(name, index.get(name)!);
      stack.push(name);
      onStack.add(name);
      work.push({ name, next: (this.runs.get(name) ?? new Set<string>())[Symbol.iterator]() });
    };
    open(root);
    while (work.length > 0) {
      const { name, next } = work[work.length - 1]!;
      const step = next.next();
      if (step.done !== true) {
        const to = step.value;
        if (this.answers.has(to) || to === ANYTHING) continue;
        if (!index.has(to)) open(to);
        else if (onStack.has(to)) low.set(name, Math.min(low.get(name)!, index.get(to)!));
        continue;
      }
      work.pop();
      const up = work[work.length - 1];
      if (up !== undefined) low.set(up.name, Math.min(low.get(up.name)!, low.get(name)!));
      if (low.get(name) !== index.get(name)) continue;
      const part: string[] = [];
      for (let x = stack.pop()!; ; x = stack.pop()!) {
        part.push(x);
        onStack.delete(x);
        if (x === name) break;
      }
      const all = new Set<string>();
      for (const x of part) {
        for (const w of this.writes.get(x) ?? []) all.add(w);
        for (const to of this.runs.get(x) ?? []) {
          if (to === ANYTHING) all.add(ANYTHING);
          else for (const w of this.answers.get(to) ?? []) all.add(w);
        }
      }
      for (const x of part) this.answers.set(x, all);
    }
    return this.answers.get(root)!;
  }
}
