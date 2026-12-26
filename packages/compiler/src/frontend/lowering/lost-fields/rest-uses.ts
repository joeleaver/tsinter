/* Can a rest that now holds more stop the program? (GH #312, SEMANTICS.md
 * S125.)
 *
 * A rest over a copied record was an empty object, and nothing stops for
 * one. With the original's fields in it, an operation on it, or on a value
 * read from it, may be one this build does not support for that value: a
 * check into a type the field does not fit, an await that finds a `then`, a
 * print of an instance, a structuredClone of a function, a store into a typed
 * field, a call of a carried function.
 *
 * So the rests are used only in a program where every operation such a
 * value can reach is named here, with the values it takes without a stop.
 * An operation nobody named counts as one that may stop, and so does a value
 * whose way is lost (rest-parts.ts): the program then stays as it was.
 *
 * Which values can be reached is the alias classes' answer (S125 (c)): the
 * class of the rests, and that of everything made from them. */
import { type IrExpr, type IrFunction, type IrType, STRING, typeEquals } from "../../../ir/nodes.js";
import { dynAliasClasses } from "../dyn-alias-classes.js";
import type { Lowerer } from "../lowerer.js";
import { newWidthCx, type DynAliasClasses, type WidthCx } from "../width-cx.js";
import { isDynType, PASS_THROUGH } from "../width-copy-tables.js";
import { collectValueFns } from "../width-reach.js";
import { armsOf, type Carried, CarriedTypes, isPlainName, type Kind } from "./carried.js";
import { Copies } from "./detect.js";
import { CALLS_BACK, eachNode, type Part, RestParts } from "./rest-parts.js";
import { Slots } from "./slots.js";

type Op<K extends IrExpr["kind"]> = IrExpr & { kind: K };

/** They hand a value on, hold it, or ask only whether it is there. */
const FLOWS: ReadonlySet<string> = new Set([
  "varDecl", "assign", "assignExpr", "exprStmt", "if", "while", "doWhile", "for", "forOf", "block", "tryCatch",
  "recordLit", "recordGet", "recordSet", "recordKeyGet", "recordKeySet", "fieldGet", "fieldSet", "arrayLit", "arrayGet", "arraySet", "new", "virtualCall", "closure",
  "unionWrap", "unionNarrow", "unionIsTag", "upcast", "downcast", "tupleOpen", "tupleLength", "tupleCheck",
  "ternary", "logical", "nullish", "orDefault", "seqExpr", "optChain", "unary", "isUndef", "copyOrigin", "instanceOf",
  "dynFrom", "dynFromJsval", "dynDestrCheck", "jsMarshal", "dynArrLit", "dynObjLit", "dynTest", "dynScalarEq",
  "recordOvfKeys", "recordOrder", "recordOrderSet", "jsFits", "jsViewOfClass", "jsHoldsPromise",
  "mapNew", "mapIntrinsic", "setNew", "setIntrinsic",
]);
/** Array methods that move elements, or compare them with `===`. */
const MOVES: ReadonlySet<string> = new Set(["push", "pop", "shift", "unshift", "slice", "splice", "concat", "length", "reverse", "indexOf", "lastIndexOf"]);
/** The bookkeeping of a typed value's print. */
const PRINTS_TYPED = /^insp\.(begin|end|entry|circCheck|circular|seenPush|refWrap)$/;
/** Functions the compiler makes whose calls are judged, not their bodies. */
const JUDGED_BY_CALL = /^%(rest\.(over|own)|util\.(fmt|dyn|insp)[a-z]*|c?view|idx\.inherited|in\.protomiss|undef\.(fence|recv|iter)|in\.undefrecv|u2\.exact|obj\.fromEntries\.dyn)\./;
/** Array methods that only read elements. */
const READS: ReadonlySet<string> = new Set(["includes", "indexOf", "slice"]);
/** Island operations that make a number or a boolean of any value. */
const SCALAR_OPS: ReadonlySet<string> = new Set(["typeof", "not", "eq", "neq", "truthy", "sub", "mul", "div", "mod", "pow", "neg", "plus", "lt", "le", "gt", "ge"]);
const NUMBER_OPS: ReadonlySet<string> = new Set(["add", "sub", "mul", "div", "mod", "pow", "neg", "plus", "lt", "le", "gt", "ge", "toStr"]);

