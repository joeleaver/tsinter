/* Which values surely are not missing: the one judge of the pass that puts
 * the checks in (add-presence.ts) and of the validator (check.ts). */
import type { IrExpr, IrFunction } from "../../../ir/nodes.js";

type Node = Record<string, unknown> & { kind?: string };

/** Is `e` surely not missing, given which locals are not? */
export function isPresent(e: IrExpr, locals: ReadonlySet<string>): boolean {
  switch (e.kind) {
    case "present":
    case "new":
    case "recordLit":
    case "arrayLit":
    case "closure":
    case "mapNew":
    case "setNew":
    case "regexLit":
    case "strLit":
      return true;
    case "libCall":
      // Every bigint operation answers a value, or throws.
      return (e.fn.startsWith("big.") && e.type.kind === "bigint") || e.fn === "sym.new" || e.fn === "sym.newAnon" || e.fn === "sym.for";
    case "varRef":
      return e.known === true || e.localId === "this.0" || locals.has(e.localId);
    case "call":
      return /^%undef\.(recv|iter|fence)\./.test(e.callee);
    case "assignExpr":
      return isPresent(e.value, locals);
    case "seqExpr":
      return isPresent(e.result, locals);
    case "ternary":
      return isPresent(e.then, locals) && isPresent(e.else_, locals);
    default:
      return false;
  }
}

/** The locals of `fn` that hold a value at every read: unboxed, read only
 * after their declaration in its own statement list (so no path skips it),
 * and written only values that are present themselves (or that `vouch`
 * accepts in their place). */
export function presentLocals(fn: IrFunction, vouch: typeof isPresent = isPresent): Set<string> {
  const params = new Set(fn.params.map((p) => p.localId));
  const locals = new Set(fn.locals.filter((l) => l.tdz !== true && l.boxed !== true && !params.has(l.id)).map((l) => l.id));
  if (locals.size === 0) return locals;
  const writes = new Map<string, IrExpr[]>();
  const inScope = new Set<string>();

  const write = (id: string, value: unknown): void => {
    if (!locals.has(id)) return;
    if (value === null || value === undefined) locals.delete(id);
    else writes.set(id, [...(writes.get(id) ?? []), value as IrExpr]);
  };
  const read = (id: string): void => {
    if (!inScope.has(id)) locals.delete(id);
  };
  /** Runs `body`; what it declares ends with it. */
  const scoped = (body: () => void): void => {
    const before = [...inScope];
    body();
    inScope.clear();
    for (const id of before) inScope.add(id);
  };
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      // A statement list, or operands (which declare nothing here).
      scoped(() => n.forEach(visit));
      return;
    }
    const r = n as Node;
    switch (r.kind) {
      case "varRef":
        read(r["localId"] as string);
        return;
      case "closure":
        for (const id of r["captures"] as string[]) read(id);
        return;
      case "varDecl":
        visit(r["init"]);
        write(r["localId"] as string, r["init"]);
        inScope.add(r["localId"] as string);
        return;
      case "assign":
      case "assignExpr":
        visit(r["value"]);
        write(r["localId"] as string, r["value"]);
        return;
      case "seqExpr":
        scoped(() => {
          (r["stmts"] as unknown[]).forEach(visit);
          visit(r["result"]);
        });
        return;
      case "for":
        scoped(() => {
          for (const key of ["init", "cond", "body", "update"]) visit(r[key]);
        });
        return;
    }
    for (const key of Object.keys(r)) {
      if (key === "loc" || key === "type") continue;
      const v = r[key];
      // Any other node that names a local may write it.
      if (typeof v === "string") locals.delete(v);
      else visit(v);
    }
  };
  visit(fn.body);

  for (let changed = true; changed; ) {
    changed = false;
    for (const id of locals) {
      if (writes.get(id)?.every((v) => vouch(v, locals)) !== true) {
        locals.delete(id);
        changed = true;
      }
    }
  }
  return locals;
}
