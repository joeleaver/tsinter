/* The f64 bindings of a module that only plain writes change, for the
 * analyses that prove something of every value a binding holds (i32.ts,
 * sure-numbers.ts).
 *
 * A CANDIDATE is an f64 local (not a parameter, not boxed by a closure,
 * not TDZ-checked) or an f64 module global, keyed by `keyOf`. Every write
 * to it must be a varDecl/assign/assignExpr/incDec naming it; any other
 * mention of its id anywhere (a capture list, a for-of binding, a
 * state-machine slot…) puts it in `escaped`. */
import type { IrModule } from "../../ir/nodes.js";

export type IrObject = Record<string, unknown> & { kind?: unknown };

export const WRITE_KINDS = new Set(["varDecl", "assign", "assignExpr", "incDec"]);

export interface F64Bindings {
  candidates: Set<string>;
  globalIds: Set<string>;
  escaped: Set<string>;
  keyOf: (fn: string, id: string) => string | null;
}

export interface BindingVisitor {
  /** An object of a function's body, before its children. */
  node?: (o: IrObject, fn: string) => void;
  /** A write of a candidate, after its children. */
  write: (o: IrObject, key: string, fn: string) => void;
}

export function scanF64Bindings(mod: IrModule, visitor: (bindings: F64Bindings) => BindingVisitor): F64Bindings {
  const candidates = new Set<string>();
  const globalIds = new Set<string>();
  for (const g of mod.globals ?? []) {
    if (g.type.kind === "f64") {
      candidates.add(g.id);
      globalIds.add(g.id);
    }
  }
  const fnLocals = new Map<string, Set<string>>();
  for (const fn of mod.functions) {
    const params = new Set(fn.params.map((p) => p.localId));
    const ids = new Set<string>();
    for (const l of fn.locals) {
      if (l.type.kind !== "f64" || l.boxed === true || l.tdz === true || params.has(l.id)) continue;
      ids.add(l.id);
      candidates.add(`${fn.name}\u0000${l.id}`);
    }
    fnLocals.set(fn.name, ids);
  }
  const keyOf = (fn: string, id: string): string | null => {
    if (globalIds.has(id)) return id;
    return fnLocals.get(fn)?.has(id) === true ? `${fn}\u0000${id}` : null;
  };
  const escaped = new Set<string>();
  const bindings: F64Bindings = { candidates, globalIds, escaped, keyOf };
  const visitors = visitor(bindings);

  const scan = (root: unknown, fn: string | null): void => {
    const seen = new Set<object>();
    const visit = (v: unknown): void => {
      if (v === null || typeof v !== "object" || seen.has(v)) return;
      seen.add(v);
      if (Array.isArray(v)) {
        for (const x of v) {
          if (typeof x === "string") mention(x);
          else visit(x);
        }
        return;
      }
      const o = v as IrObject;
      const k = o.kind;
      if (fn !== null) visitors.node?.(o, fn);
      for (const [field, x] of Object.entries(o)) {
        if (typeof x === "string") {
          const isRef = field === "localId" && (k === "varRef" || (typeof k === "string" && WRITE_KINDS.has(k)));
          if (!isRef) mention(x);
          continue;
        }
        visit(x);
      }
      if (fn !== null && typeof k === "string" && WRITE_KINDS.has(k) && typeof o.localId === "string") {
        const key = keyOf(fn, o.localId);
        if (key !== null) visitors.write(o, key, fn);
      }
    };
    const mention = (s: string): void => {
      if (globalIds.has(s)) escaped.add(s);
      else if (fn !== null && fnLocals.get(fn)?.has(s) === true) escaped.add(`${fn}\u0000${s}`);
    };
    visit(root);
  };
  for (const fn of mod.functions) {
    // Its declarations (locals, params) are not mentions.
    const { locals: _l, params: _p, ...body } = fn as unknown as Record<string, unknown>;
    void _l;
    void _p;
    scan(body, fn.name);
  }
  // Everything else in the module (class and record tables…) only
  // mentions; the global declarations themselves don't count.
  const { functions: _f, globals: _g, ...rest } = mod as unknown as Record<string, unknown>;
  void _f;
  void _g;
  scan(rest, null);
  return bindings;
}
