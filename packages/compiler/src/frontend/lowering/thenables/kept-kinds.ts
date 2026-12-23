/* Which kinds of value a program's lost void results can have (SEMANTICS.md
 * S083; kept-uses.ts asks, kept-table.ts lists the pairs).
 *
 * void-kept.ts notes the type of every value it keeps (`noteKeptType`). The
 * kinds are those of the whole program together, not of one call: any kept
 * value may be any of them. A type stands for its own kind and for the
 * kinds of all it holds (a record's fields, an array's elements, a class's
 * and its subclasses' fields), as an operation may look inside.
 *
 * A dynamic value (`any`, `unknown`) was made of something: it is of every
 * kind the program ever makes dynamic, and of those JSON and the runtime
 * make. What no rule here knows is "other", which the table lists nowhere
 * but for what holds for every value. */
import type { Lowerer } from "../lowerer.js";
import { type IrClassDef, type IrModule, type IrType, isUnitType, RUNTIME_ERROR_CLASSES, typeKey } from "../../../ir/nodes.js";
import { eachNode } from "./settle-points.js";

export type KeptKind =
  | "null" | "number" | "string" | "boolean" | "bigint" | "symbol"
  | "array" | "record" | "instance" | "class" | "error" | "function" | "regexp" | "bytes" | "promise" | "map" | "set" | "generator"
  /** An object or a function kept without its dynamic form (void-kept.ts). */
  | "opaque" | "opaqueFunction"
  /** Of a record: a member that is there or not, which a look at the whole
   * record may show as an undefined one. */
  | "absentMember"
  | "other";

const kept = new WeakMap<Lowerer, Map<string, IrType>>();
const formless = new WeakMap<Lowerer, Set<KeptKind>>();

/** Notes that a value of type `t` is kept, and whether without its form. */
export function noteKeptType(L: Lowerer, t: IrType, form: "own" | "opaque" | "opaqueFunction" = "own"): void {
  let types = kept.get(L);
  if (types === undefined) kept.set(L, (types = new Map()));
  types.set(typeKey(t), t);
  if (form === "own") return;
  let forms = formless.get(L);
  if (forms === undefined) formless.set(L, (forms = new Set()));
  forms.add(form);
}

const ERRORS: ReadonlySet<string> = new Set(RUNTIME_ERROR_CLASSES.keys());

/** The kinds of the types of one module. */
export class KindsOf {
  private readonly classes: ReadonlyMap<string, IrClassDef>;
  private readonly shapes;
  private readonly unions;
  private dynamic: ReadonlySet<KeptKind> | undefined;

  constructor(private readonly module: IrModule) {
    this.classes = new Map((module.classes ?? []).map((c) => [c.name, c]));
    this.shapes = new Map((module.records ?? []).map((r) => [r.id, r]));
    this.unions = new Map((module.unions ?? []).map((u) => [u.id, u]));
  }

  /** Adds to `into` the kinds of a value of type `t`, and of what it holds. */
  add(t: IrType, into: Set<KeptKind>, seen = new Set<string>()): void {
    const key = typeKey(t);
    if (seen.has(key)) return;
    seen.add(key);
    const inner = (...types: (IrType | undefined)[]): void => {
      for (const i of types) if (i !== undefined) this.add(i, into, seen);
    };
    switch (t.kind) {
      case "f64": into.add("number"); return;
      case "string": into.add("string"); return;
      case "bool": into.add("boolean"); return;
      case "bigint": into.add("bigint"); return;
      case "symbol": into.add("symbol"); return;
      case "nullT": into.add("null"); return;
      case "undefinedT":
      case "void": return;
      case "array": into.add("array"); return inner(t.elem);
      case "map": into.add(t.weak ? "other" : "map"); return inner(t.key, t.value);
      case "set": into.add(t.weak ? "other" : "set"); return inner(t.elem);
      case "promise": into.add("promise"); return;
      case "generator": into.add("generator"); return;
      case "regex": into.add("regexp"); return;
      case "bytes": into.add("bytes"); return;
      case "func": into.add("function"); return;
      case "classval": into.add("class"); return;
      case "record": {
        into.add("record");
        const shape = this.shapes.get(t.shapeId);
        if (shape === undefined) into.add("other");
        else {
          if (shape.fields.some((f) => this.mayBeUndefined(f.type))) into.add("absentMember");
          inner(...shape.fields.map((f) => f.type), shape.indexValue);
        }
        return;
      }
      case "union": {
        const arms = this.unions.get(t.unionId)?.arms;
        if (arms === undefined) into.add("other");
        else inner(...arms);
        return;
      }
      case "object": return this.addInstance(t.className, into, seen);
      case "caught": into.add("error"); this.addDynamic(into); return;
      case "dyn":
      case "jsval": this.addDynamic(into); return;
      default: into.add("other");
    }
  }

  private mayBeUndefined(t: IrType): boolean {
    return t.kind === "undefinedT" || (t.kind === "union" && (this.unions.get(t.unionId)?.arms ?? []).some((a) => a.kind === "undefinedT"));
  }

  /** An instance of `className` or of a class that extends it. */
  private addInstance(className: string, into: Set<KeptKind>, seen: Set<string>): void {
    for (const c of [className, ...this.classes.keys()]) {
      const line = this.line(c);
      if (!line.includes(className)) continue;
      const error = line.some((n) => ERRORS.has(n));
      into.add(error ? "error" : "instance");
      if (error && c !== className && !ERRORS.has(c)) into.add("instance");
      const def = this.classes.get(c);
      if (def !== undefined) for (const f of def.fields) this.add(f.type, into, seen);
      else if (!error) into.add("other");
    }
  }

  /** `className` and the classes it extends. */
  private line(className: string): string[] {
    const line: string[] = [];
    for (let c: string | null | undefined = className; c != null && !line.includes(c); c = this.classes.get(c)?.base ?? RUNTIME_ERROR_CLASSES.get(c)?.base) line.push(c);
    return line;
  }

  private addDynamic(into: Set<KeptKind>): void {
    if (this.dynamic === undefined) {
      // (JSON's, and a builtin function a member read gives.)
      const all = new Set<KeptKind>(["null", "number", "string", "boolean", "array", "record", "function"]);
      this.dynamic = all;
      for (const fn of this.module.functions) {
        eachNode(fn.body, (n) => {
          const value = n["value"] as { type: IrType } | undefined;
          if ((n["kind"] === "dynFrom" || n["kind"] === "jsMarshal") && value !== undefined && !isUnitType(value.type)) this.add(value.type, all);
          if (n["kind"] === "jsView") {
            this.add(value!.type, all);
            if (n["opaque"] === true) all.add("opaque");
          }
          if (n["kind"] === "libCall" && isDynamic(n["type"] as IrType) && !/^(?:dyn|json)\./.test(String(n["fn"]))) all.add("other");
        });
      }
    }
    for (const k of this.dynamic) into.add(k);
  }
}

const isDynamic = (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval";

/** Every kind a void result the program keeps can have. `formsTaken` says
 * that some lost their form after they were noted. */
export function keptKinds(L: Lowerer, kinds: KindsOf, formsTaken: boolean): Set<KeptKind> {
  const all = new Set<KeptKind>(formless.get(L));
  for (const t of kept.get(L)?.values() ?? []) kinds.add(t, all);
  if (formsTaken) all.add("opaque").add("opaqueFunction");
  return all;
}
