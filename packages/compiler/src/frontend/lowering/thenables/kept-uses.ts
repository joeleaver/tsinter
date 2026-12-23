/* Which operations a void call's kept value may reach in a finished module
 * (SEMANTICS.md S083), and the first of them that kept-table.ts does not
 * list. void-retry.ts asks once per module, and takes develop's lowering
 * where there is one.
 *
 * The value leaves the kept type as a dynamic value, through `%void.value`
 * alone. From there it is followed by type and by name, never by guess:
 *
 *   - a variable, a parameter of a function called by name and that
 *     function's result hold it where something that may be it goes in;
 *   - an expression over it may be it, where its type has room for a
 *     dynamic value at any depth;
 *   - once it is stored in an object, thrown, or handed to a function called
 *     through a value, every dynamic value of the program may be it, and so
 *     may what any record or instance holds, whatever its type shows.
 *
 * An operand that may be it, of an operation the table does not know as a
 * move, is a use, and has to be listed for every kind the value can have. */
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrFunction, IrModule, IrType, SrcLoc } from "../../../ir/nodes.js";
import { typeKey } from "../../../ir/nodes.js";
import { formsTaken } from "./void-kept.js";
import { keptKinds, type KeptKind, KindsOf } from "./kept-kinds.js";
import { FRESH, LOOKS, MOVES, STORES } from "./kept-table.js";
import { eachNode, type Node } from "./settle-points.js";

/** An operation a kept value may reach that sends the program back. */
export interface KeptUse {
  op: string;
  kind: KeptKind | "any";
  loc: SrcLoc;
}

/** The helpers that make and read the kept type: void-kept.ts and its
 * neighbours. They are the operations themselves, listed by name. */
const OWN = /^%(?:void|thenable|returned|thrown)\./;
const helperOp = (callee: string): string => callee.replace(/\.\d+$/, "");
/** What gives a kept value as a value: the read of one, and a cast to `never`
 * of one (void-never.ts). */
const SOURCE = /^%void\.(?:value|never\w*)\.\d+$/;

const isExpr = (v: unknown): v is IrExpr => typeof v === "object" && v !== null && "kind" in v && "type" in v && "loc" in v;

/** The member names of the builtin prototypes: a read of one is not a read of
 * the value's own member. */
const INHERITED: ReadonlySet<string> = new Set(
  [Object, Function, Array, String, Number, Boolean, BigInt, Symbol, Error, RegExp, Date, Promise, Map, Set, WeakMap, WeakSet, WeakRef, ArrayBuffer, DataView, Uint8Array, Object.getPrototypeOf(Uint8Array) as { prototype: object }]
    .flatMap((c) => Object.getOwnPropertyNames(c.prototype))
    .concat(Object.getOwnPropertyNames(Object.getPrototypeOf(function* () {}.prototype) as object), "next", "return", "throw", "__proto__"),
);

/** The key a member read has in its operation's name: none for a plain one,
 * "?" where only the run knows it. */
function keyOf(n: Node, members: ReadonlySet<string>): string {
  let key = n["name"];
  if (n["op"] === "getIdx") {
    let at = (n["args"] as IrExpr[])[1];
    while (at?.kind === "jsMarshal" || at?.kind === "dynFrom") at = at.value;
    if (at?.kind === "numLit") return "";
    key = at?.kind === "strLit" ? at.value : undefined;
  }
  if (typeof key !== "string") return "(?)";
  return INHERITED.has(key) || members.has(key) ? `(${key})` : "";
}

/** The checks under a test of the same variable, which they cannot fail. */
function testedChecks(functions: readonly IrFunction[]): ReadonlySet<Node> {
  const type: Readonly<Record<string, string>> = { string: "string", number: "f64", boolean: "bool" };
  const checks = new Set<Node>();
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      const cond = n["cond"] as IrExpr | undefined;
      if (n["kind"] !== "ternary" || cond?.kind !== "dynTest" || cond.negated === true) return;
      const id = variableOf(cond.value);
      const then = n["then"] as IrExpr;
      if (id !== undefined && then.kind === "dynCheck" && variableOf(then.value) === id && then.type.kind === type[cond.test]) checks.add(then as unknown as Node);
    });
  }
  return checks;
}
const variableOf = (e: IrExpr): string | undefined => (e.kind === "varRef" ? e.localId : e.kind === "dynFromJsval" ? variableOf(e.value) : undefined);

