/* The Assembler's construction (unit R1): the constructor's body, which
 * sets the module's types and gates and the host imports' indices from
 * the whole IR before the walk. The constructor calls initAssembler right
 * after the state bases' fields (assembler/fields/) and its own are
 * defined; the statements run in the order they always did, each `this`
 * written `asm`. */
import { ITER_PROBE, type IrType, moduleUsesBigint, moduleUsesSymbol, type IrWasmLib } from "../../../ir/nodes.js";
import { computeMayThrow } from "../../shared/may-throw.js";
import {
  IMPORT_CHDIR,
  IMPORT_CP_CALL,
  IMPORT_EV_POLL,
  IMPORT_EXIT,
  IMPORT_NET_CALL,
  IMPORT_RANDOM,
  IMPORT_SLEEP,
  IMPORT_SIG_CALL,
  IMPORT_STDIN_CALL,
  IMPORT_FETCH,
  IMPORT_TLS_CALL,
  IMPORT_WATCH_CALL,
  IMPORT_FS_CALL,
  IMPORT_HOST_NUM,
  IMPORT_HOST_STR,
  IMPORT_KILL,
  IMPORT_MODULE,
  IMPORT_NOW,
  IMPORT_SEED,
  IMPORT_UMASK,
  IMPORT_WALL_CLOCK,
  IMPORT_TZ_CALL,
  IMPORT_WRITE,
} from "../abi.js";
import { BytesDyn } from "../dynb/bytes-dyn.js";
import { isTypedCrossing, typedCarrierIds } from "../dyn-typed.js";
import { isTypedCtorValue, isTypedNewFromDyn } from "../dyn-typed-ctor.js";
import { armIcStats } from "../ic-stats.js";
import { setFlatCrossing } from "../stringsb/flat.js";
import { Ropes } from "../ropes.js";
import { usesClassUnions } from "../../../ir/class-unions.js";
import { resetZeroTailTypes, setCanonNaNFunc, setCharsType, setTrapHook } from "../codeb/state.js";
import { F64, I32, I64, type ValType } from "../module.js";
import { asIrModule, type WModule } from "../smb/wir.js";
import { hasSharedChecks } from "../../../ir/shared-checks.js";
import { planI32 } from "../i32.js";
import { NO_I32 } from "./consts/env-flags.js";
import { LIB_STAGE_BASE, wasmLibValTypes } from "./consts/library.js";
import {
  moduleCanLackKey,
  irHasReservedKeyLit,
  moduleHasIdentityKeys,
  zoneFreeDateLiteral,
  isConvFnClosure,
  isDynPrototypeRead,
  isObjModelNode,
  isIslandObjectCreate,
} from "./ir-facts.js";
import {
  reachableFunctionNames,
  libCallWhere,
  timerSurfaceReachable,
  hostCallsReachable,
  mathRandomReachable,
  dateNowReachable,
  perfNowReachable,
} from "./reach/core.js";
import {
  fsCallReachable,
  mayThrowView,
  cpCallReachable,
  eventModuleReachable,
  pipeModuleReachable,
} from "./reach/fs-child.js";
import {
  fetchModuleReachable,
  netModuleReachable,
  httpModuleReachable,
  tlsHostKey,
  isCryptoRandomKey,
  isTlsKey,
  closeOverrideReachable,
} from "./reach/net.js";
import {
  hostStrReachable,
  hostNumReachable,
  procStreamReachable,
  emitWarningReachable,
  killReachable,
  chdirReachable,
  umaskReachable,
  exitReachable,
  exitListenerSurfaceReachable,
  unhandledRejectionReachable,
  rejectionHandledReachable,
} from "./reach/process.js";
import { hasStrConcat, hasStrView } from "./string-prescan.js";
import { NO_INTEGRITY_LIVE, typedIntegrityLive } from "./integrity/live.js";
import { copyOriginLiveOf } from "./record/copy-origin.js";
import { MessageMarks } from "./dyn/message-marks.js";
import { NO_EXTRAS_LIVE, extrasLiveOf } from "./extras/live.js";
import type { Assembler } from "../emitter.js";

