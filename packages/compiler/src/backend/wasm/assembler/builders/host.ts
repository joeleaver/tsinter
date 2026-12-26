/* Assembler part: the lazy builders of the host surface: os, process,
 * path, fs and its ladders, child processes, host events, and
 * diagnostics_channel with AsyncLocalStorage.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, DYN, VOID, arrayOf, STRING } from "../../../../ir/nodes.js";
import { FD_STDOUT, PLATFORM_ID_WIN32 } from "../../abi.js";
import type { VecInfo } from "../../arrays.js";
import { LEN } from "../../vec/layout.js";
import { OsTablesBuilder } from "../../ostables.js";
import { ProcessBuilder } from "../../process.js";
import { PathBuilder } from "../../path.js";
import { FsBuilder } from "../../fs.js";
import { FsLaddersBuilder } from "../../fs-ladders.js";
import { ChildProcBuilder } from "../../childproc.js";
import { ChildAsyncBuilder } from "../../childasync.js";
import { HostEvBuilder } from "../../hostev.js";
import { DcBuilder } from "../../dc.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { EXC_STR, EXC_REF, EXC_OBJ, DYNTHEN_THEN, ANY_REF, EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartAccessors } from "../../../../partial-class/install-part.js";

export const buildersHostPart = {
  get os(): OsTablesBuilder {
    this.osField ??= new OsTablesBuilder(this.mb, {
      strRef: () => this.strRef,
      strEq: () => this.strEqHelper(),
      hostNumFunc: () => this.hostNumFuncOrThrow(),
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
    });
    return this.osField;
  },

  get proc(): ProcessBuilder {
    this.procField ??= new ProcessBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      strEq: () => this.strEqHelper(),
      toWellFormed: () => this.strs.toWellFormed(),
      hostStrFunc: () => this.hostStrFuncOrThrow(),
      hostNumFunc: () => this.hostNumFuncOrThrow(),
      exitFunc: () => this.exitFuncOrThrow(),
      killFunc: () => this.killFuncOrThrow(),
      chdirFunc: () => this.chdirFuncOrThrow(),
      umaskFunc: () => this.umaskFuncOrThrow(),
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      osSignalByName: () => this.os.signalByNameHelper(),
      osSignalNum: (c, name) => this.os.emitSignalNum(c, name),
      enqueueRaw: () => this.nextTick.enqueueRaw(),
      rawFnType: () => this.nextTick.rawFnType(),
      defaultReportHelper: () => this.defaultWarningReportHelper(),
      checked: this.checksCalls,
      refusedCodeCasts: () => this.refusedCodeCasts(),
      toInt32: () => this.toInt32Helper(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      stringVecInfo: () => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!,
      stringVecRef: () => this.vecs.vecRef(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecNewLen: () => this.vecs.newLen(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecGet: () => this.vecs.getFlat(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecSet: () => this.vecs.set(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecPushOne: () =>
        this.vecs.pushOne(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecSplice: () =>
        this.vecs.splice(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      concat: () => this.concatHelper(),
      closPairFor: (params, results) => this.closPairFor(params, results),
      dynRef: () => this.dyn.dynRef(),
      dynPathT: () => this.dyn.pathT(),
      dynStrictEq: () => this.dyn.strictEq(),
      rejCheckHelper: () => {
        const t: IrType & { kind: "func" } = { kind: "func", params: [DYN, DYN], ret: VOID };
        const idx = this.dynCheckHelper(t, undefined);
        if (idx === null) throw new Error("emitter bug: (dyn,dyn)=>void has no dynCheck representation");
        return idx;
      },
      // RULING P1-R3: the (dyn)=>void checker rejectionHandled's listener
      // needs — rejCheckHelper's own shape, one parameter narrower.
      rejHandledCheckHelper: () => {
        const t: IrType & { kind: "func" } = { kind: "func", params: [DYN], ret: VOID };
        const idx = this.dynCheckHelper(t, undefined);
        if (idx === null) throw new Error("emitter bug: (dyn)=>void has no dynCheck representation");
        return idx;
      },
      excCell: () => {
        const exc = this.exc();
        return { kindG: exc.kindG, f64G: exc.f64G, refG: exc.refG, preG: exc.preG, refType: ANY_REF };
      },
    });
    return this.procField;
  },

  /** INC-26 pass P2's own builder (path.ts) — the deleted C
   * runtime's posix/win32 families, transcribed. Structurally new (its
   * own `cached()` memo, its own `%w.path.*` prefix). `readHostStr`
   * reuses process.ts's existing accessor for the ONE cwd read
   * `resolve`/`win32Resolve` need (D2 ERRATUM 1 — path.ts owns the
   * once-per-instantiation
   * memo, process.ts itself has no cwd cache); the string-vec deps are
   * the SAME `arrayOf(STRING)` VecInfo process.ts's argv already uses. */
  get path(): PathBuilder {
    this.pathField ??= new PathBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      readHostStr: () => this.proc.readHostStr(),
      strEq: () => this.strEqHelper(),
      emitIsWin32: (c) => this.os.emitPlatformIs(c, PLATFORM_ID_WIN32),
      stringVecInfo: () => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!,
      stringVecRef: () => this.vecs.vecRef(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecGet: () => this.vecs.getFlat(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecNewLen: () => this.vecs.newLen(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecSet: () => this.vecs.set(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
    });
    return this.pathField;
  },

  /** INC-26 pass P4's own builder (fs.ts) — the fs core: 13 fs.* keys
   * behind ONE `fsCall` effect-dispatcher import, its own errno table
   * (the THIRD, sharing no number space with kill's or chdir's), the
   * two-slot staging, the length-op retry contract. `throwCoded` wires
   * `emitSetCellErrorCoded` (this pass's minimal sibling of
   * `emitSetCellError` — CP1 delta (a)); `fsCallFunc` takes the op number
   * ONLY so the "never imported" message can name it. */
  get fs(): FsBuilder {
    this.fsField ??= new FsBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      fsCallFunc: (op) => this.fsCallFuncOrThrow(op),
      watchCallFunc: () => {
        if (this.watchCallFunc === null) throw new Error("emitter bug: fs.watch was reached but tsinter.watchCall was never imported");
        return this.watchCallFunc;
      },
      checkNul: () => this.cp.checkNulHelper(),
      hasNul: () => this.cp.hasNulHelper(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      throwCoded: (c, className, name, pushMessage, pushCode) => this.emitSetCellErrorCoded(c, className, name, pushMessage, pushCode),
      throwSysErr: (c, message, code, syscall) => this.emitSetCellSysErr(c, message, code, syscall),
      // INC-26 P5 (readFileSyncBytes/writeFileSyncBytes) — the SAME
      // bytes-array surface StreamBuilder's own deps already inject
      // (this.bytesB, typedarrays.ts's BytesBuilder), for the FIRST byte
      // payload in slot B (CP1 delta 29286fa4, P4's own R-3 axis finally
      // exercised with an odd byte length).
      bytesRef: () => this.bytesB.bytesRef(),
      bytesType: () => this.bytesB.bytesType(),
      bytesNewLen: (kind) => this.bytesB.newLen("u8", kind),
      bytesSetElem: () => this.bytesB.setElem("u8"),
      bytesGetElem: () => this.bytesB.get("u8"),
      bytesLength: () => this.bytesB.length(),
    });
    return this.fsField;
  },

  /** INC-26 pass P6's own builder (fs-ladders.ts) — the fs argument-
   * validation ladders: PathBuilder's shape (its own `cached()` memo,
   * its own `%w.fsl.*` prefix). All twelve keys are built: fs.
   * toUnixTimestamp, fs.existsChk, fs.mkdtempChk, fs.mkdtempSyncChk,
   * fs.readFileChk, fs.opendirChk, fs.watchFileChk, fs.streamOptsChk,
   * fs.readChk, fs.lchmodChk, fs.lchmodSyncChk, fsp.lchmodChk (the last
   * built inline in this file's own dispatch, not through this getter —
   * see the "fsp.lchmodChk" case's own comment for why). */
  get fsl(): FsLaddersBuilder {
    this.fslField ??= new FsLaddersBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      strRef: () => this.strRef,
      strType: () => this.strType,
      dynRef: () => this.dyn.dynRef(),
      dynT: () => this.dyn.dynT(),
      arrRef: () => this.dyn.arrRef(),
      strToNum: () => this.strToNumHelper(),
      wallClockFunc: () => this.wallClockFuncOrThrow(),
      specificType: () => this.dyn.specificType(),
      concat: () => this.concatHelper(),
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      setCellError: (c, className, name, pushMessage, codeLit) => this.emitSetCellError(c, className, name, pushMessage, codeLit),
      boxBool: (c, pushValue) => this.dyn.boxBool(c, pushValue),
      undefinedGlobal: () => this.dyn.undefinedGlobal(),
      callFn: () => this.dyn.callFn(),
      arrPush: () => this.dyn.arrPush(),
      dynArrNewLen: () => this.vecs.newLen(this.dynVecInfo()),
      existsSyncHelper: () => this.fs.existsSyncHelper(),
      setTimeout: () => this.timers.setTimeout(),
      voidClosPair: () => this.closPairFor([], []),
      // board #155 (rev-29's CP1 review N-1): the SAME "print the reason,
      // then trap" primitive inspect.ts's own `namedTrap` dep uses for
      // S058 (assembler/errors/uncaught.ts's reportUncaughtHelper on a fresh EXC_STR cell).
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      objT: () => this.dyn.objT(),
      objRef: () => this.dyn.objRef(),
      objGet: () => this.dyn.objGet(),
      entriesArrayType: () => this.dyn.entriesArrayType(),
      entryT: () => this.dyn.entryT(),
      entryRef: () => this.dyn.entryRef(),
      guardCell: (c: Code) => this.dyn.guardCell(c),
      strEq: () => this.strEqHelper(),
      isEncoding: () => this.bytesB.isEncodingHelper(),
      numReceived: () => this.bytesB.numReceivedHelper(),
      jsToNumber: () => this.jsToNumberHelper(),
      toInt32: () => this.toInt32Helper(),
      notFn: () => this.dyn.notFn(),
      mkdtempSyncHelper: () => this.fs.mkdtempSyncHelper(),
      bytesLength: () => this.bytesB.length(),
      bytesPayloadT: () => this.dyn.bytesPayloadT(),
    });
    return this.fslField;
  },

  /** INC-28 U1's own builder (childproc.ts) — child_process's synchronous
   * surface behind ONE `cpCall` import: the request and result records,
   * the run helper, the family wrappers and type:spawnRes. */
  get cp(): ChildProcBuilder {
    const strVec = (): VecInfo => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
    this.cpField ??= new ChildProcBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      cpCallFunc: () => this.cpCallFuncOrThrow(),
      writeFunc: () => this.writeFunc,
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      osErrnoName: () => this.os.errnoNameHelper(),
      osSignalName: () => this.os.signalNameHelper(),
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      stringVecRef: () => this.vecs.vecRef(strVec()),
      stringVecLen: (c) => c.structGet(strVec().struct, LEN),
      stringVecGet: () => this.vecs.getFlat(strVec()),
      bytesRef: () => this.bytesB.bytesRef(),
      bytesFromStrUtf8: () => this.bytesB.fromStrHelper("utf8", "internal"),
      bytesLength: () => this.bytesB.length(),
      bytesGetElem: () => this.bytesB.get("u8"),
      bytesNewLen: () => this.bytesB.newLen("u8", "internal"),
      bytesSetElem: () => this.bytesB.setElem("u8"),
      bytesToStrUtf8: () => this.bytesB.toStrHelper("utf8"),
      throwCoded: (c, className, name, pushMessage, pushCode) => this.emitSetCellErrorCoded(c, className, name, pushMessage, pushCode),
      newErrorCoded: (c, pushMessage, pushCode) => {
        const exc = this.exc();
        c.globalGet(this.classes.vtGlobal("%Error"));
        this.pushStrLitInto(c, "Error");
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      errRef: () => ({ kind: "ref", nullable: true, typeIndex: this.exc().errT }),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      inspectStr: () => this.insp.str(),
      killSignalByName: () => this.proc.killSignalByNameHelper(),
      envPairs: () => this.proc.envPairs(),
    });
    return this.cpField;
  },

  /** Units G1-G3's builder (hostev.ts): process signal listeners and the
   * host-event sources' shared dispatcher. */
  get hev(): HostEvBuilder {
    this.hevField ??= new HostEvBuilder(this.mb, {
      evPollFunc: () => this.evPollFuncOrThrow(),
      sigCallFunc: () => {
        if (this.sigCallFunc === null) throw new Error("emitter bug: a signal listener was reached but tsinter.sigCall was never imported");
        return this.sigCallFunc;
      },
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      voidClos: () => this.closPairFor([], []),
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      signals: this.hevSignals,
      watch: this.hevWatch,
      watchCallFunc: () => {
        if (this.watchCallFunc === null) throw new Error("emitter bug: fs.watch was reached but tsinter.watchCall was never imported");
        return this.watchCallFunc;
      },
      watchStart: () => this.fs.watchStartHelper(),
      watchError: () => this.fs.watchErrorHelper(),
      strRef: () => this.strRef,
      strType: () => this.strType,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      strClos: () => this.closPairFor([this.strVal], []),
      stdin: this.hevStdin,
      stdinCallFunc: () => {
        if (this.stdinCallFunc === null) throw new Error("emitter bug: process.stdin was reached but tsinter.stdinCall was never imported");
        return this.stdinCallFunc;
      },
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      bufType: () => this.bytesB.bufType(),
      dataClos: () => this.closPairFor([this.bytesB.bytesRef()], []),
      promRef: () => this.proms.promRef(),
      promMint: () => this.proms.mint(),
      promSettle: () => this.proms.settle(),
      excObjKind: EXC_OBJ,
      writeStdout: (c) => {
        const h = this.ensureHelpers();
        c.call(h.stage);
        c.i32Const(FD_STDOUT);
        c.call(h.flush);
      },
      strdecWrite: () => this.strdec.writeHelper(),
      strdecNext: () => this.strdec.nextHelper(),
      concat: () => this.concatHelper(),
      throwCoded: (c, className, name, pushMessage, pushCode) => this.emitSetCellErrorCoded(c, className, name, pushMessage, pushCode),
      nowFunc: () => {
        if (this.nowFunc === null) throw new Error("emitter bug: a host-event module without tsinter.now");
        return this.nowFunc;
      },
    });
    return this.hevField;
  },

  /** INC-28 U2's builder (childasync.ts) — spawn's asynchronous surface:
   * the ChildProcess value, the SPAWN request, the poll phase. */
  get cpa(): ChildAsyncBuilder {
    const strVec = (): VecInfo => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
    this.cpaField ??= new ChildAsyncBuilder(this.mb, {
      strRef: () => this.strRef,
      cpCallFunc: () => this.cpCallFuncOrThrow(),
      evPollFunc: () => this.evPollFuncOrThrow(),
      // Units G1-G3: the host-event sources, dispatched from the poll phase.
      ...(this.hevModule ? { foreign: () => this.hev.dispatchHelper() } : {}),
      writeFunc: () => this.writeFunc,
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      stringVecRef: () => this.vecs.vecRef(strVec()),
      stringVecLen: (c) => c.structGet(strVec().struct, LEN),
      stringVecGet: () => this.vecs.getFlat(strVec()),
      envPairs: () => this.proc.envPairs(),
      stageRun: () => this.cp.stageRunHelper(),
      checkFile: () => this.cp.checkFileHelper(),
      checkArgs: () => this.cp.checkArgsHelper(),
      checkCwdEnv: () => this.cp.checkCwdEnvHelper(),
      codeName: () => this.cp.codeNameHelper(),
      signalName: () => this.cp.signalNameHelper(),
      osErrnoNum: (c, name) => this.os.emitErrnoNum(c, name),
      concat: () => this.concatHelper(),
      throwCoded: (c, className, name, pushMessage, pushCode) => this.emitSetCellErrorCoded(c, className, name, pushMessage, pushCode),
      newErrorCoded: (c, pushMessage, pushCode) => {
        const exc = this.exc();
        c.globalGet(this.classes.vtGlobal("%Error"));
        this.pushStrLitInto(c, "Error");
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      voidClos: () => this.closPairFor([], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      exitClos: () => this.closPairFor([I32, F64, I32], []),
      errorClos: () => this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []),
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      pipes: this.pipeModule,
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      bufType: () => this.bytesB.bufType(),
      dataClos: () => this.closPairFor([this.bytesB.bytesRef()], []),
      toUpperCase: () => this.casing.toUpperCase(),
      killSignalByName: () => this.proc.killSignalByNameHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
    });
    return this.cpaField;
  },

  get dc(): DcBuilder {
    this.dcField ??= new DcBuilder(this.mb, this.dyn, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      concat: () => this.concatHelper(),
      strEq: () => this.strEqHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      vec: () => this.dynVecInfo(),
      vecPush: () => this.dyn.arrPush(),
      vecNewLen: () => this.vecs.newLen(this.dynVecInfo()),
      setCellError: (c, className, name, pushMessage, codeLit) =>
        this.emitSetCellError(c, className, name, pushMessage, codeLit),
      exc: () => this.exc(),
      cellClear: (c) => this.emitCellClearInto(c),
      cellToDyn: () => this.dcCellToDynHelper(),
      voidClos: () => this.closPairFor([], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      setImmediate: () => this.timers.setImmediate(),
      promRef: () => this.proms.promRef(),
      promT: () => this.proms.promT,
      mint: () => this.proms.mint(),
      settle: () => this.proms.settle(),
      thenGo: () => this.dynThenGoFn(this.dcLoc ?? { file: "<dc>", start: 0, end: 0 }),
      thenMode: DYNTHEN_THEN,
      excRef: EXC_REF,
      alsLive: this.alsLive,
    });
    return this.dcField;
  },
} satisfies ThisType<Assembler> & PartAccessors;

declare module "../../emitter.js" {
  interface Assembler {
    readonly os: (typeof buildersHostPart)["os"];
    readonly proc: (typeof buildersHostPart)["proc"];
    readonly path: (typeof buildersHostPart)["path"];
    readonly fs: (typeof buildersHostPart)["fs"];
    readonly fsl: (typeof buildersHostPart)["fsl"];
    readonly cp: (typeof buildersHostPart)["cp"];
    readonly hev: (typeof buildersHostPart)["hev"];
    readonly cpa: (typeof buildersHostPart)["cpa"];
    readonly dc: (typeof buildersHostPart)["dc"];
  }
}
