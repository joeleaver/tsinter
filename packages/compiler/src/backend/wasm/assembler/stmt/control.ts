/* Assembler part: walkStmt's arms for expression statements,
 * declarations, assignment, return, if, the loops, blocks, break and
 * continue, switch, array stores and for-of.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { I32 } from "../../module.js";
import type { WExpr, WStmt } from "../../smb/wir.js";
import { capturesOwnBinding } from "../ir-facts.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const stmtControlPart = {
  /** walkStmt's arms for expression statements, declarations, assignment,
   * return, if, the loops, blocks, break and continue, switch, array
   * stores and for-of: a segment of its switch (unit E12 cut it into
   * ordered segments). walkStmt routes each of this switch's labels
   * here. */
  walkStmtControl(s: WStmt): void {
    const code = this.fn.code;
    switch (s.kind) {
      case "exprStmt":
        this.walkExpr(s.expr);
        if (s.checked === true) {
          code.call(this.voidGivenCheck());
          return;
        }
        // A refused expression's `unreachable` placeholder is
        // stack-polymorphic, so the drop stays valid on the survey path.
        if (s.expr.type.kind !== "void") code.drop();
        return;
      case "varDecl": {
        const local = this.fn.localById.get(s.localId);
        if (local?.boxed === true) {
          // A FRESH box per execution — a loop's `let` binds per
          // iteration, so closures made in iteration k must not see
          // iteration k+1's writes. init:null is the TDZ-empty box
          // (structNewDefault leaves the nullable slot null — the
          // sentinel; the initializing assign fills it).
          const box = this.boxTypeForLocal(local);
          if (s.init !== null && capturesOwnBinding(s.init, s.localId)) {
            // The initializer closes over the binding it initializes (a
            // hoisted `function f` whose body hands `f` to a nested
            // closure): the box must exist BEFORE the closure captures it,
            // so mint it empty, run the initializer, then fill it — the
            // closure and every later read share the one box.
            const slot = this.localIndex(s.localId);
            code.structNewDefault(box);
            code.localSet(slot);
            code.localGet(slot);
            this.walkValue(s.init);
            if (local.tdz === true) {
              const inner = this.tdzInnerFor(this.mapTypeSoft(local.type));
              if (inner !== null) code.structNew(inner);
            }
            code.structSet(box, 0);
            return;
          }
          if (s.init !== null) {
            this.walkValue(s.init);
            if (local.tdz === true) {
              const inner = this.tdzInnerFor(this.mapTypeSoft(local.type));
              if (inner !== null) code.structNew(inner);
            }
            code.structNew(box);
          } else {
            code.structNewDefault(box);
          }
          this.rawSlotSet(s.localId);
          return;
        }
        // Declared-uninitialized needs nothing: wasm locals are zeroed, and
        // where that is not the undefined a read before the first assign
        // answers, the local has been given it (unassigned-unions.ts).
        if (s.init !== null) this.storeVar(s.localId, s.init, s.loc);
        return;
      }
      case "assign":
        this.storeVar(s.localId, s.value, s.loc);
        return;
      case "return": {
        // Through a finally: the PENDING-RETURN path — snapshot the value
        // FIRST (finally mutations of returned locals are invisible,
        // Node-exact), then branch to the innermost finally's return
        // entry; the copies chain outward from there.
        const fin = this.fn.finallyStack[this.fn.finallyStack.length - 1];
        if (fin !== undefined) {
          if (s.value !== null) {
            this.walkValue(s.value);
            if (this.fn.pretLocal === null) {
              this.fn.pretLocal = this.acquireScratch(this.mapTypeSoft(this.fn.fn.returnType));
              // Never released: the slot is live until the function ends.
            }
            code.localSet(this.fn.pretLocal);
          }
          fin.used = true;
          this.brTo(fin.pos, false);
          return;
        }
        if (s.value !== null) {
          this.walkValue(s.value);
          this.emitNoteNewValue();
        }
        code.return_();
        return;
      }
      case "if":
        this.walkCond(s.cond);
        this.openIf();
        this.walkBody(s.then);
        if (s.else_ !== null) {
          code.else_();
          this.walkBody(s.else_);
        }
        this.close();
        return;

      case "while": {
        // block B { loop C { cond eqz br_if→B; body; br→C } } — the loop
        // head IS the condition, which is exactly where JS continue lands.
        const breakPos = this.openBlock();
        const continuePos = this.openLoop();
        this.fn.control.push({ kind: "loop", labels: s.labels ?? [], breakPos, continuePos });
        this.walkCond(s.cond);
        code.i32Eqz();
        this.brTo(breakPos, true);
        this.walkBody(s.body);
        this.brTo(continuePos, false);
        this.fn.control.pop();
        this.close();
        this.close();
        return;
      }

      case "doWhile": {
        // block B { loop L { block C { body } cond br_if→L } } — continue
        // exits the body block and lands at the condition, JS-exact.
        const breakPos = this.openBlock();
        const loopPos = this.openLoop();
        const continuePos = this.openBlock();
        this.fn.control.push({ kind: "loop", labels: s.labels ?? [], breakPos, continuePos });
        this.walkBody(s.body);
        this.fn.control.pop();
        this.close();
        this.walkCond(s.cond);
        this.brTo(loopPos, true);
        this.close();
        this.close();
        return;
      }

      case "for": {
        // init; block B { loop L { cond? eqz br_if→B; block C { body }
        // update; br→L } } — continue exits to the UPDATE, JS-exact.
        if (s.init !== null) this.walkStmt(s.init);
        const breakPos = this.openBlock();
        const loopPos = this.openLoop();
        if (s.cond !== null) {
          this.walkCond(s.cond);
          code.i32Eqz();
          this.brTo(breakPos, true);
        }
        const continuePos = this.openBlock();
        this.fn.control.push({ kind: "loop", labels: s.labels ?? [], breakPos, continuePos });
        this.walkBody(s.body);
        this.fn.control.pop();
        this.close();
        // JS `for (let i ...)`: each iteration gets a FRESH binding
        // holding a copy of the previous one, and the UPDATE mutates the
        // fresh binding — that's why closures made in iteration k keep
        // seeing iteration k's value. Only observable (and only emitted)
        // when the loop variable is captured; continue lands here too.
        if (s.init?.kind === "varDecl") {
          const initLocal = this.fn.localById.get(s.init.localId);
          if (initLocal?.boxed === true) {
            const box = this.boxTypeForLocal(initLocal);
            const slot = this.localIndex(s.init.localId);
            code.localGet(slot);
            code.structGet(box, 0);
            code.structNew(box);
            code.localSet(slot);
          }
        }
        if (s.update !== null) this.walkStmt(s.update);
        this.brTo(loopPos, false);
        this.close();
        this.close();
        return;
      }

      case "block": {
        const breakPos = this.openBlock();
        this.fn.control.push({ kind: "block", labels: s.labels ?? [], breakPos, continuePos: null });
        this.walkBody(s.body);
        this.fn.control.pop();
        this.close();
        return;
      }

      case "break":
      case "continue": {
        const pos = this.resolveJump(s.kind, s.label);
        if (pos === null) {
          // Survey path, jump into a refused container: unreachable is
          // terminal exactly like the br would have been, keeping the
          // discarded bytes' stack shape.
          code.unreachable();
          return;
        }
        this.brTo(pos, false);
        return;
      }

      case "switch":
        this.emitSwitch(s);
        return;

      case "arraySet": {
        const at = s.arr.type;
        if (at.kind !== "array") throw new Error("arraySet on a non-array receiver");
        const info = this.vecInfoFor(at, s.loc);
        if (info === null) return; // elem-type refusal already recorded
        this.walkExpr(s.arr);
        this.walkExpr(s.index);
        this.walkValue(s.value);
        code.call(this.vecs.set(info));
        return;
      }

      case "forOf": {
        const it = s.iterable.type;
        if (it.kind !== "array") {
          // for-of over a string iterates CODE POINTS — its own lowering.
          this.refuse(`forOf:${it.kind}`, s.loc);
          this.walkBody(s.body);
          return;
        }
        const info = this.vecInfoFor(it, s.loc);
        if (info === null) {
          this.walkBody(s.body);
          return;
        }
        // Ascending index, LENGTH RE-READ each pass (JS-exact for arrays:
        // a body that pushes extends the loop, one that pops shortens
        // it). Direct buffer reads — the guard keeps the index in bounds.
        const vec = this.acquireScratch(this.vecs.vecRef(info));
        const i = this.acquireScratch(I32);
        this.walkExpr(s.iterable);
        // backstop for an iterable the lowerer's not-iterable check did not
        // cover (S119 (a)): a named fence, never a bare trap
        this.emitUndefRecvFence(
          s.iterable as WExpr,
          "",
          code,
          "for...of over an array-typed value holding undefined (Node throws a catchable TypeError: <the iterable> is not iterable — SEMANTICS.md S119 (a))",
        );
        code.localSet(vec);
        code.i32Const(0);
        code.localSet(i);
        const breakPos = this.openBlock();
        const loopPos = this.openLoop();
        code.localGet(i);
        code.localGet(vec);
        code.structGet(info.struct, 0);
        code.i32GeS();
        this.brTo(breakPos, true);
        code.localGet(vec);
        code.structGet(info.struct, 1);
        code.localGet(i);
        this.vecs.emitElemRead(code, info);
        {
          // A captured loop binding gets a FRESH box per iteration —
          // closures made in pass k keep pass k's element.
          const bindingLocal = this.fn.localById.get(s.localId);
          if (bindingLocal?.boxed === true) {
            code.structNew(this.boxTypeForLocal(bindingLocal));
          }
        }
        if (this.fn.localById.get(s.localId)?.boxed === true) this.rawSlotSet(s.localId);
        else this.bindingSet(s.localId, s.loc, false, false);
        const continuePos = this.openBlock();
        this.fn.control.push({ kind: "loop", labels: s.labels ?? [], breakPos, continuePos });
        this.walkBody(s.body);
        this.fn.control.pop();
        this.close();
        code.localGet(i);
        code.i32Const(1);
        code.i32Add();
        code.localSet(i);
        this.brTo(loopPos, false);
        this.close();
        this.close();
        this.releaseScratch(I32, i);
        this.releaseScratch(this.vecs.vecRef(info), vec);
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkStmtControl: (typeof stmtControlPart)["walkStmtControl"];
  }
}
