/* libCall chain segment: streams, emitters, error constructors, file handles. */
import { type IrExpr, type IrType, RUNTIME_EMITTER_CLASS, RUNTIME_STREAM_CLASSES, typeEquals } from "../nodes.js";
import type { CheckCx } from "./context.js";
import { isBuiltinErrorObject } from "./helpers.js";

/** libCall's chain from the stream functions: streams, emitters, error
 * constructors and file handles. */
export function checkLibCallStreams(cx: CheckCx, e: IrExpr, sig: { argTypes: (IrType | null)[]; result: IrType }): boolean {
  const { classes, unions, err } = cx;
  switch (e.kind) {
      case "libCall": {
        if (
          e.fn.startsWith("readable.") || e.fn.startsWith("writable.") ||
          e.fn.startsWith("duplex.") || e.fn.startsWith("transform.") ||
          e.fn.startsWith("passthrough.") || e.fn === "stream.destroy" ||
          e.fn === "stream.destroyAborted" ||
          e.fn === "stream.destroyErr" || e.fn === "stream.prop" ||
          e.fn === "stream.errored" || e.fn === "stream.finished" ||
          e.fn === "stream.finishedDyn" || e.fn === "stream.pipeline" ||
          e.fn === "stream.pipelineDyn"
        ) {
          // Receiver/result: stream-hierarchy objects (a class whose base
          // chain reaches a runtime stream class). Constructors have no
          // receiver — their RESULT names the class; chaining forms
          // return the receiver's static type; pipe returns its
          // destination's.
          const isStreamObject = (t: IrType | undefined): boolean => {
            if (t?.kind !== "object") return false;
            let name: string | undefined = t.className;
            while (name !== undefined) {
              if (RUNTIME_STREAM_CLASSES.has(name)) return true;
              name = classes.get(name)?.base;
            }
            return false;
          };
          if (e.fn.endsWith(".new")) {
            if (!isStreamObject(e.type)) {
              err(`libCall ${e.fn} must return a stream class, got ${e.type.kind}`, e.loc);
            }
            for (let i = sig.argTypes.length; i < e.args.length; i++) {
              if (e.args[i]!.type.kind !== "func") {
                err(`libCall ${e.fn} option callback ${i} must be a func`, e.loc);
              }
            }
            break;
          }
          if (e.fn.endsWith(".newDyn")) {
            // The dyn-options constructor: (optsDyn) → the stream class.
            if (!isStreamObject(e.type)) {
              err(`libCall ${e.fn} must return a stream class, got ${e.type.kind}`, e.loc);
            }
            break;
          }
          if (e.fn.endsWith(".initDyn")) {
            // (recv, optsDyn, flags, ...fallback wrapper closures).
            if (!isStreamObject(e.args[0]?.type)) {
              err(`libCall ${e.fn} receiver must be a stream-hierarchy object`, e.loc);
            }
            for (let i = sig.argTypes.length; i < e.args.length; i++) {
              if (e.args[i]!.type.kind !== "func") {
                err(`libCall ${e.fn} fallback callback ${i} must be a func`, e.loc);
              }
            }
            if (e.type.kind !== "void") err(`libCall ${e.fn} must be void`, e.loc);
            break;
          }
          if (e.fn === "stream.finished" || e.fn === "stream.finishedDyn") {
            // (recv, cb) → the cleanup closure.
            if (!isStreamObject(e.args[0]?.type)) {
              err(`libCall ${e.fn} receiver must be a stream-hierarchy object`, e.loc);
            }
            const cbK = e.args[1]?.type.kind;
            if (e.fn === "stream.finished" ? cbK !== "func" : cbK !== "dyn") {
              err(`libCall ${e.fn} callback must be ${e.fn === "stream.finished" ? "a func" : "dyn"}`, e.loc);
            }
            if (e.type.kind !== "func") {
              err(`libCall ${e.fn} must return the cleanup closure, got ${e.type.kind}`, e.loc);
            }
            break;
          }
          if (e.fn === "stream.pipeline" || e.fn === "stream.pipelineDyn") {
            // (count, s1..sn, cb) → the destination's type.
            const count = e.args[0];
            const n = count?.kind === "numLit" ? count.value : -1;
            if (n < 2 || e.args.length !== n + 2) {
              err(`libCall ${e.fn} count/arity mismatch`, e.loc);
              break;
            }
            for (let i = 1; i <= n; i++) {
              if (!isStreamObject(e.args[i]?.type)) {
                err(`libCall ${e.fn} stage ${i} must be a stream-hierarchy object`, e.loc);
              }
            }
            const cbK = e.args[n + 1]?.type.kind;
            if (e.fn === "stream.pipeline" ? cbK !== "func" : cbK !== "dyn") {
              err(`libCall ${e.fn} callback must be ${e.fn === "stream.pipeline" ? "a func" : "dyn"}`, e.loc);
            }
            if (!typeEquals(e.type, e.args[n]!.type)) {
              err(`libCall ${e.fn} must return its destination's type`, e.loc);
            }
            break;
          }
          if (e.fn === "readable.fromArr") {
            // No receiver: the seed array leads; the result is the class.
            if (e.args[0]?.type.kind !== "array" || !isStreamObject(e.type)) {
              err(`libCall readable.fromArr must take an array and return a stream class`, e.loc);
            }
            break;
          }
          if (!isStreamObject(e.args[0]?.type)) {
            err(`libCall ${e.fn} receiver must be a stream-hierarchy object`, e.loc);
            break;
          }
          if (e.fn === "readable.loopStart") {
            if (e.type.kind !== "f64") err(`libCall ${e.fn} must return a number, got ${e.type.kind}`, e.loc);
            break;
          }
          if (e.fn === "readable.nextChunk" || e.fn === "readable.nextChunkDyn") {
            if (e.type.kind !== "promise") {
              err(`libCall ${e.fn} must return a promise, got ${e.type.kind}`, e.loc);
            }
            break;
          }
          if (e.fn === "readable.pause" || e.fn === "readable.resume" ||
              e.fn === "readable.unpipe" || e.fn === "writable.end" ||
              e.fn === "readable.setEncoding" || e.fn === "readable.pushEncoding" ||
              e.fn === "stream.destroy" || e.fn === "stream.destroyAborted" ||
              e.fn === "stream.destroyErr") {
            if (!typeEquals(e.type, e.args[0]!.type)) {
              err(`libCall ${e.fn} must return its receiver's type (the chaining 'this')`, e.loc);
            }
            break;
          }
          if (e.fn === "readable.pipe") {
            if (!isStreamObject(e.args[1]?.type) || !typeEquals(e.type, e.args[1]!.type)) {
              err(`libCall readable.pipe must return its destination's type`, e.loc);
            }
            break;
          }
          if (e.fn === "readable.read" || e.fn === "readable.flowing" || e.fn === "stream.errored") {
            const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
            const wantArm = (t: IrType): boolean =>
              e.fn === "readable.read" ? t.kind === "bytes" :
              e.fn === "readable.flowing" ? t.kind === "bool" :
              t.kind === "object";
            const ok = def && def.arms.length === 2 &&
              def.arms.some(wantArm) && def.arms.some((a) => a.kind === "nullT");
            if (!ok) err(`libCall ${e.fn} must return its nullable union`, e.loc);
            break;
          }
          if (e.fn === "stream.prop") {
            if (e.type.kind !== "bool" && e.type.kind !== "f64") {
              err(`libCall stream.prop must be bool or f64, got ${e.type.kind}`, e.loc);
            }
            break;
          }
          if (!typeEquals(e.type, sig.result)) {
            err(`libCall ${e.fn} must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
          }
          break;
        }
        if (e.fn.startsWith("emitter.") && e.fn !== "emitter.setDefaultMax" &&
            e.fn !== "emitter.setDefaultMaxChk" &&
            e.fn !== "emitter.getDefaultMax" && e.fn !== "emitter.checkListener") {
          // Receiver: an emitter-hierarchy object (the %EventEmitter class
          // itself, or a class whose base chain reaches it). emitter.new
          // has no receiver — its RESULT is the bare emitter class.
          const isEmitterObject = (t: IrType | undefined): boolean => {
            if (t?.kind !== "object") return false;
            let name: string | undefined = t.className;
            while (name !== undefined) {
              if (name === RUNTIME_EMITTER_CLASS) return true;
              name = classes.get(name)?.base;
            }
            return false;
          };
          if (e.fn === "emitter.new") {
            if (e.type.kind !== "object" || e.type.className !== RUNTIME_EMITTER_CLASS) {
              err(`libCall emitter.new must return '%EventEmitter', got ${e.type.kind}`, e.loc);
            }
            break;
          }
          if (!isEmitterObject(e.args[0]?.type)) {
            err(`libCall ${e.fn} receiver must be an emitter-hierarchy object`, e.loc);
            break;
          }
          // The chaining forms return the receiver's own static class.
          if (e.fn === "emitter.on" || e.fn === "emitter.off" ||
              e.fn === "emitter.onDyn" || e.fn === "emitter.offDyn" ||
              e.fn === "emitter.onGen" || e.fn === "emitter.offGen" ||
              e.fn === "emitter.removeAllGen" ||
              e.fn === "emitter.onData" || e.fn === "emitter.onDataDyn" ||
              e.fn === "emitter.removeAll" || e.fn === "emitter.setMax" ||
              e.fn === "emitter.setMaxChk") {
            if (!typeEquals(e.type, e.args[0]!.type)) {
              err(`libCall ${e.fn} must return its receiver's type (the chaining 'this')`, e.loc);
            }
            // The listener slots carry closures (the dyn family's checked-
            // dynamic listener is table-checked; its adapter is a func).
            if ((e.fn === "emitter.on" || e.fn === "emitter.off" || e.fn === "emitter.onData") && e.args[2]?.type.kind !== "func") {
              err(`libCall ${e.fn} listener must be a func`, e.loc);
            }
            if ((e.fn === "emitter.onDyn" || e.fn === "emitter.onDataDyn") && e.args[3]?.type.kind !== "func") {
              err(`libCall ${e.fn} adapter must be a func`, e.loc);
            }
            break;
          }
          if (e.fn === "emitter.emitData") {
            const chunkT = e.args[2]?.type;
            const ok = chunkT !== undefined &&
              ((chunkT.kind === "bytes" && chunkT.elem === "u8") || chunkT.kind === "string");
            if (!ok) err(`libCall emitter.emitData chunk must be bytes<u8> or string`, e.loc);
            if (e.type.kind !== "bool") err(`libCall emitter.emitData must be bool`, e.loc);
            break;
          }
          if (e.fn === "emitter.countFn" && e.args[2]?.type.kind !== "func") {
            err(`libCall emitter.countFn listener must be a func`, e.loc);
            break;
          }
          if (e.fn === "emitter.emitError" && e.args[2]?.type.kind !== "object") {
            err(`libCall emitter.emitError payload must be an error-hierarchy object`, e.loc);
            break;
          }
          if (e.fn === "emitter.names") {
            const ok = e.type.kind === "array" && e.type.elem.kind === "string";
            if (!ok) err(`libCall emitter.names must return string[]`, e.loc);
            break;
          }
          if (e.fn === "emitter.listeners") {
            const ok = e.type.kind === "array" && e.type.elem.kind === "func";
            if (!ok) err(`libCall emitter.listeners must return a func array`, e.loc);
            break;
          }
          if (e.fn === "emitter.emit" || e.fn === "emitter.count" ||
              e.fn === "emitter.getMax" || e.fn === "emitter.ctor" ||
              e.fn === "emitter.countFn" || e.fn === "emitter.emitError") {
            if (!typeEquals(e.type, sig.result)) {
              err(`libCall ${e.fn} must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
            }
            break;
          }
        }
        if (e.fn === "error.ctor" || e.fn === "error.toString") {
          const recv = e.args[0];
          const wantErrorRoot = e.fn === "error.toString";
          const ok =
            recv &&
            isBuiltinErrorObject(recv.type) &&
            (!wantErrorRoot || (recv.type.kind === "object" && recv.type.className === "%Error"));
          if (!ok) {
            err(
              `libCall ${e.fn} receiver must be ${wantErrorRoot ? "'%Error'" : "a builtin error class"}`,
              e.loc,
            );
          }
        }
        if (e.fn === "fh.read" || e.fn === "fh.write" || e.fn === "fh.writeStr") {
          if (e.type.kind !== "promise" || e.type.inner.kind !== "record") err(`libCall ${e.fn} must be a promise of a record`, e.loc);
          break;
        }
        return true;
      }
  }
  return false;
}
