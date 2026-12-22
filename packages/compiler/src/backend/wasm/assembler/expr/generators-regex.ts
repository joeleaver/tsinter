/* Assembler part: walkExprValue's arms for the generator helpers and
 * resumption, and regular expression literals and intrinsics.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { typeEquals, typeKey, DYN, UNDEFINED_T, arrayOf, STRING } from "../../../../ir/nodes.js";
import { EQ_HEAP, GEN_DONE, GEN_RUNNING, GEN_SUSPENDED, INJECT_GENRET, INJECT_NEXT, INJECT_THROW } from "../../generators.js";
import { foldRegexLiteral } from "../../regex-fold.js";
import { RE_HEADER_REGISTER_COUNT } from "../../regex-opcodes.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { EXC_GENRET, STR_VAL } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprGeneratorsRegexPart = {
  /** walkExprValue's arms for the generator helpers and resumption, and
   * regular expression literals and intrinsics: a segment of its switch
   * (unit E10 cut it into ordered segments). walkExprValue routes each
   * of this switch's labels here. */
  walkExprGeneratorsRegex(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      /** Read $gen.sent — the value a `.next(arg)` resume delivered
       * (statemachine.ts's own doc comment has the full design). Never
       * emitted when nextT is the undefined unit (the pass's own
       * contract), so a negative index here is an emitter bug, not a
       * generator shape to handle. */
      case "%gen.sent": {
        const info = this.genInfoFor(e.gen.type, e.loc);
        if (info.idx.sent < 0) throw new Error("%gen.sent on a generator whose nextT has no sent slot");
        this.walkExpr(e.gen);
        code.structGet(info.struct, info.idx.sent);
        return;
      }

      /** Read $gen.retPark — `.return(v)`'s parked value, always present
       * (unlike `sent`, retT never has an "absent slot" case: an
       * undefined-unit return channel still needs somewhere to park a
       * `.return()` argument). */
      case "%gen.retPark": {
        const info = this.genInfoFor(e.gen.type, e.loc);
        this.walkExpr(e.gen);
        code.structGet(info.struct, info.idx.retPark);
        return;
      }

      /** Is the routing table's own catch binding (`caught`) the GENRET
       * sentinel rather than a real thrown value? A straight read of the
       * snapshot's own kind field — the catch clause already took it
       * (ordinary tryCatch semantics), so there is nothing left to fetch
       * from the live cell. */
      case "%gen.excIsGenret": {
        const exc = this.exc();
        this.walkExpr(e.caught);
        code.structGet(exc.caughtT, 0);
        code.i32Const(EXC_GENRET);
        code.i32Eq();
        return;
      }

      /** Allocate a fresh $gen<triple> (statemachine.ts's own doc comment
       * has the mutual-reference rationale). Defaults every field
       * (state=UNSTARTED, out/sent/inject/retPark at their type's zero —
       * mapTypeSoft's universal defaultability, the same guarantee
       * record literals already depend on for THEIR own
       * structNewDefault), then overwrites just `frame`/`resume` with
       * the real operands — the wrapper's own two-step build (frame
       * first, $gen second, write-back third) never needs this op to
       * pre-fill anything beyond those two. */
      case "%gen.new": {
        if (e.type.kind !== "generator") throw new Error("%gen.new with a non-generator type");
        const info = this.gens.info(e.type);
        const g = this.acquireScratch(this.gens.genRef(info));
        code.structNewDefault(info.struct);
        code.localSet(g);
        code.localGet(g);
        this.walkExpr(e.frame);
        code.structSet(info.struct, info.idx.frame);
        code.localGet(g);
        this.walkExpr(e.resume);
        code.structSet(info.struct, info.idx.resume);
        code.localGet(g);
        this.releaseScratch(this.gens.genRef(info), g);
        return;
      }

      /** `.next(v)`/`.return(v)`/`.throw(e)` — genResume, stage A3. All
       * three modes are real emission now, built mode by mode, matching
       * every other stage of this increment. `.return()` is NOT an
       * optional extra alongside `.next()`: `for (const x of gen)`'s own
       * desugar (lower-generators.ts's `lowerForOfGenerator`) ALWAYS
       * compiles an IteratorClose `.return()` call for the early-exit
       * path, whether or not the loop ever actually breaks at runtime —
       * so most of this increment's target corpus (any program using a
       * generator for-of, not just an explicit `.return()` call) needs
       * this mode to even survey clean, discovered when 2015/2016/2018/
       * 2457 all reported `expr:genResume:return` despite only 2016
       * calling `.return()` in its own source.
       *
       * REENTRANCY (Node-probed, all three modes give the IDENTICAL
       * TypeError — so this check belongs OUTSIDE the mode switch, not
       * duplicated per mode): `$gen.state === RUNNING` means this exact
       * generator is already resuming somewhere up the call stack (the
       * body itself calling back into its own iterator) — thrown at
       * genResume's own call site, the caller's own exception cell,
       * never touching resume.
       *
       * All three modes share the SAME shape: a FAST PATH answering
       * directly without ever touching resume, and a RESUMING PATH that
       * prepares $gen's fields, calls resume, and builds the result from
       * whatever resume just left in `$gen.state`/`$gen.out` —
       * `emitResumeCallAndResult` below, the ONE construction site for
       * that tail (call through the stored closure — `callValue`'s own
       * protocol, mirrored here since resume is never statically known;
       * an UNCONDITIONAL pending check, "after every resume call" — the
       * design doc's own protocol, never gated on the generic may-throw
       * table, which was never built with catchArm's generator-only
       * "leave the cell set, return normally" exit in mind; no retag
       * reading `out` back — it is already V-shaped by construction,
       * retagging only ever happens going IN, `emitGenOutValue`'s own
       * job).
       *
       * "next": DONE is the fast path — `{value: undefined, done: true}`
       * — never re-reads a stale `$gen.out` a PRIOR completion left
       * there (Node: an exhausted `.next()` always answers undefined,
       * not the last value). UNSTARTED and SUSPENDED both resume;
       * UNSTARTED discards the argument entirely (Node-probed: the
       * FIRST `.next(v)`'s v never reaches the body) by never writing
       * `$gen.sent` — the state check that gates the write IS the
       * discard. A bare `.next()` on a channel that still has a real
       * sent slot can only mean a dyn nextT (lowerGenMethodCall's own
       * frontend fence guarantees this), so it boxes a fresh `undefined`
       * via `dynFrom` rather than skipping the write.
       *
       * "return(v)": DONE OR UNSTARTED is the fast path — `{value: v,
       * done: true}`, using the CALLER'S value verbatim, body never
       * runs (Node-probed: `.return()` on either state answers `v`
       * immediately, and marks/keeps the generator DONE — the state
       * write matters for UNSTARTED, a real transition; it is a no-op
       * for an already-DONE generator). SUSPENDED resumes: retPark=v,
       * inject=GENRET — catchArm's GENRET exit (A2c slice 3) is what
       * promotes retPark into `out` and marks DONE, so the shared "after
       * resume" tail needs no return-mode-specific branch at all; with
       * no finalizer machinery built yet (stage B), a GENRET-injected
       * resume can only ever end in DONE in today's tier — the "a
       * finally yielded, state stays SUSPENDED" corner the design doc
       * names is provably unreachable until stage B exists, so this
       * slice does not special-case it.
       *
       * "throw(e)": the frontend (lowerGenMethodCall, SC1071/SC1090)
       * already guarantees `arg` is non-null and one of f64/bool/string/
       * object — never dyn/void/caught/unit — so this reuses
       * `emitThrowValue` VERBATIM, the exact write-side an ordinary
       * `throw` statement already calls; no new cell-filling logic here.
       * DONE OR UNSTARTED is the fast path — Node-probed: the body is
       * NEVER entered, the caller's value rethrows AT genResume's OWN
       * call site (exactly like a plain `throw e;`), and the generator
       * becomes/stays DONE (the same idempotent-on-DONE shape "return"'s
       * fast path already has). SUSPENDED fills the SAME exception cell
       * ordinary throws use, inject=THROW, then resume — the body's own
       * try/catch may take it and continue (Node-probed: the caught
       * value is the real thrown value, never some GENRET-shaped
       * wrapper, since `emitThrowValue` writes a real EXC_* kind), or an
       * uncaught injection propagates out through the SAME
       * `emitPendingCheck` `emitResumeCallAndResult` already calls
       * unconditionally — no throw-specific branch needed in the shared
       * tail, the same as GENRET needed none. */
      case "genResume": {
        if (e.type.kind !== "record") throw new Error("genResume with a non-record type");
        const recInfo = this.plainRecordInfo(e.type.shapeId, e.loc, false);
        if (recInfo === null) {
          code.unreachable();
          return;
        }
        const info = this.genInfoFor(e.gen.type, e.loc);
        const genKey = `gen.out:${typeKey(e.gen.type)}`;
        const genRefT = this.gens.genRef(info);
        const recRefT: ValType = { kind: "ref", nullable: true, typeIndex: recInfo.struct };

        const g = this.acquireScratch(genRefT);
        this.walkExpr(e.gen);
        code.localSet(g);

        code.localGet(g);
        code.structGet(info.struct, info.idx.state);
        code.i32Const(GEN_RUNNING);
        code.i32Eq();
        this.openIf();
        this.emitSetCellErrorLit("%TypeError", "TypeError", "Generator is already running", null);
        this.emitUnwind();
        this.close();

        // An exhaustive switch, not the if/else-if chain this used to be —
        // lowerSuspension's own Suspension dispatch drew this exact line
        // first (see its header comment): a bare trailing `else` type-
        // checks only by accident (a missing arm's errors are ordinary
        // property-access errors in that branch, not an exhaustiveness
        // failure), where the `default` below's `never` check makes
        // adding a fourth genResume mode without a case here a compile
        // error by construction, matching every exhaustive dispatch
        // elsewhere in this file.
        switch (e.mode) {
          case "next": {
            code.localGet(g);
            code.structGet(info.struct, info.idx.state);
            code.i32Const(GEN_DONE);
            code.i32Eq();
            this.openIfResult(recRefT);
            this.emitIterResult(
              recInfo,
              () => this.emitGenOutValue(null, info, genKey, e.loc),
              () => code.i32Const(1),
            );
            code.else_();

            if (info.idx.sent >= 0) {
              code.localGet(g);
              code.structGet(info.struct, info.idx.state);
              code.i32Const(GEN_SUSPENDED);
              code.i32Eq();
              this.openIf();
              code.localGet(g);
              if (e.arg !== null) {
                this.walkExpr(e.arg);
              } else {
                this.walkExpr({
                  kind: "dynFrom",
                  value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: e.loc },
                  type: DYN,
                  loc: e.loc,
                });
              }
              code.structSet(info.struct, info.idx.sent);
              this.close();
            }
            code.localGet(g);
            code.i32Const(INJECT_NEXT);
            code.structSet(info.struct, info.idx.inject);
            this.emitResumeCallAndResult(g, info, recInfo, e.dropRead);
            this.close();
            break;
          }
          case "return": {
            // The fast path is "not SUSPENDED" — UNSTARTED or DONE, the
            // only two states left once the reentrancy check above has
            // already ruled out RUNNING.
            code.localGet(g);
            code.structGet(info.struct, info.idx.state);
            code.i32Const(GEN_SUSPENDED);
            code.i32Ne();
            this.openIfResult(recRefT);
            // UNSTARTED-or-DONE fast path: {value: v, done: true}, marking
            // DONE (a no-op if it already was — Node's own idempotence).
            code.localGet(g);
            code.i32Const(GEN_DONE);
            code.structSet(info.struct, info.idx.state);
            this.emitIterResult(
              recInfo,
              () => this.emitGenOutValue(e.arg, info, genKey, e.loc),
              () => code.i32Const(1),
            );
            code.else_();

            // A bare `.return()` (e.arg === null, "the runtime sends
            // undefined" — lowerGenMethodCall's own framing, allowed for
            // ANY retT since JS never enforces a return type at runtime)
            // leaves $gen.retPark UNTOUCHED here: its raw storage
            // (mapTypeSoft(retT)) has no representation for "undefined"
            // when retT is concrete, and %gen.retPark's own reader has no
            // way to learn "this was conceptually undefined" once it is
            // retagged — a real gap, but an UNOBSERVED one for every
            // program this slice claims: the for-of desugar's own
            // IteratorClose call is the ONLY source of an argument-less
            // `.return()` in the corpus today, and its result is always
            // DISCARDED (lower-generators.ts's own comment: "the .return()
            // result record is dropped"), never read, so this is not yet
            // exercised where it would be visible. Flagged here rather
            // than silently assumed correct. A dyn return channel
            // (`Generator<any>`, GH #677) does hold undefined: park the dyn
            // undefined, so the done-value reads as Node's.
            const parked: WExpr | null = e.arg ?? (e.gen.type.kind === "generator" && e.gen.type.retT.kind === "dyn"
              ? { kind: "dynFrom", value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: e.loc }, type: DYN, loc: e.loc }
              : null);
            if (parked !== null) {
              code.localGet(g);
              this.walkExpr(parked);
              code.structSet(info.struct, info.idx.retPark);
            } else if (e.dropRead !== undefined) {
              // GH #677: `.return()` overrides a value a VOID channel's
              // body still has parked (`return v` whose finally yielded).
              code.localGet(g);
              code.refNull(EQ_HEAP);
              code.structSet(info.struct, info.idx.retPark);
            }
            code.localGet(g);
            code.i32Const(INJECT_GENRET);
            code.structSet(info.struct, info.idx.inject);
            this.emitResumeCallAndResult(g, info, recInfo, e.dropRead);
            this.close();
            break;
          }
          case "throw": {
            // The frontend (lowerGenMethodCall, SC1071) never lets a
            // throw-mode node reach here with a null arg — asserted, not
            // silently trusted.
            if (e.arg === null) {
              throw new Error("genResume throw mode: arg is null (frontend must always supply one — SC1071)");
            }
            const arg = e.arg;

            // The fast path is "not SUSPENDED" — UNSTARTED or DONE, the
            // same two states "return"'s own fast path answers directly.
            // Node-probed: the body is NEVER entered; the caller's value
            // rethrows AT genResume's OWN call site, exactly like a plain
            // `throw e;` statement, and the generator becomes/stays DONE
            // (idempotent on an already-DONE generator).
            code.localGet(g);
            code.structGet(info.struct, info.idx.state);
            code.i32Const(GEN_SUSPENDED);
            code.i32Ne();
            this.openIf();
            code.localGet(g);
            code.i32Const(GEN_DONE);
            code.structSet(info.struct, info.idx.state);
            this.emitThrowValue(arg, e.lift);
            this.emitUnwind();
            this.close();

            // SUSPENDED: fill the SAME exception cell an ordinary `throw`
            // statement fills (emitThrowValue — the identical write side),
            // then resume through the shared tail. Whether the body's own
            // try/catch takes it and continues, or it propagates out
            // uncaught, needs no throw-specific branch here — an injected
            // throw and an ordinary body throw are indistinguishable once
            // the cell is filled (emitResumeCallAndResult's own
            // unconditional emitPendingCheck already carries the uncaught
            // case, the same as every other may-throw call site).
            this.emitThrowValue(arg, e.lift);
            code.localGet(g);
            code.i32Const(INJECT_THROW);
            code.structSet(info.struct, info.idx.inject);
            this.emitResumeCallAndResult(g, info, recInfo, e.dropRead);
            break;
          }
          default: {
            const rest: never = e.mode;
            throw new Error(`genResume: unhandled mode "${rest}"`);
          }
        }
        this.releaseScratch(genRefT, g);
        return;
      }

      /* Regex literal: the one regex compiler (regex-compiler.ts, run at
       * build time — regex-fold.ts) compiles the pattern; a fenced
       * construct refuses by its key, a pattern Node rejects (an early
       * SyntaxError) refuses as invalid-pattern, and an accepted one is
       * interned via RegexBuilder.regexLiteral(). The literal's own text
       * is its source (a literal's text is already in source form). */
      case "regexLit": {
        const lit = foldRegexLiteral(e.pattern, e.flags);
        if (lit.kind === "refuse") {
          this.refuse(`expr:regexLit:${lit.key}`, e.loc);
          code.unreachable();
          return;
        }
        // .flags is ALWAYS canonical getter order (d g i m s u y), NEVER
        // source order (design §5.6 — THE named trap, 1200 reads this
        // back directly, S067's own register contract).
        const fnIdx = this.regex.regexLiteral(e.pattern, lit.flags, lit.bytes, lit.captureCount, lit.groupNames);
        code.call(fnIdx);
        // A fresh object per evaluation (board #301): lastIndex is state.
        code.call(this.regex.freshFn());
        return;
      }

      /* regexIntrinsic: P2 opens the three PREDICATE members (test,
       * source, flags — design §7.2); the other seven wait for P3/P4
       * and refuse by their own per-method name (design §2.5's
       * expr:<kind>:<feature> convention, item-8 ruling). */
      case "regexIntrinsic": {
        switch (e.method) {
          case "source":
            this.walkExpr(e.receiver);
            code.structGet(this.regex.regexType, 0); // source
            return;
          case "flags":
            this.walkExpr(e.receiver);
            code.structGet(this.regex.regexType, 1); // flags — already CANONICAL order, baked in at regexLiteral() time
            return;
          case "test": {
            // RegExp.prototype.test: RegExpBuiltinExec !== null (board
            // #301 — a global or sticky regex reads and writes lastIndex).
            const rs = this.regexState;
            const reLocal = this.acquireScratch(rs.reT);
            this.walkExpr(e.receiver);
            code.localTee(reLocal);
            // A subject that may be a view is matched in place (S3).
            const subj = this.walkWindowOperand(e.args[0]!);
            code.localGet(reLocal);
            code.call(rs.capNew());
            code.call(subj === "window" ? rs.bexecW() : subj === "value" ? rs.bexecV() : rs.bexec());
            this.releaseScratch(rs.reT, reLocal);
            return;
          }
          case "search": {
            // Symbol.search: ONE exec() at position 0, same shape as
            // "test" above, but returns the match's own START INDEX
            // (captureOut[0]) as f64, or -1 on no match — never a
            // boolean. No g/y fence needed: Symbol.search neither reads
            // nor writes lastIndex (js_regexp_Symbol_search read
            // directly — it saves/restores lastIndex around one exec,
            // net effect zero; design §4.7's own measured claim, now
            // doubly confirmed against the reference).
            // NOTE the operand shape is the OPPOSITE of "test": here the
            // receiver is the SUBJECT STRING (`str.search(re)`) and the
            // regex is args[0] — lowering/containers/string-regex.ts's own construction,
            // confirmed by reading it directly (a real bug caught by the
            // smoke test below: the first draft had these swapped, which
            // WasmGC validation caught immediately as a local.set type
            // mismatch — a subject string handed to a regex-typed local).
            // EVALUATION ORDER, separately: JS evaluates the RECEIVER
            // (the subject) before the argument (the regex) — `str.
            // search(re)` reads `str` first. The regex's own bytecode/
            // captureCount fields are needed EARLY here (to size
            // captureOut before exec()'s own operand push), so the
            // subject is stashed in its own scratch local FIRST (correct
            // JS order) and consumed LATER as exec()'s operand, rather
            // than re-walking e.receiver at that later point (which
            // would evaluate it a second time, doubling any side effect,
            // AND out of order).
            if (!this.windowOperandFlat(e.receiver)) {
              // A subject that may be a view: matched in place (S3).
              const subjV = this.acquireScratch(STR_VAL);
              this.walkValue(e.receiver);
              code.localSet(subjV);
              this.walkExpr(e.args[0]!);
              code.localGet(subjV);
              code.call(this.regexState.searchV());
              this.releaseScratch(STR_VAL, subjV);
              return;
            }
            const strRefT = this.strRef;
            const regexRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
            const bcRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.bcType };
            const capRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regexInterp.capType };
            const subjLocal = this.acquireScratch(strRefT);
            this.walkExpr(e.receiver); // the subject string, evaluated FIRST (JS order)
            code.localSet(subjLocal);
            const reLocal = this.acquireScratch(regexRefT);
            this.walkExpr(e.args[0]!); // the regex, evaluated SECOND (JS order)
            code.localSet(reLocal);
            const bcLocal = this.acquireScratch(bcRefT);
            code.localGet(reLocal);
            code.structGet(this.regex.regexType, 2); // bytecode
            code.localSet(bcLocal);
            // captureArrayCount — same computation as "test" above.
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
            this.releaseScratch(regexRefT, reLocal);
            const countLocal = this.acquireScratch(I32);
            code.localSet(countLocal);
            const capLocal = this.acquireScratch(capRefT);
            code.localGet(countLocal);
            code.call(this.regexInterp.newCaptureArray());
            code.localSet(capLocal);
            this.releaseScratch(I32, countLocal);
            code.localGet(bcLocal);
            code.localGet(subjLocal); // the subject, already evaluated above
            code.i32Const(0); // startIndex 0 — Symbol.search execs from 0 (lastIndex saved and restored)
            code.localGet(capLocal);
            code.call(this.regexInterp.exec());
            this.releaseScratch(strRefT, subjLocal);
            this.releaseScratch(bcRefT, bcLocal);
            // stack: i32 1/0 — branch directly, no local needed.
            code.ifResult(F64);
            code.localGet(capLocal);
            code.i32Const(0);
            code.arrayGet(this.regexInterp.capType); // captureOut[0] = the whole match's start offset
            code.f64ConvertI32S();
            code.else_();
            code.f64Const(-1);
            code.end();
            this.releaseScratch(capRefT, capLocal);
            return;
          }
          case "split":
          case "splitLimit": {
            // Symbol.split over any regex value (board #301: a regex held
            // in a variable no longer refuses) — regex-stateb/split.ts's split,
            // capture splicing included (S066). The regex's lastIndex is
            // untouched (the spec splits with a clone).
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            if (e.method === "splitLimit") {
              this.walkExpr(e.args[1]!); // the raw limit (ToUint32 in the helper)
              code.i32Const(1);
            } else {
              code.f64Const(0);
              code.i32Const(0);
            }
            code.call(this.regexState.split());
            return;
          }
          case "replace":
          case "replaceAll":
          case "collect":
          case "collectAll": {
            // Symbol.replace (regex-stateb/replace.ts): a global regex starts from
            // lastIndex 0 (and ends there); a sticky one reads and writes
            // it. collect/collectAll are the function-replacer form's
            // collection phase. JS order: subject, regex, then the
            // template / positions array; replaceAll's non-global
            // TypeError comes after every argument is evaluated.
            const rs = this.regexState;
            const isAll = e.method === "replaceAll" || e.method === "collectAll";
            const isCollect = e.method === "collect" || e.method === "collectAll";
            const thirdT = isCollect ? rs.numT : this.strRef;
            const subjLocal = this.acquireScratch(this.strRef);
            const reLocal = this.acquireScratch(rs.reT);
            const thirdLocal = this.acquireScratch(thirdT);
            this.walkExpr(e.receiver);
            code.localSet(subjLocal);
            this.walkExpr(e.args[0]!);
            code.localSet(reLocal);
            this.walkExpr(e.args[1]!);
            code.localSet(thirdLocal);
            if (isAll) {
              this.emitRegexGlobalTypeError(reLocal, "String.prototype.replaceAll called with a non-global RegExp argument");
            }
            code.localGet(subjLocal);
            code.localGet(reLocal);
            code.localGet(thirdLocal);
            code.call(isCollect ? rs.collect() : rs.replace());
            this.releaseScratch(this.strRef, subjLocal);
            this.releaseScratch(rs.reT, reLocal);
            this.releaseScratch(thirdT, thirdLocal);
            return;
          }
          case "match":
          case "matchInto":
          case "exec":
          case "execInto": {
            // match: Symbol.match (every whole match for a global regex);
            // exec: RegExpBuiltinExec's row. Both answer the
            // `string[] | null` union; the *Into forms fill the positions
            // companion (matchInto leaves it empty for the every-match form).
            if (e.type.kind !== "union") {
              this.refuse("expr:regexIntrinsic:match:non-union-result", e.loc);
              code.unreachable();
              return;
            }
            const unionId = e.type.unionId;
            const def = this.unionDef(unionId);
            const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
            const arrTag = def.arms.findIndex((a) => typeEquals(a, arrayOf(STRING)));
            const arrSt = arrTag >= 0 ? this.unionArmStruct(unionId, arrTag, e.loc) : null;
            const unionVal = this.mapType(e.type, e.loc);
            if (nullTag < 0 || arrTag < 0 || arrSt === null || unionVal === null) {
              this.refuse("expr:regexIntrinsic:match:unexpected-arms", e.loc);
              code.unreachable();
              return;
            }
            const rs = this.regexState;
            const isExec = e.method === "exec" || e.method === "execInto";
            const into = e.method === "matchInto" || e.method === "execInto";
            const reLocal = this.acquireScratch(rs.reT);
            // A subject that may be a view is matched in place (S3).
            const subjExpr = isExec ? e.args[0]! : e.receiver;
            const subjFlat = this.windowOperandFlat(subjExpr);
            const subjT = subjFlat ? this.strRef : STR_VAL;
            const subjLocal = this.acquireScratch(subjT);
            const walkSubj = (): void => {
              if (subjFlat) this.walkExpr(subjExpr);
              else this.walkValue(subjExpr);
            };
            // JS order: match's receiver is the subject, exec's the regex.
            if (isExec) this.walkExpr(e.receiver);
            else walkSubj();
            code.localSet(isExec ? reLocal : subjLocal);
            if (isExec) walkSubj();
            else this.walkExpr(e.args[0]!);
            code.localSet(isExec ? subjLocal : reLocal);
            code.localGet(reLocal);
            code.localGet(subjLocal);
            if (into) this.walkExpr(e.args[1]!);
            else code.refNull(rs.numT.kind === "ref" ? rs.numT.typeIndex : 0);
            code.call(subjFlat ? (isExec ? rs.exec() : rs.match()) : isExec ? rs.execV() : rs.matchV());
            this.releaseScratch(rs.reT, reLocal);
            this.releaseScratch(subjT, subjLocal);
            const rowLocal = this.acquireScratch(rs.rowT);
            code.localTee(rowLocal);
            code.refIsNull();
            code.ifResult(unionVal);
            code.globalGet(this.unions.unitGlobal(def.arms, nullTag));
            code.else_();
            code.i32Const(arrTag);
            code.localGet(rowLocal);
            code.structNew(arrSt);
            code.end();
            this.releaseScratch(rs.rowT, rowLocal);
            return;
          }
          case "matchAll":
          case "matchAllInto": {
            // The every-match drain, EAGER (unobservable: strings are
            // immutable and the spec drains a clone). Board #301: the
            // clone starts at the regex's lastIndex, which it never
            // writes. A non-global regex throws Node's TypeError.
            const rs = this.regexState;
            const subjLocal = this.acquireScratch(this.strRef);
            const reLocal = this.acquireScratch(rs.reT);
            const idxLocal = this.acquireScratch(rs.numT);
            this.walkExpr(e.receiver);
            code.localSet(subjLocal);
            this.walkExpr(e.args[0]!);
            code.localSet(reLocal);
            if (e.method === "matchAllInto") {
              this.walkExpr(e.args[1]!);
              code.localSet(idxLocal);
            } else {
              code.refNull(rs.numT.kind === "ref" ? rs.numT.typeIndex : 0);
              code.localSet(idxLocal);
            }
            this.emitRegexGlobalTypeError(reLocal, "String.prototype.matchAll called with a non-global RegExp argument");
            code.localGet(subjLocal);
            code.localGet(reLocal);
            code.localGet(idxLocal);
            code.call(rs.matchAll());
            this.releaseScratch(this.strRef, subjLocal);
            this.releaseScratch(rs.reT, reLocal);
            this.releaseScratch(rs.numT, idxLocal);
            return;
          }
          case "groupNames":
            this.walkExpr(e.receiver);
            code.call(this.regexState.groupNames());
            return;
          case "lastIndex":
            this.walkExpr(e.receiver);
            code.structGet(this.regex.regexType, 5);
            return;
          case "strReplace":
          case "strReplaceAll":
            // A STRING pattern with a template (board #301).
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.regexState.strReplace(e.method === "strReplaceAll"));
            return;
          case "strCollect":
          case "strCollectAll":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.regexState.strCollect(e.method === "strCollectAll"));
            return;
          case "setLastIndex":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            this.emitLateEmptyUse(e, e.receiver as WExpr, [F64], "setting");
            code.structSet(this.regex.regexType, 5);
            return;
          default: {
            // Every IrRegexIntrinsicMethod member has a case above (3
            // real, 7 refused) — this switch is PROVABLY exhaustive (TS
            // narrows `e` to `never` here), so this is dead code by
            // construction, matching bytesIntrinsic's own identical
            // nested-switch precedent just above.
            const exhaustive: never = e;
            throw new Error(`emitter bug: unhandled regexIntrinsic case (should be unreachable): ${String(exhaustive)}`);
          }
        }
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprGeneratorsRegex: (typeof exprGeneratorsRegexPart)["walkExprGeneratorsRegex"];
  }
}
