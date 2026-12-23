/* Copies whose original may have a `then` (SEMANTICS.md S083).
 *
 * An object in a slot of another record or class type is a copy here
 * (S125), with the slot's own fields: `const p: { n: number } = thenable`
 * holds no `then`, where JavaScript's `p` is the thenable, and a promise
 * resolved with it calls the `then`. So the copy points at its original in
 * two hidden slots (IR `copyOrigin`), and whenThen (stored-then.ts), which
 * every settle point asks, asks the original, as it is at that moment.
 *
 * Each copy is made in one of three ways: by a width helper, whose one
 * parameter is the original; as a literal with a dropped `then`, which no
 * one else can change, so that its number alone says it held a function; or
 * from a class's statics, read where they are. Nested fields and array
 * elements are copied by helpers of their own. Whatever could show the
 * missing key (a spread, a rest pattern, printing, dynamic code) S125
 * refuses, but for a rest that takes every declared field (GH #312).
 * JavaScript's really new objects (`{ n: p.n }`) are literals with nothing
 * dropped.
 *
 * What a type can be a copy of is found before the settle points ask
 * (`findCopySources`); the copies are linked after S125 has judged them
 * (`linkCopies`), where some settle point asks. */
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, VOID } from "../../../ir/nodes.js";
import { isCopyHelper } from "../width-copy-tables.js";
import { eachNode, type Node } from "./settle-points.js";
import { hiddenThens, markKey, noteSource, sourcesOf, storesThen, whenHeld } from "./stored-then.js";

type Copy = { fn: IrFunction; from: IrType; to: IrType };
type Lit = IrExpr & { kind: "recordLit" };
type DroppedThen = Lit["fields"][number];

function copiesOf(functions: readonly IrFunction[]): Copy[] {
  return functions.filter((fn) => isCopyHelper(fn.name) && markKey(null, fn.returnType) !== null && markKey(null, fn.params[0]!.type) !== null)
    .map((fn) => ({ fn, from: fn.params[0]!.type, to: fn.returnType }));
}

/** Whether a value of `t` has a place for a `then`. */
function showsThen(L: Lowerer, t: IrType): boolean {
  if (storesThen(L, t)) return true;
  if (t.kind === "object") return L.classes.get(t.className)?.fields.has("then") === true;
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  return shape?.indexValue !== undefined || shape?.fields.some((f) => f.name === "then") === true;
}

/** Whether a copy has to ask its original: the original's type may have a
 * `then` the copy's does not carry, or is a copy that has to ask. (A `then`
 * that both types name is copied with the rest, and S125 refuses a write to
 * it that the two would not share.) */
const loses = (L: Lowerer, c: Copy): boolean =>
  (storesThen(L, c.from) && !showsThen(L, c.to)) || hiddenThens(L, c.from).length > 0 || sourcesOf(L, c.from).length > 0;

const droppedThen = (n: Node): DroppedThen | undefined =>
  n["kind"] === "recordLit" ? (n as unknown as Lit).fields.find((f) => f.drop && f.name === "then") : undefined;

const liveRead = (then: DroppedThen): (IrExpr & { kind: "varRef" }) | undefined => (then.live && then.value.kind === "varRef" ? then.value : undefined);

const mayHoldFunction = (L: Lowerer, then: IrExpr): boolean => whenHeld(L, then, () => [{ kind: "break", loc: then.loc }]).length > 0;

/** Records what the objects of each type can be copies of. */
export function findCopySources(L: Lowerer, functions: readonly IrFunction[]): void {
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      const then = droppedThen(n);
      if (then !== undefined && mayHoldFunction(L, then.value)) noteSource(L, (n as unknown as Lit).type, null, liveRead(then));
    });
  }
  let open = copiesOf(functions);
  for (let found = true; found;) {
    const now = open.filter((c) => loses(L, c));
    for (const c of now) noteSource(L, c.to, c.from);
    open = open.filter((c) => !now.includes(c));
    found = now.length > 0;
  }
}

