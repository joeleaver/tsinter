/* Where the `resolve` of a `new Promise<void>` goes (SEMANTICS.md S172, G4).
 *
 * Its type is `() => void`, that of any function without parameters. Called
 * with a value (by dynamic code, by an event) it loses one that Node keeps,
 * so the check would have to suspect every such function. Here the `resolve`
 * itself is followed instead. It is in the program's hands only as the
 * executor's first parameter, and from there it may only
 *
 *   be called                      `resolve()`, also in a closure
 *   be a field of a record literal `{ at, resolve }`; every read of that
 *                                  field in the module is then called, or put
 *                                  into a constant that is only called
 *
 * and no value that holds such a record may go where its fields are read in
 * any other way: into dynamic code, into a library function, by a computed
 * key, or thrown. If all of that holds, every call of the `resolve` is one of
 * the program's own typed calls, which source-losses.ts looks at. Anything
 * else, and whatever this file does not know, answers no. */
import { type IrExpr, type IrFunction, type IrModule, type IrType, typeKey } from "../../../ir/nodes.js";

/** The type of a `Promise<void>`'s `resolve`. */
export const RESOLVE = typeKey({ kind: "func", params: [], ret: { kind: "void" } });

type Node = Record<string, unknown> & { kind: string };
type NewPromise = IrExpr & { kind: "newPromise" };

/** A field of a record type that holds a `resolve`. */
interface Slot { shapeId: string; field: string }

/** The nodes that hand a value on whole, or ask of it something that is no
 * field's value: what comes out has a type that says what it holds. Every
 * other kind may read a record's fields itself, so none may get one that
 * holds a `resolve`; a new kind is among those until it is put here. */
const WHOLE: ReadonlySet<string> = new Set([
  "varDecl", "assign", "assignExpr", "exprStmt", "seqExpr", "block", "if", "while", "doWhile", "forOf", "return",
  "arrayLit", "arrayGet", "arraySet", "arrIntrinsic", "arrHasUndef", "mapNew", "mapIntrinsic", "setNew", "setIntrinsic",
  "recordLit", "recordGet", "recordSet", "recordOrder", "recordOrderSet", "recordOvfKeys", "fieldGet", "fieldSet",
  "new", "newValue", "upcast", "downcast", "instanceOf", "instanceOfValue",
  "call", "callValue", "virtualCall", "newPromise", "awaitExpr", "awaitUnionExpr", "yieldExpr",
  "tupleOpen", "tupleLength", "tupleCheck", "typedLevel", "typedDefined",
  "unionWrap", "unionNarrow", "unionIsTag", "isUndef", "toBool", "ternary", "logical", "nullish", "orDefault", "optChain",
] satisfies (IrExpr["kind"] | IrModule["functions"][number]["body"][number]["kind"])[]);

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && "kind" in v;

/** The nodes directly under `n`, each with the property it is under. */
function under(n: Node): [child: Node, key: string][] {
  const out: [Node, string][] = [];
  const add = (v: unknown, key: string): void => {
    if (isNode(v)) out.push([v, key]);
    else if (Array.isArray(v)) for (const x of v) add(x, key);
    else if (typeof v === "object" && v !== null) for (const k of Object.keys(v)) add((v as Record<string, unknown>)[k], k);
  };
  for (const key of Object.keys(n)) if (key !== "type" && key !== "loc") add(n[key], key);
  return out;
}

/** `n` is a check that a function is there before it is called, which throws
 * or answers its one argument (exprs/undef-guards.ts undefIterGuard). */
const isGuard = (n: Node | null): boolean => n?.kind === "call" && (n["callee"] as string).startsWith("%undef.iter.");

/** What `n` is without such checks around it. */
function unguarded(n: Node): Node {
  return isGuard(n) ? unguarded((n["args"] as Node[])[0]!) : n;
}

/** Every node of `fn`, and every edge to one (a node can be shared). */
function eachEdge(fn: IrFunction, visit: (child: Node, parent: Node | null, key: string) => void): void {
  const seen = new Set<Node>();
  const go = (n: Node, parent: Node | null, key: string): void => {
    visit(n, parent, key);
    if (seen.has(n)) return;
    seen.add(n);
    for (const [child, k] of under(n)) go(child, n, k);
  };
  for (const s of fn.body) go(s as unknown as Node, null, "body");
}

/** Whether every `resolve` of `promises`, all of `Promise<void>`, is only
 * ever called by the program's typed code. */
