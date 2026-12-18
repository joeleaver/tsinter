/* Assembler part: a thrown typed value's dynamic form, made when it is
 * READ (GH #683).
 *
 * `throw v` of a typed value the exception cell keeps by no kind of its
 * own (a record, array, closure, class instance, Map, ...) names a lifter
 * (frontend/lowering/stmts/throw-value.ts): an IR function giving the
 * value's dynamic form. The throw itself stays cheap. A class instance
 * keeps the cell's class encoding (EXC_OBJ and its run-time class
 * position, which `e instanceof C` reads), and any other value rides the
 * reference slot wrapped with its lifter's thunk ($thrownT). Each reader
 * that needs the caught value — or a rejection reason — as a dynamic value
 * (caughtToDyn, `String(e)`, a promise reason handed to dynamic code,
 * diagnostics_channel) calls `%w.exc.lift`, which runs the lifter then.
 *
 * The lifters exist only in a program that can read a caught value
 * dynamically (ir/thrown-lift.ts: the frontend builds them only then, and
 * reach/core.ts reaches them only then): any other throws exactly as
 * before, with nothing extra in it.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { EXC_OBJ, EXC_REF, ANY_REF } from "../consts/layout.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** The lifters the module's reachable throws name: every one, and the
 * thrown class of each that lifts a class instance. */
export interface ThrownLifts {
  readonly all: ReadonlySet<string>;
  readonly classes: ReadonlyMap<string, string>;
}