/** The operation `n` is, by the name the table gives it. */
function nameOf(n: Node, members: ReadonlySet<string>, tested: ReadonlySet<Node>): string {
  const kind = String(n["kind"]);
  if (kind === "jsOp") {
    const op = String(n["op"]);
    if (op === "getProp" || op === "getIdx") return `jsOp:${op}${keyOf(n, members)}`;
    return n["name"] === undefined || op === "setProp" ? `jsOp:${op}` : `jsOp:${op}(${String(n["name"])})`;
  }
  if (kind === "call" && OWN.test(String(n["callee"]))) return `call:${helperOp(String(n["callee"]))}`;
  const which = [n["op"], n["fn"], n["name"], n["method"], n["test"]].find((x) => typeof x === "string");
  if (kind === "dynCheck") return `dynCheck:${(n["type"] as IrType).kind}${tested.has(n) ? "(tested)" : ""}`;
  return which === undefined || kind === "call" || kind === "virtualCall" ? kind : `${kind}:${String(which)}`;
}

/** The expressions `n` evaluates itself, each with its place in it. */
function operandsOf(n: Node, visit: (place: string, e: IrExpr) => void): void {
  const go = (place: string, v: unknown): void => {
    if (Array.isArray(v)) v.forEach((x, i) => go(place === "args" ? `args${i}` : place, x));
    else if (isExpr(v)) visit(place, v);
    else if (v !== null && typeof v === "object" && !("kind" in v)) for (const k of Object.keys(v)) go(place, (v as Node)[k]);
  };
  for (const key of Object.keys(n)) if (key !== "type" && key !== "loc") go(key, n[key]);
}

/** The table's name of an operand: with its position only where the table
 * does not list every argument alike. */
const tableName = (op: string, place: string): string => {
  const every = `${op}.args`;
  return place.startsWith("args") && (MOVES.has(every) || STORES.has(every) || LOOKS.has(every)) ? every : `${op}.${place}`;
};

class Uses {
  /** Variables and optional chains, by id, that may hold a kept value. */
  private readonly vars = new Set<string>();
  /** Functions, by name, whose result may be one. */
  private readonly results = new Set<string>();
  /** Any dynamic value may be one. */
  private anywhere = false;
  private changed = false;
  private readonly byName: ReadonlyMap<string, IrFunction>;
  /** Functions something else than a call by name may call. */
  private readonly escaped = new Set<string>();
  /** Functions a library's host calls. */
  private readonly exported: ReadonlySet<string>;
  private readonly room = new Map<string, boolean>();
  private readonly functions: readonly IrFunction[];
  private readonly shapes;
  private readonly unions;
  private readonly classes;
  /** The names of the program's class members. */
  private readonly members: ReadonlySet<string>;
  private readonly tested: ReadonlySet<Node>;
  /** The types made dynamic with a kept value in them. */
  private readonly boxed = new Map<string, IrType>();

  constructor(module: IrModule) {
    this.functions = module.functions.filter((f) => !OWN.test(f.name));
    this.byName = new Map(module.functions.map((f) => [f.name, f]));
    this.shapes = new Map((module.records ?? []).map((r) => [r.id, r]));
    this.unions = new Map((module.unions ?? []).map((u) => [u.id, u]));
    this.classes = module.classes ?? [];
    for (const fn of module.functions) {
      eachNode(fn.body, (n) => {
        if (n["kind"] === "closure") this.escaped.add(n["fnName"] as string);
      });
    }
    // A class's members, and what the runtime calls itself.
    const members = this.classes.map((c) => `%${c.name}.`);
    const roots = JSON.stringify([module.errViews, module.viewResults, module.settleChecks, module.dynamicResolve, module.wasmLib?.exports]);
    for (const { name } of this.functions) if (members.some((m) => name.startsWith(m)) || roots.includes(`"${name}"`)) this.escaped.add(name);
    this.members = new Set(this.functions.filter(({ name }) => members.some((m) => name.startsWith(m))).map(({ name }) => name.slice(name.lastIndexOf(".") + 1)));
    this.tested = testedChecks(this.functions);
    this.exported = new Set(module.wasmLib?.exports.map((x) => x.fnName));
  }