/** What dynamic code prints as Node does. (No function: a print names it, and
 * the name, or that it is async, can be wrong here for one that was typed.) */
const PRINTED: readonly Kind[] = ["scalar", "bigint", "record", "array", "regex"];
/** What a promise can be settled with: nothing in it is asked for a `then`. */
const SETTLED: readonly Kind[] = [...PRINTED, "func"];
const SERIALIZED: readonly Kind[] = ["scalar", "bigint", "record", "array", "func"];
const CLONED: readonly Kind[] = ["scalar", "bigint", "record", "array"];
/** What a conversion to a string or a number is known for. */
const TEXT: readonly Kind[] = ["scalar", "record", "array"];
const LISTED: readonly Kind[] = ["scalar", "record", "array"];

/** Does every use of the rests in the finished program do for what they
 * carry what it did for an empty object: run, or throw as in Node? */
export function usesFit(L: Lowerer, functions: readonly IrFunction[], carriedBy: (callee: string) => Carried | null): boolean {
  const rests = new Map(functions.flatMap((f): [string, Carried][] => {
    const carried = carriedBy(f.name);
    return carried === null ? [] : [[f.name, carried]];
  }));
  const all = [...rests.values()];
  // (An index signature's keys are known to the run alone; one that names a
  // function could be a `then`.)
  if (all.some((c) => ![...c.fields.keys()].every(isPlainName) || c.keyed.some((t) => armsOf(L, t).some((a) => a.kind !== "f64" && a.kind !== "string" && a.kind !== "bool")))) return false;
  const byName = new Map(functions.map((f) => [f.name, f]));
  const cx = newWidthCx(L, [...functions], byName);
  collectValueFns(cx);
  return new Uses(L, cx, rests).fit();
}

/** A node of the program, with its operands that can be, or hold, a carried
 * value (`taken`). */
interface Use {
  readonly n: IrExpr;
  readonly parent: IrExpr | null;
  readonly f: IrFunction;
  readonly taken: Set<IrExpr>;
}

class Uses {
  private readonly alias: DynAliasClasses;
  private readonly parts: RestParts;
  private readonly types: CarriedTypes;
  /** The alias classes that can hold a carried value. */
  private readonly reached = new Set<string>();
  private stored = false;
  private mutated = false;
  private texts = false;
  /** What deepIn and mayRefuse found. */
  private readonly deeply = new Map<readonly Kind[], Map<Part, boolean>>();
  private readonly refusing = new Map<string, boolean>();
  /** May a carried value hold itself? A clone and a %j of one stop, and
   * JSON.stringify throws another error than Node's. */
  private readonly circular: boolean;
  /** May a list of what is carried hold what counts as a hole? */
  private readonly gaps: boolean;
  /** Everything a value can be whose way is lost. */
  private readonly anything: readonly Part[];

  constructor(
    private readonly L: Lowerer,
    private readonly cx: WidthCx,
    private readonly rests: ReadonlyMap<string, Carried>,
  ) {
    this.alias = dynAliasClasses(cx);
    this.parts = new RestParts(L, cx, this.alias, (callee) => rests.get(callee) ?? null, () => this.stored, () => this.mutated, () => this.texts);
    const slots = new Slots(L, cx.functions);
    const all = [...rests.values()];
    this.types = new CarriedTypes({ L, slots, copies: new Copies(L, cx.functions) }, all.flatMap((c) => [...c.keyed, ...[...c.fields.values()].flat()]));
    const types = this.types.list();
    const { table } = this.parts;
    this.anything = [...all.map((carried) => table.rest(carried)), ...types.map((type) => table.value(type))];
    this.circular = this.types.mayBeCircular();
    // A list of the rest's values may hold an undefined.
    this.gaps = slots.holes && types.some((t) => t.kind === "undefinedT" || (t.kind === "record" && slots.mayLack(t.shapeId)));
  }

