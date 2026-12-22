/* Assembler part: node:stream's data path, a libCall segment (write,
 * cork, end, the implementation hooks, push, unshift, read).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { F64, I32 } from "../../module.js";
import { CHUNK_BYTES } from "../../streamb/layout.js";
import { boxTag } from "../../unions.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallStreamIoPart = {
  /** node:stream's data path, a segment of emitStreamLibCall: write, cork
   * and end, the implementation hooks (_read, _write, _final, _destroy),
   * and push, unshift and read. Returns false, emitting nothing, for any
   * other libCall. */
  emitStreamIoCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "writable.write":
      case "writable.writeStr": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        if (e.fn === "writable.writeStr") code.call(this.bytesB.fromStrHelper("utf8"));
        if (e.args[2] !== undefined) {
          this.walkExpr(e.args[2]!);
        } else {
          code.refNull(this.closPairFor([], []).clos);
        }
        code.call(this.stream.writeCore());
        return true;
      }
      case "writable.cork":
      case "writable.uncork": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        code.call(e.fn === "writable.cork" ? this.stream.corkCore() : this.stream.uncorkCore());
        return true; // VOID
      }
      case "writable.end": {
        const flagsArg = e.args[1]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse("libCall:writable.end:dynamic-flags", e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasBytes = (flags & 1) !== 0;
        const hasStr = (flags & 2) !== 0;
        const hasCb = (flags & 4) !== 0;
        const hasDyn = (flags & 8) !== 0;
        if (hasDyn) {
          this.refuse("libCall:writable.end:dyn-chunk", e.loc);
          code.unreachable();
          return true;
        }
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localSet(recv);
        let tailIdx = 2;
        code.localGet(recv);
        if (hasBytes || hasStr) {
          this.walkExpr(e.args[tailIdx]!);
          if (hasStr) code.call(this.bytesB.fromStrHelper("utf8"));
          tailIdx++;
          code.i32Const(1);
        } else {
          code.refNull(this.bytesB.bytesType());
          code.i32Const(0);
        }
        if (hasCb) {
          this.walkExpr(e.args[tailIdx]!);
          tailIdx++;
          code.i32Const(1);
        } else {
          code.refNull(this.closPairFor([], []).clos);
          code.i32Const(0);
        }
        code.call(this.stream.endCore());
        code.localGet(recv);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "stream.setRead": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const cbExpr = e.args[1]!;
        if (cbExpr.type.kind !== "func") {
          this.refuse("libCall:stream.setRead:non-func", e.loc);
          code.unreachable();
          return true;
        }
        const thunkIdx = this.readThunkFor(cbExpr.type, e.loc);
        if (thunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(thunkIdx);
        this.walkExpr(e.args[0]!);
        this.walkExpr(cbExpr);
        code.refFunc(thunkIdx);
        code.call(this.stream.setReadCore());
        return true; // VOID
      }
      case "stream.setWrite": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const cbExpr = e.args[1]!;
        if (cbExpr.type.kind !== "func") {
          this.refuse("libCall:stream.setWrite:non-func", e.loc);
          code.unreachable();
          return true;
        }
        const thunkIdx = this.writeThunkFor(cbExpr.type, e.loc);
        if (thunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(thunkIdx);
        this.walkExpr(e.args[0]!);
        this.walkExpr(cbExpr);
        code.refFunc(thunkIdx);
        code.call(this.stream.setWriteCore());
        return true; // VOID
      }
      case "stream.setFinal": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const cbExpr = e.args[1]!;
        if (cbExpr.type.kind !== "func") {
          this.refuse("libCall:stream.setFinal:non-func", e.loc);
          code.unreachable();
          return true;
        }
        const thunkIdx = this.finalThunkFor(cbExpr.type, e.loc);
        if (thunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(thunkIdx);
        this.walkExpr(e.args[0]!);
        this.walkExpr(cbExpr);
        code.refFunc(thunkIdx);
        code.call(this.stream.setFinalCore());
        return true; // VOID
      }
      case "stream.setDestroy": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const cbExpr = e.args[1]!;
        if (cbExpr.type.kind !== "func") {
          this.refuse("libCall:stream.setDestroy:non-func", e.loc);
          code.unreachable();
          return true;
        }
        const thunkIdx = this.destroyThunkFor(cbExpr.type, e.loc);
        if (thunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(thunkIdx);
        this.walkExpr(e.args[0]!);
        this.walkExpr(cbExpr);
        code.refFunc(thunkIdx);
        code.call(this.stream.setDestroyCore());
        return true; // VOID
      }
      case "readable.push":
      case "readable.pushStr": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.i32Const(0); // front
        code.call(e.fn === "readable.push" ? this.stream.pushCore() : this.stream.pushStrCore());
        return true;
      }
      case "readable.pushNull": {
        this.walkExpr(e.args[0]!);
        code.call(this.stream.pushNullCore());
        return true;
      }
      case "readable.pushU": {
        // `push(cond ? x : null)` — a genuine union chunk arriving at
        // runtime: tag-dispatch (unions.ts: field 0) to whichever of
        // pushNullCore/pushCore/pushStrCore the arm needs, each already
        // built (pass 1). Exhaustive over the union's OWN arm list — a
        // shape outside {nullish, bytes, string} refuses by name.
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const chunkT = e.args[1]!.type;
        if (chunkT.kind !== "union") {
          this.refuse("libCall:readable.pushU:non-union-chunk", e.loc);
          code.unreachable();
          return true;
        }
        const def = this.unionDef(chunkT.unionId);
        const nullTag = def.arms.findIndex((a) => a.kind === "nullT" || a.kind === "undefinedT");
        const bytesTag = def.arms.findIndex((a) => a.kind === "bytes");
        const strTag = def.arms.findIndex((a) => a.kind === "string");
        const exhaustive = def.arms.every((_a, i) => i === nullTag || i === bytesTag || i === strTag);
        if (!exhaustive) {
          this.refuse("libCall:readable.pushU:unexpected-union-shape", e.loc);
          code.unreachable();
          return true;
        }
        const chunkVal = this.mapType(chunkT, e.loc);
        if (chunkVal === null) {
          code.unreachable();
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localSet(recv);
        const chunk = this.acquireScratch(chunkVal);
        this.walkExpr(e.args[1]!);
        code.localSet(chunk);
        const bytesSt = bytesTag >= 0 ? this.unionArmStruct(chunkT.unionId, bytesTag, e.loc) : null;
        const strSt = strTag >= 0 ? this.unionArmStruct(chunkT.unionId, strTag, e.loc) : null;
        if ((bytesTag >= 0 && bytesSt === null) || (strTag >= 0 && strSt === null)) {
          code.unreachable();
          return true;
        }
        const tagLocal = this.acquireScratch(I32);
        code.localGet(chunk);
        code.structGet(this.unions.base(), 0);
        code.localSet(tagLocal);
        // `if (tag==arms[0]) {A0} else if (tag==arms[1]) {A1} else {A2}`
        // — the LAST present arm rides the unconditional else (every tag
        // is already proven to be one of these three, `exhaustive`
        // above), so no separate trap default is needed.
        const arms = def.arms
          .map((a, i) => ({ i, kind: a.kind }))
          .filter((a) => a.i === nullTag || a.i === bytesTag || a.i === strTag);
        const emitArm = (armIdx: number): void => {
          if (armIdx === nullTag) {
            code.localGet(recv);
            code.call(this.stream.pushNullCore());
          } else if (armIdx === bytesTag) {
            code.localGet(recv);
            code.localGet(chunk);
            code.refCast(bytesSt!);
            code.structGet(bytesSt!, 1); // PAYLOAD: the bytes ref
            code.i32Const(0); // front
            code.call(this.stream.pushCore());
          } else {
            code.localGet(recv);
            code.localGet(chunk);
            code.refCast(strSt!);
            code.structGet(strSt!, 1); // PAYLOAD: the string value
            this.emitFlat();
            code.i32Const(0); // front
            code.call(this.stream.pushStrCore());
          }
        };
        for (let k = 0; k < arms.length - 1; k++) {
          code.localGet(tagLocal);
          code.i32Const(boxTag(def.arms, arms[k]!.i));
          code.i32Eq();
          this.openIfResult(I32);
          emitArm(arms[k]!.i);
          code.else_();
        }
        emitArm(arms[arms.length - 1]!.i);
        for (let k = 0; k < arms.length - 1; k++) this.close();
        this.releaseScratch(I32, tagLocal);
        this.releaseScratch(chunkVal, chunk);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "readable.unshift":
      case "readable.unshiftStr": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.i32Const(1); // front
        code.call(e.fn === "readable.unshift" ? this.stream.pushCore() : this.stream.pushStrCore());
        code.drop(); // VOID return — the push-more answer is not observed
        return true;
      }
      case "readable.read": {
        // `Buffer | null` is a genuine 2-arm union on this backend (not a
        // bare nullable ref — the null arm is its own tagged unit, the
        // bytes arm its own tagged payload struct), so readCore's
        // nullable chunk needs boxing here, the exact readable.
        // flowing pattern with a bytes payload arm instead of bool.
        if (e.type.kind !== "union") {
          this.refuse("libCall:readable.read:non-union-type", e.loc);
          code.unreachable();
          return true;
        }
        const unionId = e.type.unionId;
        const def = this.unionDef(unionId);
        const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
        const bytesTag = def.arms.findIndex((a) => a.kind === "bytes");
        if (nullTag < 0 || bytesTag < 0) {
          this.refuse("libCall:readable.read:unexpected-union-shape", e.loc);
          code.unreachable();
          return true;
        }
        const bytesSt = this.unionArmStruct(unionId, bytesTag, e.loc);
        if (bytesSt === null) {
          code.unreachable();
          return true;
        }
        const unionVal = this.mapType(e.type, e.loc);
        if (unionVal === null) {
          code.unreachable();
          return true;
        }
        const recvVal = this.mapType(e.args[0]!.type, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localSet(recv);
        const n = this.acquireScratch(F64);
        this.walkExpr(e.args[1]!);
        code.localSet(n);
        code.localGet(recv);
        code.localGet(n);
        // ABSENT = isNaN(n), i.e. n !== n — Node's own absent-size
        // sentinel (lowering/stream/methods.ts's `f64Lit(NaN, ...)` for a bare
        // `.read()`), NOT `n < 0` (D1: the old sentinel collided with a
        // real negative `.read(-1)`, wrongly answering the whole buffer
        // instead of null — a real negative size is never NaN, so this
        // check never fires for it).
        code.localGet(n);
        code.localGet(n);
        code.f64Ne();
        const chunk = this.acquireScratch(this.stream.chunkRef());
        code.call(this.stream.readCore());
        code.localTee(chunk);
        code.refIsNull();
        this.openIfResult(unionVal);
        code.globalGet(this.unions.unitGlobal(def.arms, nullTag));
        code.else_();
        if (this.objectStreamsLive) {
          const raw = this.acquireScratch(this.bytesB.bytesRef());
          code.localGet(chunk);
          code.call(this.stream.chunkBufferCore());
          code.localTee(raw);
          code.refIsNull();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.undefGlobal());
          code.else_();
          code.i32Const(bytesTag);
          code.localGet(raw);
          code.structNew(bytesSt);
          this.close();
          this.releaseScratch(this.bytesB.bytesRef(), raw);
        } else {
          code.i32Const(bytesTag);
          code.localGet(chunk);
          code.structGet(this.stream.chunkT(), CHUNK_BYTES);
          code.structNew(bytesSt);
        }
        this.close();
        this.releaseScratch(this.stream.chunkRef(), chunk);
        this.releaseScratch(F64, n);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitStreamIoCall: (typeof libcallStreamIoPart)["emitStreamIoCall"];
  }
}
