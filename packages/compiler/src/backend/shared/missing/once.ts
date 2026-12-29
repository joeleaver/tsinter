/* One test for a value that doesn't change (GH #1199): after a missing-value
 * test of a local nothing assigns again, the later reads of it are known to
 * hold a value, and no loop tests one that was there when it began.
 *
 * A loop whose condition reads it first (`i < b.length`) gets the test in
 * front. Any other loop is there twice: as it was, with its tests, for a
 * value that is missing when the loop begins (so that the error comes where
 * Node throws it, or never), and without them for one that is there. */
import type { IrExpr, IrFunction, IrLocal, IrStmt } from "../../../ir/nodes.js";
import { HOIST_SLOTS, STMT_HOIST_SLOTS, type HoistSlot } from "../../wasm/smb/hoist-slots.js";
import type { ModuleProof } from "./across.js";

type Node = Record<string, unknown> & { kind: string };
/** The locals known to hold a value. */
type Facts = ReadonlySet<string>;

const LOOPS: ReadonlySet<string> = new Set(["for", "while", "doWhile", "forOf"]);
/** What a loop that is there twice can't hold: a function is taken apart at
 * these. */
const SUSPENDS: ReadonlySet<string> = new Set(["awaitExpr", "awaitUnionExpr", "yieldExpr", "asyncDelegate", "genResume"]);
/** The kinds that run their first operand always and the others perhaps. */
const FIRST_ONLY: Readonly<Record<string, string>> = { ternary: "cond", logical: "left", nullish: "left", orDefault: "left", if: "cond", switch: "disc" };

const each = (n: unknown, f: (node: Node) => void): void => {
  if (n === null || typeof n !== "object") return;
  if (Array.isArray(n)) return n.forEach((x) => each(x, f));
  if (typeof (n as Node).kind === "string") f(n as Node);
  for (const key of Object.keys(n)) if (key !== "type" && key !== "loc") each((n as Node)[key], f);
};

/** The local a missing-value test reads: `present` around it, or a typed
 * array's element access that lists it (`checked`). */
function tested(n: Node): string | null {
  const operand = (n.kind === "present" ? n["value"] : n["checked"] === undefined ? undefined : n.kind === "bytesSet" ? n["arr"] : n.kind === "bytesIntrinsic" ? n["receiver"] : undefined) as Node | undefined;
  return operand?.kind === "varRef" ? (operand["localId"] as string) : null;
}