/** Points the copies some settle point asks at their originals. */
export function linkCopies(L: Lowerer, functions: readonly IrFunction[]): void {
  const asked = new Set<string>();
  const key = (t: IrType, n: number): string => `${markKey(L, t)!}:${n}`;
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      const e = n as unknown as IrExpr;
      if (e.kind === "copyOrigin" && e.op === "is") asked.add(key(e.value.type, e.n));
    });
  }
  if (asked.size === 0) return;
  const numberOf = (t: IrType, from: IrType | null, live?: IrExpr & { kind: "varRef" }): number | null => {
    if (sourcesOf(L, t).length === 0) return null;
    const n = noteSource(L, t, from, live);
    return asked.has(key(t, n)) ? n : null;
  };
  for (const c of copiesOf(functions)) {
    const n = loses(L, c) ? numberOf(c.to, c.from) : null;
    if (n === null) continue;
    const returns: { value: IrExpr }[] = [];
    eachNode(c.fn.body, (r) => { if (r["kind"] === "return" && r["value"] !== null) returns.push(r as never); });
    for (const r of returns) {
      const origin: IrExpr = { kind: "varRef", localId: c.fn.params[0]!.localId, type: c.from, loc: c.fn.loc };
      r.value = linked(c.fn.locals, r.value, (copy) => [setOrigin(copy, n, origin)]);
    }
  }
  for (const fn of functions) {
    const lits: { at: Node; key: string; lit: Lit; then: DroppedThen; n: number }[] = [];
    eachNode(fn.body, (n) => {
      for (const k of Object.keys(n)) {
        const child = n[k];
        const at = Array.isArray(child) ? child as unknown as Node : n;
        for (const slot of Array.isArray(child) ? Object.keys(child) : [k]) {
          const lit = at[slot] as Node | null | undefined;
          const then = typeof lit === "object" && lit !== null ? droppedThen(lit) : undefined;
          if (then === undefined || !mayHoldFunction(L, then.value)) continue;
          const number = numberOf((lit as unknown as Lit).type, null, liveRead(then));
          if (number !== null) lits.push({ at, key: slot, lit: lit as unknown as Lit, then, n: number });
        }
      }
    });
    for (const { at, key: slot, lit, then, n } of lits) {
      if (liveRead(then) !== undefined) {
        at[slot] = linked(fn.locals, lit, (copy) => [setOrigin(copy, n, null)]);
        continue;
      }
      const local = { id: `%then.${fn.locals.length}`, name: "%then", type: then.value.type, mutable: false };
      fn.locals.push(local);
      const held: IrExpr = { kind: "varRef", localId: local.id, type: local.type, loc: lit.loc };
      then.value = { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: local.id, init: then.value, loc: lit.loc }], result: held, type: local.type, loc: lit.loc };
      at[slot] = linked(fn.locals, lit, (copy) => whenHeld(L, held, () => [setOrigin(copy, n, null)]));
    }
  }
}

/** Makes every copy of a width helper compare as its original. (A literal
 * written at the place is a new object in JavaScript too.) */
export function shareIdentity(functions: readonly IrFunction[]): void {
  for (const fn of functions) {
    if (!isCopyHelper(fn.name)) continue;
    const returns: { value: IrExpr }[] = [];
    eachNode(fn.body, (r) => { if (r["kind"] === "return" && r["value"] !== null) returns.push(r as never); });
    for (const r of returns) {
      const origin: IrExpr = { kind: "varRef", localId: fn.params[0]!.localId, type: fn.params[0]!.type, loc: fn.loc };
      r.value = linked(fn.locals, r.value, (value) => [{ kind: "exprStmt", expr: { kind: "copyOrigin", op: "same", value, n: 0, origin, type: VOID, loc: value.loc }, loc: value.loc }]);
    }
  }
}

const setOrigin = (value: IrExpr, n: number, origin: IrExpr | null): IrStmt =>
  ({ kind: "exprStmt", expr: { kind: "copyOrigin", op: "set", value, n, origin, type: VOID, loc: value.loc }, loc: value.loc });

/** `made`, after `link` ran over it. */
function linked(locals: IrFunction["locals"], made: IrExpr, link: (copy: IrExpr) => IrStmt[]): IrExpr {
  const { type, loc } = made;
  const local = { id: `%copy.${locals.length}`, name: "%copy", type, mutable: false };
  locals.push(local);
  const copy: IrExpr = { kind: "varRef", localId: local.id, type, loc };
  return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: local.id, init: made, loc }, ...link(copy)], result: copy, type, loc };
}
