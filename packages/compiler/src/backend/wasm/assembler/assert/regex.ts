/* Assembler part: node:assert with a RegExp, the last libCall segment
 * (assert.match, assert.throwsRegex, assert.regexErrTest), whose
 * default refuses an `assert.*` libCall no segment claims.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { RE_HEADER_REGISTER_COUNT } from "../../regex-opcodes.js";
import { I32, type ValType } from "../../module.js";
import { ERR_NAME, ERR_MESSAGE } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const assertRegexPart = {
  /** node:assert with a RegExp, the last segment of emitAssertLibCall:
   * assert.match, assert.throws with a RegExp, and a RegExp tested
   * against a thrown error. Its default refuses any other `assert.*`
   * libCall and returns false for the rest. */
  emitAssertRegexCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      // (input, regex, negate, msg, hasMsg) -> void. assert.match/
      // doesNotMatch — ONE libCall for both spellings (lower-assert.ts's
      // own lowerAssertMatch, ALREADY LANDED in an earlier increment;
      // only this wasm case was ever missing): `negate` selects the
      // generated lead-in text and is ALWAYS a compile-time boolLit (the
      // ONE producer of this libCall bakes it in directly), matching the
      // SAME "must be compile-time" contract assert.shapeStr's own keyId
      // arg already established.
      //
      // BOTH of INC-24 P6's own "corrected error arms" (a non-string
      // input; a non-regex pattern) are STRUCTURALLY UNREACHABLE here —
      // measured directly (three source shapes: an explicit cast on the
      // pattern, an explicit cast on the input, and an any-typed flow
      // wrapper — the last refuses TWICE, SC2020 AND SC1101 together):
      // lowerAssertMatch's own `lowerExprExpecting(..., STRING)` and
      // `re.type.kind !== "regex"` checks refuse at the frontend, by
      // name, before any libCall reaches this switch at all. MEASURED ON
      // THE BUILT SUBJECT (this case landed) — the base's own blanket
      // "libCall:assert.match" refusal (the case didn't exist yet) masks
      // these frontend diagnostics, a hazard caught by team-lead's own
      // review; the refusal pins below assert the built-subject codes,
      // not the masked ones. BY DESIGN, this case therefore emits NO
      // runtime type check for either arm — it relies entirely on the
      // frontend's own type-level guarantee that input is STRING and
      // pattern is REGEX by the time a call reaches here. If that
      // frontend boundary ever moves, THIS case is what silently breaks
      // (no handler, no diagnostic) — the refusal pins below exist to
      // notice exactly that, not to document dead code.
      //
      // F5-CONSISTENT VALUE-PATH TRAP (INC-24 P6, brief-p6-v2 §5):
      // MEASURED directly against live Node — assert.match/doesNotMatch
      // DOES advance lastIndex for a value-path GLOBAL or STICKY regex
      // (a second call with the SAME regex value fails where the first
      // passed; the discriminating shape, not just lastIndex moving).
      // This tier has no lastIndex field on any regex value, so the
      // SAME S003-amendment class this pass's own {test,exec,match}
      // guard already covers applies here too — a NEW reaching path
      // into an ALREADY-registered divergence, not a new one. LITERAL
      // receivers are EXCLUDED exactly as replace()'s own non-global
      // guard excludes them (`e.args[1]!.kind !== "regexLit"` below,
      // mirroring SEMANTICS.md's own S003 amendment text precisely,
      // including its own reasoning: Node builds a fresh RegExp per
      // literal evaluation, this tier interns one immortal with no
      // lastIndex field, so NEITHER side has state to carry between two
      // literal-spelled calls even in a loop).
      case "assert.match": {
        const strRefT = this.strRef;
        const regexRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
        const bcRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.bcType };

        const inputLocal = this.acquireScratch(strRefT);
        this.walkExpr(e.args[0]!);
        code.localSet(inputLocal);

        const reLocal = this.acquireScratch(regexRefT);
        this.walkExpr(e.args[1]!);
        code.localSet(reLocal);

        const bcLocal = this.acquireScratch(bcRefT);
        code.localGet(reLocal);
        code.structGet(this.regex.regexType, 2); // bytecode
        code.localSet(bcLocal);


        // registerCount+captureCount sizing, exactly regexIntrinsic:test's
        // own pattern (emitter.ts's own "test" case, above).
        const countLocal = this.acquireScratch(I32);
        code.localGet(bcLocal);
        code.i32Const(RE_HEADER_REGISTER_COUNT);
        code.call(this.regexInterp.readU8());
        code.i32Const(1);
        code.i32Add();
        code.i32Const(1);
        code.i32ShrU();
        code.localGet(reLocal);
        code.structGet(this.regex.regexType, 3); // captureCount
        code.i32Add();
        code.localSet(countLocal);

        const matchedLocal = this.acquireScratch(I32);
        // Board #301: Node's assert.match is RegExpPrototypeExec — it
        // reads and writes a global or sticky regex's lastIndex, modelled
        // now (bexec), so the value-path trap is gone.
        code.localGet(reLocal);
        code.localGet(inputLocal);
        code.localGet(reLocal);
        code.call(this.regexState.capNew());
        code.call(this.regexState.bexec());
        code.localSet(matchedLocal);
        this.releaseScratch(I32, countLocal);
        this.releaseScratch(bcRefT, bcLocal);

        const negateExpr = e.args[2]!;
        if (negateExpr.kind !== "boolLit") {
          throw new Error(
            "wasm emitter bug: assert.match's negate arg must be a compile-time literal (lower-assert.ts's own construction)",
          );
        }
        const negated = negateExpr.value;

        // holds = matched !== negated (negated false: holds means
        // MATCHED; negated true: holds means it did NOT match).
        code.localGet(matchedLocal);
        code.i32Const(negated ? 1 : 0);
        code.i32Xor(); // holds
        code.i32Eqz(); // !holds
        this.releaseScratch(I32, matchedLocal);
        this.openIf(); // !holds -> assertion failure
        const msgLocal = this.acquireScratch(strRefT);
        this.walkExpr(e.args[3]!);
        code.localSet(msgLocal);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[4]!);
        code.localSet(hasMsgLocal);

        code.localGet(hasMsgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        this.openIfResult(strRefT);
        code.localGet(msgLocal);
        code.else_();
        // The generated message (§6.4, byte-exact): lead-in text
        // (selected by `negated`, compile-time) + the regex rendered
        // /source/flags (RegexBuilder.inspectHelper(), P5's own
        // insp.regex mechanism — REUSED, not re-derived) + the literal
        // ". Input:\n\n" + the input rendered through Node's own quote
        // ladder (%w.insp.str — REUSED) + a trailing "\n".
        this.pushStrLitInto(
          code,
          negated
            ? "The input was expected to not match the regular expression "
            : "The input did not match the regular expression ",
        );
        code.localGet(reLocal);
        code.call(this.regex.inspectHelper());
        code.call(this.concatHelper());
        this.pushStrLitInto(code, ". Input:\n\n");
        code.call(this.concatHelper());
        code.localGet(inputLocal);
        code.call(this.insp.str());
        code.call(this.concatHelper());
        this.pushStrLitInto(code, "\n");
        code.call(this.concatHelper());
        this.close();
        const finalMsgLocal = this.acquireScratch(strRefT);
        code.localSet(finalMsgLocal);
        this.releaseScratch(strRefT, msgLocal);
        this.emitSetCellError(code, "%Error", "AssertionError", (c) => c.localGet(finalMsgLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(strRefT, finalMsgLocal);
        this.close();

        this.releaseScratch(regexRefT, reLocal);
        this.releaseScratch(strRefT, inputLocal);
        return true;
      }
      // (regex, err, msg, hasMsg, isLiteral) -> void. assert.throws(fn,
      // regex) / assert.rejects(fn, regex) mismatch — the caught error
      // did not match. Node tests `regex.test(String(error))`, so this
      // REUSES EXACTLY assert.match's own regex-exec-and-message
      // machinery (case above) against a COMPUTED "input" — String
      // (error), built inline below from the caught %Error struct's own
      // name/message fields (`${name}: ${message}`, or bare `${name}`
      // when message is empty — MEASURED against live Node, confirmed
      // .name-based not .constructor.name-based, matching throwsMismatch's
      // own comment above; NOT errToStrHelper's format below, which
      // appends a "[CODE]" bracket that Error.prototype.toString() itself
      // never does — that helper renders a DIFFERENT thing, util.inspect's
      // own header line, not this).
      //
      // ALWAYS a "must match" test — this libCall has no negate arg (no
      // regex form of assert.doesNotThrow exists in this tier's IR).
      //
      // Same F5-consistent value-path trap as assert.match (comment
      // above); the regex is arg 0 here, not arg 1. UNLIKE assert.match,
      // this call sits inside a %assert.throws.N helper the frontend
      // DEDUPES/SHARES across every call site with the same (mode,
      // recvType, "regex") signature — the wasm case can never recover
      // "was THIS call site's regex a literal" from e.args[0]'s own IR
      // kind (always a wrapper-parameter ref there). isLiteral (arg 4)
      // carries that fact through as an explicit RUNTIME i32 instead,
      // computed per call site by assert/throws-expected.ts. A REAL bug this
      // pass's own F5 safe-controls unit pin caught directly (the
      // original `e.args[0]!.kind !== "regexLit"` compile-time check was
      // always true here, over-trapping every literal call) before this
      // fix.
      case "assert.throwsRegex": {
        const errT = this.exc().errT;
        const errRefT: ValType = { kind: "ref", nullable: true, typeIndex: errT };
        const strRefT = this.strRef;
        const regexRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
        const bcRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.bcType };

        const reLocal = this.acquireScratch(regexRefT);
        this.walkExpr(e.args[0]!);
        code.localSet(reLocal);

        const errLocal = this.acquireScratch(errRefT);
        this.walkExpr(e.args[1]!);
        code.localSet(errLocal);

        const msgLocal = this.acquireScratch(strRefT);
        this.walkExpr(e.args[2]!);
        code.localSet(msgLocal);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[3]!);
        code.localSet(hasMsgLocal);

        // String(error): name, or "name: message" when message is
        // non-empty (mirrors throwsMismatch's own ERR_MESSAGE/arrayLen
        // emptiness check above; concatHelper REUSED as in assert.match).
        const stringifiedLocal = this.acquireScratch(strRefT);
        code.localGet(errLocal);
        code.structGet(errT, ERR_MESSAGE);
        code.arrayLen();
        this.openIfResult(strRefT);
        code.localGet(errLocal);
        code.structGet(errT, ERR_NAME);
        this.pushStrLitInto(code, ": ");
        code.call(this.concatHelper());
        code.localGet(errLocal);
        code.structGet(errT, ERR_MESSAGE);
        code.call(this.concatHelper());
        code.else_();
        code.localGet(errLocal);
        code.structGet(errT, ERR_NAME);
        this.close();
        code.localSet(stringifiedLocal);

        const isLiteralLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[4]!);
        code.localSet(isLiteralLocal);

        const bcLocal = this.acquireScratch(bcRefT);
        code.localGet(reLocal);
        code.structGet(this.regex.regexType, 2); // bytecode
        code.localSet(bcLocal);

        code.localGet(isLiteralLocal);
        this.releaseScratch(I32, isLiteralLocal);
        code.i32Eqz();
        this.openIf(); // !isLiteral -> value path, guard needed
        // (board #301: lastIndex is modelled — the value-path trap is gone)
        this.close();

        const countLocal = this.acquireScratch(I32);
        code.localGet(bcLocal);
        code.i32Const(RE_HEADER_REGISTER_COUNT);
        code.call(this.regexInterp.readU8());
        code.i32Const(1);
        code.i32Add();
        code.i32Const(1);
        code.i32ShrU();
        code.localGet(reLocal);
        code.structGet(this.regex.regexType, 3); // captureCount
        code.i32Add();
        code.localSet(countLocal);

        const matchedLocal = this.acquireScratch(I32);
        // Board #301: RegExpPrototypeExec, lastIndex-aware (assert.match's).
        code.localGet(reLocal);
        code.localGet(stringifiedLocal);
        code.localGet(reLocal);
        code.call(this.regexState.capNew());
        code.call(this.regexState.bexec());
        code.localSet(matchedLocal);
        this.releaseScratch(I32, countLocal);
        this.releaseScratch(bcRefT, bcLocal);

        code.localGet(matchedLocal);
        code.i32Eqz(); // !matched -> failure (no negate arg on this libCall)
        this.releaseScratch(I32, matchedLocal);
        this.openIf();

        code.localGet(hasMsgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        this.openIfResult(strRefT);
        code.localGet(msgLocal);
        code.else_();
        // Same generated-message shape as assert.match's own failure
        // message (comment above) — always the "did not match" lead-in
        // (no negated form exists here), against the COMPUTED
        // String(error) instead of a plain input.
        this.pushStrLitInto(code, "The input did not match the regular expression ");
        code.localGet(reLocal);
        code.call(this.regex.inspectHelper());
        code.call(this.concatHelper());
        this.pushStrLitInto(code, ". Input:\n\n");
        code.call(this.concatHelper());
        code.localGet(stringifiedLocal);
        code.call(this.insp.str());
        code.call(this.concatHelper());
        this.pushStrLitInto(code, "\n");
        code.call(this.concatHelper());
        this.close();
        const finalMsgLocal = this.acquireScratch(strRefT);
        code.localSet(finalMsgLocal);
        this.releaseScratch(strRefT, msgLocal);
        this.emitSetCellError(code, "%Error", "AssertionError", (c) => c.localGet(finalMsgLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(strRefT, finalMsgLocal);
        this.close();

        this.releaseScratch(strRefT, stringifiedLocal);
        this.releaseScratch(errRefT, errLocal);
        this.releaseScratch(regexRefT, reLocal);
        return true;
      }
      // (regex, err, isLiteral) -> bool. doesNotReject's own regex-form
      // predicate (`re.test(String(error))`, no throw — doesNotReject's
      // own control flow decides "unwanted rejection" vs "rethrow raw"
      // from the result, assert/throws.ts's own ifStmt above). Shares
      // String(error) construction and the regex-exec pattern with
      // assert.throwsRegex verbatim (comment above) — the ONLY
      // difference is this leaves the matched i32 on the stack as the
      // BOOL result instead of throwing on failure. isLiteral (arg 2) is
      // the SAME runtime-threaded flag assert.throwsRegex's own comment
      // explains — this call is ALSO wrapper-shared, not call-site
      // specific, so e.args[0]'s own IR kind can never answer "was this
      // call site's regex a literal" here either.
      case "assert.regexErrTest": {
        const errT = this.exc().errT;
        const errRefT: ValType = { kind: "ref", nullable: true, typeIndex: errT };
        const strRefT = this.strRef;
        const regexRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
        const bcRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.bcType };

        const reLocal = this.acquireScratch(regexRefT);
        this.walkExpr(e.args[0]!);
        code.localSet(reLocal);

        const errLocal = this.acquireScratch(errRefT);
        this.walkExpr(e.args[1]!);
        code.localSet(errLocal);

        const isLiteralLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[2]!);
        code.localSet(isLiteralLocal);

        const stringifiedLocal = this.acquireScratch(strRefT);
        code.localGet(errLocal);
        code.structGet(errT, ERR_MESSAGE);
        code.arrayLen();
        this.openIfResult(strRefT);
        code.localGet(errLocal);
        code.structGet(errT, ERR_NAME);
        this.pushStrLitInto(code, ": ");
        code.call(this.concatHelper());
        code.localGet(errLocal);
        code.structGet(errT, ERR_MESSAGE);
        code.call(this.concatHelper());
        code.else_();
        code.localGet(errLocal);
        code.structGet(errT, ERR_NAME);
        this.close();
        code.localSet(stringifiedLocal);
        this.releaseScratch(errRefT, errLocal);

        const bcLocal = this.acquireScratch(bcRefT);
        code.localGet(reLocal);
        code.structGet(this.regex.regexType, 2); // bytecode
        code.localSet(bcLocal);

        code.localGet(isLiteralLocal);
        this.releaseScratch(I32, isLiteralLocal);
        code.i32Eqz();
        this.openIf(); // !isLiteral -> value path, guard needed
        // (board #301: lastIndex is modelled — the value-path trap is gone)
        this.close();

        const countLocal = this.acquireScratch(I32);
        code.localGet(bcLocal);
        code.i32Const(RE_HEADER_REGISTER_COUNT);
        code.call(this.regexInterp.readU8());
        code.i32Const(1);
        code.i32Add();
        code.i32Const(1);
        code.i32ShrU();
        code.localGet(reLocal);
        code.structGet(this.regex.regexType, 3); // captureCount
        code.i32Add();
        code.localSet(countLocal);

        // Board #301: RegExpPrototypeExec, lastIndex-aware (assert.match's).
        code.localGet(reLocal);
        code.localGet(stringifiedLocal);
        code.localGet(reLocal);
        code.call(this.regexState.capNew());
        code.call(this.regexState.bexec()); // -> i32, 1/0 — the BOOL result, left on the stack
        this.releaseScratch(I32, countLocal);
        this.releaseScratch(bcRefT, bcLocal);
        this.releaseScratch(strRefT, stringifiedLocal);
        this.releaseScratch(regexRefT, reLocal);
        return true;
      }
      default:
        // Increment 23 P2b close: every `assert.*` libCall this tier
        // claims now has its own case above — this default only ever
        // fires for a name not yet in scope at all (never `eqDyn`/
        // `expectsErrDyn`, both wired this pass).
        if (e.fn.startsWith("assert.")) {
          this.refuse(`libCall:${e.fn}`, e.loc);
          code.unreachable();
          return true;
        }
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitAssertRegexCall: (typeof assertRegexPart)["emitAssertRegexCall"];
  }
}
