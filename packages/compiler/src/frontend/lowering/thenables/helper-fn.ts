/* Synthesized functions: the small IR functions the thenable lowerings call,
 * written once per module and shape. `defineHelper` interns one by key;
 * `HelperFn` is its body's builder, and that of the closures it makes. */
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrLocal, IrStmt, IrType, SrcLoc } from "../../../ir/nodes.js";

type FuncT = IrType & { kind: "func" };
export type VarRef = IrExpr & { kind: "varRef" };

export class HelperFn {
  readonly locals: IrLocal[] = [];
  constructor(
    private readonly L: Lowerer,
    private readonly name: string,
    private readonly count: { closures: number; locals: number },
    readonly loc: SrcLoc,
  ) {}

  local(name: string, type: IrType): IrLocal {
    const local: IrLocal = { id: `${name}.${this.count.locals++}`, name, type, mutable: false };
    this.locals.push(local);
    return local;
  }

  ref(local: IrLocal): VarRef {
    return { kind: "varRef", localId: local.id, type: local.type, loc: this.loc };
  }

  /** A closure over `captured` locals of this function (which the body
   * reads under the same ids). One that only adapts `original`, a captured
   * function, is the compiler's adapter of it (IrFunction.adapterOf): that
   * function wherever functions are compared. `losesValue`: IrFunction's. */
  closure(captured: readonly VarRef[], type: FuncT, body: (fn: HelperFn, ...params: VarRef[]) => IrStmt[], original?: VarRef, losesValue = false): IrExpr {
    const fnName = `${this.name}.${this.count.closures++}`;
    const inner = new HelperFn(this.L, this.name, this.count, this.loc);
    const ids = captured.map((c) => c.localId);
    const captures = ids.map((id) => {
      const own = this.locals.find((l) => l.id === id);
      if (own === undefined) throw new Error(`${fnName} captures ${id}, which is no local of its maker`);
      own.boxed = true;
      inner.locals.push({ ...own });
      return { localId: id, name: own.name, type: own.type };
    });
    const params = type.params.map((t, i) => inner.local(`a${i}`, t));
    const stmts = body(inner, ...params.map((p) => inner.ref(p)));
    this.L.liftedFns.push({
      name: fnName,
      params: params.map((p) => ({ localId: p.id, name: p.name, type: p.type })),
      returnType: type.ret,
      captures,
      locals: inner.locals,
      body: stmts,
      loc: this.loc,
      synthesized: true,
      ...(losesValue ? { losesValue } : {}),
      ...(original === undefined ? {} : { adapterOf: original.localId }),
    });
    return { kind: "closure", fnName, captures: ids, type, loc: this.loc };
  }
}

/** The name of the helper `key` names, defining it at its first use. An
 * `async` one returns a promise of `ret`. */
export function defineHelper(
  L: Lowerer,
  key: string,
  loc: SrcLoc,
  sig: { params: IrType[]; ret: IrType; async?: true },
  body: (fn: HelperFn, ...params: VarRef[]) => IrStmt[],
): string {
  const known = L.arrHofHelpers.get(key);
  if (known !== undefined) return known;
  const name = `%${key.slice(0, key.indexOf(":"))}.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, name);
  const fn = new HelperFn(L, name, { closures: 0, locals: 0 }, loc);
  const params = sig.params.map((t, i) => fn.local(`p${i}`, t));
  const stmts = body(fn, ...params.map((p) => fn.ref(p)));
  L.liftedFns.push({
    name,
    params: params.map((p) => ({ localId: p.id, name: p.name, type: p.type })),
    returnType: sig.ret,
    locals: fn.locals,
    body: stmts,
    loc,
    synthesized: true,
    ...(sig.async ? { async: true as const } : {}),
  });
  return name;
}
