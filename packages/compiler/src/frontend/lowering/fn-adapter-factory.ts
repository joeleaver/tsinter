/* The factory every function-value adapter shares (lowererb/fn-adapters.ts,
 * rest-pack-adapter.ts): `(f) => the adapter closure over f`.
 *
 * A function-typed slot can hold undefined (SEMANTICS.md S119): the unused
 * accessor slots of a dual member (dual-shape.ts), a function read past an
 * array's end. There is nothing to adapt then, and a closure over it would
 * read as a function that is there, so the adapted slot holds undefined
 * too (GH #895). */
import { type IrExpr, type IrFunction, type IrType, type SrcLoc, BOOL } from "../../ir/nodes.js";

type FuncT = IrType & { kind: "func" };

/** The lifted function `name`: wraps a `fromT` value in the adapter `impl`,
 * which captures it as `f.0`; an undefined one stays the undefined of `toT`. */
export function adapterFactory(name: string, impl: string, fromT: FuncT, toT: FuncT, loc: SrcLoc): IrFunction {
  const f: IrExpr = { kind: "varRef", localId: "f.0", type: fromT, loc };
  return {
    name,
    params: [{ localId: "f.0", name: "f", type: fromT }],
    returnType: toT,
    locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
    body: [
      {
        kind: "if",
        cond: { kind: "isUndef", operand: f, type: BOOL, loc },
        then: [{ kind: "return", value: { kind: "slotUndef", type: toT, loc }, loc }],
        else_: null,
        loc,
      },
      { kind: "return", value: { kind: "closure", fnName: impl, captures: ["f.0"], type: toT, loc }, loc },
    ],
    loc,
  };
}
