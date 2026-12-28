/* Can the program hold a missing bigint or symbol (SEMANTICS.md S119)? The
 * helpers of those kinds test for one only where it can: any other program
 * keeps the helpers without the tests. Asked by add-presence.ts.
 *
 * Each expression whose value is, or may hold, a bigint or a symbol either
 * hands on what other expressions of the program gave it (`handsOn`) or may
 * be where a missing one comes from: a read past an array's end, a field
 * nobody set, a value from dynamic code. One of the second sort is enough. */
import type { IrExpr, IrFunction, IrModule, IrType } from "../../../ir/nodes.js";
import { isPresent, presentLocals } from "./proof.js";

export type MayMiss = NonNullable<IrModule["mayMiss"]>;
type Kind = keyof MayMiss;
const KINDS: readonly Kind[] = ["bigint", "symbol"];

/** The kinds a value of the program may be missing of. */
export function mayMissOf(mod: IrModule): MayMiss {
  const found: MayMiss = {};
  const holds = heldKinds(mod);
  const called = new Set(mod.functions.map((fn) => fn.name));
  let given: ((fn: IrFunction, id: string) => boolean) | null = null;
  for (const fn of mod.functions) {
    let set: ReadonlySet<string> | null = null;
    const isSet = (id: string): boolean => {
      set ??= presentLocals(fn, () => true);
      return set.has(id) || (given ??= givenByCalls(mod))(fn, id);
    };
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object" || (found.bigint && found.symbol)) return;
      if (Array.isArray(n)) return n.forEach(visit);
      const node = n as Record<string, unknown>;
      const type = node["type"] as IrType | undefined;
      if (typeof node["kind"] === "string" && type !== undefined) {
        const kinds = KINDS.filter((kind) => found[kind] !== true && holds(type, kind));
        if (kinds.length > 0 && !handsOn(node as unknown as IrExpr, isSet, called)) for (const kind of kinds) found[kind] = true;
      }
      for (const key of Object.keys(node)) if (key !== "type" && key !== "loc") visit(node[key]);
    };
    visit(fn.body);
  }
  return found;
}

const NONE: ReadonlySet<string> = new Set();

/** Is everything `e` holds given to it by expressions of the program, each
 * looked at by itself? `isSet`: a local that is written before any read, or
 * one `givenByCalls` accepts. */
function handsOn(e: IrExpr, isSet: (id: string) => boolean, called: ReadonlySet<string>): boolean {
  // Any array but a literal may have been given a hole since.
  const isArray = e.type.kind === "array";
  switch (e.kind) {
    case "arrayLit":
      return e.holes !== true;
    case "varRef":
      return !isArray && (e.known === true || isSet(e.localId));
    case "call":
      return !isArray && called.has(e.callee);
    case "recordLit":
    case "mapNew":
    case "setNew":
    case "closure":
    case "callValue":
    case "virtualCall":
    case "recordGet":
    case "mapIntrinsic":
    case "setIntrinsic":
    case "present":
    case "assignExpr":
    case "seqExpr":
    case "ternary":
    case "unionWrap":
    case "nullish":
    case "orDefault":
    case "upcast":
    case "awaitExpr":
      return !isArray;
    case "new":
      return false;
    default:
      return isPresent(e, NONE);
  }
}

/** Is a local of a function a parameter that only direct calls give, or a
 * closure's capture of one, wherever that closure is made? What is written
 * to it later is an expression looked at by itself. */
function givenByCalls(mod: IrModule): (fn: IrFunction, id: string) => boolean {
  const direct = onlyCalled(mod);
  const isParam = (fn: IrFunction, id: string): boolean => direct.has(fn.name) && fn.params.some((p) => p.localId === id);
  /** By closure: for each capture, whether every place that makes the
   * closure captures such a parameter. */
  const captured = new Map<string, boolean[]>();
  for (const fn of mod.functions) {
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(visit);
      const node = n as Record<string, unknown>;
      if (node["kind"] === "closure") {
        const name = node["fnName"] as string;
        const before = captured.get(name);
        captured.set(name, (node["captures"] as string[]).map((id, i) => isParam(fn, id) && before?.[i] !== false));
      }
      for (const key of Object.keys(node)) if (key !== "type" && key !== "loc") visit(node[key]);
    };
    visit(fn.body);
  }
  return (fn, id) => {
    if (isParam(fn, id)) return true;
    const at = (fn.captures ?? []).findIndex((c) => c.localId === id);
    return at >= 0 && captured.get(fn.name)?.[at] === true;
  };
}

