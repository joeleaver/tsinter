/* Assembler part: walkExprValue's arms for byte buffers: construction
 * and intrinsics.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprBytesPart = {
  /** walkExprValue's arms for byte buffers: construction and intrinsics:
   * a segment of its switch (unit E10 cut it into ordered segments).
   * walkExprValue routes each of this switch's labels here. */
  walkExprBytes(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      /* Typed-array / Buffer construction (typed/construct.ts) — the four
       * source forms (nodes.ts's bytesNew contract). Only the f64-length
       * form can throw (Node's "Invalid typed array length" RangeError,
       * may-throw.ts's seed). */
      case "bytesNew": {
        if (e.type.kind !== "bytes") throw new Error("emitter bug: bytesNew of non-bytes type");
        const elem = e.type.elem;
        if (e.source === null) {
          code.f64Const(0);
          code.call(this.bytesB.newLen(elem));
          return;
        }
        if (e.source.type.kind === "f64") {
          this.walkExpr(e.source);
          code.call(this.bytesB.newLen(elem));
          this.emitPendingCheck();
          return;
        }
        if (e.source.type.kind === "bytes") {
          // Same-elem copy: slice(0, length) — a full-range slice IS a
          // TypedArray copy constructor, so no separate "copy" helper.
          const srcRef = this.bytesB.bytesRef();
          const src = this.acquireScratch(srcRef);
          this.walkExpr(e.source);
          code.localSet(src);
          code.localGet(src);
          code.f64Const(0);
          code.localGet(src);
          code.call(this.bytesB.length());
          code.call(this.bytesB.sliceHelper(elem));
          this.releaseScratch(srcRef, src);
          return;
        }
        if (e.source.type.kind === "array") {
          this.walkExpr(e.source);
          code.call(this.bytesB.fromArrLit(elem));
          return;
        }
        throw new Error(`emitter bug: bytesNew source of kind ${e.source.type.kind}`);
      }

      /* Typed-array / Buffer method or property surface (typed/).
       * The stage-A subset; anything else keeps a named, per-method
       * refusal (bytesIntrinsic:<method>) so the census stays honest. */
      case "bytesIntrinsic": {
        const rt = e.receiver.type;
        if (rt.kind !== "bytes") throw new Error("emitter bug: bytesIntrinsic on a non-bytes receiver");
        const elem = rt.elem;
        switch (e.method) {
          case "length":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.length());
            return;
          case "byteLength":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.byteLength(elem));
            return;
          case "byteOffset":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.byteOffset());
            return;
          case "get":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            code.call(this.bytesB.get(elem));
            return;
          case "slice":
            this.walkExpr(e.receiver);
            if (e.args[0] !== undefined) this.walkExpr(e.args[0]);
            else code.f64Const(0);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(Infinity);
            code.call(this.bytesB.sliceHelper(elem));
            return;
          case "subarray":
            this.walkExpr(e.receiver);
            if (e.args[0] !== undefined) this.walkExpr(e.args[0]);
            else code.f64Const(0);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(Infinity);
            code.call(this.bytesB.subarrayHelper(elem));
            return;
          case "setFrom":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            code.call(this.bytesB.setFromHelper(elem));
            this.emitPendingCheck();
            return;
          case "setFromArray":
            // dst.set(numbers, offset?) — typedarrays-set-array.ts.
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            code.call(this.bytesB.setFromArrayHelper(elem));
            this.emitPendingCheck();
            return;
          case "toArray":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.toArrayHelper(elem));
            return;
          case "join":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            code.call(this.bytesB.joinHelper(elem));
            return;
          case "with":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.bytesB.withHelper(elem));
            this.emitPendingCheck();
            return;
          case "toReversed":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.toReversedHelper(elem));
            return;
          case "fillElem":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(Infinity);
            code.call(this.bytesB.fillElemHelper(elem));
            return;
          case "equals":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            code.call(this.bytesB.equalsHelper("u8"));
            return;
          case "toString": {
            // The encoding is ALWAYS a compile-time strLit (nodes.ts's
            // bufEncoding fence at the lowering) — the emitter reads it
            // directly, no runtime dispatch. The [start, end) range form
            // (2-3 args) uses its OWN clamp rule (scr_bytes_to_str_range's
            // — negatives clamp to 0, no relative-to-end adjustment,
            // unlike slice/subarray — measured against Node directly and
            // deliberately NOT reusing subarrayHelper's emitRelIndex).
            const encArg = e.args[0];
            if (encArg === undefined || encArg.kind !== "strLit") {
              throw new Error("emitter bug: bytesIntrinsic toString without a strLit encoding");
            }
            this.walkExpr(e.receiver);
            if (e.args.length === 1) {
              code.call(this.bytesB.toStrHelper(encArg.value));
              return;
            }
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(Infinity);
            code.call(this.bytesB.toStrRangeHelper(encArg.value));
            return;
          }
          case "readNum":
          case "writeNum": {
            // The kind is ALWAYS a compile-time strLit (validate.ts's
            // gate on this node).
            const kindArg = e.args[0];
            if (kindArg === undefined || kindArg.kind !== "strLit") {
              throw new Error(`emitter bug: bytesIntrinsic ${e.method} without a strLit kind`);
            }
            const kind = kindArg.value;
            const isFloat = kind === "f32be" || kind === "f32le" || kind === "f64be" || kind === "f64le";
            this.walkExpr(e.receiver);
            if (e.method === "readNum") {
              this.walkExpr(e.args[1]!); // offset
              code.call(isFloat ? this.bytesB.readNumFloatHelper(kind) : this.bytesB.readNumHelper(kind));
            } else {
              this.walkExpr(e.args[1]!); // value
              this.walkExpr(e.args[2]!); // offset
              code.call(isFloat ? this.bytesB.writeNumFloatHelper(kind) : this.bytesB.writeNumHelper(kind));
            }
            this.emitPendingCheck();
            return;
          }
          case "readNumVar":
          case "writeNumVar": {
            const kindArg = e.args[0];
            if (kindArg === undefined || kindArg.kind !== "strLit") {
              throw new Error(`emitter bug: bytesIntrinsic ${e.method} without a strLit kind`);
            }
            const kind = kindArg.value;
            this.walkExpr(e.receiver);
            if (e.method === "readNumVar") {
              this.walkExpr(e.args[1]!); // offset
              this.walkExpr(e.args[2]!); // byteLength
              code.call(this.bytesB.readNumVarHelper(kind));
            } else {
              this.walkExpr(e.args[1]!); // value
              this.walkExpr(e.args[2]!); // offset
              this.walkExpr(e.args[3]!); // byteLength
              code.call(this.bytesB.writeNumVarHelper(kind));
            }
            this.emitPendingCheck();
            return;
          }
          case "indexOf":
          case "lastIndexOf": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // needle
            this.walkExpr(e.args[1]!); // align
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(NaN);
            code.call(this.bytesB.indexOfHelper(e.method === "indexOf"));
            return;
          }
          case "includes":
            // Buffer.prototype.includes only ever searches forward — Node
            // has no "lastIncludes" — so this always defers to the
            // forward search, then narrows the f64 index to a bool.
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // needle
            this.walkExpr(e.args[1]!); // align
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(NaN);
            code.call(this.bytesB.indexOfHelper(true));
            code.f64Const(-1);
            code.f64Ne();
            return;
          case "indexOfNum":
          case "lastIndexOfNum":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // value
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(NaN);
            code.call(this.bytesB.indexOfNumHelper(e.method === "indexOfNum"));
            return;
          case "includesNum":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // value
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(NaN);
            code.call(this.bytesB.indexOfNumHelper(true));
            code.f64Const(-1);
            code.f64Ne();
            return;
          case "swap16":
          case "swap32":
          case "swap64": {
            this.walkExpr(e.receiver);
            const width = e.method === "swap16" ? 2 : e.method === "swap32" ? 4 : 8;
            code.call(this.bytesB.swapHelper(width));
            this.emitPendingCheck();
            return;
          }
          case "fill": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // pattern
            code.i32Const(e.args.length - 1); // nargs: offset/end args present
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(0);
            code.call(this.bytesB.fillHelper());
            this.emitPendingCheck();
            return;
          }
          case "fillNum": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // value
            code.i32Const(e.args.length - 1);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(0);
            code.call(this.bytesB.fillNumHelper());
            this.emitPendingCheck();
            return;
          }
          case "fillStr": {
            const encArg = e.args[1];
            if (encArg === undefined || encArg.kind !== "strLit") {
              throw new Error("emitter bug: bytesIntrinsic fillStr without a strLit encoding");
            }
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // string
            code.i32Const(e.args.length - 2);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(0);
            if (e.args[3] !== undefined) this.walkExpr(e.args[3]);
            else code.f64Const(0);
            code.call(this.bytesB.fillStrHelper(encArg.value));
            this.emitPendingCheck();
            return;
          }
          case "compareBuf": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // target
            code.i32Const(e.args.length - 1); // nargs: index args present
            for (const i of [1, 2, 3, 4]) {
              if (e.args[i] !== undefined) this.walkExpr(e.args[i]);
              else code.f64Const(0);
            }
            code.call(this.bytesB.compareBufHelper());
            this.emitPendingCheck();
            return;
          }
          case "copy": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // dst
            code.i32Const(e.args.length - 1); // nargs: index args present
            for (const i of [1, 2, 3]) {
              if (e.args[i] !== undefined) this.walkExpr(e.args[i]);
              else code.f64Const(0);
            }
            code.call(this.bytesB.copyHelper());
            this.emitPendingCheck();
            return;
          }
          case "writeStr": {
            // args = [str, encStrLit, offset, length?] — the lowering
            // always backfills offset (never omitted at this level), so
            // only `length` needs a hasLen flag.
            const encArg = e.args[1];
            if (encArg === undefined || encArg.kind !== "strLit") {
              throw new Error("emitter bug: bytesIntrinsic writeStr without a strLit encoding");
            }
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // string
            this.walkExpr(e.args[2]!); // offset
            const hasLen = e.args[3] !== undefined;
            code.i32Const(hasLen ? 1 : 0);
            if (hasLen) this.walkExpr(e.args[3]!);
            else code.f64Const(0);
            code.call(this.bytesB.writeStrHelper(encArg.value));
            this.emitPendingCheck();
            return;
          }
          /* ── increment 18 stage C, round R1: DataView. dataViewNew's
           * RECEIVER may be any elem kind (u8/u32/i32/f32/f64 — `.buffer` is
           * valid on every typed array) but the helper itself is NOT
           * elem-templated (typed/data-view.ts's dataViewNewHelper doc
           * comment has the full story — it bounds against the shared
           * STORAGE array's own `array.len`, not the receiver's BLEN, so
           * elem never enters the computation); every dvGet* / dvSet*
           * method below operates on an ALREADY-CONSTRUCTED u8-elem
           * view, likewise needing no elem parameter. littleEndian
           * omitted → i32Const(0) (big-endian, the JS default) — mirrors
           * writeStr's hasLen flag pattern just above for dataViewNew's
           * hasLength. ─────────────────────────────────────────────── */
          case "buffer": {
            // view.buffer: the WHOLE storage the view shares.
            this.walkExpr(e.receiver);
            code.call(this.bytesB.abOfViewHelper());
            return;
          }
          case "dataViewNew": {
            this.walkExpr(e.receiver);
            if (e.args[0] !== undefined) this.walkExpr(e.args[0]);
            else code.f64Const(0);
            // A third argument is the length's RUNTIME presence (a
            // `number | undefined` length: undefined is absent); its
            // operands are bound reads, so the push order is free.
            const hasLen = e.args[1] !== undefined;
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.i32Const(hasLen ? 1 : 0);
            if (hasLen) this.walkExpr(e.args[1]!);
            else code.f64Const(0);
            code.call(this.bytesB.dataViewNewHelper());
            this.emitPendingCheck();
            return;
          }
          case "dvGetUint8":
          case "dvGetInt8":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            code.call(this.bytesB.dvGetIntHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvGetUint16":
          case "dvGetInt16":
          case "dvGetUint32":
          case "dvGetInt32":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.i32Const(0);
            code.call(this.bytesB.dvGetIntHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvSetUint8":
          case "dvSetInt8":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            this.walkExpr(e.args[1]!); // value
            code.call(this.bytesB.dvSetIntHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvSetUint16":
          case "dvSetInt16":
          case "dvSetUint32":
          case "dvSetInt32":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            this.walkExpr(e.args[1]!); // value
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.i32Const(0);
            code.call(this.bytesB.dvSetIntHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvGetFloat32":
          case "dvGetFloat64":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.i32Const(0);
            code.call(this.bytesB.dvGetFloatHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvSetFloat32":
          case "dvSetFloat64":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            this.walkExpr(e.args[1]!); // value
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.i32Const(0);
            code.call(this.bytesB.dvSetFloatHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvGetBigUint64Number":
          case "dvGetBigInt64Number":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.i32Const(0);
            code.call(this.bytesB.dvGetBigHelper(e.method));
            this.emitPendingCheck();
            return;
          default: {
            // The DataView additions above (stage C, round R1) completed
            // coverage of every IrBytesIntrinsicMethod — this switch is
            // now PROVABLY exhaustive (TS narrows `e.method` to `never`
            // here), so the runtime `refuse(...)` this arm used to carry
            // is dead code by construction: any future new enum member
            // without a matching case becomes a COMPILE error at this
            // line instead, a stronger guarantee than the old runtime
            // fallback. Mirrors emitBin's own `const rest: never = e.op`
            // exhaustiveness assertion elsewhere in this file.
            const exhaustive: never = e;
            throw new Error(`emitter bug: unhandled bytesIntrinsic case (should be unreachable): ${String(exhaustive)}`);
          }
        }
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprBytes: (typeof exprBytesPart)["walkExprBytes"];
  }
}
