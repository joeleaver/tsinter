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
        const kinds = holds(type);
        if (kinds.size > 0 && !handsOn(node as unknown as IrExpr, isSet, called)) for (const kind of kinds) found[kind] = true;
      }
      for (const key of Object.keys(node)) if (key !== "type" && key !== "loc") visit(node[key]);
    };
    visit(fn.body);
  }
  return found;
}

const NONE: ReadonlySet<string> = new Set();
const NO_KIND: ReadonlySet<Kind> = new Set();
const ITSELF: Record<Kind, ReadonlySet<Kind>> = { bigint: new Set(["bigint"]), symbol: new Set(["symbol"]) };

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
  const ofClass = (fn: IrFunction): boolean => fn.params[0]?.localId === "this.0" || (mod.classes ?? []).some((c) => fn.name.startsWith(`%${c.name}.`));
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

/** The kinds a value of a type is, or may hold. */
function heldKinds(mod: IrModule): (type: IrType) => ReadonlySet<Kind> {
  const classes = new Map((mod.classes ?? []).map((c) => [c.name, c]));
  const records = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u]));
  /** The types a value of `type` holds values of. */
  const parts = (type: IrType): readonly IrType[] => {
    switch (type.kind) {
      case "array":
      case "set":
        return [type.elem];
      case "map":
        return [type.key, type.value];
      case "union":
        return unions.get(type.unionId)?.arms ?? [];
      case "record": {
        const shape = records.get(type.shapeId);
        return [...(shape?.fields ?? []).map((f) => f.type), ...(shape?.indexValue ? [shape.indexValue] : [])];
      }
      case "object": {
        const def = classes.get(type.className);
        return [...(def?.fields ?? []).map((f) => f.type), ...(def?.base ? [{ kind: "object", className: def.base } as const] : [])];
      }
      case "promise":
        return [type.inner];
      case "generator":
        return [type.yieldT, type.retT, type.nextT];
      case "func":
        return [type.ret];
      default:
        return [];
    }
  };
  const nameOf = (type: IrType): string | null =>
    type.kind === "union" ? `u:${type.unionId}` : type.kind === "record" ? `r:${type.shapeId}` : type.kind === "object" ? `o:${type.className}` : null;
  const reach = (type: IrType, out: Set<Kind>, seen: Set<string>): void => {
    if (type.kind === "bigint" || type.kind === "symbol") out.add(type.kind);
    const name = nameOf(type);
    if (name !== null) {
      if (seen.has(name)) return;
      seen.add(name);
    }
    for (const part of parts(type)) reach(part, out, seen);
  };
  const memo = new Map<string, ReadonlySet<Kind>>();
  return (type) => {
    if (type.kind === "bigint" || type.kind === "symbol") return ITSELF[type.kind];
    if (parts(type).length === 0) return NO_KIND;
    const name = nameOf(type);
    const known = name === null ? undefined : memo.get(name);
    if (known !== undefined) return known;
    const out = new Set<Kind>();
    reach(type, out, new Set());
    if (name !== null) memo.set(name, out);
    return out;
  };
}