/** The functions only direct calls reach, with every argument in the
 * program: named nowhere else, and no class's (a virtual call, or `new`,
 * makes such a name up). */
function onlyCalled(mod: IrModule): ReadonlySet<string> {
  const classes = new Set((mod.classes ?? []).map((c) => c.name));
  /** Is `name` "%<a class>.<rest>"? (A class's name may have dots.) */
  const inClass = (name: string): boolean => {
    if (!name.startsWith("%")) return false;
    for (let at = name.indexOf("."); at >= 0; at = name.indexOf(".", at + 1)) if (classes.has(name.slice(1, at))) return true;
    return false;
  };
  const ofClass = (fn: IrFunction): boolean => fn.params[0]?.localId === "this.0" || inClass(fn.name);
  const out = new Set(mod.functions.filter((fn) => !ofClass(fn)).map((fn) => fn.name));
  const visit = (n: unknown, callee: boolean): void => {
    if (typeof n === "string") {
      if (!callee) out.delete(n);
      return;
    }
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((x) => visit(x, false));
    const node = n as Record<string, unknown>;
    for (const key of Object.keys(node)) if (key !== "type" && key !== "loc") visit(node[key], key === "callee" && node["kind"] === "call");
  };
  const { functions, ...rest } = mod;
  visit(rest, false);
  for (const fn of functions) for (const [key, part] of Object.entries(fn)) if (key !== "name") visit(part, false);
  return out;
}

/** Is a value of a type of a kind, or may it hold one? The unions, records
 * and classes of the module are worked out once, so that asking is cheap. */
function heldKinds(mod: IrModule): (type: IrType, kind: Kind) => boolean {
  /** Is `type` of a kind, or made of a union, record or class, that `is`
   * accepts? */
  const some = (type: IrType, is: (name: string) => boolean): boolean => {
    switch (type.kind) {
      case "bigint":
      case "symbol":
        return is(type.kind);
      case "union":
        return is(`u:${type.unionId}`);
      case "record":
        return is(`r:${type.shapeId}`);
      case "object":
        return is(`o:${type.className}`);
      case "array":
      case "set":
        return some(type.elem, is);
      case "map":
        return some(type.key, is) || some(type.value, is);
      case "promise":
        return some(type.inner, is);
      case "generator":
        return some(type.yieldT, is) || some(type.retT, is) || some(type.nextT, is);
      case "func":
        return some(type.ret, is);
      default:
        return false;
    }
  };
  /** By name: the unions, records and classes that hold it. */
  const heldBy = new Map<string, string[]>();
  const holdsIn = (holder: string, type: IrType): void => {
    some(type, (name) => {
      const holders = heldBy.get(name);
      if (holders === undefined) heldBy.set(name, [holder]);
      else holders.push(holder);
      return false;
    });
  };
  for (const u of mod.unions ?? []) for (const arm of u.arms) holdsIn(`u:${u.id}`, arm);
  for (const r of mod.records ?? []) {
    for (const f of r.fields) holdsIn(`r:${r.id}`, f.type);
    if (r.indexValue) holdsIn(`r:${r.id}`, r.indexValue);
  }
  for (const c of mod.classes ?? []) {
    for (const f of c.fields) holdsIn(`o:${c.name}`, f.type);
    if (c.base) holdsIn(`o:${c.name}`, { kind: "object", className: c.base });
  }
  const holding = (kind: Kind): ReadonlySet<string> => {
    const out = new Set<string>([kind]);
    // (a Set's walk reaches what is added on the way)
    for (const name of out) for (const holder of heldBy.get(name) ?? []) out.add(holder);
    return out;
  };
  const names: Record<Kind, ReadonlySet<string>> = { bigint: holding("bigint"), symbol: holding("symbol") };
  return (type, kind) => some(type, (name) => names[kind].has(name));
}
