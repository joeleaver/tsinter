/* Assembler part: walkExprValue's libCall arms for Node error codes and
 * thrown errors, RegExp construction and escape, the TDZ check, console
 * and undefined global reads.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { foldRegexNew } from "../../../regex-fold.js";
import { Code } from "../../../code.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallErrorsRegexPart = {
  /** walkExprValue's libCall arms for Node error codes and thrown errors,
   * RegExp construction and escape, the TDZ check, console and undefined
   * global reads: a run of its if-chain (unit E10b cut it into ordered
   * segments). Returns false when none of them matched, and
   * walkExprValue tries the next segment. */
  walkLibCallErrorsRegex(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        if (e.fn === "error.syscall" || e.fn === "error.errno") {
          this.emitErrorSysMember(code, e);
          return;
        }
        if (e.fn === "error.code") {
          // PASS 2 (stream increment 22): `err.code` on an Error-rooted
          // receiver (lowering/builtins/extra-properties.ts's lowerErrorCodeProperty) — the
          // `%code` slot every Error-hierarchy struct shares at field
          // index 3 (this.exc()'s own layout comment: "vt, name,
          // message, and the %code slot (null = absent)" — an OPEN
          // struct, so reading field 3 through the %Error base type
          // works for any subclass value too, WasmGC's ordinary
          // open-struct subtyping). 2630's `(e as NodeJS.ErrnoException).
          // code` is the first claim this tier reaches it from. Boxes
          // into the string|undefined union exactly like `readable.
          // flowing`'s own nullable-to-union pattern (this file's
          // established precedent), just a string arm instead of bool.
          if (e.type.kind !== "union") {
            this.refuse("libCall:error.code:non-union-type", e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const undefTag = def.arms.findIndex((a) => a.kind === "undefinedT");
          const strTag = def.arms.findIndex((a) => a.kind === "string");
          if (undefTag < 0 || strTag < 0) {
            this.refuse("libCall:error.code:unexpected-union-shape", e.loc);
            code.unreachable();
            return;
          }
          const strSt = this.unionArmStruct(unionId, strTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          const errInfo = this.classInfo("%Error", e.loc);
          if (strSt === null || unionVal === null || errInfo === null) {
            code.unreachable();
            return;
          }
          const recvVal = this.classes.ref(errInfo);
          const recv = this.acquireScratch(recvVal);
          this.walkExpr(e.args[0]!);
          code.localSet(recv);
          code.localGet(recv);
          code.structGet(errInfo.struct, 3);
          code.refIsNull();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.unitGlobal(undefTag));
          code.else_();
          code.i32Const(strTag);
          code.localGet(recv);
          code.structGet(errInfo.struct, 3);
          code.refAsNonNull();
          code.structNew(strSt);
          this.close();
          this.releaseScratch(recvVal, recv);
          return;
        }
        if (e.fn === "error.nodeThrow") {
          // PASS 2 (stream increment 22): an always-throwing Node-parity
          // error expression (lowerer.ts's `nodeThrowExpr` — kind 0/1/2 =
          // Error/TypeError/RangeError, an empty code meaning no code
          // slot). Previously unimplemented on this backend entirely (no
          // corpus program claimed by this tier had reached it yet);
          // 2628's construction-time and push-time ERR_UNKNOWN_ENCODING
          // throws are the first to need it. Mirrors the STATEMENT-level
          // "runtimeFence"/"throw" cases exactly (emitSetCellErrorLit +
          // emitUnwind) — the wasm mechanics (branch to the innermost
          // try-handler, or return a placeholder with no handler) are
          // identical in expression position: nothing pushes a value here
          // because the branch/return makes whatever the caller emits
          // next unreachable code, which wasm's own validator accepts
          // regardless of type (the SAME reasoning this file's `throw`
          // statement case already relies on).
          const kindArg = e.args[0]!;
          const codeArg = e.args[1]!;
          const msgArg = e.args[2]!;
          if (kindArg.kind !== "numLit" || codeArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: error.nodeThrow kind/code args must be compile-time literals (nodeThrowExpr's own construction)");
          }
          const className = kindArg.value === 0 ? "%Error" : kindArg.value === 1 ? "%TypeError" : "%RangeError";
          const name = kindArg.value === 0 ? "Error" : kindArg.value === 1 ? "TypeError" : "RangeError";
          const codeLit = codeArg.value === "" ? null : codeArg.value;
          if (msgArg.kind === "strLit") {
            this.emitSetCellErrorLit(className, name, msgArg.value, codeLit);
          } else {
            // A RUNTIME-rendered message (board #239: Buffer.alloc's
            // ERR_OUT_OF_RANGE "Received <n>" tail) — the argTypeThrow
            // mechanics just below, the message walked in place.
            this.emitSetCellError(code, className, name, () => this.walkExpr(msgArg), codeLit);
          }
          this.emitUnwind();
          return;
        }
        if (e.fn === "error.argTypeThrow") {
          // PASS 2b (stream increment 22, board #26): the compiler-
          // resolved ERR_INVALID_ARG_TYPE throw with a RUNTIME-rendered
          // "Received" tail — lowerStreamArg's argTypeThrow closure
          // (lowering/stream/module-calls.ts, pipeline/finished's stage-arg ladders) and
          // lowering/events/methods.ts's EventEmitter target-type check are both
          // reachable here; lowering/server/net-module.ts's two call sites sit behind
          // Joe's standing net.* deferral and have never reached this
          // arm in practice. Same mechanics as error.nodeThrow just
          // above: the branch/return makes whatever follows unreachable
          // code, which wasm's validator accepts regardless of type.
          // name/expected are compile-time literals (lowerStreamArg's own
          // construction — PIPELINE_STAGE_EXPECTED etc. are fixed per
          // call site); `got` is the one runtime piece, rendered by
          // dyn.ts's specificType(). The C lane's scr_throw_arg_type is
          // the byte-for-byte template this ports: `The "%s" argument
          // must be %s. Received %s` (scr_json.c).
          const nameArg = e.args[0]!;
          const expectedArg = e.args[1]!;
          const gotArg = e.args[2]!;
          if (nameArg.kind !== "strLit" || expectedArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: error.argTypeThrow's name/expected args must be compile-time literals (lowerStreamArg's own construction)");
          }
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (c) => {
              this.pushStrLitInto(c, `The "${nameArg.value}" argument must be ${expectedArg.value}. Received `);
              this.walkExpr(gotArg);
              c.call(this.dyn.specificType());
              c.call(this.concatHelper());
            },
            "ERR_INVALID_ARG_TYPE",
          );
          this.emitUnwind();
          return;
        }
        if (e.fn === "error.propTypeThrow") {
          // INC-29 U1: the PROPERTY twin of error.argTypeThrow — Node's
          // ERR_INVALID_ARG_TYPE for a dotted name ("The "options.host"
          // property must be ..."), compiler-resolved by lowering/server/'s
          // option-bag ladders (and lower-dgram.ts's), the runtime piece
          // again dyn.ts's specificType().
          const nameArg = e.args[0]!;
          const expectedArg = e.args[1]!;
          const gotArg = e.args[2]!;
          if (nameArg.kind !== "strLit" || expectedArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: error.propTypeThrow's name/expected args must be compile-time literals");
          }
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (c) => {
              this.pushStrLitInto(c, `The "${nameArg.value}" property must be ${expectedArg.value}. Received `);
              this.walkExpr(gotArg);
              c.call(this.dyn.specificType());
              c.call(this.concatHelper());
            },
            "ERR_INVALID_ARG_TYPE",
          );
          this.emitUnwind();
          return;
        }
        if (e.fn === "regex.new") {
          // P5 (design §7.6): THE CONSTANT-FOLDER first — both args are
          // always present and string-typed by construction (lower-
          // classes.ts's own strArg: a missing flags argument becomes an
          // explicit `""` strLit, never "dynamic"; a non-string arg is
          // already refused at LOWERING time via noLowering, never
          // reaches here), but need not be strLit THEMSELVES any more —
          // foldRegexArg additionally resolves strConcat, a provably-
          // const global varRef, and regexp.escape(<foldable>).
          const patternArg = e.args[0]!;
          const flagsArg = e.args[1]!;
          const foldedPattern = this.foldRegexArg(patternArg);
          const foldedFlags = this.foldRegexArg(flagsArg);
          if (!foldedPattern.ok || !foldedFlags.ok) {
            // Unit P1: an argument known only at run time compiles at run
            // time — regex-compiler.ts's %w.rec.compile builds the same
            // %w.re.Regex the folded path embeds, or leaves a V8
            // SyntaxError / a named fence (SEMANTICS.md S102) to throw.
            this.emitRuntimeRegexNew(
              () => this.walkExpr(patternArg),
              () => this.walkExpr(flagsArg),
            );
            return;
          }
          // Both resolved to concrete text: the run-time compiler runs over
          // them at build time (regex-fold.ts / regex-buildtime.ts) and
          // this case turns its outcome into code. Not interned (design
          // §7.5's own named non-requirement) — regexConstruct emits a
          // fresh %w.re.Regex struct on every evaluation, matching `new
          // RegExp("a") !== new RegExp("a")`.
          const folded = foldRegexNew(foldedPattern.value, foldedFlags.value);
          if (folded.kind === "refuse") {
            this.refuse(`libCall:regex.new:${folded.key}`, e.loc);
            code.unreachable();
            return;
          }
          if (folded.kind === "syntax") {
            // §5.5(B): NOT refusable (2284's own assert.throws(...,
            // SyntaxError) requires the throw to actually happen and be
            // caught) — a constant-folded throw of V8's exact message.
            this.emitSetCellError(code, "%SyntaxError", "SyntaxError", (c) => this.pushStrLitInto(c, folded.message), null);
            this.emitUnwind();
            return;
          }
          if (folded.kind === "fence") {
            // A pattern outside the tier throws S102's named fence Error at
            // the call, exactly as the run-time compiler would for the same
            // texts — not a build refusal: Node builds this regex, and a
            // call that never runs must not cost the program its build.
            this.emitSetCellErrorCoded(
              code,
              "%Error",
              "Error",
              (c) => this.pushStrLitInto(c, folded.message),
              (c) => this.pushStrLitInto(c, folded.code),
            );
            this.emitUnwind();
            return;
          }
          this.regex.regexConstruct(code, folded.source, folded.flags, folded.bytes, folded.captureCount, folded.groupNames);
          return;
        }
        if (e.fn === "regexp.escape") {
          // The GENERAL runtime case (design §7.6's own "not a second
          // algorithm"): foldRegexArg's own libCall branch already
          // handles regexp.escape(<foldable string>) at COMPILE TIME
          // (regexp-escape.ts's escapeRegExpText) when it appears as a
          // regex.new argument — this case is the one that actually
          // reaches a DYNAMIC string value at runtime (2367's own `dyn`
          // usage: `RegExp.escape(dyn)` over an array-indexed string,
          // never foldable), via %w.re.escape's own wasm-instruction
          // reimplementation of the identical classification.
          this.walkExpr(e.args[0]!);
          code.call(this.regex.escapeHelper());
          return;
        }
        if (e.fn === "global.tdzCheck") {
          // The module TDZ guard (board #265): args[0] is the binding's
          // i32 init flag, args[1] its name literal. A zero flag throws
          // Node's exact catchable ReferenceError — the boxed-local TDZ
          // site's emitSetCellErrorLit + emitUnwind, inside the branch,
          // so the initialized path is one global.get + br_if-shaped test.
          const nameArg = e.args[1]!;
          if (nameArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: global.tdzCheck's name arg must be a compile-time literal");
          }
          this.walkExpr(e.args[0]!);
          code.i32Eqz();
          this.openIf();
          this.emitSetCellErrorLit("%Error", "ReferenceError", `Cannot access '${nameArg.value}' before initialization`, null);
          this.emitUnwind();
          this.close();
          return;
        }
        if (e.fn.startsWith("console.")) {
          this.consoleSwap.emit(e.fn, e.args, e.loc);
          return;
        }
        if (e.fn === "global.undefRead") {
          // INC-25 rider R0 (design-number-v4.txt f7327c29, §7.2/§6.5): a
          // read of an ambient `declare`d binding NOTHING defines — Node
          // erases the declaration entirely, so the access throws Node's
          // own catchable ReferenceError "<name> is not defined". args[0]
          // is always a compile-time strLit (the four frontend sites
          // that construct this libCall — lowering/exprs/expr-ident.ts, lower-
          // namespaces.ts's nsUndefRead, lower-enums.ts's two sites —
          // never build it any other way). Exactly the TDZ site's shape
          // (:9121) at a different message: emitSetCellErrorLit + a
          // literal message, then emitUnwind. Nothing is pushed for the
          // typed-dummy result (nodes.ts:3199-3204, "the value never
          // exists") — the SAME never-materialized precedent as
          // error.nodeThrow (:10969): emitUnwind's branch/return makes
          // whatever the caller emits next unreachable code, which
          // wasm's validator accepts regardless of stack shape. Axis 4
          // (the callee throws before its call's arguments evaluate)
          // needs no special handling here either, but not for the
          // reason a first read of callValue suggests: for a call
          // rooted at an ambient name (`mystery(arg())`), lowering/calls/call-early.ts
          // ambientUndefVarRootOf's check near the TOP of lowerCallInner
          // fires FIRST and replaces the WHOLE call expression
          // with this libCall directly — `arg()` is never lowered into
          // IR at all, so there is no argument-walking code for the
          // backend to ever run (measured directly: disabling the
          // LATER ambientUndefinedFnSymbolOf shortcut in lowering/calls/call-declared.ts
          // changes nothing, because ambientUndefVarRootOf already
          // claimed the call before that point is ever reached).
          const nameArg = e.args[0]!;
          if (nameArg.kind !== "strLit") {
            throw new Error(
              "wasm emitter bug: global.undefRead's name arg must be a compile-time literal (the frontend's own construction)",
            );
          }
          this.emitSetCellErrorLit("%Error", "ReferenceError", `${nameArg.value} is not defined`, null);
          this.emitUnwind();
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallErrorsRegex: (typeof libCallErrorsRegexPart)["walkLibCallErrorsRegex"];
  }
}
