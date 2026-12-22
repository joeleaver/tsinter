/* DynBuilder part: the iterator of a class instance held in a dynamic
 * value (GH #655). A class-instance view, or a user error's mirror, whose
 * class has `[Symbol.iterator]()` answers the reserved key ITER_PROBE with
 * a cursor: one FUNC box that advances, reads and closes a fresh iterator
 * (frontend class-view-iter.ts; its operations are ITER_CURSOR). Every
 * walk of a dynamic value asks iterCursor first and drives that. A FUNC
 * box in a walk's pack slot is therefore always a cursor: no function is
 * iterable.
 *
 * Present only where a reachable class answers the probe
 * (iterCursorsLive); every walk is byte-identical elsewhere.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { ITER_CURSOR, ITER_PROBE } from "../../../ir/nodes.js";
import { DK, DYN_KIND, VIEW_F1, VIEW_F3 } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynIterCursorPart = {
  /** %w.dyn.iterCursor(d) → GetIterator over a class instance whose class
   * iterates: its cursor. Null for every other value, and where opening
   * the iterator threw (the exception is pending). */
  iterCursor(): number {
    return this.cached("iterCursor", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const R = 1;
      const ERR = 2;
      const none = (): void => {
        c.refNull(this.dynT());
        c.return_();
      };
      const errView = this.deps.errView;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      none();
      c.end();
      const fromError = (): void => {
        if (errView === undefined) return none();
        this.objPayload(c, (x) => x.localGet(0));
        c.call(this.errLinkOf());
        c.localTee(ERR);
        c.refIsNull();
        c.ifVoid();
        none();
        c.end();
        errView(c, "get", (x) => {
          x.localGet(ERR);
          this.deps.lit(x, ITER_PROBE);
        });
        c.localSet(R);
      };
      if (this.viewsLive) {
        this.isView(c, (x) => x.localGet(0));
        c.ifVoid();
        // (a record view has no VIEW_F3: only a class instance iterates)
        this.viewField(c, (x) => x.localGet(0), VIEW_F3);
        c.refIsNull();
        c.ifVoid();
        none();
        c.end();
        this.viewField(c, (x) => x.localGet(0), VIEW_F1);
        this.boxStr(c, (x) => this.deps.lit(x, ITER_PROBE));
        c.call(this.viewCall(1));
        c.localSet(R);
        c.else_();
        fromError();
        c.end();
      } else {
        fromError();
      }
      c.localGet(R);
      c.refIsNull();
      c.ifVoid();
      none();
      c.end();
      c.localGet(R);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      none();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [this.dynRef(), ...(errView !== undefined ? [{ kind: "ref" as const, nullable: true, typeIndex: this.deps.errT() }] : [])], c.bytes());
    });
  },

  /** Leaves the cursor operation's answer (null with an exception
   * pending): `op` on the cursor `pushCur` pushes, `pushArg` its argument
   * (undefined when absent). */
  cursorCall(c: Code, pushCur: (c: Code) => void, pushOp: (c: Code) => void, pushArg?: (c: Code) => void): void {
    pushCur(c);
    this.boxSureNum(c, pushOp);
    if (pushArg) pushArg(c);
    else c.globalGet(this.undefinedGlobal());
    c.call(this.viewCall(2));
  },

  /** %w.dyn.cursorStep(cur) → i32: advance to the next value; 0 when the
   * iterator is done or threw. */
  cursorStep(): number {
    return this.cached("cursorStep", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const R = 1;
      this.cursorCall(c, (x) => x.localGet(0), (x) => x.f64Const(ITER_CURSOR.advance));
      c.localTee(R);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(R);
      c.call(this.truthy());
      c.end();
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.cursorPush(cur, vec, n): push the next `n` values (undefined
   * past the end), or every value left when `n` is negative. Stops with
   * the exception pending when the iterator throws. */
  cursorPush(): number {
    return this.cached("cursorPush", [this.dynRef(), this.arrRef(), I32], [], (idx) => {
      const c = new Code();
      c.block();
      c.loop();
      c.localGet(2);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(0);
      c.call(this.cursorStep());
      c.ifVoid();
      c.localGet(1);
      this.cursorCall(c, (x) => x.localGet(0), (x) => x.f64Const(ITER_CURSOR.value));
      c.call(this.deps.arrPush());
      c.else_();
      c.globalGet(this.deps.excKind());
      c.localGet(2);
      c.i32Const(0);
      c.i32LtS();
      c.i32Or();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(1);
      c.globalGet(this.undefinedGlobal());
      c.call(this.deps.arrPush());
      c.end();
      c.localGet(2);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(2);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(2);
      c.end();
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** A walk's prologue: when local `d` iterates through a cursor, run
   * `walk` (which leaves the enclosing helper's result) over it in local
   * `cur` and return; return `failed`'s result where opening threw. Emits
   * nothing where no class iterates. */
  cursorWalk(c: Code, d: number, cur: number, walk: () => void, failed: () => void): void {
    if (!this.iterCursorsLive) return;
    c.localGet(d);
    c.call(this.iterCursor());
    c.localTee(cur);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    walk();
    c.return_();
    c.end();
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    failed();
    c.return_();
    c.end();
  },

  /** Leaves what `push` pushes (a dynamic value), or null while an
   * exception is pending. */
  orNullIfPending(c: Code, push: () => void): void {
    c.globalGet(this.deps.excKind());
    c.ifResult(this.dynRef());
    c.refNull(this.dynT());
    c.else_();
    push();
    c.end();
  },

  /** Leaves i32: is the walk's pack in local `d` a cursor? */
  isCursor(c: Code, d: number): void {
    c.localGet(d);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    iterCursor: (typeof dynIterCursorPart)["iterCursor"];
    cursorCall: (typeof dynIterCursorPart)["cursorCall"];
    cursorStep: (typeof dynIterCursorPart)["cursorStep"];
    cursorPush: (typeof dynIterCursorPart)["cursorPush"];
    cursorWalk: (typeof dynIterCursorPart)["cursorWalk"];
    orNullIfPending: (typeof dynIterCursorPart)["orNullIfPending"];
    isCursor: (typeof dynIterCursorPart)["isCursor"];
  }
}
