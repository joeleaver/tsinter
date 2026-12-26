/* How a value travels through a lowered module, for the parts of the void
 * check that follow one function: a promise's `resolve` (resolvers.ts) and
 * the reaction a thenable's `then` gets (reactions.ts).
 *
 * A followed value can be anywhere its type can be. So nothing here asks
 * where it went: a node may take a value that can hold it only if this file
 * says that what comes out still shows it in its type, or that the node reads
 * parts by their own types. What no list has answers no. */
import { type IrExpr, type IrFunction, type IrModule, type IrType, typeKey } from "../../../ir/nodes.js";

export type Node = Record<string, unknown> & { kind: string };
type Kind = IrExpr["kind"] | IrModule["functions"][number]["body"][number]["kind"];

/** Kinds that keep the value, or hand it on whole. A statement's place (a
 * local, a result, a field) has the type of what goes in: the validator
 * compares them (ir/validate/). Of an expression that is asked here each
 * time: the result must hold the value too, or can hold no function at all.
 * So a tuple opened as an array, whose type names no tuple, is not whole. */
const WHOLE: ReadonlySet<string> = new Set<Kind>([
  "varDecl", "assign", "exprStmt", "block", "if", "while", "doWhile", "forOf", "return",
  "arraySet", "recordSet", "fieldSet", "recordOrderSet",
  "assignExpr", "seqExpr", "arrayLit", "arrayGet", "arrIntrinsic", "arrHasUndef", "mapNew", "mapIntrinsic", "setNew", "setIntrinsic",
  "recordLit", "recordOrder", "recordOvfKeys", "upcast", "instanceOf", "instanceOfValue", "newPromise", "awaitExpr", "awaitUnionExpr",
  "tupleOpen", "tupleLength", "tupleCheck", "typedLevel", "typedDefined",
  "unionWrap", "unionIsTag", "isUndef", "toBool", "ternary", "logical", "nullish", "orDefault",
]);

/** Kinds whose result is something else than what they take, by its own type.
 * A call's arguments go into parameters of their types, in a function of the
 * module; a yielded value into the generator's own type; a chain's receiver
 * is read in its body, by nodes of their own. The others read one part: a
 * field, which the caller looks at, or a member the value already is. */
const TYPED: ReadonlySet<string> = new Set<Kind>([
  "call", "callValue", "virtualCall", "new", "newValue", "yieldExpr", "optChain", "recordGet", "fieldGet", "unionNarrow", "downcast",
]);

/** Kinds that are a value the module already has, not one they make. */
const NAMES: ReadonlySet<string> = new Set<Kind>(["varRef", "closure", "selfRef", "chainRecv", "slotUndef", "unitLit"]);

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

/** `n` is a check that a function or a list is there before it is used,
 * which throws or answers its one argument (exprs/undef-guards.ts
 * undefIterGuard). */
export const isGuard = (n: Node | null): boolean => n?.kind === "call" && (n["callee"] as string).startsWith("%undef.iter.");

/** What `n` is without such checks around it. */
export function unguarded(n: Node): Node {
  return isGuard(n) ? unguarded((n["args"] as Node[])[0]!) : n;
}

/** Every node of `fn`, and every edge to one (a node can be shared). */
export function eachEdge(fn: IrFunction, visit: (child: Node, parent: Node | null, key: string) => void): void {
  const seen = new Set<Node>();
  const go = (n: Node, parent: Node | null, key: string): void => {
    visit(n, parent, key);
    if (seen.has(n)) return;
    seen.add(n);
    for (const [child, k] of under(n)) go(child, n, k);
  };
  for (const s of fn.body) go(s as unknown as Node, null, "body");
}

/** Whether a value of a type may be, or hold, one of a type `at` answers yes
 * for, or a function of that type take or give one (`out`: give one). An
 * instance may be one of a subclass. */
export function holderOf(mod: IrModule, at: (t: IrType) => boolean, out = false): (t: IrType) => boolean {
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
        return out ? [t.ret] : [...t.params, t.ret];
      default:
        return [];
    }
  };
  return (type) => {
    const known = answers.get(typeKey(type));
    if (known !== undefined) return known;
    const seen = new Set<string>();
    const search = (t: IrType): boolean => {
      if (at(t)) return true;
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

/** Whether a function, or a dynamic value, may be in a value of a type. */
const carrierOf = (mod: IrModule): ((t: IrType) => boolean) =>
  holderOf(mod, (t) => !["f64", "string", "bool", "void", "undefinedT", "nullT", "array", "set", "map", "record", "union", "promise"].includes(t.kind));

/** Answers whether `parent` may have `child`, a value that `holds` says may
 * hold a followed one, under `key`: see WHOLE and TYPED. */
export function handsOn(mod: IrModule, holds: (t: IrType) => boolean): (parent: Node, key: string) => boolean {
  const carries = carrierOf(mod);
  return (parent, key) => {
    if (key === "park") return false;
    if (TYPED.has(parent.kind)) return true;
    if (!WHOLE.has(parent.kind)) return false;
    const type = parent["type"] as IrType | undefined;
    return type === undefined || holds(type) || !carries(type);
  };
}

/** Whether `n`, a value of a type that may hold a followed one, is made by a
 * node that is known: a function out of dynamic code is not. */
export const isKnownSource = (n: Node): boolean => WHOLE.has(n.kind) || TYPED.has(n.kind) || NAMES.has(n.kind);
