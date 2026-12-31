/* May a dynamic value bring a phantom field's key (GH #1166)?
 *
 * The slot of a phantom field holds undefined only, so a value that holds the
 * key stops the program. The scan of the names (phantom-fields.ts) sees no key
 * that only the run knows. This looks, over the whole module and not along the
 * flow of a value, for the pairs that let one arrive:
 *   - an object MADE with such a key somewhere, and a dynamic value read BACK
 *     as a type with a phantom record in it;
 *   - a phantom record gone IN to a dynamic value, and a WRITE by such a key
 *     through one.
 * A record that only goes in is never refused: nothing can give it the key.
 * A type that has a REAL property of the name (Record<keyof Tag, number>)
 * refuses the module at once, whatever flows where:
 * the scan of the names sees only those that are declared.
 * Nor has one gone in that is only the argument of a quiet call
 * (phantom-fields.ts buildQuietCalls): nobody gets it back.
 *
 * A NEW WAY into or out of dynamic values, or for one to get a key, belongs in
 * the lists below. One that is missing ends in the slot's own stop by name, not
 * in a wrong value. */
import type { IrExpr, IrModule, IrType, SrcLoc } from "../../ir/nodes.js";
import { quietKey } from "./phantom-fields.js";

type Node = Record<string, unknown> & { readonly kind: string };

const IN = new Set(["dynFrom", "jsMarshal", "jsView", "jsViewOfClass", "throw"]);
const BACK = new Set(["dynCheck", "jsExit", "jsUnview", "jsFits", "caughtNarrow", "caughtCheck"]);
/** They copy a key only if one was made. */
const MERGES = new Set(["dyn.assign", "dyn.assignAll", "dyn.assignExcept"]);
/** A prototype brings whatever keys it has. */
const DEFINES = new Set(["dyn.defineProps", "om.defineProperty", "om.defineProperties", "om.create", "om.setPrototypeOf"]);
/** Objects from text: any key. */
const PARSES = new Set(["json.parse", "sc.json", "qs.parse"]);
/** The globals the lowering itself reads and calls that give no object a key.
 * Any other one may; of Object and JSON it depends on the method. */
const PLAIN_GLOBALS = new Set(["undefined", "Number", "Promise", "Array", "RegExp", "AbortSignal", "String", "Boolean", "Math", "Symbol", "Error", "Object", "JSON"]);
const GIVES_KEYS = /^(assign|define|create|fromEntries|setPrototypeOf|getOwnPropertyDescriptors|parse)/;
const QUIET_METHODS = new Set(["add", "has", "delete", "get", "set"]);

/** Is it one of `quiet`? By its OWN place: the lowering makes other nodes
 * inside such a call, and they have no part in it. */
const isQuiet = (n: Node, quiet: ReadonlySet<string>): boolean => {
  const { loc } = n as { readonly loc?: SrcLoc };
  return loc !== undefined && (n.kind === "setIntrinsic" || n.kind === "mapIntrinsic") && QUIET_METHODS.has(n["method"] as string) && quiet.has(quietKey(loc.file, loc.start, loc.end));
};

/** The crossings that are only arguments of quiet calls: the nodes, and the
 * view functions. A crossing can be a call of such a function, one for all
 * values of the type (lowering/island-views/view-factory.ts), so a function
 * counts only if nothing names it but such arguments and others that count. */
function quietCrossings(mod: IrModule, quiet: ReadonlySet<string>): { readonly nodes: ReadonlySet<unknown>; readonly fns: ReadonlySet<string> } {
  const nodes = new Set<unknown>();
  const fns = new Set<string>();
  if (quiet.size === 0) return { nodes, fns };
  for (const f of mod.functions) if (f.name.startsWith("%view.")) fns.add(f.name);
  /** Every mention of a view function that is no such argument. */
  const named: { readonly fn: string; readonly by: string }[] = [];
  const walk = (v: unknown, by: string): void => {
    if (v === null || typeof v !== "object") return;
    const n = v as Node;
    if (isQuiet(n, quiet)) nodes.add((n["args"] as unknown[])[0]);
    for (const [key, x] of Object.entries(n)) {
      if (key === "loc" || key === "kind") continue;
      for (const y of Array.isArray(x) ? x : [x]) {
        if (typeof y !== "string") walk(y, by);
        else if (fns.has(y) && !(n.kind === "call" && key === "callee" && nodes.has(n))) named.push({ fn: y, by });
      }
    }
  };
  for (const f of mod.functions) walk(f.body, f.name);
  for (let again = true; again;) {
    again = false;
    for (const { fn, by } of named) if (!fns.has(by) && fns.delete(fn)) again = true;
  }
  return { nodes, fns };
}

