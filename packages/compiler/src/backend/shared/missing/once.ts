/* One test for a value that doesn't change (GH #1199): after a missing-value
 * test of a place that lasts (places.ts), the later reads of it are known to
 * hold a value, and no loop tests one that was there when it began. Nor does
 * a loop test any other place nothing in it can change: that is read once,
 * into a local.
 *
 * The values are typed arrays and their like, tuples whose length is read and
 * records accessed by a key.
 *
 * A loop whose condition reads it first (`i < b.length`) gets the test in
 * front, where nothing Node does before it could be seen or throw. Any other
 * loop is there twice: without the tests for a value that is there when the
 * loop begins, and as it was, with them, for one that is missing (so that the
 * error comes where Node throws it, or never). The first comes first: V8,
 * where it has no call counts to go by, inlines calls in the order they stand
 * until its budget is spent, and the second is full of calls that throw. */
import type { IrExpr, IrFunction, IrLocal, IrStmt } from "../../../ir/nodes.js";
import { HOIST_SLOTS, STMT_HOIST_SLOTS, type HoistSlot } from "../../wasm/smb/hoist-slots.js";
import type { ModuleProof } from "./across.js";
import { each, mayBeUnset, placeOf, readKnown, stillLoop, testedSlot, testedValue, type Node, type Place } from "./places.js";

/** The places known to hold a value, by key. */
type Facts = ReadonlySet<string>;

const LOOPS: ReadonlySet<string> = new Set(["for", "while", "doWhile", "forOf"]);
/** What a loop that is there twice can't hold: a function is taken apart at
 * these. */
const SUSPENDS: ReadonlySet<string> = new Set(["awaitExpr", "awaitUnionExpr", "yieldExpr", "asyncDelegate", "genResume"]);
/** The kinds that run their first operand always and the others perhaps. */
const FIRST_ONLY: Readonly<Record<string, string>> = { ternary: "cond", logical: "left", nullish: "left", orDefault: "left", if: "cond", switch: "disc" };

/** A loop whose two copies would have more nodes together, the loops in it that
 * are there twice counted so, is there once: next to what so much code does a
 * test costs nothing, and its code would. */
const MOST_NODES = 3000;
/** The key of a place that doesn't last, which holds through one loop. */
const HERE = "~";

