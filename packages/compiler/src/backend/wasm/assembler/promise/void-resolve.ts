/* Assembler part: the `resolve` of a Promise<void> called with an argument
 * (SEMANTICS.md S083, IR `voidResolve`; frontend/lowering/thenables/
 * dropped-arguments.ts). Its closure (promise/constructor.ts settlerFor)
 * takes none, but holds the promise, which is settled here instead.
 *
 * No other function's environment has that struct type: a promise is its
 * second field, where a lifted function has boxes and an adapter an `eq`
 * reference.
 *
 * In a module with IrModule.checksVoid (SEMANTICS.md S172) such a `resolve`
 * settles nothing by itself: called, it ends the program by name, since it
 * cannot see whether JavaScript would pass it a value. It settles only when
 * the call vouches that there is none: a callValue marked `complete` whose
 * arguments, if any, are constants undefined, or a dynamic call without
 * arguments that vouches (below). The call names in a global the very
 * closure it is about to enter, never one under its adapters, and nothing
 * runs in between: the arguments are constants. `resolve` takes the name
 * off when it starts. An adapter puts the closure it wraps in the place of
 * its own name (`emitHandsOn`), and no other. So any other caller, of the
 * runtime or the lowering, known here or not, stops.
 *
 * A function that does not ask runs with its own name still on. That serves
 * no other call: whoever asks, or hands on, has the name off when it starts,
 * so a name that stands is of a closure that never looks at it, and an
 * adapter around that closure is another closure.
 *
 * The callback a dynamic function becomes for a thenable of nothing has no
 * parameter either, and asks the same (`vouched`; thenables/island.ts). No
 * other function has to: a program where another type drops a void parameter
 * is refused (frontend/lowering/void-loss/void-parameters.ts).
 *
 * A dynamic call has an argument list, and its count alone says nothing:
 * whoever made the list may have been given more than it put there. So the
 * list is named first, in the same global, by who knows that it holds all
 * JavaScript passes: a call the program writes (newArgVec) and an event
 * (eventsb/emit.ts). The thunk that enters the function names its closure
 * only where the named list is its own, and empty. Every other list has no
 * name, so a new caller that says nothing stops. An adapter names its list
 * where it was vouched for itself (dynFnAdapter), and `call`, `apply` and a
 * bound function name theirs where the list they were given has the name
 * (DynDeps.handsOnArgs). A list is made for one call, so a name left on it
 * serves no other.
 *
 * The one that lifts a promise's mark (settlerFor's `lifts`) has an
 * environment type of its own there: a thenable's reaction adapts it, and
 * what resolves it is not the program's `resolve`, which the mark shuts out.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr, IrType } from "../../../../ir/nodes.js";
import { PROM_KIND, PROM_STATE } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import type { Assembler } from "../../emitter.js";
import type { ValType } from "../../module.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import type { WExpr, WFunction } from "../../smb/wir.js";
import { EQ_HEAP, EQ_REF, PROM_KIND_ADOPTING } from "../consts/layout.js";

const LOST = "the 'resolve' of a promise of nothing was called where an argument may be lost (SEMANTICS.md S172)";
const LOST_CALLBACK = "a callback for a promise of nothing was called where an argument may be lost (SEMANTICS.md S172)";

/** Is `e` undefined, whatever runs? */
function isUndefined(e: WExpr): boolean {
  if (e.kind === "unitLit") return e.unit === "undefined";
  return e.kind === "slotUndef" || ((e.kind === "unionWrap" || e.kind === "dynFrom" || e.kind === "jsMarshal") && isUndefined(e.value as WExpr));
}

