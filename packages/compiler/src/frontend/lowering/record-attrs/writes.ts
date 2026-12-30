/* The attribute pass: over the finished function list, before S156's
 * integrity pass (integrity-writes.ts), every keyed write and delete on
 * an index-signature record that carries an attribute table (table.ts)
 * honors the table, its operands first hoisted in evaluation order:
 *
 *   if (%ra.w(o, k)) { o[k] = v }     a key the table holds read-only
 *                                     refuses: Node's "Cannot assign to
 *                                     read only property 'k' of object
 *                                     '#<Object>'" in strict code, a
 *                                     skipped write in sloppy code;
 *   if (%ra.d(o, k)) { delete o[k] }  a key the table holds
 *                                     non-configurable refuses the same
 *                                     way ("Cannot delete property 'k' of
 *                                     #<Object>"); a deleted key leaves
 *                                     the table too, so a key added again
 *                                     has an assignment's attributes.
 *
 * The record's integrity level is the integrity pass's to check after
 * this one (a sealed or frozen record's refusals are its messages).
 * The define's own store (define.ts) is exempt: it is the define.
 *
 * A record with attributes cannot cross into dynamic code: a dynamic copy
 * or a view would show its keys as plain assigned ones. Such a crossing
 * refuses by name at build time (SEMANTICS.md S160). */