  fit(): boolean {
    if (this.gaps) return false;
    const uses = this.follow();
    // (Asked with what is known so far: the first store into a rest is one
    // into a value known to be a rest.)
    this.mutated = uses.some((u) => this.mutates(u));
    return uses.every((u) => (u.taken.size === 0 || this.runs(u.n, u.parent, u.f)) && !this.stopsBy(u.n, u.f.name));
  }

  /** Finds the classes that can hold a carried value, and what takes one: from
   * the rests on, what an operation makes of one may hold it too. */
  private follow(): readonly Use[] {
    const named = namesIn(this.cx.functions);
    const judged = this.cx.functions.filter((f) => !JUDGED_BY_CALL.test(f.name) && (named.has(f.name) || !/^%fn\d+$/.test(f.name)));
    const uses: Use[] = [];
    for (const f of judged) eachNode(f.body, (n, parent) => uses.push({ n, parent, f, taken: new Set() }));
    // (Asking for a class can join two: after this, none changes.)
    for (const { n, f } of uses) this.classesOf(n, f.name);
    const waiting = new Map<string, { use: Use; operand: IrExpr }[]>();
    const parsed: Use[] = [];
    const open: string[] = [];
    const reach = (c: string): void => {
      if (this.reached.has(c)) return;
      this.reached.add(c);
      open.push(c);
    };
    for (const use of uses) {
      const { n, f } = use;
      for (const operand of operandsOf(n)) {
        for (const c of this.classesOf(operand, f.name)) {
          const had = waiting.get(c);
          if (had === undefined) waiting.set(c, [{ use, operand }]);
          else had.push({ use, operand });
        }
      }
      if (n.kind === "libCall" && n.fn === "json.parse" && n.args[0]!.kind !== "strLit") parsed.push(use);
      if (n.kind === "call" && this.rests.has(n.callee)) reach(this.alias.classOf(n, f.name));
    }
    for (let c = open.pop(); c !== undefined; c = open.pop()) {
      for (const { use, operand } of waiting.get(c) ?? []) {
        if (use.taken.has(operand)) continue;
        use.taken.add(operand);
        const had = this.texts;
        for (const made of this.spread(use, use.taken.size === 1)) reach(made);
        // (What is parsed of a text made of a carried value: `{"e":2}`.)
        if (this.texts && !had) for (const { n, f } of parsed) reach(this.alias.classOf(n, f.name));
      }
    }
    return uses;
  }

  /** The classes a value in which makes `e` one that is, or holds, a carried
   * value. */
  private classesOf(e: IrExpr, fn: string): readonly string[] {
    // (A typed function is none: `fits` lets no carried one become typed.)
    if (e.type === undefined || e.type.kind === "func") return [];
    if ((e.kind === "jsMarshal" || e.kind === "dynFrom") && !isDynType(e.value.type)) return this.classesOf(e.value, fn);
    if (e.kind === "jsOp" && SCALAR_OPS.has(e.op)) return [];
    return isDynType(e.type) ? [this.alias.classOf(e, fn)] : this.alias.inside(e.type);
  }

  /** Can `e` be, or hold, a carried value? */
  private holds(e: IrExpr, fn: string): boolean {
    return this.classesOf(e, fn).some((c) => this.reached.has(c));
  }