  private mark(set: Set<string>, id: string): void {
    if (set.has(id)) return;
    set.add(id);
    this.changed = true;
  }

  private store(): void {
    if (this.anywhere) return;
    this.anywhere = true;
    this.changed = true;
  }

  /** Whether a value of type `t` can hold a dynamic one at any depth: with
   * `hidden`, also where the type does not show it. */
  private hasRoom(t: IrType, hidden: boolean): boolean {
    const key = `${hidden ? "?" : ""}${typeKey(t)}`;
    let known = this.room.get(key);
    if (known === undefined) this.room.set(key, (known = this.finds(t, hidden, new Set())));
    return known;
  }

  /** `hasRoom`, of a type inside the types `within`. */
  private finds(t: IrType, hidden: boolean, within: Set<string>): boolean {
    const key = typeKey(t);
    if (within.has(key)) return false;
    within.add(key);
    const some = (...ts: (IrType | undefined)[]): boolean => ts.some((x) => x !== undefined && this.finds(x, hidden, within));
    {
      switch (t.kind) {
        case "dyn":
        case "jsval":
        case "caught": return true;
        case "array":
        case "set": return some(t.elem);
        case "map": return some(t.key, t.value);
        case "promise": return some(t.inner);
        case "generator": return some(t.yieldT, t.retT, t.nextT);
        case "func": return some(...t.params, t.ret);
        case "record": {
          const shape = this.shapes.get(t.shapeId);
          // (The kept type itself, which only its own helpers read.)
          if (shape === undefined || shape.fields.some((f) => f.name === "%given")) return shape === undefined;
          return hidden || some(...shape.fields.map((f) => f.type), shape.indexValue);
        }
        case "union": return some(...(this.unions.get(t.unionId)?.arms ?? []));
        case "object": return hidden || this.classes.some((c) => c.fields.some((f) => some(f.type)));
        default: return false;
      }
    }
  }

  /** Whether the value of `e` may be a kept one, or hold one. */
  private mayBe(e: IrExpr): boolean {
    if (this.anywhere) return this.hasRoom(e.type, true);
    if (!this.hasRoom(e.type, false)) return false;
    if (e.kind === "varRef") return this.vars.has(e.localId);
    if (e.kind === "chainRecv") return this.vars.has(e.id);
    if (e.kind === "seqExpr") return this.mayBe(e.result);
    if (e.kind === "call") return SOURCE.test(e.callee) || this.results.has(e.callee);
    if (FRESH.has(this.opOf(e as unknown as Node))) return false;
    let any = false;
    operandsOf(e as unknown as Node, (_, x) => (any ||= this.mayBe(x)));
    return any;
  }

  private opOf(n: Node): string {
    const op = nameOf(n, this.members, this.tested);
    return op === "jsOp:setProp" && this.fits(n) ? "jsOp:setProp(fits)" : op;
  }

  /** Whether the member write `n` puts into any record of the program what
   * its type has there. Another value stops at a typed record's live view. */
  private fits(n: Node): boolean {
    let value = (n["args"] as IrExpr[])[1];
    while (value?.kind === "jsMarshal" || value?.kind === "dynFrom") value = value.value;
    if (value === undefined) return false;
    const key = typeKey(value.type);
    return [...this.shapes.values()].every((shape) => {
      if (shape.indexValue !== undefined || shape.fields.some((f) => f.name.startsWith("%"))) return true;
      const field = shape.fields.find((f) => f.name === n["name"]);
      return field !== undefined && typeKey(field.type) === key;
    });
  }