/** `fn` with one test for each value that doesn't change. */
export function testOnce(fn: IrFunction, proof: ModuleProof): IrFunction {
  let any = false;
  each(fn.body, (n) => (any ||= tested(n) !== null));
  if (!any) return fn;
  const added: IrLocal[] = [];
  const steady = (id: string): boolean => proof.once(fn, id);

  /** `n` rewritten with `known` holding a value, and what holds one after. */
  const walk = (n: unknown, known: Facts): [unknown, Facts] => {
    if (n === null || typeof n !== "object") return [n, known];
    if (Array.isArray(n)) return inOrder(n, known);
    const node = n as Node;
    if (LOOPS.has(node.kind)) return loop(node, known);
    const first = FIRST_ONLY[node.kind];
    const slots = first !== undefined ? [first] : ((HOIST_SLOTS as Record<string, HoistSlot[]>)[node.kind] ?? (STMT_HOIST_SLOTS as Record<string, HoistSlot[]>)[node.kind] ?? IN_ORDER[node.kind] ?? []);
    let out = node;
    let after = known;
    const seen = new Set<string>(["type", "loc", "kind"]);
    for (const slot of slots) {
      const key = typeof slot === "string" ? slot : "list" in slot ? slot.list : slot.each;
      if (typeof slot === "object" && "each" in slot) continue;
      seen.add(key);
      const [now, then] = walk(node[key], after);
      if (now !== node[key]) out = { ...out, [key]: now };
      after = then;
    }
    // What is left runs in an order, or under a condition, not told here.
    for (const key of Object.keys(node)) {
      if (seen.has(key)) continue;
      const [now] = walk(node[key], after);
      if (now !== node[key]) out = { ...out, [key]: now };
    }
    const id = tested(out);
    if (id !== null && steady(id)) {
      if (after.has(id)) out = untested(out);
      else after = new Set([...after, id]);
    }
    if (node.kind === "varDecl" && after.has(node["localId"] as string)) after = without(after, [node["localId"] as string]);
    // A labelled block may be left before its end.
    return [out, node.kind === "block" && (node["labels"] as unknown[] | undefined)?.length ? known : after];
  };

  const inOrder = (list: readonly unknown[], known: Facts): [unknown[], Facts] => {
    let after = known;
    let out: unknown[] | null = null;
    list.forEach((item, i) => {
      const [now, then] = walk(item, after);
      after = then;
      if (now !== item) (out ??= [...list])[i] = now;
    });
    return [out ?? (list as unknown[]), after];
  };

  const loop = (node: Node, known: Facts): [unknown, Facts] => {
    const declared = new Set<string>();
    let whole = true;
    each(node, (n) => {
      if (n.kind === "varDecl") declared.add(n["localId"] as string);
      if (SUSPENDS.has(n.kind)) whole = false;
    });
    const front: IrStmt[] = [];
    let entry = known;
    if ((node.kind === "while" || node.kind === "for") && plainInit(node["init"] as Node | null | undefined)) {
      for (const test of firstTests(node["cond"] as Node | null)) {
        const id = tested(test)!;
        if (!steady(id) || declared.has(id)) break;
        if (entry.has(id)) continue;
        front.push({ kind: "exprStmt", expr: test as unknown as IrExpr, loc: test["loc"] } as IrStmt);
        entry = new Set([...entry, id]);
      }
    }
    const inside = without(entry, declared);
    const left = whole ? testedIn(node, inside, declared) : new Map<string, Node>();
    const fast = loopParts(node, new Set([...inside, ...left.keys()]));
    if (left.size === 0) return [front.length === 0 ? fast : inBlock([...front, fast as unknown as IrStmt], node), entry];
    const slow = copy(knownOnly(node, inside) as Node, declared);
    const twice = { kind: "if", cond: anyMissing([...left.values()]), then: [slow], else_: [fast], loc: node["loc"] } as unknown as IrStmt;
    return [front.length === 0 ? twice : inBlock([...front, twice], node), entry];
  };

  /** The reads, by local, that a loop's tests make of a value from outside it
   * that doesn't change. */
  const testedIn = (node: Node, known: Facts, declared: ReadonlySet<string>): Map<string, Node> => {
    const left = new Map<string, Node>();
    each(node, (n) => {
      const id = tested(n);
      if (id === null || known.has(id) || declared.has(id) || !steady(id)) return;
      left.set(id, (n.kind === "present" ? n["value"] : n.kind === "bytesSet" ? n["arr"] : n["receiver"]) as Node);
    });
    return left;
  };

  /** The loop with its parts rewritten, each on its own: none is sure to run. */
  const loopParts = (node: Node, known: Facts): Node => {
    let out = node;
    for (const key of ["init", "cond", "iterable", "body", "update"]) {
      if (node[key] === undefined || node[key] === null) continue;
      const [now] = walk(node[key], known);
      if (now !== node[key]) out = { ...out, [key]: now };
    }
    return out;
  };

  /** `n` without its tests of what is known, otherwise as it is. */
  const knownOnly = (n: unknown, known: Facts): unknown => {
    if (n === null || typeof n !== "object") return n;
    if (Array.isArray(n)) return n.map((x) => knownOnly(x, known));
    let out = n as Node;
    for (const key of Object.keys(out)) if (key !== "type" && key !== "loc") {
      const now = knownOnly(out[key], known);
      if (now !== out[key]) out = { ...out, [key]: now };
    }
    const id = typeof out.kind === "string" ? tested(out) : null;
    return id !== null && known.has(id) ? untested(out) : out;
  };

  /** The loop once more, its own locals under names of their own. */
  const copy = (node: Node, declared: ReadonlySet<string>): Node => {
    const names = new Map<string, string>();
    for (const l of fn.locals.concat(added)) {
      if (!declared.has(l.id)) continue;
      const id = `${l.id}%m${added.length}`;
      names.set(l.id, id);
      added.push({ ...l, id });
    }
    const go = (n: unknown, key: string): unknown => {
      if (typeof n === "string") return NAMES_LOCAL.has(key) ? (names.get(n) ?? n) : n;
      if (n === null || typeof n !== "object" || key === "type" || key === "loc") return n;
      if (Array.isArray(n)) return n.map((x) => go(x, key));
      return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, go(v, k)]));
    };
    return go(node, "") as Node;
  };

  const [body] = inOrder(fn.body, new Set());
  if (body === fn.body) return fn;
  return { ...fn, body: body as IrStmt[], ...(added.length > 0 ? { locals: [...fn.locals, ...added] } : {}) };
}