  /** Notes what `use` does with the operand last taken, and answers the
   * classes of what it makes, which are the same for each (`first`). */
  private spread({ n, f, taken }: Use, first: boolean): readonly string[] {
    this.texts ||= this.isTextOf(n);
    this.stored ||= stores(n, taken);
    if (!first || n.type === undefined || (n.kind === "jsOp" && SCALAR_OPS.has(n.op))) return [];
    const made = isDynType(n.type) ? [this.alias.classOf(n, f.name)] : this.alias.inside(n.type);
    // (A loop's or a catch's variable is one nothing follows.)
    return n.kind === "awaitExpr" || n.kind === "yieldExpr" ? [...made, this.alias.unknown()] : made;
  }

  /** Does `n`, which takes a carried value, make a string of it? (Printing
   * makes one too, but the console alone gets it.) */
  private isTextOf(n: IrExpr): boolean {
    if (n.type === undefined || FLOWS.has(n.kind) || isDynType(n.type) || (n.kind === "libCall" && (n.fn.startsWith("insp.") || n.fn === "dyn.typeof"))) return false;
    if (n.kind === "call" && (!JUDGED_BY_CALL.test(n.callee) || /^%util\./.test(n.callee))) return false;
    return this.types.hasText(n.type);
  }

  /** Does `n` store a carried value in anything but an object the program
   * made, or a typed one? (Each store of a typed one fits: `writes`.) */
  private mutates({ n, f, taken }: Use): boolean {
    if (!stores(n, taken) || (n.kind === "libCall" && /^dyn\.packPush/.test(n.fn))) return false;
    const target = n.kind === "dynInvoke" ? n.recv : (n as Op<"jsOp">).args[0]!;
    return this.parts.of(target, f.name)?.every((p) => p.kind === "made" || p.kind === "typed") !== true;
  }

  /** Is `e` surely one of the things `ok` takes? */
  private is(e: IrExpr, fn: string, ok: (p: Part) => boolean): boolean {
    return !this.holds(e, fn) || (this.parts.of(e, fn) ?? this.anything).every(ok);
  }

  /** Are all values in `e`, at any depth, of `kinds`? */
  private deep(e: IrExpr, fn: string, kinds: readonly Kind[]): boolean {
    return this.is(e, fn, (p) => this.deepIn(p, kinds));
  }

  /** The same of one part; found once for each (rest-parts.ts PartTable). */
  private deepIn(p: Part, kinds: readonly Kind[]): boolean {
    let known = this.deeply.get(kinds);
    if (known === undefined) this.deeply.set(kinds, (known = new Map()));
    let all = known.get(p);
    if (all === undefined) known.set(p, (all = this.findDeep(p, kinds)));
    return all;
  }

  private findDeep(p: Part, kinds: readonly Kind[]): boolean {
    switch (p.kind) {
      case "made": return this.anything.every((x) => this.deepIn(x, kinds));
      case "typed": return true; // (as it was)
      case "list": return p.of.every((x) => this.deepIn(x, kinds));
      case "pair": return p.value.every((x) => this.deepIn(x, kinds));
      case "rest": return this.typesFit([...p.carried.keyed, ...[...p.carried.fields.values()].flat()], kinds);
      case "value": return this.typesFit([p.type], kinds);
    }
  }

  private typesFit(types: readonly IrType[], kinds: readonly Kind[]): boolean {
    return types.every((t) => this.types.fit(t, kinds));
  }

  /** Is `p` itself of `kinds`? What is no carried field's value is. */
  private self(p: Part, kinds: readonly Kind[]): boolean {
    return p.kind !== "value" || kinds.includes(this.types.kind(p.type));
  }

