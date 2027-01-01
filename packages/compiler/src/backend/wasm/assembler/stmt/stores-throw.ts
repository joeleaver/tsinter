/* Assembler part: walkStmt's arms for record, field and byte stores,
 * runtime fences, throw, rethrow and try/catch.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { RUNTIME_ERROR_CLASSES } from "../../../../ir/nodes.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WExpr, WStmt } from "../../smb/wir.js";
import { ANY_REF } from "../consts/layout.js";
import { markDefined } from "../dyn/message-marks.js";
import { emitRecordFieldInit, emitRecordFieldSet, recordAllocStruct, recordHasField } from "../record/fields.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const stmtStoresThrowPart = {
  /** walkStmt's arms for record, field and byte stores, runtime fences,
   * throw, rethrow and try/catch: a segment of its switch (unit E12 cut
   * it into ordered segments). walkStmt routes each of this switch's
   * labels here. */
  walkStmtStoresThrow(s: WStmt): void {
    const code = this.fn.code;
    switch (s.kind) {

      case "recordSet": {
        const info = this.recordInfo(s.shapeId, s.loc, false);
        if (info === null) return; // shape refusal already recorded
        if (!recordHasField(info, s.field)) throw new Error(`recordSet field ${s.field} not on shape ${s.shapeId}`);
        const closed = info.tuple ? this.closedTupleSlot(s.obj as WExpr) : null;
        if (closed !== null) code.localGet(closed);
        else this.walkExpr(s.obj);
        this.walkValue(s.value);
        if (this.storeMayCreateKey(info, s.shapeId, s.value.type, s.value as WExpr)) {
          const v = this.mapType(s.value.type, s.loc)!;
          const r: ValType = { kind: "ref", nullable: true, typeIndex: closed !== null ? recordAllocStruct(info) : info.struct };
          const [value, rec] = [this.acquireScratch(v), this.acquireScratch(r)];
          code.localSet(value);
          code.localTee(rec);
          code.localGet(value);
          if (closed !== null) emitRecordFieldInit(code, info, s.field);
          else if (info.tuple) this.emitTupleSetInline(info, s.field);
          else emitRecordFieldSet(code, info, s.field);
          const own = this.markedLocal(s.obj as WExpr);
          if (own !== null) this.emitOwnKeyStored(code, info, own, s.field, s.value.type, value);
          else this.emitKeyStored(code, info, s.shapeId, s.field, s.value.type, rec, value);
          this.releaseScratch(r, rec);
          this.releaseScratch(v, value);
          return;
        }
        if (closed !== null) emitRecordFieldInit(code, info, s.field);
        else if (info.tuple) this.emitTupleSetInline(info, s.field);
        else emitRecordFieldSet(code, info, s.field);
        return;
      }

      case "recordKeySet": {
        const objT = s.obj.type;
        if (objT.kind !== "record") throw new Error("recordKeySet on a non-record receiver");
        if (s.overflowOnly === true) {
          // A LITERAL key naming no declared field: a pure overflow
          // insert — no helper, no validation, no throw (nodes.ts's own
          // contract for this flag).
          const info = this.recordInfo(objT.shapeId, s.loc, false);
          if (info === null) return;
          if (info.overflow === null) {
            throw new Error(`emitter bug: recordKeySet overflowOnly on non-hybrid shape ${objT.shapeId}`);
          }
          if (s.checked !== undefined) {
            this.emitKeyedOperands(s.obj, s.key, s.value);
            const v = this.mapType(s.value.type, s.loc)!;
            const [key, value] = [this.acquireScratch(this.strRef), this.acquireScratch(v)];
            code.localSet(value);
            code.localSet(key);
            code.structGet(info.struct, info.fieldIndex.size);
            code.localGet(key);
            code.localGet(value);
            this.releaseScratch(v, value);
            this.releaseScratch(this.strRef, key);
          } else {
            this.walkExpr(s.obj);
            code.structGet(info.struct, info.fieldIndex.size);
            this.walkExpr(s.key);
            this.walkExpr(s.value);
          }
          code.call(this.maps.set(info.overflow));
          return;
        }
        const helper = this.recordKeySetHelper(objT.shapeId, s.loc);
        if (helper === null) return;
        if (s.checked !== undefined) this.emitKeyedOperands(s.obj, s.key, s.value);
        else {
          this.walkExpr(s.obj);
          this.walkExpr(s.key);
          this.walkExpr(s.value);
        }
        code.call(helper);
        // MAY THROW: a dyn-valued declared field validating, or a
        // signature-free shape's key MISS — may-throw.ts's own condition,
        // mirrored (overflowOnly is handled entirely above).
        const shape = this.recordShapes.get(objT.shapeId);
        if (shape !== undefined && (shape.indexValue === undefined || (shape.indexValue.kind === "dyn" && shape.fields.length > 0))) {
          this.emitPendingCheck();
        }
        return;
      }

      case "recordOrderSet": {
        // GH #132: a shape with no order slot never leaves the fast path.
        const info = this.recordInfo(s.shapeId, s.loc, false);
        if (info === null) return;
        if (info.order === null) {
          this.walkExpr(s.obj);
          code.drop();
          this.walkExpr(s.value);
          code.drop();
          return;
        }
        this.walkExpr(s.obj);
        this.walkExpr(s.value);
        code.structSet(info.struct, info.order + (s.hi === true ? 1 : 0));
        return;
      }

      case "recordKeyDelete": {
        const objT = s.obj.type;
        if (objT.kind !== "record") throw new Error("recordKeyDelete on a non-record receiver");
        const info = this.recordInfo(objT.shapeId, s.loc, false);
        if (info === null) return;
        if (info.overflow === null) throw new Error(`emitter bug: recordKeyDelete on non-hybrid shape ${objT.shapeId}`);
        this.walkExpr(s.obj);
        code.structGet(info.struct, info.fieldIndex.size);
        this.walkExpr(s.key);
        code.call(this.maps.deleteM(info.overflow));
        code.drop(); // the STATEMENT form discards the found/removed bool
        return;
      }

      /* Field writes, the fieldGet twin: the builtin errors' writable
       * members (`e.name = "Custom"`) are errT's own slots, an emitted
       * class's are its struct's. */
      case "fieldSet": {
        if (RUNTIME_ERROR_CLASSES.has(s.className)) {
          const slot = s.field === "name" ? 1 : s.field === "message" ? 2 : 0;
          if (slot === 0) {
            this.refuse(`fieldSet:error:${s.field}`, s.loc);
            return;
          }
          // A DOMException's name and message are getter-only in Node (a
          // write throws "Cannot set property name of ... which has only
          // a getter"), and this statement cannot throw catchably, so a
          // statically-DOMException receiver refuses by name (INC-27 U5).
          if (s.className === "%DOMException") {
            this.refuse(`fieldSet:domexception:${s.field}`, s.loc);
            return;
          }
          if (this.domexLive && s.className === "%Error") {
            // An Error-typed binding can hold a DOMException at run time:
            // the same write is a named run-time refusal there, through
            // the uncaught-report route. Modules that can mint no
            // DOMException keep the plain store below.
            const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
            const o = this.acquireScratch(errRef);
            const v = this.acquireScratch(this.strRef);
            this.walkExpr(s.obj);
            code.localSet(o);
            this.walkExpr(s.value);
            code.localSet(v);
            this.emitIsDomexInto(code, o);
            this.openIf();
            this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, `writing a DOMException's ${s.field} is not supported yet (Node's ${s.field} is getter-only)`), null);
            code.call(this.reportUncaughtHelper());
            this.close();
            this.emitErrSlotWrite(code, o, v, slot);
            this.releaseScratch(this.strRef, v);
            this.releaseScratch(errRef, o);
            return;
          }
          const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
          const o = this.acquireScratch(errRef);
          const v = this.acquireScratch(this.strRef);
          this.walkExpr(s.obj);
          code.localSet(o);
          this.walkExpr(s.value);
          code.localSet(v);
          this.emitErrSlotWrite(code, o, v, slot);
          this.releaseScratch(this.strRef, v);
          this.releaseScratch(errRef, o);
          return;
        }
        const field = this.classField(s.className, s.field, s.loc);
        if (field === null) return;
        // A class field holds a string VALUE (`this.buf += x` stays a node)
        // — except an error-rooted class's `name` and `message`, which are
        // errT's own flat-string slots (GH #144: a node there was an
        // invalid module).
        const errSlot = this.classes.errorRooted(s.className) && (s.field === "name" || s.field === "message");
        // GH #191: a field of an error whose encoding mirrors it — the
        // encoding's entry follows the write (errFieldSync). GH #193: a
        // `name` or `message` slot write records what it makes own
        // (errNameOwned after, errMessageWriting before).
        const mirrorField = this.errMirrorField(s.className, s.field);
        const marked = field.info.marks?.has(s.field) === true;
        const mirror = mirrorField || errSlot || marked ? this.acquireScratch(this.classes.ref(field.info)) : -1;
        this.walkExpr(s.obj);
        if (mirror >= 0) code.localTee(mirror);
        if (this.nodesLive && !errSlot) this.walkValue(s.value);
        else this.walkExpr(s.value);
        if (errSlot && s.field === "message") {
          const v = this.acquireScratch(this.strRef);
          code.localSet(v);
          code.localGet(mirror);
          code.call(this.dyn.errMessageWriting());
          code.localGet(v);
          this.releaseScratch(this.strRef, v);
        }
        code.structSet(field.info.struct, field.index);
        if (mirror >= 0) {
          markDefined(code, field.info, s.field, mirror);
          if (errSlot && s.field === "name") {
            code.localGet(mirror);
            code.call(this.dyn.errNameOwned());
          } else if (mirrorField) {
            code.localGet(mirror);
            this.pushStrLit(s.field);
            code.call(this.dyn.errFieldSync());
          }
          this.releaseScratch(this.classes.ref(field.info), mirror);
        }
        return;
      }

      /* Typed-array element write `b[i] = v` — OOB TRAPS (S003, amended
       * for bytes), never a catchable exception, so no pending check. */
      case "bytesSet": {
        const rt = s.arr.type;
        if (rt.kind !== "bytes") throw new Error("emitter bug: bytesSet on a non-bytes receiver");
        this.walkExpr(s.arr);
        this.walkExpr(s.index);
        if (s.sure !== true && (rt.elem === "f32" || rt.elem === "f64")) this.walkFloatStored(s.value);
        else this.walkExpr(s.value);
        if (s.checked !== undefined) this.emitElementCheck("set", 1);
        code.call(this.bytesB.setElem(rt.elem));
        return;
      }

      case "runtimeFence":
        if (this.classUnions && s.underClassUnions !== undefined) {
          for (const st of s.underClassUnions as WStmt[]) this.walkStmt(st);
          return;
        }
        for (const way of s.underSharedArm?.ways ?? []) {
          const { unionId, from, value } = s.underSharedArm!;
          if (!this.unionSharedArms(unionId).some(([i, j]) => (i === from && j === way.tag) || (j === from && i === way.tag))) continue;
          const share = this.unionShareFn(unionId, way.tag, s.loc);
          if (share === null) continue;
          this.walkExpr(value as WExpr);
          code.call(share);
          code.structGet(this.unions.base(), 0);
          code.i32Const(way.tag);
          code.i32Eq();
          this.openIf();
          for (const st of way.then as WStmt[]) this.walkStmt(st);
          this.close();
        }
        // SC9002 is the checker-proved-unreachable fallthrough trap
        // (appendImplicitUndefinedReturn): wasm's own `unreachable` IS
        // that trap — reached only if the checker's proof is wrong, and
        // then it fails loudly.
        if (s.code === "SC9002") {
          code.unreachable();
          return;
        }
        // GH #86: every other code is a JS deferred fence — it ENDS the
        // program (its rendered diagnostic on stderr, then the trap); no
        // user code can catch it.
        if (s.line !== undefined) {
          // A shared helper's fence: the line it names is its caller's
          // (IR runtimeFence.line).
          const line = s.line;
          this.emitFenceFatalAt(s.parts ?? [s.message], s.code, s.loc.file, () => this.walkExpr(line), (held) => this.walkExpr(held as WExpr));
          return;
        }
        this.emitFenceFatalLit(s.message);
        return;

      case "throw":
        this.emitThrowValue(s.value, s.lift);
        this.emitUnwind();
        return;

      case "rethrow": {
        // Re-raise the SAVED snapshot exactly: copy it back into the
        // cell (kind last — the commit) and unwind. The binding read
        // rides walkExpr so boxed (captured) bindings unpack correctly.
        const exc = this.exc();
        const caughtRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.caughtT };
        const c = this.acquireScratch(caughtRef);
        this.walkExpr({ kind: "varRef", localId: s.localId, type: { kind: "caught" }, loc: s.loc });
        code.localSet(c);
        code.localGet(c);
        code.structGet(exc.caughtT, 1);
        code.globalSet(exc.f64G);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.globalSet(exc.refG);
        code.localGet(c);
        code.structGet(exc.caughtT, 3);
        code.globalSet(exc.preG);
        code.localGet(c);
        code.structGet(exc.caughtT, 0);
        code.globalSet(exc.kindG);
        this.releaseScratch(caughtRef, c);
        this.emitUnwind();
        return;
      }

      case "tryCatch": {
        /* emit-stmts.ts's emitTryCatch, in forward-only blocks: arrival
         * at each path = falling out of its block's end. Innermost out:
         * $catch (exception in try), $finnorm (normal completion),
         * $finexc (exception path finally), $finret (pending-return
         * finally), $end. The finally body emits up to THREE copies —
         * the C backend's shape exactly. */
        const exc = this.exc();
        const hasCatch = s.catchBody !== null;
        const hasFinally = s.finallyBody !== null;
        const endPos = this.openBlock();
        let retPos = -1;
        let excPos = -1;
        let normPos = -1;
        if (hasFinally) {
          retPos = this.openBlock();
          excPos = this.openBlock();
          normPos = this.openBlock();
        }
        const catchPos = hasCatch ? this.openBlock() : -1;
        // The try body's unwind target: its catch, or (catchless — the
        // validator guarantees a finally then) the exception-path
        // finally, pending still set.
        this.fn.tryStack.push(hasCatch ? catchPos : excPos);
        const retEntry = { pos: retPos, used: false };
        if (hasFinally) this.fn.finallyStack.push(retEntry);
        this.walkBody(s.tryBody);
        this.fn.tryStack.pop();
        this.brTo(hasFinally ? normPos : endPos, false);

        if (hasCatch) {
          this.close(); // end $catch — an exception is pending here
          if (s.catchLocalId !== null) {
            // catch (e): the cell MOVES into an immutable snapshot.
            code.globalGet(exc.kindG);
            code.globalGet(exc.f64G);
            code.globalGet(exc.refG);
            code.globalGet(exc.preG);
            code.structNew(exc.caughtT);
            const local = this.fn.localById.get(s.catchLocalId);
            if (local?.boxed === true) {
              code.structNew(this.boxTypeForLocal(local));
            }
            this.rawSlotSet(s.catchLocalId);
          }
          this.emitCellClear();
          // Exceptions from the CATCH body unwind to the exception-path
          // finally when one exists, else to the enclosing context.
          if (hasFinally) this.fn.tryStack.push(excPos);
          this.walkBody(s.catchBody!);
          if (hasFinally) this.fn.tryStack.pop();
          this.brTo(hasFinally ? normPos : endPos, false);
        }

        if (hasFinally) {
          // The finally copies run in the OUTER context: their own
          // may-throw calls unwind outward (a throw inside a finally
          // REPLACES whatever was in flight), and returns inside them
          // are frontend-rejected.
          this.fn.finallyStack.pop();

          this.close(); // end $finnorm — the normal-path copy
          this.walkBody(s.finallyBody!);
          this.brTo(endPos, false);

          this.close(); // end $finexc — exception path: stash, run, re-raise
          // The in-flight exception STASHES across the body so the
          // body's own pending checks answer for themselves; normal
          // completion re-raises it and keeps propagating.
          const kS = this.acquireScratch(I32);
          const fS = this.acquireScratch(F64);
          const rS = this.acquireScratch(ANY_REF);
          const pS = this.acquireScratch(I32);
          code.globalGet(exc.kindG);
          code.localSet(kS);
          code.globalGet(exc.f64G);
          code.localSet(fS);
          code.globalGet(exc.refG);
          code.localSet(rS);
          code.globalGet(exc.preG);
          code.localSet(pS);
          this.emitCellClear();
          this.walkBody(s.finallyBody!);
          code.localGet(fS);
          code.globalSet(exc.f64G);
          code.localGet(rS);
          code.globalSet(exc.refG);
          code.localGet(pS);
          code.globalSet(exc.preG);
          code.localGet(kS);
          code.globalSet(exc.kindG);
          this.releaseScratch(I32, kS);
          this.releaseScratch(F64, fS);
          this.releaseScratch(ANY_REF, rS);
          this.releaseScratch(I32, pS);
          this.emitUnwind();

          this.close(); // end $finret — the pending-return copy
          if (retEntry.used) {
            this.walkBody(s.finallyBody!);
            const outer = this.fn.finallyStack[this.fn.finallyStack.length - 1];
            if (outer !== undefined) {
              outer.used = true;
              this.brTo(outer.pos, false);
            } else if (this.fn.fn.returnType.kind === "void") {
              code.return_();
            } else {
              code.localGet(this.fn.pretLocal!);
              // Only here: a call in the finally clears an earlier note.
              this.emitNoteNewValue();
              code.return_();
            }
          } else {
            // Nothing branched here (no return crossed this finally);
            // the region is unreachable but must still validate.
            code.unreachable();
          }
        }
        this.close(); // end $end
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkStmtStoresThrow: (typeof stmtStoresThrowPart)["walkStmtStoresThrow"];
  }
}
