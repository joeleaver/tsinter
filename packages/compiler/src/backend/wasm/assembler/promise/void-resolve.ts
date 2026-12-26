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
 * arguments (dyn/fn-boundary.ts). The call names the function in
 * a global right before it is made (`vouchFn`), and `resolve` takes the name
 * off when it starts. Nothing runs in between: the arguments are constants,
 * and an adapter only hands the call on. So any other caller, of the runtime
 * or the lowering, known here or not, stops.
 *
 * The callback a dynamic function becomes for a thenable of nothing has no
 * parameter either, and asks the same (`vouched`; thenables/island.ts). So
 * does what stands for a function in a `(v: void) => T` of the program
 * (IrModule.voidTakers): the adapter of a dynamic one (dynFnAdapter), and of
 * a typed one that has a parameter (void-loss/void-takers.ts).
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
import type { WExpr } from "../../smb/wir.js";
import { EQ_HEAP, EQ_REF, PROM_KIND_ADOPTING } from "../consts/layout.js";

const LOST = "the 'resolve' of a promise of nothing was called where an argument may be lost (SEMANTICS.md S172)";
const LOST_CALLBACK = "a function whose parameter is typed void was called where an argument may be lost (SEMANTICS.md S172)";

/** Is `e` undefined, whatever runs? */
function isUndefined(e: WExpr): boolean {
  if (e.kind === "unitLit") return e.unit === "undefined";
  return e.kind === "slotUndef" || ((e.kind === "unionWrap" || e.kind === "dynFrom" || e.kind === "jsMarshal") && isUndefined(e.value as WExpr));
}

export const promiseVoidResolvePart = {
  emitVoidResolve(e: Extract<WExpr, { kind: "voidResolve" }>): void {
    const code = this.fn.code;
    if (e.op === "vouched") {
      if (this.mod.checksVoid === true) this.emitUnlessVouched(code, () => {
        this.walkExpr(e.fn);
        code.call(this.universalUnwrapFn());
      }, (c) => this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, LOST_CALLBACK), "SC1090"));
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
    if (this.mod.voidTakers === undefined && ["f64", "string", "bool"].includes(e.type.kind)) return false;
    return this.makesVoidResolve();
  },

  makesVoidResolve(): boolean {
    if (this.mod.voidTakers !== undefined) return true;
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

  /** %w.async.vouch(f): names the function that `f` is, under its adapters. */
  vouchFn(): number {
    if (this.vouchFnField !== null) return this.vouchFnField;
    const idx = this.mb.declareFunc(this.mb.funcType([EQ_REF], []), "%w.async.vouch");
    this.vouchFnField = idx;
    const c = new Code();
    c.localGet(0);
    c.call(this.universalUnwrapFn());
    c.globalSet(this.vouchedGlobal());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  emitUnvouch(c: Code): void {
    c.refNull(EQ_HEAP);
    c.globalSet(this.vouchedGlobal());
  },

  /** The start of the adapter of the dynamic function `pushFn` pushes, for the type `key`. */
  emitVouchedAdapter(c: Code, key: string, pushFn: () => void): void {
    if (this.mod.checksVoid !== true || this.mod.voidTakers?.has(key) !== true) return;
    // (As the call names it: the unwrap goes on from a box to its closure.)
    const pushUnder = (): void => {
      pushFn();
      c.call(this.universalUnwrapFn());
    };
    this.emitUnlessVouched(c, pushUnder, (x) => this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, LOST_CALLBACK), "SC1090"));
  },

  /** The start of a `resolve`: goes on where its call vouches for it.
   * Returns where the promise is resolved already, which JavaScript ignores
   * whatever the argument; ends the program anywhere else. */
  emitVouchedOnly(c: Code, pushPromise: () => void, lifts: boolean): void {
    const { promT } = this.proms;
    this.emitUnlessVouched(c, () => c.localGet(0), () => {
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

  /** Takes the running call's word for the function `pushFn` pushes, or runs
   * `otherwise` where it gave none. */
  emitUnlessVouched(c: Code, pushFn: () => void, otherwise: (c: Code) => void): void {
    pushFn();
    c.globalGet(this.vouchedGlobal());
    c.refEq();
    c.ifVoid();
    this.emitUnvouch(c);
    c.else_();
    otherwise(c);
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
    vouchFn: (typeof promiseVoidResolvePart)["vouchFn"];
    emitUnvouch: (typeof promiseVoidResolvePart)["emitUnvouch"];
    emitVouchedAdapter: (typeof promiseVoidResolvePart)["emitVouchedAdapter"];
    emitVouchedOnly: (typeof promiseVoidResolvePart)["emitVouchedOnly"];
    emitUnlessVouched: (typeof promiseVoidResolvePart)["emitUnlessVouched"];
  }
}
