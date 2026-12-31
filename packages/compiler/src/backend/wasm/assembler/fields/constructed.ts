/* The Assembler's fields that the constructor sets (initAssembler,
 * assembler/init.ts): the module's types and gates, decided once from
 * the whole IR before the walk, and the host imports' indices. Each is
 * declared `!` because TypeScript cannot see an assignment in another
 * function; wasm-install-part-assembler.test.ts checks that a real
 * Assembler has every one set (ASSEMBLER_INIT_FIELDS). */
import type { IrModule, IrWasmLib } from "../../../../ir/nodes.js";
import { Ropes } from "../../ropes.js";
import type { BytesDyn } from "../../dynb/bytes-dyn.js";
import type { IntegrityLive } from "../integrity/live.js";
import type { ExtrasLive } from "../extras/live.js";
import type { MessageMarks } from "../dyn/message-marks.js";
import type { CopyOriginLive } from "../record/copy-origin.js";

export class AssemblerConstructed {
  readonly strType!: number;
  /** Strings unit S2: the concatenation-node helpers (ropes.ts). */
  readonly ropes!: Ropes;
  /** Whether this module can hold a string NODE at all — a concatenation
   * node (hasStrConcat, strings unit S2) or a slice view (strViewsLive): the
   * flatten crossing, value positions and lazy shadows follow it. */
  readonly nodesLive!: boolean;
  /** Unit U (SEMANTICS.md S119): the module was lowered with undefSlots —
   * every typed slot can hold its kind's undefined. */
  readonly undefSlots!: boolean;
  /** The kinds a value may be missing of (IrModule.mayMiss). */
  readonly mayMiss!: NonNullable<IrModule["mayMiss"]>;
  /** GH #171 (ir/class-unions.ts): the program uses a construct only class
   * unions have, so their boxes are refined and their narrowings checked. */
  readonly classUnions!: boolean;
  /** Object keys (docs/design/object-keys.md): the module has an
   * identity-keyed container, so records, vectors, user class instances,
   * dynamic objects and maps carry the identity-hash slot. */
  readonly idKeys!: boolean;
  /** SEMANTICS.md S156: the representations carrying an integrity level. */
  readonly integrityLive!: IntegrityLive;
  /** Array-extending interfaces: the representations carrying an extras
   * table slot (assembler/extras/live.ts). */
  readonly extrasLive!: ExtrasLive;
  /** SEMANTICS.md S083: the representations whose copies carry a lost
   * `then`'s mark (assembler/record/lost-then.ts). */
  readonly copyOriginLive!: CopyOriginLive;
  /** S119 (i): a value here can reach typed storage from dynamic code, so
   * a record may lack a key. A wholly typed module pays nothing. */
  readonly undefMarksLive!: boolean;
  /** GH #1440: a source of Object.assign or a spread crosses with its own
   * keys only, so a checked record remembers a key it holds as undefined. */
  readonly ownKeysLive!: boolean;
  /** Strings unit S3: whether this module can build a slice view
   * (hasStrView — slices.ts). */
  readonly strViewsLive!: boolean;
  readonly cursorGlobal!: number;
  readonly writeFunc!: number;
  /** Library mode: the module's boundary (null on an executable build). */
  readonly lib!: IrWasmLib | null;
  /** `tsinter.now`'s index, or null in a module that cannot arm a timer
   * (see the prescan in the constructor). */
  readonly nowFunc!: number | null;
  /** Phase 2 E0/E1: the module reaches the island engine (`__island_eval`)
   * and carries it — engine.ts; the bridge is the `%isl.*` helpers. */
  readonly engineLive!: boolean;
  /** `tsinter.seed`'s index, or null in a module that never reaches
   * `Math.random` (mathRandomReachable's prescan, INC-25 P1 — the exact
   * `now`/timerSurfaceReachable shape). */
  readonly seedFunc!: number | null;
  /** `tsinter.wallClock`'s index, or null in a module that never reaches
   * `date.now` (dateNowReachable's prescan, INC-25 P6, D3/D6/C-1 — minted
   * right after `seedFunc` so `seed`'s own index is unchanged). */
  readonly wallClockFunc!: number | null;
  /** `tsinter.hostStr`'s index, or null in a module that never reaches
   * argv, env (get/set/unset/pairs), cwd, platform, arch, execPath,
   * versions.node/openssl, or chdir's OWN error-path cwd read (INC-26 P1/
   * P3, hostStrReachable's prescan). */
  readonly hostStrFunc!: number | null;
  /** `tsinter.hostNum`'s index — THROUGH P2 the SAME reach set as
   * `hostStrFunc`; INC-26 P3 breaks the alias (hostNumReachable's own
   * prescan, see its header comment). */
  readonly hostNumFunc!: number | null;
  /** `tsinter.exit`'s index, or null in a module that never calls
   * `process.exit` (INC-26 P1, exitReachable's prescan). */
  readonly exitFunc!: number | null;
  /** `tsinter.kill`'s index, or null in a module that never calls
   * `process.kill`/`process.killNum` (INC-26 P3, killReachable's prescan,
   * design §2.7). */
  readonly killFunc!: number | null;
  /** `tsinter.chdir`'s index, or null in a module that never calls
   * `process.chdir` (INC-26 P3, chdirReachable's prescan, design §0.5 W5). */
  readonly chdirFunc!: number | null;
  /** `tsinter.umask`'s index, or null in a module that never calls
   * `process.umask` (INC-26 P3, umaskReachable's prescan, design §0.5 W4). */
  readonly umaskFunc!: number | null;
  /** `tsinter.fsCall`'s index, or null in a module that never calls one of
   * the 13 fs.* keys (INC-26 P4, fsCallReachable's prescan, design §2.6).
   * ONE effect-dispatcher import behind all 13 — never §2.7's kill/chdir/
   * umask shape (one key, one import each). */
  readonly fsCallFunc!: number | null;
  readonly cpCallFunc!: number | null;
  /** INC-28 U2: `tsinter.evPoll`'s index, or null in a module that is not
   * an EVENT MODULE (eventModuleReachable). */
  readonly evPollFunc!: number | null;
  /** INC-28 U2: the module reaches cp.spawn or cp.spawnOpts — it exports
   * `_loop` instead of `_tick` (abi.ts). Computed once. */
  readonly eventModule!: boolean;
  /** INC-28 U3: the module pipes a child's output (pipeModuleReachable). */
  readonly pipeModule!: boolean;
  /** INC-29 U1: the module reaches node:net's host I/O (netModuleReachable):
   * an event module whose poll phase reads the net kinds (net.ts). */
  readonly netModule!: boolean;
  /** The module holds a process output stream as a value (procStream):
   * the dynamic HANDLE surface carries the process-stream arms. */
  readonly procStreamModule!: boolean;
  /** The module carries a bigint (moduleUsesBigint): the dynamic world
   * gets its BIGINT kind's arms. */
  readonly bigModule!: boolean;
  /** The module holds a symbol (nodes.ts moduleUsesSymbol): dyn.ts boxes
   * symbols (DK.SYMBOL) and keys properties by them. */
  readonly symModule!: boolean;
  /** Is every runtime call of this module checked (errors/runtime-calls.ts)?
   * Not in one whose stream hooks may throw a value that is no Error
   * (ir/shared-checks.ts): that one is built as before the shared checks. */
  readonly checksCalls!: boolean;
  /** A property key can be a symbol's reserved string here (a symbol, or
   * a well-known symbol's reserved key such as U3's Symbol.hasInstance):
   * every runtime key of a dynamic keyed read, write, `in` and delete is
   * checked against the reserved prefix (dyn.ts keyGuard). */
  readonly reservedKeysLive!: boolean;
  /** INC-29 U1: the module reaches cp.spawn / cp.spawnOpts (the INC-28 U2
   * event-module condition, before net joined it). */
  readonly cpEventModule!: boolean;
  /** INC-29 U1: some function sets a server's close override. */
  readonly closeOverride!: boolean;
  /** INC-29 U2: the module reaches node:http (httpModuleReachable). */
  readonly httpModule!: boolean;
  /** INC-29 U1: `tsinter.netCall`'s index, or null outside a net module. */
  readonly netCallFunc!: number | null;
  /** INC-29 U4: the module reaches node:tls / node:https / the CA store. */
  readonly tlsModule!: boolean;
  /** INC-29 U4: the module can replace the default CA set. */
  readonly caSetModule!: boolean;
  /** INC-29 U4: the module reaches node:dgram. */
  readonly dgramModule!: boolean;
  /** INC-29 U4: `tsinter.tlsCall`'s index, or null outside a TLS module. */
  readonly tlsCallFunc!: number | null;
  /** `tsinter.random`'s index (node:crypto's randomness), or null. */
  readonly randomFunc!: number | null;
  /** Unit H: `tsinter.sleep`'s index (Atomics.wait's synchronous sleep),
   * or null outside a module that reaches `atomics.wait`. */
  readonly sleepFunc!: number | null;
  /** Unit G1: `tsinter.sigCall`'s index, or null in a module that reaches no
   * signal listener (hostev.ts). */
  readonly sigCallFunc!: number | null;
  /** Unit G3: `tsinter.watchCall`'s index, or null in a module that never
   * reaches fs.watch (hostev.ts). */
  readonly watchCallFunc!: number | null;
  /** Unit G2: `tsinter.stdinCall`'s index, or null in a module that never
   * reaches process.stdin's events or node:readline (hostev.ts). */
  readonly stdinCallFunc!: number | null;
  readonly hevStdin!: boolean;
  /** Units G1-G3: the module reaches a host-event surface of hostev.ts
   * (signals, fs.watch) — an event module whatever else it reaches. */
  readonly hevSignals!: boolean;
  readonly hevWatch!: boolean;
  /** fs/promises FileHandle: the module reaches an fh.* libCall, so its
   * closed-handle errors carry Node's `syscall` (class:sysErr), which
   * fromError and insp.error print — a FileHandle-free module keeps its
   * bytes. */
  readonly fhLive!: boolean;
  readonly hevModule!: boolean;
  /** #227: `tsinter.fetch`'s index, or null outside a fetch module. */
  readonly fetchCallFunc!: number | null;
  /** `tsinter.tzCall`'s index (the host's local time zone, abi.ts), or null
   * in a module that reads no local time (SEMANTICS.md S113). */
  readonly tzCallFunc!: number | null;
  /** #227: the module reaches the global fetch() or the AbortSignal
   * statics (fetchModuleReachable) and no other event source: it boxes
   * fetch values (fetch.ts). */
  readonly fetchModule!: boolean;
  /** #227: fetch() itself is reached — an event module whose poll phase
   * reads source 6 and that imports tsinter.fetch. */
  readonly fetchEvents!: boolean;
  /** #227: fetch reached beside node:net or the asynchronous spawn — the
   * fetch sites refuse (fetch:with-net-or-child). */
  readonly fetchBlocked!: boolean;
  /** The exit-drain gate's static fact — see exitListenerSurfaceReachable's
   * own comment (INC-26 P1). Computed ONCE in the constructor; every drain
   * gate site reads this, never the mutable `procField`/
   * `hasExitListenerSurface()` state. */
  readonly needsExitDrain!: boolean;
  /** Does the program write process.exitCode (process.setExitCode /
   * clearExitCode reached)? Static, like needsExitDrain: the quiescence
   * drain and `_status` consult the held code only then, so a program
   * that never writes it emits exactly what it did before. */
  readonly usesExitCode!: boolean;
  /** Same reasoning, for `process.onUnhandledRejection` — see
   * unhandledRejectionReachable's own comment. */
  readonly needsUnhandledRejectionDispatch!: boolean;
  /** RULING P1-R3: same reasoning, for `process.onRejectionHandled` — see
   * rejectionHandledReachable's own comment. Gates `subscribe`/
   * `subscribeHandled`'s fire check, distinct from
   * `needsUnhandledRejectionDispatch` (a module can register one event
   * without the other). */
  readonly needsRejectionHandledDispatch!: boolean;
  /** Board #139 (INC-26 B1, design-139-v2 §C): true iff EITHER of the two
   * listener-reachability prescans above is true — the gate for
   * emitCheckpointCore's fixed-point loop term (reportInvoked()/
   * drainPendingHandledInvoked() vs the plain report()/
   * drainPendingHandled()). A listener-free module (this field false)
   * takes emitCheckpointCore's UNCHANGED, byte-identical code path. */
  readonly needsListenerLoopTerm!: boolean;
  /** Unit B: the module reaches AsyncLocalStorage (any `als.*` libCall) —
   * promise jobs and the timer/immediate/nextTick callbacks then carry
   * the AsyncContextFrame they were scheduled in (dc.ts). */
  readonly alsLive!: boolean;
  /** INC-27 U5: does any reachable function reach a libCall that can MINT
   * a DOMException (the constructor and its clone, structuredClone and
   * its transfer failure, atob/btoa)? A STATIC prescan fact, for the
   * needsExitDrain reason: the arms it gates live in SHARED helpers that
   * any construct may build first — fromError's numeric `code` and
   * `cause` members, insp.error's DOMException header, the fieldSet
   * check and the dyn member write's check — so a module that can never
   * hold a DOMException keeps exactly the bytes it had before those arms
   * existed. */
  readonly domexLive!: boolean;
  /** INC-27 U5: does any reachable function reach
   * `dyn.objCreateNullProto`? The same kind of STATIC prescan fact as
   * domexLive: it gates the null-prototype arms that live in SHARED
   * paths — dyn toStr's named refusal and the `.toString()` method's
   * TypeError — so a module that can never build a null-prototype object
   * keeps its bytes. node:http builds them too (an agent's `sockets` /
   * `freeSockets` / `requests` tables and `getHeaders()`, board #229), so
   * any http or https call counts. */
  readonly nullProtoLive!: boolean;
  /** Board #228: can a checked-dynamic value exist at all — does any
   * reachable IR node have the dyn type? Gates the caught-value ToString
   * arm's dyn routing, so a module with no dyn values never interns the
   * dyn types for it. */
  readonly dynValuesLive!: boolean;
  /** Board #192: util.format's %o over a dyn value is reachable. */
  readonly inspHiddenLive!: boolean;
  /** Board #218: the module builds an opaque container stand-in (an
   * untyped JavaScript `new Map()` / `new WeakMap()` / `new WeakSet()`,
   * dyn.ts OBJ_PROTO codes 2-4), so the OBJ_PROTO readers test codes
   * exactly. */
  readonly builtinObjLive!: boolean;
  /** Unit H (SEMANTICS.md S115): the module shares a typed composite with
   * dynamic code as a live view (jsView). */
  readonly viewsLive!: boolean;
  /** SEMANTICS.md S156: some view carries an integrity accessor. */
  readonly viewIntegLive!: boolean;
  /** SEMANTICS.md S161: some record view carries inherited keys. */
  readonly viewInhLive!: boolean;
  /** GH #655: some class reachable through a dynamic value has a
   * `[Symbol.iterator]` (it answers the key ITER_PROBE). */
  readonly iterCursorsLive!: boolean;
  /** Unit A2: the module defines an island getter (jsOp defineGetter). */
  readonly accessorsLive!: boolean;
  /** Unit A2: the module calls the island's `Object.create`. */
  readonly objCreateLive!: boolean;
  /** Units U3 + U4 (objmodel.ts): the module reaches an object-model op. */
  readonly objModelLive!: boolean;
  /** A typed closure can be an adapter that names the function it wraps
   * (a closure over an `adapterOf` function, or an arityWiden). */
  readonly fnAdaptersLive!: boolean;
  readonly globalBoxLive!: boolean;
  /** Unit A2: the module builds an island tag call's strings array. */
  readonly tplLive!: boolean;
  /** Unit F1: the module builds an island RegExp (the island's
   * `new RegExp(...)`, jsOp construct over globalGet("RegExp")). */
  readonly regexIslandLive!: boolean;
  /** Unit I: a WHATWG URL crosses into a dynamic value (jsMarshal / dynFrom
   * of a URL, or of a union with a URL arm). */
  readonly urlDynLive!: boolean;
  /** Unit I: a non-u8 typed array crosses into a dynamic value. */
  readonly typedDynLive!: boolean;
  /** GH #904: can a dynamic value be a byte array (dynb/bytes-dyn.ts)? */
  readonly bytesDyn!: BytesDyn;
  /** GH #1317: do class fields have the marks messages read? */
  readonly messageMarks!: MessageMarks;
  /** Unit I: the module reads `constructor` off a dynamic value that may
   * be a typed array or a Buffer. */
  readonly bytesCtorLive!: boolean;
  readonly mayThrow!: Set<string>;
  readonly mayThrowIndirect!: boolean;
  readonly asyncEntry!: boolean;
}
