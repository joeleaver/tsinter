/* Assembler part: walkExprValue's libCall arms for synchronous fs stats,
 * permissions, copies and links, file descriptors (open, read, close)
 * and typed directory listings.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DYN_NUM, DYN_REF } from "../../../dynb/layout.js";
import { emitFlatCast } from "../../../stringsb/flat.js";
import { Code } from "../../../code.js";
import { F64, I32, type ValType } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import { OPEN_FLAG_CODES } from "../../../../../ir/open-flags.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallFsStatIoPart = {
  /** walkExprValue's libCall arms for synchronous fs stats, permissions,
   * copies and links, file descriptors (open, read, close) and typed
   * directory listings: a run of its if-chain (unit E10b cut it into
   * ordered segments). Returns false when none of them matched, and
   * walkExprValue tries the next segment. */
  walkLibCallFsStatIo(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        if (e.fn === "fs.statSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.lstatSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.lstatSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "stats.isFile") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsIsFileHelper());
          return;
        }
        if (e.fn === "stats.isDirectory") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsIsDirectoryHelper());
          return;
        }
        if (e.fn === "stats.isSymbolicLink") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsIsSymbolicLinkHelper());
          return;
        }
        if (e.fn === "stats.size") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsSizeHelper());
          return;
        }
        if (e.fn === "stats.mtimeMs") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsMtimeMsHelper());
          return;
        }
        if (e.fn === "fs.realpathSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.realpathSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.chmodSync") {
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          code.localGet(PATH);
          this.walkExpr(e.args[1]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.chmodSyncHelper());
          this.emitPendingCheck();
          this.releaseScratch(this.strRef, PATH);
          return;
        }
        if (e.fn === "fs.chownSync") {
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          code.localGet(PATH);
          this.walkExpr(e.args[1]!);
          code.call(this.toInt32Helper());
          this.walkExpr(e.args[2]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.chownSyncHelper());
          this.emitPendingCheck();
          this.releaseScratch(this.strRef, PATH);
          return;
        }
        if (e.fn === "fs.copyFileSync" || e.fn === "fs.copyFileExclSync" || e.fn === "fs.renameSync" || e.fn === "fs.linkSync" || e.fn === "fs.symlinkSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(
            e.fn === "fs.copyFileSync" ? this.fs.copyFileSyncHelper()
              : e.fn === "fs.copyFileExclSync" ? this.fs.copyFileExclSyncHelper()
              : e.fn === "fs.renameSync" ? this.fs.renameSyncHelper()
                : e.fn === "fs.linkSync" ? this.fs.linkSyncHelper()
                  : this.fs.symlinkSyncHelper(),
          );
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readlinkSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.readlinkSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.fsyncSync") {
          // Node's getValidatedFd: an integer in [0, 2^31 - 1]
          const fdl = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(fdl);
          this.emitNetInt32Check(code, () => code.localGet(fdl), "fd", 0);
          code.localGet(fdl);
          this.releaseScratch(F64, fdl);
          code.call(this.toInt32Helper());
          code.call(this.fs.fsyncSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.writeFileModeSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.writeFileModeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.writeFileExclModeSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.writeFileExclModeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdirModeSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.mkdirModeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdirRecursiveModeSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.mkdirRecursiveModeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.rmRetrySync") {
          // [STRING, BOOL, BOOL, F64, F64] = path, recursive, force,
          // maxRetries, retryDelay — the bools are already I32 at the IR
          // boundary (matching rmOptsSync's own args[1]/args[2] walk);
          // maxRetries/retryDelay are F64 -> toInt32 (CP1 delta cp1b).
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          code.call(this.toInt32Helper());
          this.walkExpr(e.args[4]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.rmRetrySyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.closeSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.closeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.openSync" || e.fn === "fs.openSyncMode") {
          // args[1] (flags) MUST be a compile-time STRING LITERAL — Node's
          // own flag strings map to a SMALL FIXED ENUM this tier's host
          // contract shares with 3D's adapter (never raw POSIX bits, which
          // would tie this ABI to one platform's own O_* values for no
          // reason — the host already calls Node's OWN fs.openSync(path,
          // flagString), so the enum only needs to name WHICH string,
          // round-tripped by the adapter/forced host, never decoded here).
          // An unrecognized (but still literal) flags string is 1640's own
          // ERR_INVALID_ARG_VALUE — a call-site compile-time throw, since
          // the argument is already fully known.
          const flagsArg = e.args[1]!;
          if (flagsArg.kind !== "strLit") {
            this.refuse("libCall:fs.openSync:non-literal-flags", e.loc);
            code.unreachable();
            return;
          }
          const FLAGS_ENUM: Record<string, number> = OPEN_FLAG_CODES;
          const flagCode = FLAGS_ENUM[flagsArg.value];
          this.walkExpr(e.args[0]!);
          if (flagCode === undefined) {
            // ERR_INVALID_ARG_VALUE, Node's exact text — a compile-time-
            // known throw (1640's own row): "The argument 'flags' is
            // invalid. Received '<value>'".
            code.drop();
            this.emitSetCellErrorCoded(
              code,
              "%TypeError",
              "TypeError",
              (cc) => {
                this.pushStrLitInto(cc, `The argument 'flags' is invalid. Received '${flagsArg.value}'`);
              },
              (cc) => this.pushStrLitInto(cc, "ERR_INVALID_ARG_VALUE"),
            );
            this.emitPendingCheck();
            code.f64Const(0);
            return;
          }
          code.i32Const(flagCode);
          if (e.fn === "fs.openSyncMode") {
            this.walkExpr(e.args[2]!);
            code.call(this.toInt32Helper());
          }
          code.call(this.fs.openSyncHelper(e.fn === "fs.openSyncMode"));
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readSync") {
          // [F64, BYTES_U8, F64, F64] = fd, buffer, offset, length ->
          // bytes read. fs.ts's own readSyncHelper stages the read bytes
          // at `stageCursor()` and returns the COUNT; THIS call site does
          // the copy into the caller's OWN buffer at `offset` (fs.ts has
          // no `this.bytesB` access — the split this file's own header
          // comment states, mirrored from readFileSyncBytesHelper's).
          const BUF = this.acquireScratch(this.bytesB.bytesRef());
          const OFFSET = this.acquireScratch(I32);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          const FD = this.acquireScratch(I32);
          code.localSet(FD);
          this.walkExpr(e.args[1]!);
          code.localSet(BUF);
          this.walkExpr(e.args[2]!);
          code.call(this.toInt32Helper());
          code.localSet(OFFSET);
          this.walkExpr(e.args[3]!);
          code.call(this.toInt32Helper());
          const LEN = this.acquireScratch(I32);
          code.localSet(LEN);
          // P5 (brief §3B/§2, M-17, POST-ACK #11): Node's own readSync
          // bounds validation, reproduced HERE so a violation throws
          // Node's own CATCHABLE RangeError (ERR_OUT_OF_RANGE) through
          // `emitSetCellError`/`emitPendingCheck`'s existing exception
          // protocol, never the uncatchable WasmGC array-bounds TRAP an
          // unchecked copy loop below would otherwise hit (1640's own
          // failure before this fix). Exact texts + check order (offset,
          // then length, then the DERIVED bound) from rev's own oracle
          // (rev/probes/p5/p5-readsync-range.out, sha256 1b7f7ac249d6):
          // the upper bound for `offset` alone is Node's own fixed
          // 2^53-1 constant, never buffer-relative; `length`'s own upper
          // bound (the THIRD check) is DERIVED — `BUF`'s own length minus
          // `offset` — never a hard-coded literal (M-17's own row).
          code.localGet(OFFSET);
          code.i32Const(0);
          code.i32LtS();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "offset" is out of range. It must be >= 0 && <= 9007199254740991. Received ');
              c.localGet(OFFSET);
              c.f64ConvertI32S();
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          code.localGet(LEN);
          code.i32Const(0);
          code.i32LtS();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "length" is out of range. It must be >= 0. Received ');
              c.localGet(LEN);
              c.f64ConvertI32S();
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          const BUFLEN = this.acquireScratch(I32);
          code.localGet(BUF);
          code.call(this.bytesB.length());
          code.i32TruncF64U();
          code.localSet(BUFLEN);
          code.localGet(LEN);
          code.localGet(BUFLEN);
          code.localGet(OFFSET);
          code.i32Sub();
          code.i32GtS();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "length" is out of range. It must be <= ');
              c.localGet(BUFLEN);
              c.localGet(OFFSET);
              c.i32Sub();
              c.f64ConvertI32S();
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
              this.pushStrLitInto(c, ". Received ");
              c.call(this.concatHelper());
              c.localGet(LEN);
              c.f64ConvertI32S();
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          this.releaseScratch(I32, BUFLEN);
          code.localGet(FD);
          code.localGet(LEN);
          code.call(this.fs.readSyncHelper());
          this.emitPendingCheck();
          const COUNT = this.acquireScratch(I32);
          code.i32TruncF64S();
          code.localSet(COUNT);
          // Copy COUNT bytes from stageCursor() into BUF at OFFSET.
          const I_ = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I_);
          code.block();
          code.loop();
          code.localGet(I_);
          code.localGet(COUNT);
          code.i32GeS();
          code.brIf(1);
          code.localGet(BUF);
          code.localGet(OFFSET);
          code.localGet(I_);
          code.i32Add();
          code.f64ConvertI32S();
          code.globalGet(this.cursorGlobal);
          code.localGet(I_);
          code.i32Add();
          // i32.load8_u — a single RAW BYTE, never i32Load16U's 16-bit
          // read (INC-26 P5 3C-1, brief-p5-delta-3c.txt 0c29d591: `Code`'s
          // own named method, code.ts's PERMIT-HUNK — never a hand-
          // encoded opcode through `Code.w`).
          code.i32Load8U();
          code.f64ConvertI32S();
          code.call(this.bytesB.setElem("u8"));
          code.localGet(I_);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I_);
          code.br(0);
          code.end();
          code.end();
          code.localGet(COUNT);
          code.f64ConvertI32S();
          this.releaseScratch(I32, I_);
          this.releaseScratch(I32, COUNT);
          this.releaseScratch(I32, LEN);
          this.releaseScratch(I32, OFFSET);
          this.releaseScratch(I32, FD);
          this.releaseScratch(this.bytesB.bytesRef(), BUF);
          return;
        }
        if (e.fn === "fs.readFdSync") {
          const FD = this.acquireScratch(I32);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.localSet(FD);
          this.walkExpr(e.args[1]!); // enc — JS-exact side-effect order only
          code.drop();
          code.localGet(FD);
          code.call(this.fs.readFdSyncHelper());
          this.emitPendingCheck();
          this.releaseScratch(I32, FD);
          return;
        }
        if (e.fn === "fs.readFdSyncBytes") {
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.readFdSyncBytesHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readFileSyncBytes") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.readFileSyncBytesHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.writeFileSyncBytes") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fs.writeFileSyncBytesHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readdirTypesSync") {
          // INC-26 P5 3C-3 (brief-p5-delta-3c.txt 0c29d591): op 2's x=1
          // form (D-6/D-8), raw JSON parsed HERE exactly like
          // fs.readdirSync's own arm above — the ENTRY HELPER, named for
          // the 3D report: `readdirTypesSyncRowsHelper`. Each JSON array
          // element is an object carrying `%dtype`/`name` (the host's own
          // per-entry pair); `parentPath` is NEVER read from JSON — this
          // arm supplies it itself from the SAME already-known `path`
          // argument for every row, mirroring the LLVM lane's own
          // construction exactly (`retainValue(path.name, STRING)` there
          // — the vendored reference for field order: %dtype, name,
          // parentPath, validate.ts:3907-3924's own canonical order).
          if (e.type.kind !== "array" || e.type.elem.kind !== "record") {
            throw new Error("wasm emitter bug: fs.readdirTypesSync result is not a record array");
          }
          const recT = e.type.elem;
          const recInfo = this.plainRecordInfo(recT.shapeId, e.loc, false);
          if (recInfo === null) {
            code.unreachable();
            return;
          }
          const dtypeIdx = recInfo.fieldIndex.get("%dtype");
          const nameIdx = recInfo.fieldIndex.get("name");
          const parentPathIdx = recInfo.fieldIndex.get("parentPath");
          if (dtypeIdx === undefined || nameIdx === undefined || parentPathIdx === undefined) {
            throw new Error("wasm emitter bug: fs.readdirTypesSync record shape missing a canonical field");
          }
          const vecInfo = this.vecInfoFor(e.type, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const vecRefT = this.vecs.vecRef(vecInfo);
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          code.localGet(PATH);
          code.call(this.fs.readdirTypesSyncRawHelper());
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
          code.localGet(N);
          code.f64ConvertI32S();
          code.call(this.vecs.newLen(vecInfo));
          const RESULTVEC = this.acquireScratch(vecRefT);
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
          // The element: a dyn OBJECT carrying "%dtype" (number) and
          // "name" (string).
          this.dyn.arrOwn(code, (c) => c.localGet(DVEC), (c) => c.localGet(I_), "built");
          const ELEMDYN = this.acquireScratch(dynRefT);
          code.localSet(ELEMDYN);
          const objRefT = this.dyn.objRef();
          const OBJ = this.acquireScratch(objRefT);
          this.dyn.objPayload(code, (c) => c.localGet(ELEMDYN));
          code.localSet(OBJ);
          const recRef: ValType = { kind: "ref", nullable: true, typeIndex: recInfo.struct };
          const ROW = this.acquireScratch(recRef);
          this.emitNewRuntimeRecord(code, recT.shapeId, ROW, ["%dtype", "name", "parentPath"], e.loc);
          // %dtype: objGet -> dynRef, structGet(DYN_NUM) -> f64.
          code.localGet(ROW);
          code.localGet(OBJ);
          this.pushStrLit("%dtype");
          code.call(this.dyn.objGet());
          code.structGet(this.dyn.dynT(), DYN_NUM);
          code.structSet(recInfo.struct, dtypeIdx);
          // name: objGet -> dynRef, structGet(DYN_REF) + refCast(strType).
          code.localGet(ROW);
          code.localGet(OBJ);
          this.pushStrLit("name");
          code.call(this.dyn.objGet());
          code.structGet(this.dyn.dynT(), DYN_REF);
          emitFlatCast(code, this.strType);
          code.structSet(recInfo.struct, nameIdx);
          // parentPath: the CALL's own path argument, every row (never
          // read from JSON — the LLVM lane's own precedent).
          code.localGet(ROW);
          code.localGet(PATH);
          code.structSet(recInfo.struct, parentPathIdx);
          code.localGet(RESULTVEC);
          code.localGet(I_);
          code.f64ConvertI32S();
          code.localGet(ROW);
          code.call(this.vecs.set(vecInfo));
          this.releaseScratch(recRef, ROW);
          this.releaseScratch(objRefT, OBJ);
          this.releaseScratch(dynRefT, ELEMDYN);
          code.localGet(I_);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I_);
          code.br(0);
          code.end();
          code.end();
          code.localGet(RESULTVEC);
          this.releaseScratch(I32, I_);
          this.releaseScratch(vecRefT, RESULTVEC);
          this.releaseScratch(I32, N);
          this.releaseScratch(arrRefT, DVEC);
          this.releaseScratch(dynRefT, ARR);
          this.releaseScratch(this.strRef, RAWJSON);
          this.releaseScratch(this.strRef, PATH);
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallFsStatIo: (typeof libCallFsStatIoPart)["walkLibCallFsStatIo"];
  }
}