/** The questions about the module's types. */
function typesOf(mod: IrModule, phantoms: ReadonlySet<string>) {
  const records = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u]));
  const classes = new Map((mod.classes ?? []).map((c) => [c.name, c]));
  const methodParams = new Map([...classes.keys()].map((c) => [c, mod.functions.filter((f) => f.name.startsWith(`%${c}.`)).flatMap((f) => f.params.slice(1).map((p) => p.type))]));

  /** Does `t` reach a type `hit` says yes to? `inner`: not `t` itself, nor an
   * arm of it. */
  const reaches = (t: IrType, hit: (t: IrType) => boolean, inner = false): boolean => {
    const seen = new Set<string>();
    const go = (v: unknown, top: boolean): boolean => {
      if (Array.isArray(v)) return v.some((x) => go(x, false));
      if (v === null || typeof v !== "object") return false;
      const n = v as IrType;
      if (typeof n.kind !== "string") return Object.values(v).some((x) => go(x, false));
      if (!(inner && top) && hit(n)) return true;
      const id = n.kind === "record" ? n.shapeId : n.kind === "union" ? n.unionId : n.kind === "object" || n.kind === "classval" ? n.className : null;
      if (id === null) return Object.entries(v).some(([k, x]) => k !== "kind" && go(x, false));
      const key = `${top}${n.kind}${id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      if (n.kind === "union") return unions.get(id)?.arms.some((a) => go(a, top)) === true;
      if (n.kind === "record") {
        const shape = records.get(id);
        return shape !== undefined && (shape.fields.some((f) => go(f.type, false)) || go(shape.indexValue, false));
      }
      // A class: its fields, what its methods take, and the same of the
      // classes above and below it.
      const c = classes.get(id);
      if (c === undefined) return false;
      const kin = [...(c.base !== undefined ? [c.base] : []), ...[...classes.values()].filter((d) => d.base === id).map((d) => d.name)];
      return c.fields.some((f) => go(f.type, false)) || (methodParams.get(id) ?? []).some((p) => go(p, false)) || kin.some((k) => go({ kind: "object", className: k }, false));
    };
    return go(t, true);
  };
  return {
    reaches,
    phantom: (t: IrType): boolean => t.kind === "record" && records.get(t.shapeId)?.fields.some((f) => f.optional === true && phantoms.has(f.name)) === true,
    /** The slot of a phantom field: null and undefined alone. */
    missing: (t: IrType): boolean => t.kind === "union" && unions.get(t.unionId)?.arms.every((a) => a.kind === "nullT" || a.kind === "undefinedT") === true,
    /** An index-signature record. */
    open: (t: IrType): boolean => t.kind === "record" && records.get(t.shapeId)?.indexValue !== undefined,
    dynamic: (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval",
  };
}

/** Why a dynamic value may bring the key of one of `phantoms`, or null.
 * `engine`: package code runs in the engine, and nothing is known of it. */
export function phantomMayArrive(mod: IrModule, phantoms: ReadonlySet<string>, engine: boolean, quiet: ReadonlySet<string>): string | null {
  const { reaches, phantom, open, dynamic, missing } = typesOf(mod, phantoms);
  const real = mod.records?.find((r) => r.fields.some((f) => phantoms.has(f.name) && !(f.optional === true && missing(f.type))));
  if (real !== undefined) return "a type with a real property of the name";
  const keptOut = quietCrossings(mod, quiet);

  /** May the key be a phantom's name that the scan did not see? A number is no
   * field's name. */
  const unseen = (k: IrExpr | undefined): boolean => {
    while (k !== undefined) {
      if (k.kind === "libCall" && k.fn === "dyn.keyGuard") k = k.args[0];
      else if (k.kind === "jsMarshal" || k.kind === "dynFrom") k = k.value;
      else break;
    }
    if (k === undefined) return true;
    // A prototype brings whatever keys it has (setProp below, too).
    if (k.kind === "strLit") return phantoms.has(k.value) || k.value === "__proto__";
    return k.type.kind !== "f64" && !(k.kind === "toString" && k.operand.type.kind === "f64");
  };

  let goesIn = false, comesBack = false, merges = false;
  let made: string | null = engine ? "the engine" : null;
  let writes = made;
  const both = (why: string): void => void (made = writes = why);

  const visitLibCall = (fn: string, args: readonly IrExpr[]): void => {
    if (fn === "dyn.keySet" && unseen(args[1])) both("a write by a key known at run time");
    if (MERGES.has(fn)) merges = true;
    if (DEFINES.has(fn)) both("a property defined at run time");
    if (PARSES.has(fn)) made = "a parsed object";
    if (fn.startsWith("island.") && fn !== "island.castFail") both("code of the engine");
  };
  const visitJsOp = (op: string, name: string, args: readonly IrExpr[]): void => {
    if (op === "setProp" && name === "__proto__") both("a prototype set");
    if (op === "setIdx" && unseen(args[1])) both("a write by a key known at run time");
    if (op === "objLit" && args.some((a, i) => i % 2 === 0 && unseen(a))) made = "a literal with a key known at run time";
    if (op === "objSpread") merges = true;
    if (op === "defineGetter" && unseen(args[1])) both("a property defined at run time");
    if (op === "globalGet" && !PLAIN_GLOBALS.has(name)) both(`the global ${name}`);
    const of = args[0]?.kind === "jsOp" && args[0].op === "globalGet" ? args[0].name : undefined;
    if (op === "callMethod" && (of === "Object" || of === "JSON") && GIVES_KEYS.test(name)) both(`${of}.${name}`);
  };
  /** `fn`: the function it is in. */
  const visit = (v: unknown, fn: string): void => {
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => visit(x, fn));
    const n = v as Node;
    const type = n["type"] as IrType | undefined;
    const value = n["value"] as IrExpr | undefined;
    if (IN.has(n.kind) && value !== undefined && typeof value.type === "object") {
      if (reaches(value.type, phantom) && !keptOut.nodes.has(n) && !keptOut.fns.has(fn)) goesIn = true;
      // A box, a list, a function's parameter: dynamic code can put another in.
      if (reaches(value.type, phantom, true)) comesBack = true;
      if (reaches(value.type, open)) made = "a record with an index signature";
    }
    if (BACK.has(n.kind) && type !== undefined) {
      if (reaches(type, phantom)) comesBack = true;
      // The same object as a record that is written by key.
      if (reaches(type, open) && !n.kind.startsWith("caught")) writes = "a dynamic value taken as a record with an index signature";
      // Parsed and read at once as a type that holds nothing dynamic: gone.
      if (n.kind === "dynCheck" && value?.kind === "libCall" && value.fn === "json.parse" && !reaches(type, (t) => dynamic(t) || open(t) || phantom(t))) return visit(value.args, fn);
    }
    if (n.kind === "libCall") visitLibCall(n["fn"] as string, n["args"] as IrExpr[]);
    if (n.kind === "jsOp") visitJsOp(n["op"] as string, (n["name"] as string | undefined) ?? "", n["args"] as IrExpr[]);
    if (n.kind === "dynObjLit" && (n["fields"] as { key: IrExpr }[] | undefined)?.some((f) => unseen(f.key)) === true) made = "a literal with a key known at run time";
    for (const k of Object.keys(n)) if (k !== "type" && k !== "loc") visit(n[k], fn);
  };
  for (const f of mod.functions) visit(f.body, f.name);

  if (merges && made !== null) writes ??= made;
  if (comesBack && made !== null) return `${made as string}, and a dynamic value read back`;
  if (goesIn && writes !== null) return `${writes as string}, and a record gone in`;
  return null;
}