/** The fields initAssembler sets, in the order it first sets them. */
export const ASSEMBLER_INIT_FIELDS = [
  "strType", "strViewsLive", "ropes", "nodesLive", "undefSlots", "mayMiss", "classUnions", "idKeys",
  "integrityLive", "extrasLive", "copyOriginLive", "undefMarksLive", "ownKeysLive", "engineLive", "lib", "libRandomFunc",
  "libWriteFunc", "writeFunc", "hevSignals", "hevWatch", "fhLive", "hevStdin", "hevModule",
  "nowFunc", "seedFunc", "wallClockFunc", "hostStrFunc", "hostNumFunc", "exitFunc", "killFunc",
  "chdirFunc", "umaskFunc", "fsCallFunc", "cpCallFunc", "cpEventModule", "netModule",
  "procStreamModule", "bigModule", "symModule", "reservedKeysLive", "checksCalls", "closeOverride", "httpModule",
  "fetchModule", "fetchEvents", "fetchBlocked", "eventModule", "pipeModule", "evPollFunc",
  "netCallFunc", "tlsModule", "caSetModule", "dgramModule", "tlsCallFunc", "randomFunc",
  "sleepFunc", "sigCallFunc", "watchCallFunc", "stdinCallFunc", "fetchCallFunc", "tzCallFunc",
  "needsExitDrain", "usesExitCode", "needsUnhandledRejectionDispatch",
  "needsRejectionHandledDispatch", "needsListenerLoopTerm", "alsLive", "domexLive", "objModelLive", "fnAdaptersLive",
  "globalBoxLive", "objCreateLive", "nullProtoLive", "accessorsLive", "tplLive", "typedDynLive",
  "bytesDyn", "messageMarks",
  "bytesCtorLive", "urlDynLive", "regexIslandLive", "inspHiddenLive",
  "dynValuesLive", "builtinObjLive", "viewsLive", "viewIntegLive", "viewInhLive", "iterCursorsLive", "cursorGlobal",
  "i32Plan", "mayThrow", "mayThrowIndirect", "asyncEntry",
] as const;

/** An Assembler under construction: the fields in ASSEMBLER_INIT_FIELDS
 * are writable here, and only here; every other reader sees them as
 * the Assembler declares them. */
export type AssemblerInit = Omit<Assembler, (typeof ASSEMBLER_INIT_FIELDS)[number]> & {
  -readonly [K in (typeof ASSEMBLER_INIT_FIELDS)[number]]: Assembler[K];
};

/** What one emission assumes of the finished module, null where it makes its
 * own guess: whether a dynamic value can be a byte array (dynb/bytes-dyn.ts),
 * whether byte arrays carry their class (codeb/bytes-marks.ts), and whether
 * class fields have the marks messages read (dyn/message-marks.ts). */
export interface EmissionGuess {
  bytesDyn: boolean | null;
  marks: boolean | null;
  messageMarks: boolean | null;
}

/** Sets the fields in ASSEMBLER_INIT_FIELDS on a new Assembler (its
 * constructor's body). */