import { BOOL, STRING, typeKey, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import type { Lowerer } from "../lowerer.js";
import { deleteMessage, readOnlyMessage, str } from "../integrity-messages.js";
import { hasOwn, tableOf, throwType } from "../array-extras/table.js";
import { pureReemittable } from "../exprs/operands.js";
import { mayBeMissing } from "../exprs/present.js";
import { strictAt } from "../integrity-writes.js";
import { viewSites } from "../integrity-views.js";
import { internHelper } from "../stdlib-members/shared.js";
import { attrLive, attrShapeOf, cmp, entryFlag, not, num, ref } from "./table.js";

const exempt = new WeakSet<object>();

/** Marks the define's own store (define.ts): the pass leaves it alone. */
export function exemptWrite<S extends IrStmt>(s: S): S {
  exempt.add(s);
  return s;
}

/** `%ra.w(o, k)` / `%ra.d(o, k)`: may the write (delete) of `k` go ahead? */
function guardHelper(L: Lowerer, t: IrType & { kind: "record" }, op: "w" | "d", strict: boolean, loc: SrcLoc): string {
  return internHelper(
    L,
    `ra.${op}:${t.shapeId}:${strict ? "strict" : "sloppy"}`,
    `ra.${op}`,
    [{ id: "o.0", type: t }, { id: "k.0", type: STRING }],
    [{ id: "t.0", type: { kind: "jsval" } }],
    BOOL,
    loc,
    () => {
      const o = ref("o.0", t, loc);
      const k = ref("k.0", STRING, loc);
      const tb = ref("t.0", { kind: "jsval" }, loc);
      const yes: IrStmt = { kind: "return", value: { kind: "boolLit", value: true, type: BOOL, loc }, loc };
      const no: IrStmt[] = [
        ...(strict ? [throwType(op === "w" ? readOnlyMessage(k, str("#<Object>", loc), loc) : deleteMessage(k, str("#<Object>", loc), loc), loc)] : []),
        { kind: "return", value: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
      ];
      const body: IrStmt[] = [
        // A missing record has no table: the write itself throws.
        ...(mayBeMissing(L, o) ? [{ kind: "if", cond: { kind: "isUndef", operand: o, type: BOOL, loc }, then: [yes], else_: null, loc } as IrStmt] : []),
        { kind: "assign", localId: "t.0", value: tableOf(o, loc), loc },
        { kind: "if", cond: not(hasOwn(tb, k, loc), loc), then: [yes], else_: null, loc },
      ];
      if (op === "w") {
        body.push({ kind: "if", cond: not(entryFlag(tb, k, "writable", loc), loc), then: no, else_: null, loc });
        return [...body, yes];
      }
      // A sealed or frozen record's delete is the integrity pass's to refuse;
      // the entry stays with the key.
      body.push(
        { kind: "if", cond: cmp(">=", { kind: "typedLevel", value: o, type: { kind: "f64" }, loc } as IrExpr, num(2, loc), loc), then: [yes], else_: null, loc },
        { kind: "if", cond: not(entryFlag(tb, k, "configurable", loc), loc), then: no, else_: null, loc },
        { kind: "exprStmt", expr: { kind: "libCall", fn: "om.delete", args: [tb, k], type: BOOL, loc } as IrExpr, loc },
        yes,
      );
      return body;
    },
  );
}

/** Does a value of `t` reach a record with attributes (itself, a record or class field,
 * an element, an arm)? */
export function reachesAttrs(L: Lowerer, t: IrType, seen = new Set<string>()): boolean {
  const key = typeKey(t);
  if (seen.has(key)) return false;
  seen.add(key);
  const go = (u: IrType): boolean => reachesAttrs(L, u, seen);
  switch (t.kind) {
    case "record": {
      if (attrLive(L, t)) return true;
      const shape = L.shapes.get(t.shapeId);
      return shape !== undefined && (shape.fields.some((f) => go(f.type)) || (shape.indexValue !== undefined && go(shape.indexValue)));
    }
    case "array":
      return go(t.elem);
    case "union":
      return (L.unions.get(t.unionId)?.arms ?? []).some(go);
    case "map":
      return go(t.key) || go(t.value);
    case "set":
      return go(t.elem);
    case "object":
      return (L.classes.get(t.className)?.def.fields ?? []).some((f) => go(f.type));
    default:
      return false;
  }
}

/** Applies the pass to `functions`; the helpers it lifts land in
 * `L.liftedFns` (the caller appends them). */
export function recordAttrsPass(L: Lowerer, functions: IrFunction[]): void {
  // Also where no type has attributes yet: the search then finds nothing to
  // do, but its questions tell whether a pass that knew one would have
  // (array-extras/live-types.ts).
  if (!L.sharedDynamic) return;
  const reported = new Set<string>();
  const refuse = (loc: SrcLoc, what: string): void => {
    const at = `${loc.file}:${loc.start}`;
    if (reported.has(at)) return;
    reported.add(at);
    L.pushDiag(unsupportedDiag("SC1090", loc, `${what} (SEMANTICS.md S160)`));
  };
  for (const site of viewSites(L, functions)) {
    if (reachesAttrs(L, site.t)) refuse(site.loc, `a record that Object.defineProperty gave attributes, crossing into dynamic code as a view of '${L.fmt(site.t)}'`);
  }
  const strictCache = new Map<string, boolean>();
  const done = new WeakSet<object>();
  for (const fn of functions) {
    if (fn.name.startsWith("%ra.")) continue;
    const alwaysStrict = fn.name.startsWith("%obj.assign.");
    let n = 0;
    const hide = (e: IrExpr, out: IrStmt[]): IrExpr => {
      const id = `%ra${n++}`;
      fn.locals.push({ id, name: id, type: e.type, mutable: true });
      out.push({ kind: "varDecl", localId: id, init: e, loc: e.loc });
      return { kind: "varRef", localId: id, type: e.type, loc: e.loc };
    };
    /** `es` bound in order: one whose read is free stays a read only when
     * nothing bound after it runs code. */
    const hideAll = (es: IrExpr[], out: IrStmt[]): IrExpr[] => {
      let pureAfter = true;
      const keep = es.map(() => false);
      for (let i = es.length - 1; i >= 0; i--) {
        keep[i] = pureAfter && pureReemittable(es[i]!);
        pureAfter = pureAfter && pureReemittable(es[i]!);
      }
      return es.map((e, i) => (keep[i] ? e : hide(e, out)));
    };
    /** The first keyed write a GH #132 block's tail holds. */
    const tailWrite = (body: IrStmt[]): (IrStmt & Record<string, unknown>) | null => {
      for (const x of body) {
        const r = x as IrStmt & Record<string, unknown>;
        if (r.kind === "recordKeySet" || r.kind === "recordKeyDelete") return r;
        if (r.kind === "block" && r.writePrefix === undefined) {
          const inner = tailWrite(r.body);
          if (inner !== null) return inner;
        }
      }
      return null;
    };
    const guard = (s: IrStmt & Record<string, unknown>): IrStmt[] | null => {
      if (s.kind === "block" && s.writePrefix !== undefined) {
        // A write with its order note: the note goes with the write.
        const w = tailWrite(s.body.slice(s.writePrefix));
        if (w === null || exempt.has(w) || done.has(w) || !attrLive(L, (w["obj"] as IrExpr).type)) return null;
        const o = w["obj"] as IrExpr;
        const k = w["key"] as IrExpr;
        if (!pureReemittable(o) || !pureReemittable(k)) {
          refuse(w.loc, "a keyed write with its order note whose operands are not plain reads, on a record that Object.defineProperty gave attributes");
          return null;
        }
        done.add(w);
        const callee = guardHelper(L, o.type as IrType & { kind: "record" }, w.kind === "recordKeySet" ? "w" : "d", alwaysStrict || strictAt(L, w.loc, strictCache), w.loc);
        const body = [...s.body.slice(0, s.writePrefix), { kind: "if", cond: { kind: "call", callee, args: [o, k], type: BOOL, loc: s.loc }, then: s.body.slice(s.writePrefix), else_: null, loc: s.loc } as IrStmt];
        const { writePrefix: _p, ...rest } = s;
        void _p;
        return [{ ...rest, body } as IrStmt];
      }
      if (s.kind !== "recordKeySet" && s.kind !== "recordKeyDelete") return null;
      const obj = s["obj"] as IrExpr;
      if (exempt.has(s) || done.has(s) || attrShapeOf(L, obj.type) === null || !attrLive(L, obj.type)) return null;
      const out: IrStmt[] = [];
      const isSet = s.kind === "recordKeySet";
      const [o, k, v] = hideAll(isSet ? [obj, s["key"] as IrExpr, s["value"] as IrExpr] : [obj, s["key"] as IrExpr], out);
      const write = { ...s, obj: o, key: k, ...(isSet ? { value: v } : {}) } as IrStmt;
      done.add(write);
      const strict = alwaysStrict || strictAt(L, s.loc, strictCache);
      const callee = guardHelper(L, obj.type as IrType & { kind: "record" }, isSet ? "w" : "d", strict, s.loc);
      out.push({ kind: "if", cond: { kind: "call", callee, args: [o!, k!], type: BOOL, loc: s.loc }, then: [write], else_: null, loc: s.loc });
      return out;
    };
    const visit = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const el = node[i] as unknown;
          if (el !== null && typeof el === "object" && !Array.isArray(el) && "kind" in el) {
            const rep = guard(el as IrStmt & Record<string, unknown>);
            if (rep !== null) {
              node.splice(i, 1, ...rep);
              i += rep.length - 1;
              continue;
            }
          }
          visit(el);
        }
        return;
      }
      const r = node as Record<string, unknown>;
      if (r["kind"] === "dynFrom" && reachesAttrs(L, (r["value"] as IrExpr).type)) {
        refuse(r["loc"] as SrcLoc, `a record that Object.defineProperty gave attributes, copied into dynamic code as '${L.fmt((r["value"] as IrExpr).type)}'`);
      }
      for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") visit(r[key]);
    };
    visit(fn.body);
  }
}
