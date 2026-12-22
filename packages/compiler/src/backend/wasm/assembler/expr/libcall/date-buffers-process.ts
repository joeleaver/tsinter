/* Assembler part: walkExprValue's libCall arms for Date and
 * performance.now, typed-array and ArrayBuffer construction, Intl number
 * formatting, and process argv, env, stdout and stderr writes, exit and
 * the rejection hooks.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { STRING } from "../../../../../ir/nodes.js";
import { FD_STDERR, FD_STDOUT, HOST_STR_KIND_CWD, HOST_STR_KIND_PLATFORM } from "../../../abi.js";
import { DK, DYN_KIND } from "../../../dynb/layout.js";
import { typedCtorElem } from "../../../dyn-typed-ctor.js";
import type { BytesMarkKind } from "../../../bytes-mark.js";
import { Code } from "../../../code.js";
import { F64, I32 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallDateBuffersProcessPart = {
  /** walkExprValue's libCall arms for Date and performance.now,
   * typed-array and ArrayBuffer construction, Intl number formatting,
   * and process argv, env, stdout and stderr writes, exit and the
   * rejection hooks: a run of its if-chain (unit E10b cut it into
   * ordered segments). Returns false when none of them matched, and
   * walkExprValue tries the next segment. */
  walkLibCallDateBuffersProcess(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        // ── INC-25 pass P6 (design-number-v6.txt §5.5/§6.6/§7.6; CP1
        // cp1-plan-p6.txt e365032f + addendum bd77f800; CP1 ACK GO WITH
        // DELTA, five deltas folded). date.now/perf.now are pure ABI
        // reads (C-1/C-2); date.utc is pure (D-2); date.toISOString's
        // RangeError is duplicated at THIS call site rather than inside
        // date.ts's own helper (its own header comment says why); date.
        // parseGetTime's S069 fence is likewise emitter-owned, via
        // `fencedFlag()`, never nodes.ts's may-throw set (§1's own
        // constraint — six keys checked against validate.ts, none
        // widened).
        if (e.fn === "date.now") {
          code.call(this.wallClockFuncOrThrow());
          code.f64Floor();
          return;
        }
        if (e.fn === "perf.now") {
          code.call(this.nowFuncOrThrow());
          code.globalGet(this.perfT0Global());
          code.f64Sub();
          return;
        }
        if (e.fn === "date.utc") {
          for (const arg of e.args) this.walkExpr(arg);
          code.call(this.date.utcHelper());
          return;
        }
        if (e.fn === "date.toISOString") {
          this.walkExpr(e.args[0]!);
          const msLocal = this.acquireScratch(F64);
          code.localSet(msLocal);
          // Invalid time value: |ms| > 8.64e15, OR ms is NaN — the C's
          // own `!(fabs(ms) <= 8.64e15)` shape, which catches NaN
          // without an explicit isnan (a plain `>` would NOT: any
          // comparison against NaN is false, so `fabs(NaN) > X` is
          // false — the negated-<= form is required).
          code.localGet(msLocal);
          code.f64Abs();
          code.f64Const(8640000000000000);
          code.f64Le();
          code.i32Eqz();
          this.openIf();
          this.emitSetCellErrorLit("%RangeError", "RangeError", "Invalid time value", null);
          this.emitUnwind();
          this.close();
          code.localGet(msLocal);
          code.call(this.date.toISOHelper());
          this.releaseScratch(F64, msLocal);
          return;
        }
        // Item 10, PR 2: a typed-array constructor as a value, and a typed
        // array built from a dynamic value (dyn-typed-ctor.ts).
        if (e.fn === "typed.ctor") {
          const a = e.args[0]!;
          if (a.kind !== "strLit" || typedCtorElem(a.value) === undefined) throw new Error("emitter bug: typed.ctor without its name");
          code.call(this.dyn.bytesCtorFn(a.value, 3));
          return;
        }
        if (e.fn === "bytes.mark") {
          const k = e.args[1]!;
          if (k.kind !== "strLit" || (k.value !== "Buffer" && k.value !== "DataView")) throw new Error("emitter bug: bytes.mark without its kind");
          this.walkExpr(e.args[0]!);
          code.call(this.bytesMarks.markFn(k.value as BytesMarkKind));
          return;
        }
        if (e.fn === "bytes.isText" || e.fn === "bytes.text") {
          this.walkExpr(e.args[0]!);
          if (this.objectStreamsLive) {
            code.call(e.fn === "bytes.text" ? this.bytesText.strFn() : this.bytesText.isFn());
          } else {
            // No stream here hands over a string.
            code.drop();
            if (e.fn === "bytes.text") code.unreachable();
            else code.i32Const(0);
          }
          return;
        }
        if (e.fn === "typed.newFromDyn") {
          if (e.type.kind !== "bytes") throw new Error("emitter bug: typed.newFromDyn result is not a typed array");
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.typedCtor.newFromDyn(e.type.elem));
          this.emitPendingCheck();
          return;
        }
        // ArrayBuffer values (docs/design/arraybuffer.md).
        if (e.fn === "ab.new") {
          this.walkExpr(e.args[0]!);
          code.call(this.bytesB.abNewHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "ab.byteLength") {
          this.walkExpr(e.args[0]!);
          code.call(this.bytesB.abByteLengthHelper());
          return;
        }
        if (e.fn === "ab.slice") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.bytesB.abSliceHelper());
          return;
        }
        if (e.fn === "ab.view" || e.fn === "ab.bufferFrom") {
          for (const a of e.args) this.walkExpr(a);
          if (e.fn === "ab.bufferFrom") {
            code.call(this.bytesB.abBufferFromHelper());
          } else {
            if (e.type.kind !== "bytes") throw new Error("emitter bug: ab.view result is not a typed array");
            code.call(this.bytesB.abViewHelper(e.type.elem));
          }
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "ab.asView") {
          this.walkExpr(e.args[0]!);
          code.call(this.bytesB.abAsViewHelper());
          return;
        }
        if (e.fn === "date.tzOffsetMin") {
          this.walkExpr(e.args[0]!);
          code.call(this.date.tzOffsetMinHelper());
          return;
        }
        if (e.fn === "date.parseGetTime") {
          this.walkExpr(e.args[0]!);
          code.call(this.date.parseGetTimeHelper());
          code.globalGet(this.date.fencedFlag());
          this.openIf();
          this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, 'date.parseGetTime: this string is not one of the two modelled date formats (SEMANTICS.md S069) — the certificate-validity form ("Mon D HH:MM:SS YYYY GMT") or the strict ECMA date-time string format ("YYYY[-MM[-DD]][THH:mm[:ss[.sss]][Z|±HH:MM]]")'), "SC1090");
          this.emitUnwind();
          this.close();
          return;
        }
        if (e.fn === "intl.numFormatEnUs") {
          this.walkExpr(e.args[0]!);
          code.call(this.intlNumFormatEnUsHelper());
          return;
        }
        // ── end INC-25 P6 — all six keys wired ────────────────────────
        // ── end INC-25 P5 — all eight keys wired ──────────────────────
        // ── INC-26 P1 — the process host contract (design-host-v7.txt
        // §2.2-§2.5/§3.2, DECISIONS.md D2/D3, cp1-plan-p1.txt 70a46350) ──
        if (e.fn === "process.argv") {
          code.call(this.proc.ensureArgv());
          code.globalGet(this.proc.argvGlobalForRead());
          return;
        }
        if (e.fn === "process.cwd") {
          code.i32Const(HOST_STR_KIND_CWD);
          code.i32Const(0); // index is ignored for this kind
          code.call(this.proc.readHostStr());
          return;
        }
        if (e.fn === "process.platform") {
          code.i32Const(HOST_STR_KIND_PLATFORM);
          code.i32Const(0);
          code.call(this.proc.readHostStr());
          return;
        }
        if (e.fn === "process.envSet") {
          if (this.tzCallFunc !== null) {
            this.emitEnvWriteWithZone(code, e.args[0]!, e.args[1]!);
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.proc.envSet());
          return;
        }
        if (e.fn === "process.envUnset") {
          if (this.tzCallFunc !== null) {
            this.emitEnvWriteWithZone(code, e.args[0]!, null);
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(this.proc.envUnset());
          return;
        }
        if (e.fn === "process.envPairs") {
          code.call(this.proc.envPairs());
          return;
        }
        if (e.fn === "process.envGet") {
          // Result is the module's interned `string | undefined` union
          // (validate.ts's own comment: a documented PLACEHOLDER row, the
          // real check is the arm shape below) — the union-wrap decision
          // is made HERE, at the call site, exactly `error.code`'s own
          // precedent (this file, ~line 11395's shape): the lookup helper
          // (process.ts) only ever answers a NULLABLE string, never a
          // union, because the union's arm tags are a per-call-site fact
          // it has no business knowing.
          const unionId = e.type.kind === "union" ? e.type.unionId : null;
          if (unionId === null) {
            this.refuse("libCall:process.envGet:unexpected-result-shape", e.loc);
            code.unreachable();
            return;
          }
          const undefTag = this.undefinedArmTag(unionId);
          const strTag = this.unionArmTag(unionId, STRING);
          if (undefTag < 0 || strTag < 0) {
            this.refuse("libCall:process.envGet:unexpected-union-shape", e.loc);
            code.unreachable();
            return;
          }
          const strSt = this.unionArmStruct(unionId, strTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (strSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(this.proc.envGetLookup());
          const tmp = this.acquireScratch(this.strRef);
          code.localSet(tmp);
          code.localGet(tmp);
          code.refIsNull();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.undefGlobal());
          code.else_();
          code.i32Const(strTag);
          code.localGet(tmp);
          code.refAsNonNull();
          code.structNew(strSt);
          this.close();
          this.releaseScratch(this.strRef, tmp);
          return;
        }
        if (e.fn === "procStream.write") {
          // The stream value IS its fd: stage the text, flush to that fd
          // (the process.stdoutWrite/stderrWrite path), Node's constant
          // `true` for this synchronous runtime.
          this.walkExpr(e.args[1]!);
          const helpers = this.ensureHelpers();
          code.call(helpers.stage);
          this.walkExpr(e.args[0]!);
          code.i32TruncF64S();
          code.call(helpers.flush);
          code.i32Const(1);
          return;
        }
        if (e.fn === "process.stdoutWrite" || e.fn === "process.stderrWrite") {
          const fd = e.fn === "process.stdoutWrite" ? FD_STDOUT : FD_STDERR;
          this.walkExpr(e.args[0]!);
          const helpers = this.ensureHelpers();
          code.call(helpers.stage);
          code.i32Const(fd);
          code.call(helpers.flush);
          // Node's constant backpressure answer for this synchronous
          // runtime — the former C runtime's own stance, nodes.ts:3049's doc
          // comment.
          code.i32Const(1);
          return;
        }
        if (e.fn === "process.stdoutWriteBytes") {
          this.walkExpr(e.args[0]!);
          code.call(this.stageBytesHelper());
          code.i32Const(FD_STDOUT);
          code.call(this.ensureHelpers().flush);
          code.i32Const(1);
          return;
        }
        if (e.fn === "process.exit") {
          this.walkExpr(e.args[0]!); // f64 code
          code.call(this.toInt32Helper()); // ECMA ToInt32 — matches the
          // native lanes' own (int) cast on every in-range value the
          // corpus exercises; see cp1-plan-p1.txt §9's own note.
          const codeLocal = this.acquireScratch(I32);
          code.localSet(codeLocal);
          if (this.usesExitCode) {
            // Node's process.exit(code): exitCode = code first (a bare
            // exit() passes the held code, the same value), the 'exit'
            // listeners run, then the exit status is the exitCode they
            // leave (0 when one cleared it).
            const g = this.exitCodeGlobals();
            code.localGet(codeLocal);
            code.globalSet(g.val);
            code.i32Const(1);
            code.globalSet(g.set);
          }
          code.localGet(codeLocal);
          code.call(this.proc.exitDrainHelper());
          if (this.usesExitCode) {
            const g = this.exitCodeGlobals();
            code.globalGet(g.set);
            code.ifResult(I32);
            code.globalGet(g.val);
            code.else_();
            code.i32Const(0);
            code.end();
            code.localSet(codeLocal);
          }
          // P1-R2: this is the one drain site whose CODE is EXPLICIT —
          // Node's measured rule keeps it unchanged even when a listener
          // threw (process.exit(3) + throwing listener -> exit 3, the
          // listener's error still printed). exitDrainHelper's non-fatal
          // branch left that error in the cell rather than restoring
          // "nothing pending" over it; render it (no trap — a trap has no
          // code to hand the `exit` import) and still exit with codeLocal.
          const exc = this.exc();
          code.globalGet(exc.kindG);
          code.i32Const(0);
          code.i32Ne();
          code.ifVoid();
          code.call(this.renderUncaughtHelper());
          code.end();
          code.localGet(codeLocal);
          code.call(this.exitFuncOrThrow());
          code.unreachable(); // defensive: exit must not return (abi.ts §2.5)
          this.releaseScratch(I32, codeLocal);
          return;
        }
        if (e.fn === "process.onExit") {
          const cbType = e.args[0]!.type;
          if (cbType.kind !== "func") {
            this.refuse("libCall:process.onExit:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          // This arm reads cbType.params.length directly and dispatches
          // through TWO FIXED, non-rest synthetic shapes (process.ts's
          // oneArgClosPair/zeroArgClosPair) — never through closSigFor. A
          // rest-marked callback here used to fall through to an illegal-
          // cast trap with no diagnostic; refused by name now, before
          // `shape` is ever computed.
          if (cbType.rest === true) {
            this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", e.loc);
            code.unreachable();
            return;
          }
          const shape = cbType.params.length; // 0 or 1 (validate.ts's own <= 1 check)
          this.walkExpr(e.args[0]!); // cb — upcasts to the shared eq field on call
          code.i32Const(shape);
          this.walkExpr(e.args[1]!); // once
          code.call(this.proc.onExitAppend());
          return;
        }
        if (e.fn === "process.offExit") {
          this.walkExpr(e.args[0]!);
          code.call(this.proc.offExitRemove());
          return;
        }
        // ── INC-26 P1, §3F — the DYN-typed rejection listeners. MAY_THROW
        // (nodes.ts's own seed list): a non-function `listener` argument
        // throws Node's own message shape, measured directly against
        // this session's Node (mtEnqueueDynHelper's own precedent, "the
        // callback" -> "the listener" is the only difference). ──────────
        if (e.fn === "process.onUnhandledRejection" || e.fn === "process.onRejectionHandled") {
          this.walkExpr(e.args[0]!); // the dyn callback
          const cbLocal = this.acquireScratch(this.dyn.dynRef());
          code.localSet(cbLocal);
          code.localGet(cbLocal);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.FUNC);
          code.i32Ne();
          this.openIf();
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (cc) => {
              this.pushStrLitInto(cc, 'The "listener" argument must be of type function. Received ');
              cc.localGet(cbLocal);
              cc.call(this.dyn.specificType());
              cc.call(this.concatHelper());
            },
            "ERR_INVALID_ARG_TYPE",
          );
          this.emitUnwind();
          this.close();
          code.localGet(cbLocal);
          this.walkExpr(e.args[1]!); // once
          if (e.fn === "process.onUnhandledRejection") code.call(this.proc.onUnhandledRejectionAppend());
          else code.call(this.proc.onRejectionHandledAppend());
          this.releaseScratch(this.dyn.dynRef(), cbLocal);
          return;
        }
        if (e.fn === "process.offUnhandledRejection") {
          // NOT MAY_THROW (nodes.ts's own doc comment: "removal by
          // identity, no callable check needed on remove") — a
          // non-function argument simply matches nothing and no-ops,
          // exactly `offExit`'s own stance.
          this.walkExpr(e.args[0]!);
          code.call(this.proc.offUnhandledRejectionRemove());
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallDateBuffersProcess: (typeof libCallDateBuffersProcessPart)["walkLibCallDateBuffersProcess"];
  }
}
