/* Assembler part: walkExprValue's libCall arms for os.tmpdir and
 * homedir, the fs argument checks, and the synchronous fs reads, writes,
 * directories and removals.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING } from "../../../../../ir/nodes.js";
import { HOST_STR_KIND_OS_HOMEDIR, HOST_STR_KIND_OS_TMPDIR } from "../../../abi.js";
import { DYN_REF } from "../../../dynb/layout.js";
import { emitFlatCast } from "../../../stringsb/flat.js";
import { Code } from "../../../code.js";
import { I32 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallFsSyncPart = {
  /** walkExprValue's libCall arms for os.tmpdir and homedir, the fs
   * argument checks, and the synchronous fs reads, writes, directories
   * and removals: a run of its if-chain (unit E10b cut it into ordered
   * segments). Returns false when none of them matched, and
   * walkExprValue tries the next segment. */
  walkLibCallFsSync(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        // ── INC-26 pass P4 — the fs core (brief-p4-v2.md eac927bd/304;
        // design-host-v7.txt cccf7d6e §2.6/§6.1-§6.4/§9 P4). 13 fs.* keys +
        // os.tmpdir/os.homedir. Every arm below calls into fs.ts's own
        // FsBuilder wrapper (a standalone %w.fs.* function) and, unless the
        // key is PROBE-shaped (existsSync), follows it with
        // `emitPendingCheck()` — EXACTLY `json.parse()`'s own existing
        // call-site shape (the wrapper writes the pending cell on failure
        // and returns a placeholder; it never unwinds itself). 891 -> 908.
        if (e.fn === "os.tmpdir" || e.fn === "os.homedir") {
          const kind = e.fn === "os.tmpdir" ? HOST_STR_KIND_OS_TMPDIR : HOST_STR_KIND_OS_HOMEDIR;
          code.i32Const(kind);
          code.i32Const(0); // index is ignored for these kinds
          code.call(this.proc.readHostStr());
          return;
        }
        // ── INC-26 P6 (the fs argument-validation ladders, CHECKPOINT-1:
        // fs.toUnixTimestamp + fs.existsChk only — fs-ladders.ts's own
        // builder, PathBuilder's shape). Both arms are STANDALONE
        // functions that never call `emitUnwind()` themselves (fs.ts's
        // own documented contract): `emitPendingCheck()` right after the
        // call is what actually propagates a throw. ──────────────────
        if (e.fn === "fs.toUnixTimestamp") {
          this.walkExpr(e.args[0]!);
          code.call(this.fsl.toUnixTimestamp());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.existsChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fsl.existsChk());
          this.emitPendingCheck();
          return;
        }
        // ── end INC-26 P6 CHECKPOINT-1; CHECKPOINT-2: the remaining ten
        // keys, in the C's transcription order per the CP1 plan. SEVEN of
        // these ten (every VOID-declared key: validate.ts:714-725 marks
        // mkdtempChk/readFileChk/opendirChk/watchFileChk/streamOptsChk/
        // readChk/lchmodChk VOID, but their OWN lowering passes `resultT`
        // — the call SITE's inferred type — as the libCall node's `.type`,
        // and the generic expression-statement wrapper unconditionally
        // drops ONE value after evaluating any expression for effect
        // (JS's own "every expression statement produces `undefined`"
        // rule) — exactly the C lane's `(scr_fs_..._chk(...), 0)` comma-
        // expression tail (emit-exprs.ts), ported: `code.call(...)`
        // alone leaves NOTHING (my fs-ladders.ts arms are TRUE void
        // internally), so this pushes the `undefined` singleton AFTER
        // the call and BEFORE `emitPendingCheck()` — safe on the
        // exception path too, since both `emitUnwind()`'s `br` and its
        // `return_()` truncate the operand stack to the target's own
        // declared type regardless of what sits above it (measured:
        // "not enough arguments on the stack for drop" without this,
        // isolated to exactly these seven keys). ────────────────────────
        if (e.fn === "fs.mkdtempChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.mkdtempChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdtempSyncChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.mkdtempSyncChk());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readFileChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          code.call(this.fsl.readFileChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.opendirChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.opendirChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.watchFileChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.watchFileChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.streamOptsChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.streamOptsChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          this.walkExpr(e.args[4]!);
          this.walkExpr(e.args[5]!);
          code.call(this.fsl.readChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.lchmodChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          code.call(this.fsl.lchmodChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.lchmodSyncChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fsl.lchmodSyncChk());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fsp.lchmodChk") {
          // *** D3: LINUX ARM ONLY *** — scr_fsp_lchmod_chk, :537: rejects
          // ERR_METHOD_NOT_IMPLEMENTED unconditionally, before any
          // validation of either argument (both are still WALKED, for
          // JS's own argument-evaluation-order side effects, then
          // dropped — the C's own `(void)path; (void)mode;`). Built HERE
          // (not fs-ladders.ts): emitFspSettled needs `this.fn`'s own
          // scratch-local pool, correctly bound only while walking the
          // ACTUAL enclosing function, exactly P5's own fsp twins'
          // reason for living beside their dispatch cases too. The ONE
          // new renderer this pass needs (genuinely absent per §0.5/
          // R-13): an Error (not TypeError) with the code set, into the
          // cell WITHOUT unwinding — emitFspSettled's own outer check
          // does the settle-vs-unwind branching.
          this.walkExpr(e.args[0]!);
          code.drop();
          this.walkExpr(e.args[1]!);
          code.drop();
          this.emitFspSettled(code, null, () => {
            this.emitSetCellError(
              code,
              "%Error",
              "Error",
              (cc) => this.pushStrLitInto(cc, "The lchmod() method is not implemented"),
              "ERR_METHOD_NOT_IMPLEMENTED",
            );
          });
          return;
        }
        // ── end INC-26 P6 CHECKPOINT-2 ────────────────────────────────
        if (e.fn === "fs.existsSync") {
          // PROBE-SHAPED (design §6.2): NEVER builds an error on any
          // answer. The helper's own result IS the boolean.
          this.walkExpr(e.args[0]!);
          code.call(this.fs.existsSyncHelper());
          return;
        }
        if (e.fn === "fs.readFileSync") {
          // args[1] is the (always-"utf8") encoding — evaluated for
          // JS-exact side-effect order, ignored by the runtime (emit-
          // exprs.ts's own native-lane precedent, verbatim: "args[1] is
          // the (always-'utf8') encoding: evaluated for JS-exact
          // side-effect order, ignored by the runtime").
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          this.walkExpr(e.args[1]!);
          code.drop();
          code.localGet(PATH);
          code.call(this.fs.readFileSyncHelper());
          this.emitPendingCheck();
          this.releaseScratch(this.strRef, PATH);
          return;
        }
        if (e.fn === "fs.mkdtempSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.mkdtempSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readdirSync") {
          // op 2's RAW JSON string, parsed here (never inside fs.ts —
          // A-9's own rule: the parser is FORBID, used as-is, and the
          // dyn/vec integration is an EMITTER-level concern, matching
          // every other dyn-array walk in this file) into a `string[]`
          // vec Node's own key order preserves (JSON arrays are ordered).
          this.walkExpr(e.args[0]!);
          code.call(this.fs.readdirSyncRawHelper());
          this.emitPendingCheck();
          const RAWJSON = this.acquireScratch(this.strRef);
          code.localSet(RAWJSON);
          code.localGet(RAWJSON);
          code.call(this.json.parse());
          this.emitPendingCheck();
          const dynRefT = this.dyn.dynRef();
          const ARR = this.acquireScratch(dynRefT);
          code.localSet(ARR);
          this.dyn.arrPayload(code, (c) => c.localGet(ARR));
          const arrRefT = this.dyn.arrRef();
          const DVEC = this.acquireScratch(arrRefT);
          code.localSet(DVEC);
          this.dyn.arrLen(code, (c) => c.localGet(DVEC));
          const N = this.acquireScratch(I32);
          code.localSet(N);
          const stringVecKey = arrayOf(STRING) as IrType & { kind: "array" };
          const stringVecInfo = this.vecInfoFor(stringVecKey, undefined)!;
          const stringVecRefT = this.vecs.vecRef(stringVecInfo);
          code.localGet(N);
          code.f64ConvertI32S();
          code.call(this.vecs.newLen(stringVecInfo));
          const RESULTVEC = this.acquireScratch(stringVecRefT);
          code.localSet(RESULTVEC);
          const I_ = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I_);
          code.block();
          code.loop();
          code.localGet(I_);
          code.localGet(N);
          code.i32GeU();
          code.brIf(1);
          this.dyn.arrOwn(code, (c) => c.localGet(DVEC), (c) => c.localGet(I_), "built");
          code.structGet(this.dyn.dynT(), DYN_REF);
          emitFlatCast(code, this.strType);
          const ELEM = this.acquireScratch(this.strRef);
          code.localSet(ELEM);
          code.localGet(RESULTVEC);
          code.localGet(I_);
          code.f64ConvertI32S();
          code.localGet(ELEM);
          code.call(this.vecs.set(stringVecInfo));
          this.releaseScratch(this.strRef, ELEM);
          code.localGet(I_);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I_);
          code.br(0);
          code.end();
          code.end();
          code.localGet(RESULTVEC);
          this.releaseScratch(I32, I_);
          this.releaseScratch(stringVecRefT, RESULTVEC);
          this.releaseScratch(I32, N);
          this.releaseScratch(arrRefT, DVEC);
          this.releaseScratch(dynRefT, ARR);
          this.releaseScratch(this.strRef, RAWJSON);
          return;
        }
        if (e.fn === "fs.writeFileSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fs.writeFileSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.appendFileSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fs.appendFileSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdirSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.mkdirSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdirRecursiveSync") {
          // K-3/S073's second sentence: Node's own first-created-path
          // return is FENCED to statement position — VOID here, by the
          // frontend's own lowering (ir/nodes.ts:3907's comment), not a
          // choice this arm makes.
          this.walkExpr(e.args[0]!);
          code.call(this.fs.mkdirRecursiveSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.rmdirSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.rmdirSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.unlinkSync") {
          // S-1 (D10-shaped): BUILT here, reached by no P4 program — its
          // forced-host row is mandatory (§9 P4's own text).
          this.walkExpr(e.args[0]!);
          code.call(this.fs.unlinkSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.rmSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.rmSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.rmOptsSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fs.rmOptsSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.accessSync") {
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          code.localGet(PATH);
          this.walkExpr(e.args[1]!);
          code.call(this.fs.accessCheckedHelper());
          this.emitPendingCheck();
          this.releaseScratch(this.strRef, PATH);
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallFsSync: (typeof libCallFsSyncPart)["walkLibCallFsSync"];
  }
}
