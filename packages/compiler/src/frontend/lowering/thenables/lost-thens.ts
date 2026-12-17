/* Copies that lost a `then` (SEMANTICS.md S083).
 *
 * An object in a slot of another record or class type is a copy here
 * (S125), with the slot's own fields: `const p: { n: number } = thenable`
 * holds no `then`, where JavaScript's `p` is the thenable, and a promise
 * resolved with it calls the `then`. So the copy carries a hidden mark, and
 * whenThen (stored-then.ts), which every settle point asks, takes a marked
 * object for one with a `then`.
 *
 * Each copy is made in one of two places: a width helper, whose one
 * parameter is the original, or a literal with a dropped field. A helper's
 * copy is marked when the original has a `then` to call, or is marked
 * itself; nested fields and array elements are copied by helpers of their
 * own. Whatever could show the missing key (a spread, a rest pattern,
 * printing, dynamic code) S125 refuses, but for a rest that takes every
 * declared field (GH #312). JavaScript's really new objects (`{ n: p.n }`)
 * are literals with nothing dropped.
 *
 * The types such copies can have are found before the settle points are
 * rewritten (`findLostThens`); the marks are set after S125 has judged the
 * copies (`markLostThens`), on the types some settle point asks. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrFunction, type IrStmt, type IrType, VOID } from "../../../ir/nodes.js";
import { isCopyHelper } from "../width-copy-tables.js";
import { eachNode, type Node } from "./settle-points.js";
import { hiddenThens, losingTypes, markKey, storesThen, whenHeld, whenThen } from "./stored-then.js";

type Copy = { fn: IrFunction; from: IrType; to: IrType };
type Lit = IrExpr & { kind: "recordLit" };

function copiesOf(functions: readonly IrFunction[]): Copy[] {
  return functions.filter((fn) => isCopyHelper(fn.name) && markKey(null, fn.returnType) !== null)
    .map((fn) => ({ fn, from: fn.params[0]!.type, to: fn.returnType }));
}

/** Whether a value of `t` keeps the `then` it was copied with. */
function keepsThen(L: Lowerer, t: IrType): boolean {
  if (storesThen(L, t)) return true;
  if (t.kind === "object") return L.classes.get(t.className)?.fields.has("then") === true;
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  return shape?.indexValue !== undefined || shape?.fields.some((f) => f.name === "then") === true;
}

const loses = (L: Lowerer, c: Copy): boolean => !keepsThen(L, c.to) && (storesThen(L, c.from) || hiddenThens(L, c.from).length > 0);

const droppedThen = (n: Node): IrExpr | undefined =>
  n["kind"] === "recordLit" ? (n as unknown as Lit).fields.find((f) => f.drop && f.name === "then")?.value : undefined;

const mayHoldFunction = (L: Lowerer, then: IrExpr): boolean => whenHeld(L, then, () => [{ kind: "break", loc: then.loc }]).length > 0;

/** Records the types a copy that lost a `then` can have. */
export function findLostThens(L: Lowerer, functions: readonly IrFunction[]): void {
  const found = losingTypes(L);
  const copies = copiesOf(functions);
  for (const c of copies) if (loses(L, c)) found.add(markKey(L, c.to)!);
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      const then = droppedThen(n);
      if (then !== undefined && mayHoldFunction(L, then)) found.add(markKey(L, (n as unknown as Lit).type)!);
    });
  }
  if (found.size === 0) return;
  for (let before = -1; before !== found.size;) {
    before = found.size;
    for (const c of copies) if (found.has(markKey(L, c.from) ?? "")) found.add(markKey(L, c.to)!);
  }
}

/** Sets the marks some settle point asks for. */
export function markLostThens(L: Lowerer, functions: readonly IrFunction[]): void {
  const found = losingTypes(L);
  if (found.size === 0) return;
  const asked = new Set<string>();
  for (const fn of functions) {
    eachNode(fn.body, (n) => { if (n["kind"] === "lostThen") asked.add(markKey(L, (n["value"] as IrExpr).type)!); });
  }
  const copies = copiesOf(functions);
  for (let before = -1; before !== asked.size;) {
    before = asked.size;
    for (const c of copies) if (asked.has(markKey(L, c.to)!) && found.has(markKey(L, c.from) ?? "")) asked.add(markKey(L, c.from)!);
  }
  for (const c of copies) {
    const to = markKey(L, c.to)!;
    if (!asked.has(to) || !found.has(to) || !(loses(L, c) || found.has(markKey(L, c.from) ?? ""))) continue;
    const original: IrExpr = { kind: "varRef", localId: c.fn.params[0]!.localId, type: c.from, loc: c.fn.loc };
    const returns: (IrStmt & { kind: "return"; value: IrExpr })[] = [];
    eachNode(c.fn.body, (n) => { if (n["kind"] === "return" && n["value"] !== null) returns.push(n as never); });
    for (const r of returns) r.value = marked(c.fn, r.value, (set) => whenThen(L, original, set, loses(L, c)));
  }
  for (const fn of functions) {
    const lits: { at: Node; key: string; lit: Lit }[] = [];
    eachNode(fn.body, (n) => {
      for (const key of Object.keys(n)) {
        const child = n[key];
        const list = Array.isArray(child) ? child as unknown as Node : n;
        for (const k of Array.isArray(child) ? Object.keys(child) : [key]) {
          const lit = list[k] as Node | null | undefined;
          if (typeof lit !== "object" || lit === null || droppedThen(lit) === undefined) continue;
          if (asked.has(markKey(L, (lit as unknown as Lit).type)!)) lits.push({ at: list, key: k, lit: lit as unknown as Lit });
        }
      }
    });
    for (const { at, key, lit } of lits) {
      const field = lit.fields.find((f) => f.drop && f.name === "then")!;
      const then = { id: `%then.${fn.locals.length}`, name: "%then", type: field.value.type, mutable: false };
      fn.locals.push(then);
      const held: IrExpr = { kind: "varRef", localId: then.id, type: then.type, loc: lit.loc };
      field.value = { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: then.id, init: field.value, loc: lit.loc }], result: held, type: then.type, loc: lit.loc };
      at[key] = marked(fn, lit, (set) => whenHeld(L, held, set));
    }
  }
}

/** `made`, its mark set where `when` runs the statements it is given. */
function marked(fn: IrFunction, made: IrExpr, when: (set: () => IrStmt[]) => IrStmt[]): IrExpr {
  const { type, loc } = made;
  const local = { id: `%copy.${fn.locals.length}`, name: "%copy", type, mutable: false };
  fn.locals.push(local);
  const copy: IrExpr = { kind: "varRef", localId: local.id, type, loc };
  return {
    kind: "seqExpr",
    stmts: [
      { kind: "varDecl", localId: local.id, init: made, loc },
      ...when(() => [{ kind: "exprStmt", expr: { kind: "lostThen", value: copy, set: true, type: VOID, loc }, loc }]),
    ],
    result: copy,
    type,
    loc,
  };
}

/** Whether `v`'s copy lost its `then`. */
export const lostThen = (value: IrExpr): IrExpr => ({ kind: "lostThen", value, type: BOOL, loc: value.loc });
