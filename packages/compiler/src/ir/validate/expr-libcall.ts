/* checkExpr segment: libCall (its per-function chain is in libcall-*.ts). */
import { type IrExpr, typeEquals } from "../nodes.js";
import type { CheckCx } from "./context.js";
import { checkLibCallArgsHttp } from "./libcall-args-http.js";
import { checkLibCallChildErrors } from "./libcall-child-errors.js";
import { checkLibCallServersFs } from "./libcall-servers-fs.js";
import { checkLibCallStreams } from "./libcall-streams.js";
import { LIB_FN_SIGS } from "./sigs.js";

/** checkExpr's libCall: arity and argument types against LIB_FN_SIGS, then
 * the per-function checks (the libcall-*.ts chain segments), then the result. */
export function checkLibCallExpr(cx: CheckCx, e: IrExpr): void {
  const { err, expectType, checkExpr } = cx;
  switch (e.kind) {
      case "libCall": {
        const sig = LIB_FN_SIGS[e.fn];
        if (!sig) {
          err(`libCall of unknown library function "${e.fn as string}"`, e.loc);
          break;
        }
        if ((e.fn === "buffer.fromStr") !== (e.bytesKind !== undefined)) {
          err(`libCall ${e.fn} ${e.bytesKind === undefined ? "without" : "with"} a kind of bytes result`, e.loc);
        }
        // emitter.emit is variadic: (recv, name) plus the event's tuple.
        // The stream constructors (trailing option callbacks), write/end
        // (the optional chunk/cb tail), and unpipe (the optional
        // destination) admit a longer list the same way.
        const variadic =
          e.fn === "emitter.emit" || e.fn === "emitter.emitGen" ||
          e.fn === "readable.new" || e.fn === "writable.new" ||
          e.fn === "duplex.new" || e.fn === "transform.new" ||
          e.fn === "passthrough.new" ||
          e.fn === "readable.init" || e.fn === "writable.init" ||
          e.fn === "duplex.init" || e.fn === "transform.init" ||
          e.fn === "passthrough.init" ||
          e.fn === "readable.initDyn" || e.fn === "writable.initDyn" ||
          e.fn === "duplex.initDyn" || e.fn === "transform.initDyn" ||
          e.fn === "passthrough.initDyn" ||
          e.fn === "stream.pipeline" || e.fn === "stream.pipelineDyn" ||
          e.fn === "sp.pipeline" ||
          e.fn === "writable.write" ||
          e.fn === "writable.writeStr" || e.fn === "writable.writeU" ||
          e.fn === "writable.end" ||
          e.fn === "readable.unpipe" ||
          e.fn === "math.hypot" || e.fn === "console.call";
        if (variadic
          ? e.args.length < sig.argTypes.length
          : e.args.length !== sig.argTypes.length) {
          err(`libCall ${e.fn}: ${e.args.length} args, expected ${sig.argTypes.length}`, e.loc);
        }
        e.args.forEach((a, i) => {
          checkExpr(a);
          const want = sig.argTypes[i];
          if (want) expectType(a, want, `libCall ${e.fn} arg ${i}`);
        });
        if (!checkLibCallArgsHttp(cx, e)) break;
        if (!checkLibCallServersFs(cx, e)) break;
        if (!checkLibCallChildErrors(cx, e)) break;
        if (!checkLibCallStreams(cx, e, sig)) break;
        if (!typeEquals(e.type, sig.result)) {
          err(`libCall ${e.fn} must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
        }
        break;
      }
  }
}