export function initAssembler(asm: AssemblerInit, mod: WModule, guess: EmissionGuess): void {
  // SCRIPTC_WASM_IC_STATS=1 (ic-stats.ts): the counters, armed before
  // anything can mint the box type.
  armIcStats(asm.mb);
  // The uniform artifact contract (abi.ts): every module imports write,
  // owns a memory, and exports it — even a pure-compute program. Hosts
  // stay one shape; the cost is one page and one trivial import.
  //
  // Strings are arrays of UTF-16 CODE UNITS — the register's stance
  // (SEMANTICS.md S002): length/indexing/identity are JS-exact,
  // lone surrogates survive storage, and UTF-8 exists only at the write
  // boundary (the stage helper transcodes, replacing lone surrogates
  // with U+FFFD exactly as Node's stdout write does). Storage is
  // MUTABLE because array.new_default/array.copy (the concat path)
  // require it — strings stay immutable by discipline: nothing outside
  // the concat builder may write an element.
  asm.strType = asm.mb.arrayType("i16", true);
  // No raw ref.cast to it from here on (codeb/gc.ts castChars).
  setCharsType(asm.strType);
  // Strings unit S2: concatenation nodes (ropes.ts), and the flatten
  // crossing every code-unit reader goes through (strings.ts emitFlat).
  // A module with no concatenation can hold no node: it keeps the
  // plain-cast crossing (strings.ts, crossing unset).
  // Strings unit S3: slice views (slices.ts) — a module with no view
  // producer keeps S2's two shapes, byte-identical.
  asm.strViewsLive = hasStrView(mod);
  asm.ropes = new Ropes(asm.mb, asm.strType, () => asm.concatHelper(), () => asm.strTooLongHelper(), asm.strViewsLive);
  asm.nodesLive = asm.strViewsLive || hasStrConcat(mod);
  asm.undefSlots = (mod as { undefSlots?: true }).undefSlots === true;
  asm.mayMiss = asIrModule(mod).mayMiss ?? {};
  asm.classUnions = asm.undefSlots && usesClassUnions(asIrModule(mod), () => reachableFunctionNames(mod));
  // A check of a class union is sound only where no fold dropped a
  // narrowing it stands behind (lowerToIr, LowererMode.classUnionChecks).
  if (asm.classUnions && (mod as { classUnionChecks?: true }).classUnionChecks !== true) {
    throw new Error("internal: a module using class unions was lowered without classUnionChecks");
  }
  resetZeroTailTypes();
  asm.idKeys = moduleHasIdentityKeys(mod);
  asm.integrityLive = asm.undefSlots ? typedIntegrityLive(mod) : NO_INTEGRITY_LIVE;
  asm.extrasLive = asm.undefSlots ? extrasLiveOf(mod) : NO_EXTRAS_LIVE;
  asm.copyOriginLive = copyOriginLiveOf(mod);
  asm.messageMarks = new MessageMarks(guess.messageMarks ?? false);
  asm.undefMarksLive = asm.undefSlots && moduleCanLackKey(mod as unknown as { functions: unknown });
  asm.ownKeysLive = asm.irNodeReachable(mod, (rec) => rec["kind"] === "dynFrom" && rec["ownKeys"] === true);
  setFlatCrossing(asm.nodesLive ? { strType: asm.strType, flat: () => asm.ropes.flat(), flatCast: () => asm.ropes.flatCast() } : null);
  // Phase 2 E0/E1: a module that reaches the island engine carries it
  // (engine.ts), and the engine's code owns memory 0 — so the decision
  // is made HERE, before any instruction is built, and moves every
  // memory instruction of ours to memory 1. Every other module is
  // byte-identical to a build without engine support.
  asm.engineLive = libCallWhere(mod, (fn) => fn === "island.eval");
  if (asm.engineLive) asm.mb.reserveEngineMemory();
  // ── begin INC-26 host-import block (the ONE prescan-guarded importFunc site; wasm-host-fs-p5 (f) anchors here) ──
  // Library mode (docs/design/wasm-library-mode.md §2.6): the closed
  // import world. The host imports the program reaches come first (imports
  // occupy the front of the function index space), then `write` becomes
  // a function of the module's own (its bytes are the failure text, never
  // output), and any other `tsinter` import the program would need is the
  // named refusal library:import:<name>.
  setTrapHook(null);
  setCanonNaNFunc(null);
  asm.lib = (mod as { wasmLib?: IrWasmLib }).wasmLib ?? null;
  if (asm.lib !== null) {
    const lib = asm.lib;
    const reached = hostCallsReachable(mod);
    const randomReached = mathRandomReachable(mod);
    for (const imp of lib.imports) {
      const key = `${imp.module}.${imp.name}`;
      const isRandom = imp.role === "random" && randomReached;
      const isReport = lib.report !== null && lib.report.module === imp.module && lib.report.name === imp.name;
      if (!reached.has(key) && !isRandom && !isReport) continue;
      const params: ValType[] = [];
      for (const c of imp.params) params.push(...wasmLibValTypes(c));
      const idx = asm.mb.importFunc(imp.module, imp.name, asm.mb.funcType(params, imp.result === null ? [] : wasmLibValTypes(imp.result)));
      asm.libImports.set(key, idx);
      if (imp.role === "random") asm.libRandomFunc = idx;
    }
    const libWrite = asm.mb.declareFunc(asm.mb.funcType([I32, I32, I32], []), "%lib.write");
    asm.libWriteFunc = libWrite;
    asm.libInit();
    const realImport = asm.mb.importFunc.bind(asm.mb);
    asm.mb.importFunc = (module: string, name: string, type: number): number => {
      if (module === IMPORT_MODULE && name === IMPORT_WRITE) return libWrite;
      if (module === IMPORT_MODULE) {
        asm.refuse(`library:import:${name}`);
        return libWrite;
      }
      return realImport(module, name, type);
    };
  }
  asm.writeFunc = asm.mb.importFunc(
    IMPORT_MODULE,
    IMPORT_WRITE,
    asm.mb.funcType([I32, I32, I32], []),
  );
  // The timer runtime's clock (abi.ts). Imports occupy the FRONT of the
  // function index space, so this decision cannot wait for the walk to
  // discover a `timers.*` libCall — it is made by prescanning the
  // REACHABLE functions the same generic way reachability itself is
  // found, on libCall keys only (GH #1006: a program's own names are not
  // calls). An import too many refuses a library module; one too few is
  // an emitter bug, and the runtime says so by name if it ever happens.
  // INC-25 P6 (D3/abi.ts's own text): `perf.now` reads the SAME clock
  // timers do, so it widens `now`'s minting condition rather than
  // getting a clock of its own — `timers.*` (prefix) OR `perf.now`
  // (exact).
  // INC-29 U1: a net module's `_loop` is built from the timer runtime,
  // which reads `now`, whether or not the program arms a timer itself.
  const netMod = netModuleReachable(mod);
  // Units G1-G3: a host-event module's `_loop` reads `now` too.
  const hevSignals = libCallWhere(mod, (fn) => fn === "process.onSignal" || fn === "process.offSignal");
  const hevWatch = libCallWhere(mod, (fn) => fn === "fs.watch" || fn === "fs.watchCb" || fn === "watcher.close");
  const hevStdin = libCallWhere(mod, (fn) => fn === "stdin.onData" || fn === "stdin.onEnd" || fn === "stdin.onError" || fn === "stdin.nextChunk" || fn.startsWith("rl."));
  const hevMod = hevSignals || hevWatch || hevStdin;
  asm.hevSignals = hevSignals;
  asm.hevWatch = hevWatch;
  asm.fhLive = libCallWhere(mod, (fn) => fn.startsWith("fh."));
  asm.hevStdin = hevStdin;
  asm.hevModule = hevMod;
  // #227: a fetch module's `_loop` reads `now` too.
  const fetchReach = fetchModuleReachable(mod);
  const fetchReached = fetchReach !== "none";
  const fetchMod = fetchReached && !netMod && !eventModuleReachable(mod);
  const fetchCalled = fetchMod && fetchReach === "fetch";
  asm.nowFunc =
    timerSurfaceReachable(mod) || perfNowReachable(mod) || netMod || hevMod || fetchMod || asm.engineLive
      ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_NOW, asm.mb.funcType([], [F64]))
      : null;
  // `seed`'s twin decision (INC-25 P1, abi.ts §8.1): present only in
  // modules that reach Math.random, minted by the same front-of-the-
  // function-index-space prescan `now` uses.
  asm.seedFunc = (mathRandomReachable(mod) && asm.lib === null) || asm.engineLive
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_SEED, asm.mb.funcType([], [I64]))
    : null;
  // `wallClock`'s decision (INC-25 P6, D3/D6, C-1): present only in
  // modules that reach `date.now` — minted RIGHT AFTER `seedFunc` so
  // `seed`'s own index position is unchanged by this pass.
  // INC-29 U2: an http module reads it too (a response's Date header).
  // Phase 2 E0: the island engine reads both clocks (its WASI
  // clock_time_get shim: Date.now and performance.now inside an eval).
  asm.wallClockFunc = dateNowReachable(mod) || httpModuleReachable(mod) || asm.engineLive
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_WALL_CLOCK, asm.mb.funcType([], [F64]))
    : null;
  // `hostStr`/`hostNum`'s decision (INC-26 P1, D2): present only in
  // modules that reach argv, env, cwd or platform, minted right after
  // `wallClockFunc` so nothing before it moves.
  asm.hostStrFunc = hostStrReachable(mod)
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_HOST_STR, asm.mb.funcType([I32, I32, I32, I32], [I32]))
    : null;
  // SEMANTICS.md S118: a module that receives a host-OS signal or errno
  // number (kill, child processes, net, signals, stdin) names it through
  // hostNum kinds 16/17 (ostables.ts), so it imports hostNum as well.
  asm.hostNumFunc =
    hostNumReachable(mod) || killReachable(mod) || cpCallReachable(mod) || eventModuleReachable(mod) || netMod || httpModuleReachable(mod) || hevSignals || hevStdin
      ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_HOST_NUM, asm.mb.funcType([I32, I32], [F64]))
      : null;
  // `exit`'s decision (INC-26 P1, D3): present only in modules that call
  // `process.exit`, minted right after `hostNumFunc`.
  // A module that writes process.exitCode needs it too: an uncaught
  // error then exits with the held code (reportUncaughtHelper).
  asm.exitFunc = exitReachable(mod) || libCallWhere(mod, (fn) => fn === "process.setExitCode" || fn === "process.clearExitCode")
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_EXIT, asm.mb.funcType([I32], []))
    : null;
  // `kill`/`chdir`/`umask`'s decisions (INC-26 P3, design §2.7/§0.5):
  // three NEW conditional imports, each minted right after `exitFunc` so
  // nothing before it moves. Each carries its OWN errno enumeration
  // (§3B/§0.5) — never §6.3's fs table (a later pass, not yet built) and
  // never each other's.
  asm.killFunc = killReachable(mod)
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_KILL, asm.mb.funcType([I32, I32], [I32]))
    : null;
  asm.chdirFunc = chdirReachable(mod)
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_CHDIR, asm.mb.funcType([I32, I32], [I32]))
    : null;
  asm.umaskFunc = umaskReachable(mod)
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_UMASK, asm.mb.funcType([I32, I32], [I32]))
    : null;
  // `fsCall`'s decision (INC-26 P4, design §2.6): ONE effect-dispatcher
  // import behind THIRTEEN keys, minted right after `umaskFunc` so
  // nothing before it moves. Signature: (op, aPtr, aLen, bPtr, bLen, x,
  // y) -> status (i32); never throws (§6.1) — a THIRD, separate errno
  // enumeration from kill's and chdir's (§6.3).
  asm.fsCallFunc = fsCallReachable(mod)
    ? asm.mb.importFunc(
        IMPORT_MODULE,
        IMPORT_FS_CALL,
        asm.mb.funcType([I32, I32, I32, I32, I32, I32, I32], [I32]),
      )
    : null;
  // `cpCall`'s decision (INC-28 U1, abi.ts): ONE op-dispatched import
  // behind the five child_process keys, minted right after `fsCallFunc`
  // so nothing before it moves. Signature: (op, ptr, len, h, which) ->
  // i32; the host holds each finished child's result behind a handle.
  asm.cpCallFunc = cpCallReachable(mod)
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_CP_CALL, asm.mb.funcType([I32, I32, I32, I32, I32], [I32]))
    : null;
  // `evPoll`'s decision (INC-28 U2, abi.ts): the host's event queue, in
  // event modules only, minted LAST so no earlier import index moves.
  asm.cpEventModule = eventModuleReachable(mod);
  asm.netModule = netMod;
  asm.procStreamModule = procStreamReachable(mod);
  asm.bigModule = moduleUsesBigint(asIrModule(mod));
  asm.symModule = moduleUsesSymbol(asIrModule(mod));
  asm.reservedKeysLive = asm.symModule || irHasReservedKeyLit(mod);
  asm.checksCalls = hasSharedChecks(asIrModule(mod), () => asm.engineLive);
  if (!asm.checksCalls && asIrModule(mod).uncheckedMissing !== true) {
    throw new Error("internal: a module without the shared checks was lowered for them (lowerToIr, LowererMode.uncheckedMissing)");
  }
  asm.closeOverride = closeOverrideReachable(mod);
  asm.httpModule = httpModuleReachable(mod);
  // INC-29 U1: a net module is an event module too; units G1-G3: so is a
  // host-event module; #227: so is a module that calls fetch().
  asm.fetchModule = fetchMod;
  asm.fetchEvents = fetchCalled;
  asm.fetchBlocked = fetchReached && !fetchMod;
  asm.eventModule = asm.cpEventModule || netMod || hevMod || fetchCalled;
  asm.pipeModule = pipeModuleReachable(mod);
  asm.evPollFunc = asm.eventModule
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_EV_POLL, asm.mb.funcType([I32, I32], [I32]))
    : null;
  // `netCall`'s decision (INC-29 U1, abi.ts): ONE op-dispatched import for
  // node:net's OS-level operations, minted after evPoll so no earlier
  // import index moves.
  asm.netCallFunc = netMod
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_NET_CALL, asm.mb.funcType([I32, I32, I32, I32, I32], [I32]))
    : null;
  // `tlsCall`'s decision (INC-29 U4, abi.ts): the host's TLS engine, in
  // modules that reach node:tls, node:https or the CA store, minted after
  // netCall so no earlier import index moves.
  asm.tlsModule = libCallWhere(mod, isTlsKey);
  asm.caSetModule = libCallWhere(mod, (fn) => fn === "tlsca.set");
  asm.dgramModule = libCallWhere(mod, (fn) => fn.startsWith("dgram."));
  asm.tlsCallFunc = libCallWhere(mod, tlsHostKey)
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_TLS_CALL, asm.mb.funcType([I32, I32, I32, I32, I32], [I32]))
    : null;
  // `random`'s decision: node:crypto's entropy read, in modules that
  // reach randomUUID / randomBytes, minted after tlsCall so no earlier
  // import index moves. Phase 2 E2: the island engine reads it too (the
  // shared web prelude's crypto.getRandomValues / randomUUID).
  asm.randomFunc = libCallWhere(mod, isCryptoRandomKey) || asm.engineLive
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_RANDOM, asm.mb.funcType([I32, I32], []))
    : null;
  // `sleep`'s decision (unit H, abi.ts): Atomics.wait's synchronous
  // sleep, in modules that reach `atomics.wait`, minted after random so
  // no earlier import index moves.
  asm.sleepFunc = libCallWhere(mod, (fn) => fn === "atomics.wait")
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_SLEEP, asm.mb.funcType([F64], []))
    : null;
  // `sigCall`'s decision (unit G1, abi.ts): signal subscriptions, in
  // modules that reach a signal listener, minted after sleep so no
  // earlier import index moves.
  asm.sigCallFunc = hevSignals
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_SIG_CALL, asm.mb.funcType([I32, I32], [I32]))
    : null;
  // `watchCall`'s decision (unit G3, abi.ts): file-system event watches,
  // in modules that reach fs.watch, minted after sigCall so no earlier
  // import index moves.
  asm.watchCallFunc = hevWatch
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_WATCH_CALL, asm.mb.funcType([I32, I32, I32, I32], [I32]))
    : null;
  // `stdinCall`'s decision (unit G2, abi.ts): reads of fd 0, in modules
  // that reach process.stdin's events or node:readline, minted after
  // watchCall so no earlier import index moves.
  asm.stdinCallFunc = hevStdin
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_STDIN_CALL, asm.mb.funcType([I32], [I32]))
    : null;
  // `fetch`'s decision (#227, abi.ts): the host's fetch, in fetch modules
  // only, minted LAST so no earlier import index moves.
  asm.fetchCallFunc = fetchCalled
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_FETCH, asm.mb.funcType([I32, I32, I32, I32, I32], [I32]))
    : null;
  // `tzCall`'s decision (SEMANTICS.md S113, abi.ts): the host's local
  // time zone, in modules that parse a date string that may be an
  // offset-less date-time (local time) — a parse of a string literal that
  // carries its zone, or has no time, never asks — minted after fetch so
  // no earlier import index moves.
  asm.tzCallFunc = asm.engineLive || libCallWhere(mod, (fn, args) => (fn === "date.parseGetTime" && !zoneFreeDateLiteral(args[0])) || fn === "date.tzOffsetMin")
    ? asm.mb.importFunc(IMPORT_MODULE, IMPORT_TZ_CALL, asm.mb.funcType([I32, F64, I32, I32], [F64]))
    : null;
  // ── end INC-26 host-import block ──
  // The exit-drain gate's STATIC fact (see exitListenerSurfaceReachable's
  // own comment on why this must not be a runtime flag): true iff
  // process.exit/onExit/offExit is reached anywhere in the module.
  asm.needsExitDrain = asm.exitFunc !== null || exitListenerSurfaceReachable(mod);
  asm.usesExitCode = libCallWhere(mod, (fn) => fn === "process.setExitCode" || fn === "process.clearExitCode");
  asm.needsUnhandledRejectionDispatch = unhandledRejectionReachable(mod);
  asm.needsRejectionHandledDispatch = rejectionHandledReachable(mod);
  asm.needsListenerLoopTerm = asm.needsUnhandledRejectionDispatch || asm.needsRejectionHandledDispatch;
  asm.alsLive = libCallWhere(mod, (fn) => fn.startsWith("als."));
  asm.domexLive = asm.libCallReachable(mod, [
    "error.newDom",
    "error.domClone",
    "dyn.structuredClone",
    "dyn.cloneTransferFail",
    "str.atob",
    "str.btoa",
  ]) || asm.fetchModule;
  // Unit A2: the island's `Object.create(...)` (jsOp callMethod over
  // globalGet("Object")) can build a null-prototype object or a linked
  // one; both readers' refusals are installed only where it appears.
  // GH #647: so does String, Number or Boolean taken as a value where a
  // dynamic `prototype` is read: each has its own prototype object.
  asm.objModelLive = (mod as { objModel?: true }).objModel === true || asm.irNodeReachable(mod, (rec) => isObjModelNode(rec)) ||
    (asm.irNodeReachable(mod, isConvFnClosure) && asm.irNodeReachable(mod, isDynPrototypeRead));
  const adapters = new Set(mod.functions.filter((f) => f.adapterOf !== undefined).map((f) => f.name));
  asm.fnAdaptersLive = asm.irNodeReachable(mod, (rec) => (rec["kind"] === "closure" && adapters.has(rec["fnName"] as string)) || rec["kind"] === "arityWiden");
  // Units U3 + U4 (review): globalThis taken as a dynamic value — every
  // reflection helper stops on its box (dyn.globalReflectGuard).
  asm.globalBoxLive = asm.objModelLive && asm.irNodeReachable(mod, (rec) => {
    if (rec["kind"] !== "libCall" || rec["fn"] !== "om.builtinValue") return false;
    const a = (rec["args"] as { kind?: string; value?: unknown }[] | undefined)?.[0];
    return a?.kind === "strLit" && a.value === "globalThis";
  });
  asm.objCreateLive = asm.objModelLive || asm.irNodeReachable(mod, (rec) => isIslandObjectCreate(rec));
  asm.nullProtoLive =
    asm.objCreateLive ||
    asm.irNodeReachable(
      mod,
      (rec) =>
        rec["kind"] === "libCall" &&
        typeof rec["fn"] === "string" &&
        (rec["fn"] === "dyn.objCreateNullProto" || rec["fn"].startsWith("http.") || rec["fn"].startsWith("https.")),
    );
  asm.accessorsLive = asm.objModelLive || asm.irNodeReachable(mod, (rec) => rec["kind"] === "jsOp" && rec["op"] === "defineGetter");
  asm.tplLive = asm.irNodeReachable(mod, (rec) => (rec["kind"] === "jsOp" && rec["op"] === "tplStrings") || rec["kind"] === "tplStringsDyn");
  {
    const unionHasBytes = (id: string): boolean => (mod.unions ?? []).some((u) => u.id === id && u.arms.some((arm) => arm.kind === "bytes"));
    const unionHasUrl = (id: string): boolean => (mod.unions ?? []).some((u) => u.id === id && u.arms.some((arm) => arm.kind === "url"));
    // A crossing whose type carries a non-u8 typed array anywhere (a
    // record field, a union arm, a boxed function's parameter or
    // result), either way (dyn-typed.ts).
    const carriers = typedCarrierIds(mod.records ?? [], mod.unions ?? []);
    // (Item 10, PR 2: or a 32-bit constructor read as a value, whose
    // `new` makes one; dyn-typed-ctor.ts.)
    asm.typedDynLive = asm.irNodeReachable(mod, (rec) => isTypedCrossing(rec, carriers) || isTypedCtorValue(rec, true));
    // GH #901: the guess is whether the program itself makes a Buffer or a
    // DataView and boxes a value; emitWasmModule corrects it
    // (codeb/bytes-marks.ts).
    asm.bytesB.withMarks(guess.marks ?? (
      asm.irNodeReachable(mod, (rec) => rec["bytesKind"] === "Buffer" || rec["bytesKind"] === "DataView") &&
      asm.irNodeReachable(mod, (rec) => rec["kind"] === "dynFrom" || rec["kind"] === "jsMarshal")
    ));
    // GH #904: the guess is whether any value here has a byte-array type;
    // emitWasmModule corrects it (dynb/bytes-dyn.ts).
    asm.bytesDyn = new BytesDyn(guess.bytesDyn ?? (asm.typedDynLive || asm.irNodeReachable(mod, (rec) => rec["kind"] === "bytes")));
    // A replaced prototype is recorded on `$bytes` (before bytesLevelLive,
    // which asks).
    if (asm.libCallReachable(mod, ["om.setPrototypeOf"]) && asm.bytesDyn.live) asm.bytesB.withProto();
    // GH #382: where dynamic code can freeze, seal or preventExtensions
    // a value, a typed array it holds can lose its extensibility, which
    // $bytes then records (dyn-typed-integrity.ts); so it does where
    // typed code can and something reads it (SEMANTICS.md S156,
    // assembler/integrity/typed-containers.ts).
    if (asm.bytesLevelLive(mod)) asm.bytesB.withIntegrityLevel();
    // A read of `constructor` in a module where the program itself passes a
    // byte array into a dynamic value. One that only a stream or a socket
    // brings there reads as undefined elsewhere: its `prototype` and statics
    // would stop a program that takes undefined for an answer.
    asm.bytesCtorLive =
      asm.irNodeReachable(mod, (rec) => isTypedCtorValue(rec, false) || isTypedNewFromDyn(rec)) ||
      asm.irNodeReachable(
        mod,
        (rec) =>
          (rec["kind"] === "jsOp" &&
            (rec["op"] === "getProp" || rec["op"] === "callMethod" || rec["op"] === "optCallMethod") &&
            rec["name"] === "constructor") ||
          (rec["kind"] === "dynInvoke" && rec["method"] === "constructor") ||
          // GH #135: a checked-dynamic `x.constructor` read.
          (rec["kind"] === "dynKeyGet" &&
            (rec["key"] as { kind?: string; value?: unknown } | undefined)?.kind === "strLit" &&
            (rec["key"] as { value?: unknown }).value === "constructor"),
      ) &&
      asm.irNodeReachable(mod, (rec) => {
        if (rec["kind"] !== "jsMarshal" && rec["kind"] !== "dynFrom") return false;
        const t = (rec["value"] as { type?: IrType } | undefined)?.type;
        return t !== undefined && (t.kind === "bytes" || (t.kind === "union" && unionHasBytes(t.unionId)));
      });
    asm.urlDynLive = asm.irNodeReachable(mod, (rec) => {
      if (rec["kind"] !== "jsMarshal" && rec["kind"] !== "dynFrom") return false;
      const t = (rec["value"] as { type?: IrType } | undefined)?.type;
      return t !== undefined && (t.kind === "url" || (t.kind === "union" && unionHasUrl(t.unionId)));
    });
  }
  asm.regexIslandLive = asm.irNodeReachable(mod, (rec) => {
    // A typed RegExp shared into dynamic code (jsvalLiftExpr's regex arm).
    if (rec["kind"] === "jsMarshal" && (rec["value"] as { type?: IrType } | undefined)?.type?.kind === "regex") return true;
    if (rec["kind"] !== "jsOp" || rec["op"] !== "construct") return false;
    const callee = (rec["args"] as Record<string, unknown>[] | undefined)?.[0];
    return callee?.["kind"] === "jsOp" && callee["op"] === "globalGet" && callee["name"] === "RegExp";
  });
  asm.inspHiddenLive = asm.libCallReachable(mod, ["insp.dynHidden"]);
  asm.irNodeReachable(mod, (rec) => {
    if (rec["kind"] === "libCall" && rec["fn"] === "qs.parse") {
      const t = rec["type"] as IrType;
      if (t.kind === "record") asm.qsParseShapes.set(t.shapeId, "qs.parse");
    }
    // fs/promises FileHandle: read/write resolve to Node's
    // `{ __proto__: null, bytesRead | bytesWritten, buffer }`, under the
    // same null-prototype gates (lower-filehandle.ts).
    if (rec["kind"] === "libCall" && (rec["fn"] === "fh.read" || rec["fn"] === "fh.write" || rec["fn"] === "fh.writeStr")) {
      const t = rec["type"] as IrType;
      if (t.kind === "promise" && t.inner.kind === "record") asm.qsParseShapes.set(t.inner.shapeId, rec["fn"] === "fh.read" ? "fh.read" : "fh.write");
    }
    return false;
  });
  asm.dynValuesLive = asm.irNodeReachable(mod, (rec) => {
    const t = rec["type"];
    return t !== null && typeof t === "object" && (t as Record<string, unknown>)["kind"] === "dyn";
  });
  asm.builtinObjLive = asm.irNodeReachable(mod, (rec) => rec["kind"] === "dynObjLit" && rec["builtin"] !== undefined);
  asm.viewsLive = asm.irNodeReachable(mod, (rec) => rec["kind"] === "jsView");
  asm.viewIntegLive = asm.irNodeReachable(mod, (rec) => rec["kind"] === "jsView" && rec["integ"] !== undefined);
  asm.viewInhLive = asm.irNodeReachable(mod, (rec) => rec["kind"] === "jsView" && rec["inherited"] !== undefined);
  asm.iterCursorsLive = asm.irNodeReachable(mod, (rec) => rec["kind"] === "strLit" && rec["value"] === ITER_PROBE);
  // INC-26 P3 (brief-p3-v2.md §3D, rev-26 CP1 pre-read D-3/E-1): force
  // `this.nextTick` (the GETTER, interning the queue NOW) in any module
  // that reaches `process.emitWarning`, BEFORE any function body is
  // walked and therefore before any checkpoint can be emitted —
  // `emitWarningReachable`'s own header explains the hazard this closes
  // (board #139's mechanism). Safe this early: `NextTickBuilder`'s own
  // constructor (nexttick.ts) is pure field assignment over three LAZY
  // closures (voidClos/excKind/reportUncaught — none evaluated here),
  // so eagerly touching the getter changes the emitted module ONLY
  // through `hasTicks` becoming true where it would otherwise start
  // false — nothing else moves (rev-26 CP1 pre-read E-1).
  //
  // INC-26 B1 (board #139) tried widening this to three more triggers —
  // `unhandledRejectionReachable`/`rejectionHandledReachable`/a direct
  // `process.nextTick` scan — on the theory that ordinary user-function
  // walk order could cause the same lateness for those paths too.
  // WITHDRAWN: `emitFirstCheckpoint` and `tick()` (timers.ts) are each
  // requested from exactly one call site, both strictly AFTER the whole
  // module's function-walk loop completes, so `hasTicks` is already
  // final for ordinary walked code — timer-ful module or not — before
  // any checkpoint is ever built; the widening's target was
  // unreachable. Proof: rev-27's
  // inc26-work/inc26/rev27/findings-rev27-r139g-b1.txt, corroborated by
  // this pass's own R139-g measurement (wasm-host-boards-b1.test.ts —
  // green with and without this trigger).
  if (emitWarningReachable(mod)) {
    void asm.nextTick;
  }
  asm.mb.ensureMemory(1);
  asm.cursorGlobal = asm.mb.addGlobal(I32, true, (w) => {
    w.u8(0x41); // i32.const 0 (library mode: above the error buffer)
    w.sleb(asm.lib !== null ? LIB_STAGE_BASE : 0);
  });
  if (asm.engineLive) asm.attachIslandEngine();
  for (const g of mod.globals ?? []) asm.globalById.set(g.id, g);
  if (!NO_I32) asm.i32Plan = planI32(asIrModule(mod));
  if (process.env["SCRIPTC_WASM_P1_DEBUG"] === "1") {
    for (const [fn, m] of asm.i32Plan.locals) for (const [id, r] of m) process.stderr.write(`i32 ${fn} ${id} [${r.lo}, ${r.hi}]\n`);
    for (const [id, r] of asm.i32Plan.globals) process.stderr.write(`i32 global ${id} [${r.lo}, ${r.hi}]\n`);
  }
  for (const r of mod.records ?? []) asm.recordShapes.set(r.id, r);
  asm.tuplesOpen = (mod.records ?? []).some((r) => r.opens !== undefined);
  for (const u of mod.unions ?? []) asm.unionsById.set(u.id, u);
  // The native backends' may-throw analysis is a pure function of the
  // IR — reused verbatim to place the pending-exception checks. It runs
  // on the LOWERED module and walks it generically, so the `%async.*`
  // kinds recurse through it like any node it has no case for.
  const view = mayThrowView(mod);
  const mt = computeMayThrow(asIrModule(view.mod), { copied: view.copied, checked: asm.checksCalls });
  asm.mayThrow = mt.fns;
  asm.mayThrowIndirect = mt.indirect;
  // GH #133: the functions whose own body reads the ambient receiver
  // (`this` in a plain JavaScript function, libCall dyn.this). A direct
  // call of one is a plain call — `this` undefined — so it brackets the
  // ambient stack with undefined; otherwise it would read the receiver
  // of whatever method or element call is running around it.
  // An async body's start (the resume kick, keepThis) forwards the
  // ambient receiver to the body: its wrapper reads it as surely as the
  // body would, so a plain call of the wrapper brackets undefined. Kicks
  // count only once some function reads the receiver at all, so a
  // program that never reads `this` emits no brackets (byte-identical).
  const readsThis = (n: unknown, kicks: boolean): boolean => {
    if (Array.isArray(n)) return n.some((x) => readsThis(x, kicks));
    if (n === null || typeof n !== "object") return false;
    const r = n as Record<string, unknown>;
    if (r["kind"] === "libCall" && r["fn"] === "dyn.this") return true;
    if (kicks && (r["kind"] === "callValue" || r["kind"] === "call") && r["keepThis"] === true) return true;
    for (const k in r) if (k !== "loc" && k !== "type" && readsThis(r[k], kicks)) return true;
    return false;
  };
  for (const fn of mod.functions) if (readsThis(fn.body, false)) asm.thisReaders.add(fn.name);
  if (asm.thisReaders.size > 0) {
    for (const fn of mod.functions) if (readsThis(fn.body, true)) asm.thisReaders.add(fn.name);
  }
  for (const cls of mod.classes ?? []) {
    for (const m of cls.methods ?? []) {
      if (asm.mayThrow.has(`%${cls.name}.${m}`)) asm.mayThrowMethods.add(m);
    }
  }
  // Top-level await: the lowering turned the entry into a spawn wrapper,
  // so its promise-typed return IS the "this program has a module
  // evaluation promise" flag (an entry the pass declined stays void and
  // refuses at its own gate). Read here so the checkpoint — which the
  // timer runtime may build before `_start` — and `_start` itself always
  // agree about whether the root global exists.
  asm.asyncEntry =
    mod.functions.find((fn) => fn.name === mod.entry)?.returnType.kind === "promise";
}
