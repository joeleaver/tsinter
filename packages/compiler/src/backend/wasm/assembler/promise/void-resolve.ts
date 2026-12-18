/* Assembler part: the `resolve` of a Promise<void> called with an argument
 * (SEMANTICS.md S083, IR `voidResolve`; frontend/lowering/thenables/
 * dropped-arguments.ts). Its closure (promise/constructor.ts settlerFor)
 * takes none, but holds the promise, which is settled here instead.
 *
 * No other function's environment has that struct type: a promise is its
 * second field, where a lifted function has boxes and an adapter an `eq`
 * reference.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { PROM_KIND, PROM_STATE } from "../../promisesb/fields.js";
import type { Assembler } from "../../emitter.js";
import type { ValType } from "../../module.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import type { WExpr } from "../../smb/wir.js";
import { PROM_KIND_ADOPTING } from "../consts/layout.js";

export const promiseVoidResolvePart = {
  emitVoidResolve(e: Extract<WExpr, { kind: "voidResolve" }>): void {
    const code = this.fn.code;
    const { env } = this.settlerEnvFor(null, 1);
    this.walkExpr(e.fn);
    code.call(this.universalUnwrapFn());
    if (e.op === "is") {
      code.refTest(env);
      return;
    }
    code.refCast(env);
    code.structGet(env, 1);
    if (e.executor === undefined) return; // (`promise`)
    // [[AlreadyResolved]]: settled, or resolved with something still
    // pending. The mark makes settle's prologue ignore every later resolve
    // and reject; the executor's own two lift it.
    this.needSettleAdopt();
    const { promT } = this.proms;
    const promRef: ValType = this.proms.promRef();
    const p = this.acquireScratch(promRef);
    code.localTee(p);
    code.structGet(promT, PROM_STATE);
    code.localGet(p);
    code.structGet(promT, PROM_KIND);
    code.i32Const(PROM_KIND_ADOPTING);
    code.i32Eq();
    code.i32Or();
    code.i32Eqz();
    this.openIf();
    code.localGet(p);
    code.i32Const(PROM_KIND_ADOPTING);
    code.structSet(promT, PROM_KIND);
    this.emitExecutorCall(p, e.executor, "expr:voidResolve", e.loc, true);
    this.close();
    this.releaseScratch(promRef, p);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitVoidResolve: (typeof promiseVoidResolvePart)["emitVoidResolve"];
  }
}