  /** Does `n`, which takes a carried value, run on it without a stop? */
  private runs(n: IrExpr, parent: IrExpr | null, f: IrFunction): boolean {
    const fn = f.name;
    if (FLOWS.has(n.kind)) return true;
    const stmt = n as unknown as { kind: string; value: IrExpr };
    if (stmt.kind === "return") return f.async !== true || this.settles(stmt.value, fn);
    switch (n.kind) {
      case "awaitExpr": case "jsBridgePromise": return this.settles(n.value, fn);
      case "yieldExpr": return f.async !== true;
      case "toString": return this.isText(n.operand, fn);
      case "jsonStringify": return !this.circular && isDynType(n.value.type) && this.deep(n.value, fn, SERIALIZED);
      case "arrIntrinsic": return MOVES.has(n.method);
      case "intrinsic": return /^console\.(log|error|warn|info|debug)$/.test(n.name) ? n.args.every((a) => this.deep(a, fn, PRINTED)) : n.name === "promise.resolve" && n.args.every((a) => this.settles(a, fn));
      case "dynKeyGet": return this.reads(n.value, fn, n.key);
      case "dynHasKey": return this.is(n.value, fn, (p) => this.self(p, LISTED));
      case "dynCheck": case "jsExit": return this.checks(n.value, fn, n.type);
      case "dynInvoke": return this.invokes(n.recv, n.method, n.args, fn);
      // (A resolve function settles a promise with what it is given.)
      case "callValue": return this.alias.callees(n.callee, fn) !== null || n.args.every((a) => this.settles(a, fn));
      case "call": return this.calls(n, parent, fn);
      case "jsOp": return this.island(n, fn);
      case "libCall": return this.library(n, fn);
      default: return false;
    }
  }

  private settles(e: IrExpr, fn: string): boolean {
    return e.type.kind === "promise" || (isDynType(e.type) && this.is(e, fn, (p) => this.self(p, SETTLED)));
  }

  /** Can `e` become a string or a number? */
  private isText(e: IrExpr, fn: string): boolean {
    return isDynType(e.type) && this.is(e, fn, (p) => p.kind === "rest" || this.deepIn(p, TEXT));
  }

  /** A read of the member `key` of `e`. A rest answers for any name as the
   * empty one did, or with its field. */
  private reads(e: IrExpr, fn: string, key: IrExpr): boolean {
    const lit = key.kind === "jsMarshal" ? key.value : key;
    const name = lit.kind === "strLit" ? lit.value : null;
    return this.is(e, fn, (p) => {
      if (p.kind !== "value" && p.kind !== "pair") return true;
      if (p.kind === "pair") return name === "length" || lit.type.kind === "f64" || (name !== null && /^\d+$/.test(name));
      if (p.type.kind === "nullT" || p.type.kind === "undefinedT") return true;
      const kind = this.types.kind(p.type);
      if (kind === "array" || p.type.kind === "string") return name === "length" || lit.type.kind === "f64" || (name !== null && isPlainName(name) && !(name in (kind === "array" ? Array.prototype : String.prototype)));
      if (kind === "record") return name !== null && isPlainName(name);
      return kind === "scalar" && name !== null && isPlainName(name) && !(name in Number.prototype);
    });
  }

  /** A check of `e` into the type `into`. */
  private checks(e: IrExpr, fn: string, into: IrType): boolean {
    if (isDynType(into)) return true;
    const exact = e.kind === "call" && /^%u2\.exact\./.test(e.callee);
    if (!this.holds(e, fn)) return true;
    const parts = this.parts.of(e, fn);
    return parts !== null && parts.every((p) => this.partFits(p, into, exact));
  }

  private partFits(p: Part, into: IrType, exact: boolean): boolean {
    if (isDynType(into)) return true;
    // (What a view shows comes back as itself. A field of a dynamic type may
    // hold a carried value, which nothing here follows.)
    if (p.kind === "typed") return typeEquals(p.type, into);
    if (p.kind === "value") return this.fits(p.type, into);
    if (p.kind === "list") return into.kind === "array" && p.of.every((x) => this.partFits(x, into.elem, exact));
    const shape = into.kind === "record" && (p.kind === "rest" || p.kind === "pair") ? this.L.shapes.get(into.shapeId) : undefined;
    if (p.kind === "pair") {
      const [key, value] = shape?.tuple === true && shape.fields.length === 2 ? shape.fields : [];
      return key !== undefined && this.fits(STRING, key.type) && p.value.every((x) => this.partFits(x, value!.type, exact));
    }
    if (shape === undefined || shape.tuple === true || p.kind !== "rest") return false;
    const index = shape.indexValue;
    const slot = (name: string): IrType | undefined => shape.fields.find((x) => x.name === name)?.type ?? index;
    const named = [...p.carried.fields].every(([name, types]) => {
      const t = slot(name);
      return t === undefined ? !exact : types.every((x) => this.fits(x, t));
    });
    // (A key only the run knows may be one of the declared ones.)
    return named && p.carried.keyed.every((x) => shape.fields.every((s) => this.fits(x, s.type)) && (index === undefined ? !exact : this.fits(x, index)));
  }