export function followedResolves(mod: IrModule, promises: readonly NewPromise[]): boolean {
  const functions = new Map(mod.functions.map((f) => [f.name, f]));
  const slots: Slot[] = [];
  const followed = new Set<string>();

  /** Whether the local `id` of `fn` is only called, there and in the
   * closures that capture it, or (with `store`) put into a record literal. */
  const onlyCalled = (fn: IrFunction, id: string, store: boolean): boolean => {
    const name = `${fn.name} ${id}`;
    if (followed.has(name)) return true;
    followed.add(name);
    let ok = true;
    eachEdge(fn, (node, parent, key) => {
      if (isGuard(parent)) return;
      const n = unguarded(node);
      if (n.kind === "closure") {
        (n["captures"] as string[]).forEach((c, i) => {
          if (c !== id) return;
          const target = functions.get(n["fnName"] as string);
          const inner = target?.captures?.[i];
          ok &&= store && target !== undefined && inner !== undefined && onlyCalled(target, inner.localId, store);
        });
      } else if (n.kind === "varRef" && n["localId"] === id) {
        if (parent?.kind === "callValue" && key === "callee") return;
        const slot = store && parent?.kind === "recordLit" ? slotOf(parent, node) : null;
        if (slot === null) ok = false;
        else slots.push(slot);
      } else if (n.kind !== "varDecl" && Object.values(n).some((v) => v === id || (Array.isArray(v) && v.includes(id)))) ok = false;
    });
    return ok;
  };

  for (const { executor } of promises) {
    // (An executor that is no closure here is an adapter's result, or a value.)
    const fn = executor.kind === "closure" ? functions.get(executor.fnName) : undefined;
    if (fn === undefined || executor.type.kind !== "func" || executor.type.rest === true) return false;
    const resolve = fn.params[0];
    if (resolve === undefined) continue;
    if (typeKey(resolve.type) !== RESOLVE || !onlyCalled(fn, resolve.localId, true)) return false;
  }
  if (slots.length === 0) return true;

  const shapes = new Set(slots.map((s) => s.shapeId));
  const holds = holderOf(mod, shapes);
  // An error, of any class, can come back as a caught value, which is dynamic.
  if (holds({ kind: "object", className: "%Error" })) return false;

  const isSlot = (shapeId: unknown, field: unknown): boolean => slots.some((s) => s.shapeId === shapeId && s.field === field);
  return mod.functions.every((fn) => {
    const constant = new Set(fn.locals.filter((l) => !l.mutable).map((l) => l.id));
    let ok = true;
    eachEdge(fn, (n, parent, key) => {
      if (!ok || parent === null) return;
      const read = isGuard(parent) ? null : unguarded(n);
      if (read?.kind === "recordGet" && isSlot(read["shapeId"], read["field"]) && !(parent.kind === "callValue" && key === "callee")) {
        const id = parent["localId"] as string;
        ok = parent.kind === "varDecl" && constant.has(id) && onlyCalled(fn, id, false);
      } else if ("type" in n && (!WHOLE.has(parent.kind) || key === "park")) ok = !holds(n["type"] as IrType);
    });
    return ok;
  });
}

/** The slot of the record literal `lit` that `value` fills, or null. */
function slotOf(lit: Node, value: Node): Slot | null {
  const { fields, type } = lit as unknown as IrExpr & { kind: "recordLit" };
  const at = fields.filter((f) => (f.value as unknown) === value);
  if (type.kind !== "record" || at.length !== 1 || at[0]!.overflow === true || at[0]!.drop === true) return null;
  return { shapeId: type.shapeId, field: at[0]!.name };
}

/** Whether a value of a type may hold a record of one of `shapes`, or a
 * function of that type take or give one. An instance may be one of a
 * subclass. */
function holderOf(mod: IrModule, shapes: ReadonlySet<string>): (t: IrType) => boolean {
  const records = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u]));
  const classes = new Map((mod.classes ?? []).map((c) => [c.name, c]));
  const below = new Map<string, string[]>();
  for (const c of classes.values()) if (c.base !== undefined) below.set(c.base, [...(below.get(c.base) ?? []), c.name]);
  const answers = new Map<string, boolean>();

  const parts = (t: IrType): (IrType | undefined)[] => {
    switch (t.kind) {
      case "record":
        return [...(records.get(t.shapeId)?.fields ?? []).map((f) => f.type), records.get(t.shapeId)?.indexValue];
      case "union":
        return [...(unions.get(t.unionId)?.arms ?? [])];
      case "object":
      case "classval":
        return [...(classes.get(t.className)?.fields ?? []).map((f) => f.type), ...(below.get(t.className) ?? []).map((className): IrType => ({ kind: "object", className }))];
      case "array":
      case "set":
        return [t.elem];
      case "map":
        return [t.key, t.value];
      case "promise":
        return [t.inner];
      case "generator":
        return [t.yieldT, t.retT, t.nextT];
      case "func":
        return [...t.params, t.ret];
      default:
        return [];
    }
  };
  return (type) => {
    const known = answers.get(typeKey(type));
    if (known !== undefined) return known;
    const seen = new Set<string>();
    const search = (t: IrType): boolean => {
      if (t.kind === "record" && shapes.has(t.shapeId)) return true;
      const key = typeKey(t);
      if (seen.has(key)) return false;
      seen.add(key);
      return parts(t).some((p) => p !== undefined && search(p));
    };
    const answer = search(type);
    answers.set(typeKey(type), answer);
    return answer;
  };
}