const NAMES_LOCAL: ReadonlySet<string> = new Set(["localId", "captures", "catchLocalId"]);
/** Statements, and a sequence, in the order they run. */
const IN_ORDER: Readonly<Record<string, HoistSlot[]>> = {
  varDecl: ["init"], assign: ["value"], exprStmt: ["expr"], return: ["value"], throw: ["value"], block: ["body"],
  seqExpr: ["stmts", "result"], present: ["value"], isUndef: ["operand"],
};

const without = (facts: Facts, ids: Iterable<string>): Facts => {
  const out = new Set(facts);
  for (const id of ids) out.delete(id);
  return out.size === facts.size ? facts : out;
};

/** A test of a value known to be there: the value, or the access without it. */
function untested(n: Node): Node {
  if (n.kind === "present") return { ...(n["value"] as Node), known: true };
  const { checked: _, ...rest } = n;
  const slot = n.kind === "bytesSet" ? "arr" : "receiver";
  return { ...rest, kind: n.kind, [slot]: { ...(n[slot] as Node), known: true } };
}

/** Nothing a loop's start does can be told from a test before it. */
const plainInit = (init: Node | null | undefined): boolean =>
  init === null || init === undefined || ((init.kind === "varDecl" || init.kind === "assign") && (init["init"] ?? init["value"]) !== null && plain((init["init"] ?? init["value"]) as Node));

const plain = (e: Node | undefined): boolean => {
  if (e === undefined) return false;
  if (e.kind === "numLit" || e.kind === "boolLit" || e.kind === "varRef") return true;
  if (e.kind === "bin") return plain(e["left"] as Node) && plain(e["right"] as Node);
  return e.kind === "bytesIntrinsic" && (e["method"] === "length" || e["method"] === "byteLength") && plain(e["receiver"] as Node);
};

/** The tests a condition surely makes, in order, with nothing before them
 * that could be seen or throw. */
function firstTests(cond: Node | null): Node[] {
  const out: Node[] = [];
  /** Does the walk go on after `e`? */
  const go = (e: Node): boolean => {
    if (plain(e)) return true;
    if (e.kind === "present" && tested(e) !== null) return out.push(e) > 0;
    if (e.kind === "bin") return go(e["left"] as Node) && go(e["right"] as Node);
    if (e.kind === "logical") return go(e["left"] as Node) && false;
    return e.kind === "bytesIntrinsic" && (e["method"] === "length" || e["method"] === "byteLength") && go(e["receiver"] as Node);
  };
  if (cond !== null) go(cond);
  return out;
}

const inBlock = (body: IrStmt[], of: Node): IrStmt => ({ kind: "block", body, loc: of["loc"] }) as IrStmt;

function anyMissing(values: readonly Node[]): IrExpr {
  const [first, ...more] = values.map((v): IrExpr => ({ kind: "isUndef", operand: v, type: { kind: "bool" }, loc: v["loc"] }) as unknown as IrExpr);
  return more.reduce((left, right): IrExpr => ({ kind: "logical", op: "||", left, right, type: { kind: "bool" }, loc: left.loc }), first!);
}