/** `fn` with one test for each value that doesn't change. */
export function testOnce(fn: IrFunction, proof: ModuleProof): IrFunction {
  let any = false;
  each(fn.body, (n) => (any ||= testedValue(n) !== null));
  if (!any) return fn;
  const added: IrLocal[] = [];
  /** The loops that would be too big twice. */
  const tooBig = new Set<Node>();
  /** The locals that hold a place's value through the loop being walked. */
  let held: ReadonlyMap<string, string> = new Map();
  const place = (n: Node): Place | null => {
    const value = testedValue(n);
    return value === null ? null : placeOf(value, fn, proof);
  };
  const isKnown = (at: Place, known: Facts): boolean => known.has(at.lasts ? at.key : HERE + at.key);
  /** The access without its test: of the local that holds the value, if any. */
  const withoutTest = (n: Node, at: Place): Node => {
    const id = held.get(at.key);
    return untested(n, id === undefined ? at.value : { kind: "varRef", localId: id, type: at.value["type"], loc: at.value["loc"] });
  };
  /** Reads the place into a local of its own. */
  const hold = (at: Place, value: Node): IrStmt => {
    const id = `held%m${added.length}`;
    added.push({ id, name: id, type: at.value["type"], mutable: false } as IrLocal);
    held = new Map([...held, [at.key, id]]);
    return { kind: "varDecl", localId: id, init: value, loc: at.value["loc"] } as unknown as IrStmt;
  };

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
    const at = place(out);
    if (at !== null) {
      if (isKnown(at, after)) out = withoutTest(out, at);
      else if (at.lasts) after = new Set([...after, at.key]);
    }
    out = withoutEmpty(node, out);
    if (node.kind === "varDecl") after = without(after, [node["localId"] as string]);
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
    let whole = !tooBig.has(node) && 2 * sizeOf(node) <= MOST_NODES;
    each(node, (n) => {
      if (n.kind === "varDecl") declared.add(n["localId"] as string);
      if (SUSPENDS.has(n.kind)) whole = false;
    });
    const written = stillLoop(node);
    /** Does the place hold a value all through the loop if it does before? */
    const holds = (at: Place): boolean => at.roots.every((id) => !declared.has(id) && (at.lasts || written?.has(id) === false));
    /** Can nothing in the loop change what the place reads? (A local is as
     * good as one that holds it.) */
    const same = (at: Place): boolean => at.value.kind !== "varRef" && at.roots.every((id) => written?.has(id) === false);
    const heldBefore = held;
    const addedBefore = added.length;
    const front: IrStmt[] = [];
    let entry = known;
    if ((node.kind === "while" || node.kind === "for") && plainInit(node["init"] as Node | null | undefined, fn)) {
      for (const test of firstTests(node["cond"] as Node | null, fn)) {
        const at = place(test);
        if (at === null || !holds(at)) break;
        if (isKnown(at, entry)) continue;
        front.push(same(at) ? hold(at, test) : ({ kind: "exprStmt", expr: test as unknown as IrExpr, loc: test["loc"] } as IrStmt));
        entry = new Set([...entry, at.lasts ? at.key : HERE + at.key]);
      }
    }
    // A start that sets a variable from outside the loop (`i = 0`, `var i = 0`)
    // is seen where the test throws: it stays before it.
    const init = node["init"] as Node | null | undefined;
    const startsFirst = front.length > 0 && init?.kind === "assign";
    if (startsFirst) front.unshift(init as unknown as IrStmt);
    const rest = startsFirst ? { ...node, init: null } : node;
    const inside = without(entry, declared);
    const left = whole ? testedIn(rest, inside, holds) : new Map<string, Place>();
    // What holds through this loop alone is not known after it, unless a loop
    // around it knew it.
    entry = new Set([...entry].filter((key) => !key.startsWith(HERE) || known.has(key)));
    const slow = left.size === 0 ? null : copy(knownOnly(rest, inside) as Node, declared);
    const holding = [...left.values()].filter(same).map((at) => hold(at, { ...readKnown(at.value), known: true }));
    const fast = loopParts(rest, new Set([...inside, ...left.keys()]));
    held = heldBefore;
    if (slow !== null && sizeOf(slow) + sizeOf(fast) > MOST_NODES) {
      tooBig.add(node);
      added.length = addedBefore;
      return loop(node, known);
    }
    if (slow === null) return [front.length === 0 ? fast : inBlock([...front, fast as unknown as IrStmt], node), entry];
    const twice = { kind: "if", cond: allThere([...left.values()]), then: [...holding, fast], else_: [slow], loc: node["loc"] } as unknown as IrStmt;
    return [front.length === 0 ? twice : inBlock([...front, twice], node), entry];
  };

  /** The places a loop tests that `holds` accepts and nothing tested yet. */
  const testedIn = (node: Node, known: Facts, holds: (at: Place) => boolean): Map<string, Place> => {
    const left = new Map<string, Place>();
    each(node, (n) => {
      const at = place(n);
      if (at !== null && !isKnown(at, known) && holds(at)) left.set(at.lasts ? at.key : HERE + at.key, at);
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
    const at = typeof out.kind === "string" ? place(out) : null;
    return at !== null && isKnown(at, known) ? withoutTest(out, at) : withoutEmpty(n as Node, out);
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

function sizeOf(node: Node): number {
  let nodes = 0;
  each(node, () => nodes++);
  return nodes;
}

const NAMES_LOCAL: ReadonlySet<string> = new Set(["localId", "captures", "catchLocalId"]);
/** Statements, and a sequence, in the order they run. */
const IN_ORDER: Readonly<Record<string, HoistSlot[]>> = {
  varDecl: ["init"], assign: ["value"], exprStmt: ["expr"], return: ["value"], throw: ["value"], block: ["body"],
  seqExpr: ["stmts", "result"], present: ["value"], isUndef: ["operand"],
};

/** `facts` but for the places read from one of the locals. */
const without = (facts: Facts, ids: Iterable<string>): Facts => {
  const from = new Set(ids);
  const out = new Set([...facts].filter((key) => !from.has(key.split("\0", 1)[0]!)));
  return out.size === facts.size ? facts : out;
};

/** A test of `value`, known to be there: the value, or the access without it. */
function untested(n: Node, value: Node): Node {
  if (n.kind === "present") return { ...value, known: true };
  const out: Node = { ...n, [testedSlot(n)]: { ...value, known: true } };
  delete out["checked"];
  return out;
}

/** Do only tests the lowering carried there (`only`) stand ahead of a value:
 * those of a tuple ahead of its length, of a class ahead of its member? */
const testsAhead = (n: Node): boolean =>
  n.kind === "seqExpr" && (n["stmts"] as Node[]).every((s) => s.kind === "exprStmt" && (s["expr"] as Node).kind === "present" && (s["expr"] as Node)["only"] !== undefined);

/** `now`, made of `was`: the number alone where no test ahead of it is left. */
const withoutEmpty = (was: Node, now: Node): Node =>
  now !== was && testsAhead(was) && (now["stmts"] as Node[]).every((s) => (s["expr"] as Node).kind !== "present") ? (now["result"] as Node) : now;

/** Does a loop's start only set one variable, to a plain value? */
const plainInit = (init: Node | null | undefined, fn: IrFunction): boolean =>
  init === null || init === undefined || ((init.kind === "varDecl" || init.kind === "assign") && plain((init["init"] ?? init["value"]) as Node | null | undefined, fn));

/** Can `e` neither throw nor print nor change anything? */
const plain = (e: Node | null | undefined, fn: IrFunction): boolean => {
  if (e === null || e === undefined) return false;
  if (e.kind === "numLit" || e.kind === "boolLit") return true;
  if (e.kind === "varRef") return !mayBeUnset(fn, e["localId"] as string);
  if (e.kind === "bin") return plain(e["left"] as Node, fn) && plain(e["right"] as Node, fn);
  return isLength(e) && plain(e["receiver"] as Node, fn);
};

const isLength = (e: Node): boolean => e.kind === "bytesIntrinsic" && (e["method"] === "length" || e["method"] === "byteLength");

/** The tests a condition surely makes, in order, with nothing before them
 * that could be seen or throw. */
function firstTests(cond: Node | null, fn: IrFunction): Node[] {
  const out: Node[] = [];
  /** Does the walk go on after `e`? */
  const go = (e: Node): boolean => {
    if (plain(e, fn)) return true;
    if (e.kind === "present" && testedValue(e) !== null) return out.push(e) > 0;
    if (e.kind === "bin") return go(e["left"] as Node) && go(e["right"] as Node);
    if (e.kind === "logical") return go(e["left"] as Node) && false;
    // A tuple's length: the test, then the number.
    if (testsAhead(e)) return (e["stmts"] as Node[]).every((s) => go(s["expr"] as Node)) && go(e["result"] as Node);
    return isLength(e) && go(e["receiver"] as Node);
  };
  if (cond !== null) go(cond);
  return out;
}

const inBlock = (body: IrStmt[], of: Node): IrStmt => ({ kind: "block", body, loc: of["loc"] }) as IrStmt;

/** Does each place hold a value, and everything it is read through? */
function allThere(places: readonly Place[]): IrExpr {
  const values = new Map<string, Node>();
  for (const at of places) {
    at.through.forEach((v, i) => {
      if (v["localId"] !== "this.0") values.set(`${at.key}\0${i}`, v);
    });
    values.set(at.key, at.value);
  }
  const bool = { kind: "bool" };
  const [first, ...more] = [...values.values()].map((v): IrExpr => ({ kind: "isUndef", operand: readKnown(v), type: bool, loc: v["loc"] }) as unknown as IrExpr);
  const missing = more.reduce((left, right): IrExpr => ({ kind: "logical", op: "||", left, right, type: { kind: "bool" }, loc: left.loc }), first!);
  return { kind: "unary", op: "!", operand: missing, type: { kind: "bool" }, loc: missing.loc };
}