export const promiseVoidResolvePart = {
  emitVoidResolve(e: Extract<WExpr, { kind: "voidResolve" }>): void {
    const code = this.fn.code;
    if (e.op === "vouched") {
      // (`e.fn` is the function that runs: a selfRef.)
      if (this.mod.checksVoid === true) this.emitUnlessVouched(code, (c) => this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, LOST_CALLBACK), "SC1090"));
      return;
    }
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

  /** Whether the settler has an environment type of its own (see above). */
  liftsApart(param: IrType | null, state: 1 | 2, lifts: boolean): boolean {
    return lifts && state === 1 && param === null && this.mod.checksVoid === true;
  },

  /** Whether the call `e` vouches for its function: see above. */
  vouchesFor(e: Extract<WExpr, { kind: "callValue" }>): boolean {
    if (this.mod.checksVoid !== true || e.complete !== true || !e.args.every((a) => isUndefined(a as WExpr))) return false;
    // (Nothing makes one of these out of a `resolve`'s undefined.)
    if (["f64", "string", "bool"].includes(e.type.kind)) return false;
    return this.makesVoidResolve();
  },

  makesVoidResolve(): boolean {
    if (this.makesVoidResolveField !== null) return this.makesVoidResolveField;
    const visit = (node: unknown): boolean => {
      if (Array.isArray(node)) return node.some(visit);
      if (node === null || typeof node !== "object") return false;
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "promiseWithResolvers" || (rec["kind"] === "voidResolve" && rec["op"] === "vouched")) return true;
      const executor = (rec["executor"] as IrExpr | undefined)?.type;
      const resolve = executor?.kind === "func" ? executor.params[0] : undefined;
      if (resolve?.kind === "func" && resolve.params.length === 0) return true;
      return Object.keys(rec).some((key) => key !== "loc" && key !== "type" && visit(rec[key]));
    };
    return (this.makesVoidResolveField = this.mod.functions.some((f) => visit(f.body)));
  },

  /** The function the running call vouches for, or null. */
  vouchedGlobal(): number {
    return (this.vouchedG ??= this.mb.addGlobal(EQ_REF, true, (w) => {
      w.u8(0xd0);
      w.sleb(EQ_HEAP);
    }));
  },

  /** Takes the name off. After a call, that is for an adapter that took the
   * name over for the function it wraps and threw before calling it; no
   * program is known that does. */
  emitUnvouch(c: Code): void {
    c.refNull(EQ_HEAP);
    c.globalSet(this.vouchedGlobal());
  },

  vouching(): boolean {
    return this.mod.checksVoid === true && this.makesVoidResolve();
  },

  /** The start of an adapter that asks nothing: where its call vouches for
   * it, the call it makes vouches for the function it wraps. */
  emitHandsOn(c: Code, pushWrapped: () => void): void {
    if (this.vouching()) this.emitUnlessVouched(c, null, pushWrapped);
  },

  /** The argument list on the stack holds all that JavaScript passes in the
   * dynamic call it is for: names it, and leaves it there. */
  emitVouchArgs(c: Code): void {
    if (!this.vouching()) return;
    c.globalSet(this.vouchedGlobal());
    c.globalGet(this.vouchedGlobal());
    c.refCast(this.dynVecInfo().struct);
  },

  /** The list on the stack, made from the list in the local `from` for the
   * call that one was for: takes the name over from it, in local `to`. */
  emitHandsOnArgs(c: Code, from: number, to: number): void {
    c.localSet(to);
    c.localGet(from);
    c.globalGet(this.vouchedGlobal());
    c.refEq();
    c.ifVoid();
    c.localGet(to);
    c.globalSet(this.vouchedGlobal());
    c.end();
    c.localGet(to);
  },

  /** The function the adapter `fn`, which runs, wraps. */
  pushAdapted(c: Code, fn: WFunction): void {
    const env = this.envTypeFor(fn);
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
  },

  /** The start of a `resolve`: goes on where its call vouches for it.
   * Returns where the promise is resolved already, which JavaScript ignores
   * whatever the argument; ends the program anywhere else. */
  emitVouchedOnly(c: Code, pushPromise: () => void, lifts: boolean): void {
    const { promT } = this.proms;
    this.emitUnlessVouched(c, () => {
      pushPromise();
      c.structGet(promT, PROM_STATE);
      if (!lifts) {
        pushPromise();
        c.structGet(promT, PROM_KIND);
        c.i32Const(PROM_KIND_ADOPTING);
        c.i32Eq();
        c.i32Or();
      }
      c.i32Eqz();
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, LOST), "SC1090");
      c.end();
      c.return_();
    });
  },

  /** Takes the running call's word for the function that runs, or runs
   * `otherwise` where it gave none. The word is off then, or, in an adapter,
   * on the function it wraps, which it calls next. */
  emitUnlessVouched(c: Code, otherwise: ((c: Code) => void) | null, pushWrapped?: () => void): void {
    c.localGet(0);
    c.globalGet(this.vouchedGlobal());
    c.refEq();
    c.ifVoid();
    if (pushWrapped === undefined) this.emitUnvouch(c);
    else {
      pushWrapped();
      c.globalSet(this.vouchedGlobal());
    }
    if (otherwise !== null) {
      c.else_();
      otherwise(c);
    }
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitVoidResolve: (typeof promiseVoidResolvePart)["emitVoidResolve"];
    liftsApart: (typeof promiseVoidResolvePart)["liftsApart"];
    vouchesFor: (typeof promiseVoidResolvePart)["vouchesFor"];
    makesVoidResolve: (typeof promiseVoidResolvePart)["makesVoidResolve"];
    vouchedGlobal: (typeof promiseVoidResolvePart)["vouchedGlobal"];
    emitUnvouch: (typeof promiseVoidResolvePart)["emitUnvouch"];
    vouching: (typeof promiseVoidResolvePart)["vouching"];
    emitVouchArgs: (typeof promiseVoidResolvePart)["emitVouchArgs"];
    emitHandsOnArgs: (typeof promiseVoidResolvePart)["emitHandsOnArgs"];
    emitHandsOn: (typeof promiseVoidResolvePart)["emitHandsOn"];
    pushAdapted: (typeof promiseVoidResolvePart)["pushAdapted"];
    emitVouchedOnly: (typeof promiseVoidResolvePart)["emitVouchedOnly"];
    emitUnlessVouched: (typeof promiseVoidResolvePart)["emitUnlessVouched"];
  }
}