  private fits(t: IrType, into: IrType): boolean {
    const slots = armsOf(this.L, into);
    return armsOf(this.L, t).every((a) => slots.some((s) => isDynType(s) || (typeEquals(a, s) && ["scalar", "record", "array"].includes(this.types.kind(a)))));
  }

  /** A store into `target`: the rest is an object of its own, which takes any
   * value; a carried object has typed fields (SEMANTICS.md S115). */
  private writes(target: IrExpr, fn: string, name: string | null, value: IrExpr): boolean {
    // (An object nobody knows may be one with typed fields.)
    if (this.holds(value, fn) && this.holds(target, fn) && this.parts.of(target, fn) === null) return false;
    return this.is(target, fn, (p) => {
      if (p.kind === "rest" || p.kind === "made") return true;
      if (p.kind === "typed") return !this.holds(value, fn);
      if (p.kind !== "value" || p.type.kind !== "record" || name === null || this.types.kind(p.type) !== "record") return false;
      const field = this.L.shapes.get(p.type.shapeId)?.fields.find((x) => x.name === name);
      const given = value.kind === "jsMarshal" || value.kind === "dynFrom" ? value.value.type : null;
      return field !== undefined && given !== null && ["f64", "string", "bool"].includes(given.kind) && typeEquals(given, field.type);
    });
  }

  private invokes(recv: IrExpr, method: string, args: readonly IrExpr[], fn: string): boolean {
    if (method === "hasOwnProperty") return this.is(recv, fn, (p) => p.kind === "rest") && args.every((a) => !this.holds(a, fn));
    const parts = this.holds(recv, fn) ? this.parts.of(recv, fn) : [];
    const array = parts !== null && parts.every((p) => p.kind === "list" || p.kind === "made" || p.kind === "typed" || (p.kind === "value" && this.types.kind(p.type) === "array"));
    if (array && READS.has(method)) return true;
    if (array && method === "join") return parts.every((p) => this.deepIn(p, TEXT));
    if (array && CALLS_BACK.has(method)) return args.length === 1 && this.takesElements(args[0]!, parts);
    return method === "push" && this.is(recv, fn, (p) => p.kind === "made");
  }

  /** Can the callback `f` be called with an element of any of `arrays`? */
  private takesElements(f: IrExpr, arrays: readonly Part[]): boolean {
    if ((f.kind !== "dynFrom" && f.kind !== "jsMarshal") || f.value.type.kind !== "func") return false;
    const [first, index, all] = f.value.type.params;
    if (all !== undefined && !isDynType(all)) return false;
    if (index !== undefined && !isDynType(index) && index.kind !== "f64") return false;
    return first === undefined || isDynType(first) || arrays.every((p) => {
      const elems = p.kind === "list" ? p.of : p.kind === "value" && p.type.kind === "array" ? [{ kind: "value", type: p.type.elem } as const] : [];
      return p.kind !== "made" && p.kind !== "typed" && elems.every((x) => x.kind === "value" && this.fits(x.type, first));
    });
  }

