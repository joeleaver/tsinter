/* A timer, `queueMicrotask` and `process.nextTick` call their callback with nothing. The runtime
 * does it, and a `Promise<void>`'s `resolve` ends the program when the
 * runtime calls it (SEMANTICS.md S172, void-loss.ts). So such a callback is
 * wrapped in an adapter that makes the call itself, and says that nothing is
 * left out. That is every callback that is no function literal: one that
 * asks can be under an adapter or in an `any`, where nothing shows it here. */
import { type IrExpr, type IrFunction, type IrLocal, type IrModule, type IrType, VOID } from "../../../ir/nodes.js";
import { eachNode } from "../thenables/settle-points.js";

const JOB: IrType = { kind: "func", params: [], ret: VOID };
const NAME = "%void.passesNothing";

export function timersPassNothing(mod: IrModule): void {
  let loc: IrFunction["loc"] | undefined;
  for (const fn of mod.functions) {
    eachNode(fn.body, (n) => {
      const e = n as unknown as IrExpr;
      if (e.kind !== "libCall" || !(e.fn.startsWith("timers.") || e.fn === "process.nextTick")) return;
      e.args.forEach((f, i) => {
        if (f.type.kind !== "func" || f.type.params.length > 0 || f.type.ret.kind !== "void" || f.kind === "closure") return;
        e.args[i] = { kind: "call", callee: NAME, args: [f], type: JOB, loc: f.loc };
        loc ??= f.loc;
      });
    });
  }
  if (loc !== undefined) mod.functions.push(...adapter(loc));
}

/** `(f) => () => { f(); }`. */
function adapter(loc: IrFunction["loc"]): IrFunction[] {
  const local: IrLocal = { id: "f.0", name: "f", type: JOB, mutable: false, boxed: true };
  const f: IrExpr = { kind: "varRef", localId: local.id, type: JOB, loc };
  const impl = `${NAME}.impl`;
  return [
    {
      name: impl,
      params: [],
      returnType: VOID,
      captures: [{ localId: local.id, name: local.name, type: JOB }],
      locals: [local],
      body: [{ kind: "exprStmt", expr: { kind: "callValue", callee: f, args: [], complete: true, keepThis: true, type: VOID, loc }, loc }],
      loc,
      synthesized: true,
      adapterOf: local.id,
    },
    {
      name: NAME,
      params: [{ localId: local.id, name: local.name, type: JOB }],
      returnType: JOB,
      locals: [local],
      body: [
        { kind: "return", value: { kind: "closure", fnName: impl, captures: [local.id], type: JOB, loc }, loc },
      ],
      loc,
      synthesized: true,
    },
  ];
}