  /** Adds to `into` the kinds of what may hold a kept value where one is
   * looked at: an operation on it looks at the value too. */
  holders(kinds: KindsOf, into: Set<KeptKind>): void {
    if (this.anywhere) into.add("array").add("record");
    for (const t of this.boxed.values()) kinds.add(t, into);
  }

  /** Where the operand `e` of `n` goes, for one that may be a kept value. */
  private flow(n: Node, op: string, place: string, e: IrExpr, fn: IrFunction): void {
    if (op === "varDecl" || op === "assign" || op === "assignExpr" || op === "forOf") return this.mark(this.vars, n["localId"] as string);
    if (op === "optChain" && place === "receiver") return this.mark(this.vars, n["id"] as string);
    if (op.startsWith("return")) {
      this.mark(this.results, fn.name);
      if (this.escaped.has(fn.name)) this.store();
      return;
    }
    if (op === "call") {
      const callee = this.byName.get(n["callee"] as string);
      const param = callee?.params[Number(place.slice(4))];
      return param === undefined ? this.store() : this.mark(this.vars, param.localId);
    }
    if (STORES.has(tableName(op, place))) return this.store();
    // What it becomes no longer shows that it may hold one.
    const type = n["type"] as IrType | undefined;
    if ((type?.kind === "dyn" || type?.kind === "jsval") && !["dyn", "jsval", "caught"].includes(e.type.kind)) this.boxed.set(typeKey(e.type), e.type);
    if (type !== undefined && !this.hasRoom(type, false) && this.hasRoom(type, true)) this.store();
  }

  private each(visit: (n: Node, op: string, place: string, e: IrExpr, fn: IrFunction) => void): void {
    for (const fn of this.functions) {
      eachNode(fn.body, (n) => {
        const op = n["kind"] !== "return" ? this.opOf(n) : this.exported.has(fn.name) ? "return:toHost" : fn.async === true ? "return:async" : "return";
        operandsOf(n, (place, e) => {
          if (this.mayBe(e)) visit(n, op, place, e, fn);
        });
      });
    }
  }

  /** The uses, by the table's names, once nothing more is found to hold a
   * kept value. */
  *find(): Generator<{ name: string; loc: SrcLoc; e: IrExpr }> {
    do {
      this.changed = false;
      this.each((n, op, place, e, fn) => this.flow(n, op, place, e, fn));
    } while (this.changed);
    const uses: { name: string; loc: SrcLoc; e: IrExpr }[] = [];
    this.each((n, op, place, e) => {
      const name = tableName(op, place);
      if (!MOVES.has(name) && !STORES.has(name)) uses.push({ name, loc: (n["loc"] as SrcLoc | undefined) ?? e.loc, e });
    });
    yield* uses;
  }
}

/** The program's own text, for `Listed.unless`. */
const textsOf = (L: Lowerer): string[] => L.program.getSourceFiles().filter((sf) => !sf.isDeclarationFile).map((sf) => sf.text);

/** The uses of a kept value in `module`, which `L` lowered, that the table
 * does not list: all of them, in the program's order. */
export function* unlistedUses(L: Lowerer, module: IrModule): Generator<KeptUse> {
  let kinds: Set<KeptKind> | undefined;
  let texts: string[] | undefined;
  const uses = new Uses(module);
  for (const { name, loc } of uses.find()) {
    const listed = LOOKS.get(name);
    if (listed === undefined) {
      yield { op: name, kind: "any", loc };
      continue;
    }
    if (kinds === undefined) {
      const known = new KindsOf(module);
      uses.holders(known, (kinds = keptKinds(L, known, formsTaken(L) > 0)));
    }
    const missing = [...kinds].find((k) => !listed.kinds.has(k));
    if (missing !== undefined) yield { op: name, kind: missing, loc };
    else if (listed.unless !== undefined && (texts ??= textsOf(L)).some((t) => listed.unless!.test(t))) yield { op: name, kind: "any", loc };
  }
}
