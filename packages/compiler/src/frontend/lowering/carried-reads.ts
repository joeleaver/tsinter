/* One read in the source is one run of the getter (GH #1366,
 * carried-accessors.ts).
 *
 * For a plain field a second read is free, so the lowering writes one read
 * of the source as often as it suits: a test and then the value, a guard
 * and then the receiver, one read on each of two paths. A getter must run
 * once, at the first of them that is reached, and which that is may only be
 * known at run time. So every such set of reads shares a slot:
 *
 *   before the set:  has = false
 *   each read:       has ? kept : (kept = <the read>, has = true, kept)
 *
 * No form the lowering writes is recognised here: any reads of one function
 * that stand at one place of the source, of the same member of the same
 * receiver, are one read of the program. Two reads in the source stand at
 * two places, and each keeps its own call.
 *
 * `has` is cleared at the last place that runs before all of the set's
 * reads each time the source's expression is evaluated: in front of the
 * innermost statement holding them all, or at the head of a loop's test or
 * update, which run once per round.
 *
 * The backend repeats a read of its own: a list or string receiver marked
 * `undefRecv` is read once for the test and again for the operation
 * (backend/wasm/assembler/undef/receiver-throws.ts). So one that runs a
 * getter is bound to a local, and the local carries the mark.
 *
 * What a pass over the finished code cannot give back is a read the lowering
 * left out: `{ ...p, ...q }` reads a member of `p` only where `q` has none
 * (mergesSpreads; such a program carries nothing). */
import { BOOL, typeKey, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { boolLit } from "./inspect/shared.js";
import { ref } from "./record-order/ir.js";

type Node = Record<string, unknown>;
/** The node at `owner[key]`; `owner` may be a list. */
interface Place { owner: Node; key: string }

const isNode = (n: unknown): n is Node => n !== null && typeof n === "object";
const at = (p: Place): Node => p.owner[p.key] as Node;

/** What is the same in every copy of one read: where it stands in the
 * source, what it reads, and from what. */
function identity(n: Node): string {
  const loc = n["loc"] as SrcLoc;
  const plain = (e: unknown): string => JSON.stringify(e, (k, v: unknown) => (k === "loc" ? undefined : v)) ?? "";
  return [loc.file, loc.start, loc.end, n["kind"], n["shapeId"] ?? n["unionId"], n["field"], typeKey(n["type"] as IrType), plain(n["obj"] ?? n["value"]), plain(n["key"])].join("|");
}

/** The reads `isRead` accepts in `body`, by identity, each as the places
 * from the body down to it. `asks` names nodes that ask whether the member
 * is there: the read under one runs no getter. */
function readsOf(fn: IrFunction, isRead: (n: Node) => boolean, asks: (n: Node) => boolean): Place[][][] {
  const sets = new Map<string, Place[][]>();
  const path: Place[] = [];
  const visit = (owner: Node, asked: boolean): void => {
    for (const key of Object.keys(owner)) {
      const child = owner[key];
      if (key === "type" || key === "loc" || !isNode(child)) continue;
      path.push({ owner, key });
      if (!asked && isRead(child) && !asks(child)) {
        const id = identity(child);
        sets.set(id, [...(sets.get(id) ?? []), [...path]]);
      }
      // Only the read right under the question is part of it.
      visit(child, child["kind"] !== "recordGet" && (asked || asks(child)));
      path.pop();
    }
  };
  visit(fn as unknown as Node, false);
  return [...sets.values()].filter((s) => s.length > 1);
}

/** Where the slot of the reads at `paths` is cleared (the module's note). */
function clearing(paths: readonly Place[][]): Place {
  const first = paths[0]!;
  let common = 0;
  while (paths.every((p) => p[common] !== undefined && p[common]!.owner === first[common]!.owner && p[common]!.key === first[common]!.key)) common++;
  // The place where the paths part belongs to the innermost list or node
  // holding all of them; in a list of statements, the first one reached.
  const parting = paths.map((p) => p[common]).filter((p) => p !== undefined);
  const list = parting[0]?.owner;
  if (Array.isArray(list) && isStatement(at(parting[0]!))) {
    return { owner: list, key: String(Math.min(...parting.map((p) => Number(p.key)))) };
  }
  for (let i = common - 1; i >= 0; i--) {
    const p = first[i]!;
    const loop = ["while", "doWhile", "for"].includes(p.owner["kind"] as string);
    if ((loop && (p.key === "cond" || p.key === "update")) || (Array.isArray(p.owner) && isStatement(at(p)))) return p;
  }
  throw new Error("lowerer bug: a read outside every statement");
}

/** The local a marked receiver is bound to, in front of its operation. */
function bindReceivers(fn: IrFunction, isRead: (n: Node) => boolean): void {
  const seen = new Set<unknown>();
  const reads = (n: unknown): boolean => isNode(n) && (isRead(n) || Object.entries(n).some(([k, v]) => k !== "type" && k !== "loc" && reads(v)));
  const visit = (owner: Node): void => {
    if (seen.has(owner)) return;
    seen.add(owner);
    for (const [key, op] of Object.entries(owner)) {
      if (key === "type" || key === "loc" || !isNode(op)) continue;
      visit(op);
      const slot: Place = op["kind"] === "call" ? { owner: op["args"] as Node, key: "0" } : { owner: op, key: op["kind"] === "arrayGet" ? "arr" : "receiver" };
      const marked = slot.owner[slot.key];
      if (!isNode(marked) || typeof marked["undefRecv"] !== "string" || !reads(marked)) continue;
      const { undefRecv, ...bare } = marked;
      const { type, loc } = marked as unknown as IrExpr;
      const id = `%carrecv${fn.locals.length}`;
      fn.locals.push({ id, name: id, type, mutable: true });
      const held = { ...op };
      const bound = { ...ref(id, type, loc), undefRecv };
      if (op["kind"] === "call") held["args"] = [bound, ...(op["args"] as unknown[]).slice(1)];
      else held[slot.key] = bound;
      owner[key] = { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: id, init: bare, loc }], result: held, type: op["type"], loc: op["loc"] };
    }
  };
  visit(fn as unknown as Node);
}