  /** Is `n` a test of a carried value that leads straight to a stop? */
  private stopsBy(n: IrExpr, fn: string): boolean {
    const s = n as unknown as { kind: string; cond: IrExpr; then: unknown; else_: unknown };
    const stop = (b: unknown): boolean => Array.isArray(b) && b.some((x: { kind: string }) => x.kind === "runtimeFence");
    if (s.kind !== "if" || !(stop(s.then) || stop(s.else_))) return false;
    let asks = false;
    eachNode(s.cond, (x) => { asks ||= this.holds(x, fn); });
    return asks;
  }

  /** Is `callee` a function the compiler made that stops for some values?
   * (A stop in the program's own code is one it would reach in any case.) */
  private mayRefuse(callee: string): boolean {
    let refuses = this.refusing.get(callee);
    if (refuses === undefined) this.refusing.set(callee, (refuses = this.findRefusal(callee)));
    return refuses;
  }

  private findRefusal(callee: string): boolean {
    if (!/^%(?!init\.|fn\d)/.test(callee) || this.cx.classPrefixes.some((p) => callee.startsWith(p))) return false;
    let found = false;
    eachNode(this.cx.byName.get(callee)?.body, (n) => { found ||= (n as { kind: string }).kind === "runtimeFence"; });
    return found;
  }

  private calls(n: Op<"call">, parent: IrExpr | null, fn: string): boolean {
    const { callee, args } = n;
    if (!JUDGED_BY_CALL.test(callee)) return this.cx.byName.has(callee) && !this.mayRefuse(callee);
    if (/^%u2\.exact\./.test(callee)) return parent !== null && (parent.kind === "dynCheck" || parent.kind === "jsExit"); // judged there
    if (PASS_THROUGH.test(callee) || /^%(rest|c?view)\./.test(callee)) return true;
    // (Its stops are for what is no list of pairs.)
    if (/^%obj\.fromEntries\.dyn\./.test(callee)) return this.is(args[0]!, fn, (p) => p.kind === "list" && p.of.every((x) => x.kind === "pair"));
    if (/^%idx\.inherited\./.test(callee)) return this.reads(args[0]!, fn, args[1]!);
    if (/^%util\.insp\./.test(callee)) return args.every((a) => this.deep(a, fn, PRINTED));
    if (!/^%util\.fmtcall\./.test(callee)) return false;
    // A format may turn its arguments into numbers and strings.
    const [first, ...others] = args;
    if (first!.kind === "strLit" && !first!.value.includes("%")) return others.every((a) => this.deep(a, fn, PRINTED));
    const text = (a: IrExpr): boolean => (this.holds(a, fn) ? !this.circular && this.isText(a, fn) : ["f64", "string", "bool"].includes(a.type.kind));
    if (!this.holds(first!, fn)) return others.every((a) => !this.holds(a, fn) || text(a));
    // A carried string may be a format where there was none.
    const isFormat = !this.is(first!, fn, (p) => p.kind !== "value" || p.type.kind !== "string");
    return this.deep(first!, fn, PRINTED) && others.every((a) => (isFormat ? text(a) : this.deep(a, fn, PRINTED)));
  }

  private island(n: Op<"jsOp">, fn: string): boolean {
    const [a, b, c] = n.args;
    if (NUMBER_OPS.has(n.op)) return n.args.every((x) => this.isText(x, fn));
    switch (n.op) {
      case "typeof": case "truthy": case "not": case "eq": case "neq": case "objLit": case "arrLit": return true;
      case "objSpread": return n.args.every((x) => this.is(x, fn, (p) => this.self(p, LISTED)));
      case "getProp": return this.reads(a!, fn, { kind: "strLit", value: n.name ?? "__proto__", type: { kind: "string" }, loc: n.loc });
      case "getIdx": return this.reads(a!, fn, b!) && !this.holds(b!, fn);
      case "setProp": return this.writes(a!, fn, n.name ?? null, b!);
      case "setIdx": return !this.holds(b!, fn) && this.writes(a!, fn, null, c!);
      case "callMethod": return this.invokes(a!, n.name ?? "", n.args.slice(1), fn);
      default: return false;
    }
  }

