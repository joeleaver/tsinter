/* SEMANTICS.md S156: the writes of a frozen hierarchy's assigned fields,
 * for integrity-presence.ts.
 *
 * A `declare`d field, or a JavaScript class's constructor-assigned
 * property, becomes a property of the instance at its first write,
 * wherever that write is: a constructor statement, a branch of one, a
 * method the constructor calls. This module finds every such write in the
 * program (a `fieldSet` that is not a define, a `fieldIncDec`), and places
 * the store that follows a write which may be the first. */
import { VOID, type IrExpr, type IrFunction, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import type { ClassInfo } from "./classes/class-info.js";
import { pureReemittable } from "./exprs/operands.js";
import type { Lowerer } from "./lowerer.js";

/** A write of a class field that is not a define: a `fieldSet` statement
 * or a `fieldIncDec` expression, in function `fn`. */
export interface Site {
  fn: IrFunction;
  node: IrStmt & { kind: "fieldSet" } | IrExpr & { kind: "fieldIncDec" };
}

/** Expression kinds that run no program code (and so cannot freeze `this`
 * or write a field): literals, local reads, slot reads, closures made but
 * not called, and pure operators over them. */
const INERT = new Set([
  "numLit", "strLit", "boolLit", "unitLit", "slotUndef", "varRef", "regexLit", "closure", "arrayLit", "recordLit",
  "mapNew", "setNew", "unionWrap", "upcast", "present", "bin", "unary", "strConcat", "logical", "ternary", "isUndef", "fieldGet",
]);

/** Does evaluating `e` run no program code? */
export function inert(e: unknown): boolean {
  if (e === null || typeof e !== "object") return true;
  if (Array.isArray(e)) return e.every(inert);
  const r = e as Record<string, unknown>;
  if (typeof r["kind"] === "string" && (!INERT.has(r["kind"]) || (r["kind"] === "arrayLit" && r["spreads"] !== undefined))) return false;
  return Object.entries(r).every(([k, v]) => k === "type" || k === "loc" || inert(v));
}

/** The class that owns field `field` as seen from class `className`: the
 * nearest class up the chain that declares it (not as a redeclaration). */
function ownerOf(L: Lowerer, className: string, field: string): string | null {
  for (let c: ClassInfo | null = L.classes.get(className) ?? null; c !== null; c = c.base) {
    if (c.fieldOrder.some((f) => f.name === field && f.redeclared !== true)) return c.def.name;
    if ((c.paramProps ?? []).some((p) => p.name === field)) return c.def.name;
  }
  return null;
}

/** Every write of a class field in `functions`, by `owner\0field`. */
export function collectSites(L: Lowerer, functions: IrFunction[]): Map<string, Site[]> {
  const out = new Map<string, Site[]>();
  for (const fn of functions) {
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (const x of n) visit(x);
        return;
      }
      const r = n as Record<string, unknown>;
      if ((r["kind"] === "fieldSet" && r["define"] === undefined && r["seedOnly"] !== true) || r["kind"] === "fieldIncDec") {
        const node = r as unknown as Site["node"];
        // The receiver is exactly an instance of `className` (the IR
        // validator holds fieldSet and fieldIncDec to that).
        const owner = ownerOf(L, node.className, node.field);
        if (owner !== null) {
          const key = `${owner}\0${node.field}`;
          const list = out.get(key) ?? [];
          list.push({ fn, node });
          out.set(key, list);
        }
      }
      for (const [k, v] of Object.entries(r)) if (k !== "type" && k !== "loc") visit(v);
    };
    visit(fn.body);
  }
  return out;
}

/** A presence store: the instance's presence word becomes its bits in
 * `keep`, or'd with `set`. `word`: which word, 0 (absent) the level
 * slot's own, n > 0 the hierarchy's n-th spill word. */
export interface Store {
  set: number;
  keep: number;
  word?: number;
}

/** A `typedDefined` statement storing `store` into instance `value`;
 * `guarded`: only while its level is 0 (it follows a write, which on a
 * non-extensible instance may have added nothing). */
export function presenceStore(value: IrExpr, store: Store, guarded: boolean, loc: SrcLoc): IrStmt {
  return { kind: "exprStmt", expr: { kind: "typedDefined", value, set: store.set, keep: store.keep, ...(store.word !== undefined && store.word > 0 ? { word: store.word } : {}), ...(guarded ? { guarded: true as const } : {}), type: VOID, loc }, loc };
}

/** Places a guarded presence store after each write in `marked` (site
 * node to store), hoisting a receiver that cannot be read twice into a local:
 * after a `fieldSet` statement, and around a `fieldIncDec` (its value
 * kept in a local). */
export function storeAfterSites(functions: IrFunction[], marked: ReadonlyMap<object, Store>): void {
  if (marked.size === 0) return;
  for (const fn of functions) {
    let n = 0;
    const temp = (e: IrExpr, out: IrStmt[]): IrExpr => {
      const id = `%tp${n++}`;
      fn.locals.push({ id, name: id, type: e.type, mutable: true });
      out.push({ kind: "varDecl", localId: id, init: e, loc: e.loc });
      return { kind: "varRef", localId: id, type: e.type, loc: e.loc };
    };
    const incDec = (e: IrExpr & { kind: "fieldIncDec" }, store: Store): IrExpr => {
      const stmts: IrStmt[] = [];
      const obj = pureReemittable(e.obj) ? e.obj : temp(e.obj, stmts);
      const result = temp({ ...e, obj }, stmts);
      stmts.push(presenceStore(obj, store, true, e.loc));
      return { kind: "seqExpr", stmts, result, type: e.type, loc: e.loc };
    };
    const visit = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const el = node[i] as Record<string, unknown> | null;
          const store = el !== null && typeof el === "object" ? marked.get(el) : undefined;
          if (store !== undefined && el!["kind"] === "fieldIncDec") {
            node[i] = incDec(el as unknown as IrExpr & { kind: "fieldIncDec" }, store);
          } else if (store !== undefined) {
            const s = el as unknown as IrStmt & { kind: "fieldSet" };
            visitChildren(s as unknown as Record<string, unknown>);
            const pre: IrStmt[] = [];
            const obj = pureReemittable(s.obj) ? s.obj : temp(s.obj, pre);
            const rep = [...pre, { ...s, obj }, presenceStore(obj, store, true, s.loc)];
            node.splice(i, 1, ...rep);
            i += rep.length - 1;
            continue;
          }
          visit(node[i]);
        }
        return;
      }
      visitChildren(node as Record<string, unknown>);
    };
    const visitChildren = (r: Record<string, unknown>): void => {
      for (const k of Object.keys(r)) {
        if (k === "type" || k === "loc") continue;
        const child = r[k] as Record<string, unknown> | null;
        const store = child !== null && typeof child === "object" && !Array.isArray(child) ? marked.get(child) : undefined;
        if (store !== undefined && child!["kind"] === "fieldIncDec") r[k] = incDec(child as unknown as IrExpr & { kind: "fieldIncDec" }, store);
        visit(r[k]);
      }
    };
    visit(fn.body);
  }
}