/** Does a record literal in `fn` spread two values, one of them with a
 * carried member? */
export function mergesSpreads(fn: IrFunction, carried: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  /** The places in the source of the spreads read under `n`; "carried"
   * beside them where one reads a carried member. */
  const spreads = (n: unknown, into: Set<string>): Set<string> => {
    if (!isNode(n)) return into;
    if (n["spreadCopy"] === true) {
      const { file, start } = n["loc"] as SrcLoc;
      into.add(`${file}:${start}`);
      if (carried.get(n["shapeId"] as string)?.has(n["field"] as string) === true) into.add("carried");
    }
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "loc") spreads(v, into);
    return into;
  };
  const seen = new Set<unknown>();
  const visit = (n: unknown): boolean => {
    if (!isNode(n) || seen.has(n)) return false;
    seen.add(n);
    if (n["kind"] === "recordLit") {
      const found = spreads(n["fields"], new Set());
      if (found.has("carried") && found.size > 2) return true;
    }
    return Object.entries(n).some(([k, v]) => k !== "type" && k !== "loc" && visit(v));
  };
  return visit(fn.body);
}

const isStatement = (n: Node): boolean => typeof n["kind"] === "string" && n["type"] === undefined;

/** Gives every set of reads in `fn` that is one read of the source its
 * slot. */
export function readOnce(fn: IrFunction, isRead: (n: Node) => boolean, asks: (n: Node) => boolean): void {
  bindReceivers(fn, isRead);
  const clears: { place: Place; stmts: IrStmt[] }[] = [];
  readsOf(fn, isRead, asks).forEach((paths, n) => {
    const { type, loc } = at(paths[0]!.at(-1)!) as unknown as IrExpr;
    const has = `%carhas${n}`;
    const kept = `%carkept${n}`;
    fn.locals.push({ id: has, name: has, type: BOOL, mutable: true }, { id: kept, name: kept, type, mutable: true });
    clears.push({ place: clearing(paths), stmts: [
      { kind: "varDecl", localId: has, init: boolLit(false, loc), loc },
      { kind: "varDecl", localId: kept, init: null, loc },
    ] });
    const value = ref(kept, type, loc);
    const done = new Set<unknown>();
    for (const { owner, key } of paths.map((p) => p.at(-1)!)) {
      if (done.has(owner[key])) continue;
      const shared: IrExpr = {
        kind: "ternary", cond: ref(has, BOOL, loc), then: value, type, loc,
        else_: { kind: "seqExpr", result: value, type, loc, stmts: [
          { kind: "assign", localId: kept, value: owner[key] as unknown as IrExpr, loc },
          { kind: "assign", localId: has, value: boolLit(true, loc), loc },
        ] },
      };
      owner[key] = shared;
      done.add(shared);
    }
  });
  // The lists last, from their ends, so that no place above moves.
  for (const { place, stmts } of clears.filter((c) => !Array.isArray(c.place.owner))) {
    const { owner, key } = place;
    const held = owner[key];
    const { loc } = held as { loc: SrcLoc };
    owner[key] = key === "cond"
      ? { kind: "seqExpr", stmts, result: held as IrExpr, type: BOOL, loc }
      : { kind: "block", body: [...stmts, held as IrStmt], loc };
  }
  for (const { place, stmts } of clears.filter((c) => Array.isArray(c.place.owner)).sort((x, y) => Number(y.place.key) - Number(x.place.key))) {
    (place.owner as unknown as IrStmt[]).splice(Number(place.key), 0, ...stmts);
  }
}