export const errorsThrownLiftPart = {
  /** The reachable throws' lifters (only those the reachability pass kept:
   * a module with no dynamic values keeps none). */
  thrownLifts(): ThrownLifts {
    if (this.thrownLiftsMemo !== null) return this.thrownLiftsMemo;
    const all = new Set<string>();
    const classes = new Map<string, string>();
    this.irNodeReachable(this.mod, (rec) => {
      const lift = rec["lift"];
      if (typeof lift !== "string" || !this.funcIndexByName.has(lift)) return false;
      const thrown = rec["kind"] === "throw" ? rec["value"] : rec["kind"] === "genResume" ? rec["arg"] : null;
      if (thrown === null || typeof thrown !== "object") return false;
      all.add(lift);
      const t = (thrown as WExpr).type;
      if (t.kind === "object") classes.set(t.className, lift);
      return false;
    });
    this.thrownLiftsMemo = { all, classes };
    return this.thrownLiftsMemo;
  },

  /** The type of a lifter's thunk: (anyref) -> dyn. */
  thrownThunkT(): number {
    return this.mb.funcType([ANY_REF], [this.dyn.dynRef()]);
  },

  /** $thrownT { value: anyref, lift: (ref thunk) } — a thrown typed value
   * beside its lifter's thunk. No typed value's own struct holds a
   * non-null function reference, so a test for it never matches one. */
  thrownWrapT(): number {
    return this.mb.structType([
      { storage: ANY_REF, mutable: false },
      { storage: { kind: "ref", nullable: false, typeIndex: this.thrownThunkT() }, mutable: false },
    ]);
  },

  /** `%w.exc.liftThunk.<lifter>(anyref) -> dyn`: the payload cast back to
   * its static type, then the lifter. */
  thrownThunk(lift: string): number {
    const hit = this.thrownThunks.get(lift);
    if (hit !== undefined) return hit;
    const fn = this.funcByName.get(lift);
    const target = this.funcIndexByName.get(lift);
    if (fn === undefined || target === undefined) throw new Error(`wasm emitter bug: thrown lifter "${lift}" was never declared`);
    const idx = this.mb.declareFunc(this.thrownThunkT(), `%w.exc.liftThunk.${lift}`);
    this.thrownThunks.set(lift, idx);
    const param = this.mapTypeSoft(fn.params[0]!.type);
    if (param.kind !== "ref") throw new Error(`wasm emitter bug: thrown lifter "${lift}" takes no reference`);
    const c = new Code();
    c.refNull(this.fnClosPair(fn).clos);
    c.localGet(0);
    c.refCastNull(param.typeIndex);
    c.call(target);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** Fill the cell's reference slot from the thrown value `v` (any typed
   * reference) and its lifter: wrapped with the lifter's thunk when the
   * module keeps the lifter, bare otherwise (nothing reads it then). */
  emitThrownRef(v: WExpr, lift: string | undefined): void {
    const exc = this.exc();
    const code = this.fn.code;
    this.walkExpr(v);
    if (lift !== undefined && this.funcIndexByName.has(lift)) {
      const thunk = this.thrownThunk(lift);
      this.mb.declareFuncRef(thunk);
      code.refFunc(thunk);
      code.structNew(this.thrownWrapT());
    }
    code.globalSet(exc.refG);
    code.i32Const(EXC_REF);
    code.globalSet(exc.kindG);
  },

  /** `%w.exc.lift(kind, ref, pre) -> dyn`: the dynamic form of a payload
   * that is no scalar, no Error and no dynamic value — a wrapped thrown
   * value through its thunk, a thrown class instance through its thrown
   * class's lifter (the view factory picks the run-time class). Anything
   * else has no dynamic form here (a value no throw named a lifter for, a
   * rejection settled from a typed value): it ends the program by name,
   * SEMANTICS.md S022. */
  thrownLiftHelper(): number {
    if (this.thrownLiftFunc !== null) return this.thrownLiftFunc;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([I32, ANY_REF, I32], [dynRef]), "%w.exc.lift");
    this.thrownLiftFunc = idx;
    const lifts = this.thrownLifts();
    const wrapped = lifts.all.size > lifts.classes.size;
    const c = new Code();
    const KIND = 0;
    const REF = 1;
    const PRE = 2;
    const W = 3;
    if (wrapped) {
      const wrapT = this.thrownWrapT();
      c.localGet(KIND);
      c.i32Const(EXC_REF);
      c.i32Eq();
      c.ifVoid();
      c.localGet(REF);
      c.refTest(wrapT);
      c.ifVoid();
      c.localGet(REF);
      c.refCast(wrapT);
      c.localTee(W);
      c.structGet(wrapT, 0);
      c.localGet(W);
      c.structGet(wrapT, 1);
      c.callRef(this.thrownThunkT());
      c.return_();
      c.end();
      c.end();
    }
    if (lifts.classes.size > 0) {
      c.localGet(KIND);
      c.i32Const(EXC_OBJ);
      c.i32Eq();
      c.ifVoid();
      for (const [className, lift] of lifts.classes) {
        const meta = this.classes.meta(className);
        if (meta === undefined) continue;
        c.localGet(PRE);
        c.i32Const(meta.pre);
        c.i32GeS();
        c.localGet(PRE);
        c.i32Const(meta.post);
        c.i32LeS();
        c.i32And();
        c.ifVoid();
        c.localGet(REF);
        c.call(this.thrownThunk(lift));
        c.return_();
        c.end();
      }
      c.end();
    }
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x,
      "reading a caught value that has no dynamic form is not supported yet (SEMANTICS.md S022)"));
    const locals: ValType[] = wrapped ? [{ kind: "ref", nullable: true, typeIndex: this.thrownWrapT() }] : [];
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  /** Push the dynamic form of the payload (kind, ref, pre) the callbacks
   * push (thrownLiftHelper). */
  emitThrownLift(c: Code, pushKind: (c: Code) => void, pushRef: (c: Code) => void, pushPre: (c: Code) => void): void {
    pushKind(c);
    pushRef(c);
    pushPre(c);
    c.call(this.thrownLiftHelper());
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    thrownLifts: (typeof errorsThrownLiftPart)["thrownLifts"];
    thrownThunkT: (typeof errorsThrownLiftPart)["thrownThunkT"];
    thrownWrapT: (typeof errorsThrownLiftPart)["thrownWrapT"];
    thrownThunk: (typeof errorsThrownLiftPart)["thrownThunk"];
    emitThrownRef: (typeof errorsThrownLiftPart)["emitThrownRef"];
    thrownLiftHelper: (typeof errorsThrownLiftPart)["thrownLiftHelper"];
    emitThrownLift: (typeof errorsThrownLiftPart)["emitThrownLift"];
  }
}
