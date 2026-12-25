/* Is a lowering that keeps its lost defaults (GH #1026, keep-default.ts) the
 * program lowered without them, but for the `??`s themselves?
 *
 * The kept default is a new read of a variable, and any step of the lowering
 * may answer a new read by lowering other code differently. So the two modules
 * are compared whole. The one with the defaults may differ in this only:
 *
 *  - Where the other has a value, it may have the kept form of that very value
 *    (keep-default.ts keepDefault): the default if it is undefined, else the
 *    value as the other enters it. Of a `??` in a function that can run before
 *    its default's declaration, the check for that may go from in front of the
 *    whole expression to the read (module-tdz.ts, GH #1040).
 *  - A closure may capture the default's variable too. That variable is then
 *    boxed in the function that declares it, and, where the closure comes
 *    first, set by an assignment and checked at every read, as any variable
 *    a closure captures. This changes no value; a check stops only a read Node
 *    stops as well.
 *
 * Records and unions are shape-agreement.ts's. What the emitter makes of the
 * differences is compared after this (driver/kept-defaults-build.ts). */
import type { IrFunction, IrLocal, IrModule } from "../../ir/nodes.js";

type Node = Readonly<Record<string, unknown>>;

const isNode = (v: unknown): v is Node => v !== null && typeof v === "object" && !Array.isArray(v);
const kindOf = (v: unknown): unknown => (isNode(v) ? v["kind"] : undefined);

/** Compared elsewhere (the header), or no part of the program. */
const ELSEWHERE: ReadonlySet<string> = new Set(["functions", "records", "unions", "crossingOnly"]);

export function sameBesideDefaults(without: IrModule, kept: IrModule): boolean {
  const [a, b] = [without, kept] as unknown as [Node, Node];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => !ELSEWHERE.has(k)));
  if (![...keys].every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]))) return false;
  if (without.functions.length !== kept.functions.length) return false;
  const addedCaptures = new Map<string, ReadonlySet<number>>();
  for (const [i, f] of without.functions.entries()) {
    const own = new Set((f.captures ?? []).map((c) => c.localId));
    const added = (kept.functions[i]!.captures ?? []).flatMap((c, at) => (own.has(c.localId) ? [] : [at]));
    addedCaptures.set(f.name, new Set(added));
  }
  return without.functions.every((f, i) => new FunctionPair(f, kept.functions[i]!, addedCaptures).same());
}

/** One function in both modules, `a` without the defaults and `b` with them. */
class FunctionPair {
  private readonly aLocals: ReadonlyMap<string, IrLocal>;
  private readonly bLocals: ReadonlyMap<string, IrLocal>;
  /** `b`'s locals by `a`'s and back: a hidden local's number can differ. */
  private readonly toA = new Map<string, string>();
  private readonly toB = new Map<string, string>();
  private readonly paired: [string, string][] = [];
  /** What the hidden local of a kept form holds: the value, evaluated there. */
  private readonly held = new Map<string, unknown>();

  constructor(
    private readonly a: IrFunction,
    private readonly b: IrFunction,
    private readonly addedCaptures: ReadonlyMap<string, ReadonlySet<number>>,
  ) {
    this.aLocals = new Map(a.locals.map((l) => [l.id, l]));
    this.bLocals = new Map(b.locals.map((l) => [l.id, l]));
  }

  same(): boolean {
    const added = this.addedCaptures.get(this.a.name)!;
    const captures = (this.b.captures ?? []).filter((_, i) => !added.has(i));
    return this.alike({ ...this.a, locals: null }, { ...this.b, captures: this.a.captures === undefined && captures.length === 0 ? undefined : captures, locals: null })
      && this.a.locals.every((l) => this.toB.has(l.id) || this.sameLocal(l.id, l.id));
  }

  private sameLocal(x: string, y: string): boolean {
    const known = this.toA.get(y);
    if (known !== undefined || this.toB.has(x)) return known === x;
    const [l, m] = [this.aLocals.get(x), this.bLocals.get(y)];
    // A global, or a name of another kind: the same in both.
    if (l === undefined || m === undefined) return x === y && l === m;
    if (x !== y && !(l.name === m.name && l.name.startsWith("%"))) return false;
    const beside = (v: IrLocal): string => JSON.stringify({ ...v, id: "", boxed: false, tdz: false });
    if (beside(l) !== beside(m) || (l.boxed === true && m.boxed !== true) || (l.tdz === true && m.tdz !== true)) return false;
    this.toA.set(y, x);
    this.toB.set(x, y);
    this.paired.push([x, y]);
    return true;
  }

  /** Is `y` a local only `b` checks for initialization? */
  private newlyChecked(y: unknown): boolean {
    return typeof y === "string" && this.bLocals.get(y)?.tdz === true && this.aLocals.get(y)?.tdz !== true;
  }

  private alike(x: unknown, y: unknown): boolean {
    if (Array.isArray(x) && Array.isArray(y)) {
      const rest = y.filter((s) => !(kindOf(s) === "varDecl" && s.init === null && this.newlyChecked(s.localId)));
      return x.length === rest.length && x.every((v, i) => this.alike(v, rest[i]));
    }
    // (Object.is: a NaN is the same, and 0 is not -0.)
    if (!isNode(x) || !isNode(y)) return Object.is(x, y);
    if (y["kind"] === "varRef" && this.held.has(y["localId"] as string)) return this.alike(x, this.held.get(y["localId"] as string));
    // Of two locals paired on the way to a mismatch, neither is settled.
    const before = this.paired.length;
    if (this.sameNode(x, y)) return true;
    for (const [p, q] of this.paired.splice(before)) {
      this.toB.delete(p);
      this.toA.delete(q);
    }
    return this.isKept(x, y);
  }

  private sameNode(x: Node, y: Node): boolean {
    if (x["kind"] === "varDecl" && y["kind"] === "assign" && this.newlyChecked(y["localId"])) {
      return this.sameLocal(x["localId"] as string, y["localId"] as string) && this.alike(x["init"], y["value"]);
    }
    if (x["kind"] !== y["kind"]) return false;
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    keys.delete("loc");
    for (const k of keys) {
      const [v, w] = [x[k], y[k]];
      if (k === "type") {
        if (JSON.stringify(v) !== JSON.stringify(w)) return false;
      } else if (typeof v === "string" && typeof w === "string" && LOCAL_KEYS.has(k)) {
        if (!this.sameLocal(v, w)) return false;
      } else if (k === "captures" && x["kind"] === "closure") {
        const added = this.addedCaptures.get(x["fnName"] as string);
        const rest = (w as string[]).filter((_, i) => added?.has(i) !== true);
        if (rest.length !== (v as string[]).length || !rest.every((id, i) => this.sameLocal((v as string[])[i]!, id))) return false;
      } else if (!this.alike(v, w)) return false;
    }
    return true;
  }

  /** Is `y` the kept form of `x`? */
  private isKept(x: Node, y: Node): boolean {
    let form: unknown = y;
    let hidden: string | null = null;
    if (y["kind"] === "seqExpr") {
      const [decl, ...more] = y["stmts"] as Node[];
      if (kindOf(decl) !== "varDecl" || more.length > 0) return false;
      hidden = decl!["localId"] as string;
      this.held.set(hidden, decl!["init"]);
      form = y["result"];
    }
    if (!isNode(form) || form["kind"] !== "ternary" || kindOf(form["cond"]) !== "isUndef") return false;
    return this.alike(x, form["else_"]);
  }
}

/** The fields that name a local. */
const LOCAL_KEYS: ReadonlySet<string> = new Set(["localId", "catchLocalId"]);
