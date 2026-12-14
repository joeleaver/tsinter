/* Assembler part: regex arguments and results. The constant folder over
 * a regex argument (and a global's initializer it chases), a run-time
 * RegExp, the non-global TypeError, test on an island RegExp, and the
 * match row and capture reset.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { VecInfo } from "../../arrays.js";
import { escapeRegExpText } from "../../regexp-escape.js";
import { LRE_FLAG_GLOBAL } from "../../regex-opcodes.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { FOLD_DEPTH_CAP } from "../consts/limits.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const stringsRegexPart = {
  /** `new RegExp(p, f)` over strings known only at run time: call
   * %w.rec.compile and, on a null result, throw what it left — V8's
   * SyntaxError — or end the program at the named fence (SEMANTICS.md
   * S102, GH #86). Leaves the (non-null) %w.re.Regex on the stack. */
  emitRuntimeRegexNew(pushPattern: () => void, pushFlags: () => void): void {
    const code = this.fn.code;
    const rc = this.regexCompiler;
    const reRef: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
    const r = this.acquireScratch(reRef);
    pushPattern();
    pushFlags();
    code.call(rc.compileFn());
    code.localTee(r);
    code.refIsNull();
    this.openIf();
    code.call(rc.errKindFn());
    code.i32Const(1);
    code.i32Eq();
    this.openIf();
    this.emitSetCellError(code, "%SyntaxError", "SyntaxError", (c) => c.call(rc.errMessageFn()), null);
    code.else_();
    // GH #86: S102's named fence ends the program — `<message> [<key>]`.
    this.emitFenceFatal(code, (c) => {
      c.call(rc.errMessageFn());
      this.pushStrLitInto(c, " [");
      c.call(this.concatHelper());
      c.call(rc.errCodeFn());
      c.call(this.concatHelper());
      this.pushStrLitInto(c, "]");
      c.call(this.concatHelper());
    }, "");
    this.close();
    this.emitUnwind();
    this.close();
    code.localGet(r);
    this.releaseScratch(reRef, r);
  },

  /** Throws Node's TypeError (catchable) when the regex in `reLocal` is
   * not global — replaceAll's and matchAll's own check (board #301). */
  emitRegexGlobalTypeError(reLocal: number, message: string): void {
    const code = this.fn.code;
    code.localGet(reLocal);
    code.call(this.regexState.flags());
    code.i32Const(LRE_FLAG_GLOBAL);
    code.i32And();
    code.i32Eqz();
    this.openIf();
    this.emitSetCellErrorLit("%TypeError", "TypeError", message, null);
    this.emitUnwind();
    this.close();
  },

  /** Unit F1: foldRegexArg, plus `.source` / `.flags` of a regex literal
   * or of a const global holding one (the boundary's `new RegExp(re.source,
   * re.flags)` synthesis) — `.flags` in the canonical order the static
   * value reports. */
  foldRegexArgOrIntrinsic(expr: WExpr): { ok: true; value: string } | { ok: false } {
    if (expr.kind === "regexIntrinsic" && (expr.method === "source" || expr.method === "flags") && expr.args.length === 0) {
      let r: WExpr = expr.receiver;
      if (r.kind === "varRef" && r.localId.startsWith("%g.")) {
        const global = this.globalById.get(r.localId);
        if (global === undefined || global.mutable !== false) return { ok: false };
        if (!this.fn.fn.name.startsWith("%init.")) return { ok: false };
        const resolved = this.resolveGlobalInit(r.localId);
        if (resolved === null || resolved.fnName !== this.fn.fn.name || !(resolved.stmtIndex < this.fn.topStmtIndex)) return { ok: false };
        r = resolved.init;
      }
      if (r.kind !== "regexLit") return { ok: false };
      if (expr.method === "source") return { ok: true, value: r.pattern };
      return { ok: true, value: "dgimsuy".split("").filter((ch) => r.kind === "regexLit" && r.flags.includes(ch)).join("") };
    }
    return this.foldRegexArg(expr);
  },

  /** Unit F1: `%w.dyn.regexTest(eqref re, str s) -> i32` — one match of the
   * compiled regex from index 0, the static `.test` body (regexIntrinsic)
   * over a value whose receiver is the island RegExp's payload. The
   * global/sticky forms never reach it (dyn.ts fences them first). */
  /** %w.dyn.regexTest(re, s) -> i32: RegExp.prototype.test on an island
   * RegExp — the typed `re.test(s)` exactly (RegExpBuiltinExec: a global
   * or sticky regex reads and moves the value's own lastIndex). */
  dynRegexTestHelper(): number {
    if (this.dynRegexTestFn !== null) return this.dynRegexTestFn;
    const regexRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
    const idx = this.mb.declareFunc(this.mb.funcType([regexRefT, this.strRef], [I32]), "%w.dyn.regexTest");
    this.dynRegexTestFn = idx;
    const rs = this.regexState;
    const c = new Code();
    c.localGet(0);
    c.localGet(1);
    c.localGet(0);
    c.call(rs.capNew());
    c.call(rs.bexec());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** THE CONSTANT-FOLDER (design §7.6, ruled in; the varRef arm CORRECTED
   * by design-regex-v6-errata-1.txt item 3) — a CONSERVATIVE compile-time
   * resolver for regex.new's own pattern/flags arguments. Handles exactly
   * four shapes: strLit (trivially foldable already), strConcat
   * (recursive, both sides), varRef to a GLOBAL that is BOTH (a)
   * IrGlobal.mutable === false — never a local, never a parameter, never
   * a mutable global; 2448's own fn-param pattern is the canonical
   * witness for why locals/params never fold — AND (b) whose single
   * assign and this FOLD SITE are BOTH in the SAME module-init ("%init.")
   * function, with the assign PRECEDING the site in top-level statement
   * order, and libCall regexp.escape over an already-folded argument
   * (calls escapeRegExpText at FOLD TIME — the SAME algorithm the general
   * runtime regexp.escape libCall case emits as wasm code, not a second
   * algorithm, per §7.6's own requirement). Anything else — a genuinely
   * dynamic expression, a local, a mutable global, a fold site inside an
   * ordinary function body (errata item 3: proving order there needs a
   * call graph, which this design does not build), a global whose assign
   * is in a DIFFERENT module-init function, an unresolvable global, a
   * cycle, or a fold chain past the depth cap — returns {ok:false}: the
   * caller refuses BY NAME (dynamic-pattern / dynamic-flags), never
   * guesses.
   *
   * WHY (a) ALONE IS UNSOUND (errata item 3's own witness, measured):
   *   function early(): boolean { return new RegExp(pat).test("abc"); }
   *   const r = early();
   *   const pat = "b";
   * `pat` is mutable===false with exactly one assign, and is READ before
   * that assign runs — Node throws `ReferenceError: Cannot access 'pat'
   * before initialization` (TDZ). mutable===false proves "assigned AT
   * MOST once," never "assigned BEFORE THIS USE" — a folder gated on (a)
   * alone would resolve `pat`→"b" and construct a WORKING regex, a
   * silent wrong answer where the language specifies a throw. Condition
   * (b) is what rules this out: `early`'s own regex.new site is inside a
   * FUNCTION BODY, not module-init, so it refuses on (b) regardless of
   * (a) — and even a same-shaped TDZ case written directly at module
   * scope would refuse on (b)'s ordering half (the assign's own statement
   * index would not precede the site's).
   *
   * TERMINATION: `visited` is a set of global ids already entered on THIS
   * fold chain — re-entering one (a cyclic const chain, which cannot
   * happen from valid TS but must not be trusted blindly) refuses rather
   * than looping. `FOLD_DEPTH_CAP` bounds the chain length independently
   * (a belt-and-braces cap; a real program's own const chain, per 2284's
   * own two-level `head`-over-`label` shape, is a handful deep at most). */
  foldRegexArg(expr: WExpr, visited: ReadonlySet<string> = new Set()): { ok: true; value: string } | { ok: false } {
    switch (expr.kind) {
      case "strLit":
        return { ok: true, value: expr.value };
      case "strConcat": {
        const left = this.foldRegexArg(expr.left, visited);
        if (!left.ok) return { ok: false };
        const right = this.foldRegexArg(expr.right, visited);
        if (!right.ok) return { ok: false };
        return { ok: true, value: left.value + right.value };
      }
      case "varRef": {
        const id = expr.localId;
        // Globals live in the "%g." namespace (IrGlobal's own doc,
        // emitter.ts's own globalById construction) — anything else is a
        // local or a parameter, which is NEVER provably immutable at
        // this level (2448's own fn-param pattern is exactly this shape
        // and must refuse, not fold).
        if (!id.startsWith("%g.")) return { ok: false };
        const global = this.globalById.get(id);
        if (global === undefined || global.mutable !== false) return { ok: false };
        if (visited.has(id) || visited.size >= FOLD_DEPTH_CAP) return { ok: false };
        // errata item 3's ORDERING condition — this fold SITE must
        // itself be inside a module-init function (a fold site inside an
        // ordinary function body has no call-graph-free way to prove
        // ordering, so it refuses unconditionally here, before even
        // looking up the global).
        if (!this.fn.fn.name.startsWith("%init.")) return { ok: false };
        const resolved = this.resolveGlobalInit(id);
        if (resolved === null) return { ok: false };
        // Both halves of (b): SAME module-init function, and the
        // assign's own top-level statement index strictly precedes the
        // fold site's current one (this.fn.topStmtIndex — tracked ONLY
        // around the top-level walkBody(fn.body) call, never by the
        // generic nested-block walkBody helper).
        if (resolved.fnName !== this.fn.fn.name) return { ok: false };
        if (!(resolved.stmtIndex < this.fn.topStmtIndex)) return { ok: false };
        const nextVisited = new Set(visited);
        nextVisited.add(id);
        return this.foldRegexArg(resolved.init, nextVisited);
      }
      case "libCall": {
        if (expr.fn !== "regexp.escape") return { ok: false };
        const arg = this.foldRegexArg(expr.args[0]!, visited);
        if (!arg.ok) return { ok: false };
        return { ok: true, value: escapeRegExpText(arg.value) };
      }
      default:
        return { ok: false };
    }
  },

  /** The global's own initializing expression, its CONTAINING function's
   * name, and its TOP-LEVEL statement index within that function's body
   * — or null if none is found. Globals carry NO `init` field on
   * IrGlobal itself (checked directly — source/flags/bytecode/
   * captureCount/groupNames is %w.re.Regex's own struct, a different
   * thing entirely; IrGlobal is id/name/type/mutable only) — the actual
   * write is an ordinary `assign` or (non-boxed) `varDecl` statement
   * living inside whichever function's own body runs it (storeVar's own
   * doc comment: "Globals live in the '%g.' namespace... get their wasm
   * slot lazily, right here at first use"). Scanned at TOP LEVEL of
   * every function's own body only — a global initializer has never been
   * observed nested inside a conditional in any claim this pass measured
   * against; if a future program needs one, this returns null (refuse),
   * never a wrong guess. The fnName/stmtIndex pair is errata item 3's own
   * ORDERING evidence — foldRegexArg's varRef arm is the only caller,
   * and it is the one that turns "found" into "found AND provably
   * initialized before this use." */
  resolveGlobalInit(globalId: string): { init: WExpr; fnName: string; stmtIndex: number } | null {
    for (const fn of this.mod.functions) {
      for (let i = 0; i < fn.body.length; i++) {
        const s = fn.body[i]!;
        if (s.kind === "varDecl" && s.localId === globalId) {
          if (s.init === null) return null;
          return { init: s.init, fnName: fn.name, stmtIndex: i };
        }
        if (s.kind === "assign" && s.localId === globalId) return { init: s.value, fnName: fn.name, stmtIndex: i };
      }
    }
    return null;
  },

  /** Builds one honest match-slice row — [wholeMatch, cap1, cap2, ...],
   * nonparticipating captures Node's undefined under undefSlots ("" in
   * hand-built IR without it — S064's c/llvm reading) — shared by match's own
   * array arm and matchAll/matchAllInto's per-iteration rows: the same
   * shape from three call sites (regexIntrinsic:match, :matchAll,
   * :matchAllInto). Unlike split's own capture splice (scoped to LITERAL
   * receivers, so captureCount is compile-time known and the splice
   * unrolls as a TS-level `for`), match/matchAll/matchAllInto work over
   * ARBITRARY regex expressions — captureCount is a RUNTIME read (the
   * regex struct's own field) — so the capture half here is a REAL wasm
   * loop over captureCountLocal, mirroring getSubstitutionHelper's own
   * runtime-count iteration rather than split's unrolled one. Leaves the
   * built row (a rowVecInfo-typed vecRef) on the stack. */
  emitMatchRow(
    code: Code,
    rowVecInfo: VecInfo,
    strRefT: ValType,
    subjLocal: number,
    capLocal: number,
    captureCountLocal: number,
    matchStartLocal: number,
    matchEndLocal: number,
  ): void {
    const rowRefT = this.vecs.vecRef(rowVecInfo);
    const rowLocal = this.acquireScratch(rowRefT);
    code.f64Const(0);
    code.call(this.vecs.newLen(rowVecInfo));
    code.localSet(rowLocal);

    // Row element 0: the whole match slice.
    code.localGet(rowLocal);
    code.localGet(subjLocal);
    code.localGet(matchStartLocal);
    code.f64ConvertI32S();
    code.localGet(matchEndLocal);
    code.f64ConvertI32S();
    code.call(this.strs.slice());
    code.call(this.vecs.pushOne(rowVecInfo));

    // gi = 1; while (gi < captureCountLocal) { push cap[gi]; gi += 1 }
    const giLocal = this.acquireScratch(I32);
    code.i32Const(1);
    code.localSet(giLocal);
    code.block();
    code.loop();
    {
      code.localGet(giLocal);
      code.localGet(captureCountLocal);
      code.i32GeS();
      code.brIf(1);

      code.localGet(rowLocal);
      const startLocal = this.acquireScratch(I32);
      code.localGet(capLocal);
      code.localGet(giLocal);
      code.i32Const(2);
      code.i32Mul();
      code.arrayGet(this.regexInterp.capType);
      code.localSet(startLocal);
      code.localGet(startLocal);
      code.i32Const(-1);
      code.i32Eq();
      code.ifResult(strRefT);
      // Unit U: Node's undefined (the null string slot) under undefSlots.
      if (this.undefSlots && strRefT.kind === "ref") code.refNull(strRefT.typeIndex);
      else this.pushStrLitInto(code, "");
      code.else_();
      code.localGet(subjLocal);
      code.localGet(startLocal);
      code.f64ConvertI32S();
      code.localGet(capLocal);
      code.localGet(giLocal);
      code.i32Const(2);
      code.i32Mul();
      code.i32Const(1);
      code.i32Add();
      code.arrayGet(this.regexInterp.capType);
      code.f64ConvertI32S();
      code.call(this.strs.slice());
      code.end();
      code.call(this.vecs.pushOne(rowVecInfo));
      this.releaseScratch(I32, startLocal);

      code.localGet(giLocal);
      code.i32Const(1);
      code.i32Add();
      code.localSet(giLocal);
    }
    code.br(0);
    code.end(); // loop
    code.end(); // block
    this.releaseScratch(I32, giLocal);

    code.localGet(rowLocal);
    this.releaseScratch(rowRefT, rowLocal);
  },

  /** Resets every slot of the capture array in local `cap` to -1 —
   * newCaptureArray's own initial state — so one array can serve every
   * match of a drain loop (board #291). */
  emitCaptureReset(code: Code, cap: number): void {
    const iLocal = this.acquireScratch(I32);
    code.localGet(cap);
    code.arrayLen();
    code.localSet(iLocal);
    code.block();
    code.loop();
    code.localGet(iLocal);
    code.i32Eqz();
    code.brIf(1);
    code.localGet(iLocal);
    code.i32Const(1);
    code.i32Sub();
    code.localSet(iLocal);
    code.localGet(cap);
    code.localGet(iLocal);
    code.i32Const(-1);
    code.arraySet(this.regexInterp.capType);
    code.br(0);
    code.end();
    code.end();
    this.releaseScratch(I32, iLocal);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitRuntimeRegexNew: (typeof stringsRegexPart)["emitRuntimeRegexNew"];
    emitRegexGlobalTypeError: (typeof stringsRegexPart)["emitRegexGlobalTypeError"];
    foldRegexArgOrIntrinsic: (typeof stringsRegexPart)["foldRegexArgOrIntrinsic"];
    dynRegexTestHelper: (typeof stringsRegexPart)["dynRegexTestHelper"];
    foldRegexArg: (typeof stringsRegexPart)["foldRegexArg"];
    resolveGlobalInit: (typeof stringsRegexPart)["resolveGlobalInit"];
    emitMatchRow: (typeof stringsRegexPart)["emitMatchRow"];
    emitCaptureReset: (typeof stringsRegexPart)["emitCaptureReset"];
  }
}