  private library(n: Op<"libCall">, fn: string): boolean {
    const [a, ...others] = n.args;
    const listed = (e: IrExpr): boolean => this.is(e, fn, (p) => this.self(p, LISTED));
    const ownObject = (e: IrExpr): boolean => this.is(e, fn, (p) => p.kind === "rest" || p.kind === "made");
    if (PRINTS_TYPED.test(n.fn)) return true;
    switch (n.fn) {
      case "insp.dyn": return this.deep(a!, fn, PRINTED);
      case "insp.dynS": return this.deep(a!, fn, n.fmtS === true ? TEXT : PRINTED);
      case "insp.jsonDyn": return !this.circular && this.deep(a!, fn, SERIALIZED);
      case "dyn.typeof": case "dyn.iterDone": case "dyn.iterHole": case "dyn.arrLen": case "dyn.arrAt": case "dyn.packPush": return true;
      case "dyn.hasKey": case "dyn.hasOwn": case "dyn.objKeys": case "dyn.objValues": case "dyn.objEntries": case "om.forInKeys": return n.args.every(listed);
      case "dyn.iterLive": case "dyn.iterPack": return listed(a!) && !others.some((x) => this.holds(x, fn));
      case "dyn.toString": case "dyn.toStringCoerce": case "dyn.toNumber": return n.args.every((x) => this.isText(x, fn));
      case "dyn.assign": case "dyn.assignAll": return ownObject(a!) && others.every(listed);
      case "dyn.keySet": return !this.holds(others[0]!, fn) && this.writes(a!, fn, others[0]!.kind === "strLit" ? others[0]!.value : null, others[1]!);
      case "dyn.structuredClone": return !this.circular && this.deep(a!, fn, CLONED) && !others.some((x) => this.holds(x, fn));
      case "om.isIntegrity": return n.args.every(listed);
      case "om.integrity": case "om.delete": return ownObject(a!) && !others.some((x) => this.holds(x, fn));
      default: return false;
    }
  }
}

/** Every text in the bodies of `functions`: a function of the program's that
 * is not among them is one nothing calls or makes a value of (a callback
 * lowered twice leaves one). */
function namesIn(functions: readonly IrFunction[]): ReadonlySet<string> {
  const names = new Set<string>();
  const walk = (x: unknown): void => {
    if (typeof x === "string") names.add(x);
    else if (x !== null && typeof x === "object") for (const [key, y] of Object.entries(x)) if (key !== "type" && key !== "loc") walk(y);
  };
  for (const f of functions) walk(f.body);
  return names;
}

/** The expressions `n` holds directly, in lists and plain objects too. */
function operandsOf(n: IrExpr): readonly IrExpr[] {
  const out: IrExpr[] = [];
  const add = (x: unknown): void => {
    if (x === null || typeof x !== "object") return;
    if (Array.isArray(x)) x.forEach(add);
    else if (typeof (x as IrExpr).kind === "string") out.push(x as IrExpr);
    else inside(x);
  };
  const inside = (x: object): void => Object.entries(x).forEach(([key, y]) => key !== "type" && key !== "loc" && add(y));
  inside(n);
  return out;
}

/** Does `n` put one of `taken`, the operands that can hold a carried value,
 * into another object? */
function stores(n: IrExpr, taken: ReadonlySet<IrExpr>): boolean {
  const into = (args: readonly IrExpr[]): boolean => args.some((x) => taken.has(x));
  if (n.kind === "jsOp") return (n.op === "setProp" || n.op === "setIdx" || n.op === "defineGetter" || n.op === "callMethod" || n.op === "optCallMethod") && into(n.args.slice(1));
  if (n.kind === "libCall") return /^(dyn\.(keySet|assign|assignAll|assignExcept|defineProps|packPush|packPushSpread|packPushSpreadIter)|om\.(defineProperty|defineProperties))$/.test(n.fn) && into(n.args.slice(1));
  return n.kind === "dynInvoke" && into(n.args);
}
