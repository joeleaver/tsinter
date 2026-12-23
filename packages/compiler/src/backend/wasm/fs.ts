/* INC-26 pass P4 (design-host-v7.txt cccf7d6e §2.6/§6.1-§6.4; brief-p4-v2.md
 * eac927bd/304 §3C; DECISIONS.md P4-J1..J3; CP1 delta a910f5e3; cp1-plan-p4.txt
 * 50f95ae4 §7) — the fs core's own builder, in PathBuilder's shape (its own
 * `cached()` memo, its own `%w.fs.*` name prefix).
 *
 * THE HOST NEVER THROWS (§6.1): `fsCall(op, aPtr, aLen, bPtr, bLen, x, y)`
 * answers an i32 STATUS — >= 0 success (a length for length-returning ops,
 * content in the staging region the call was given), < 0 = -errno in THIS
 * MODULE's own FOURTEEN-code enumeration (never the host's raw platform
 * errno, never kill's or chdir's number space). The MODULE builds Node's
 * Error itself, from the code alone — every message here is ASSEMBLED at
 * runtime from (code name, code text, the op's own syscall literal, the
 * shape, the program's own path string(s)), never sourced from the host.
 * ERRATUM E-P4-3 (delta-3e e4da1096, R-1, RULED — APPEND, do not weaken):
 * design §6.3's "twelve" widens to FOURTEEN — codes 13 ELOOP and
 * 14 ENAMETOOLONG, appended (nothing renumbered, the carrier unchanged),
 * because ORDINARY readFileSync inputs (a symlink loop; a long path)
 * reach them, and the twelve-only table rendered "Unknown system error
 * -<n>" where Node prints its own exact wording — two knowingly-wrong
 * messages for inputs a user will actually hit.
 *
 * THE ERROR TABLE IS GENERATED-THEN-HAND-WRITTEN (A-3's two instruments):
 * gen-fs-errno-rows.mjs drives real node:fs and commits fs-errno-rows.json;
 * THIS FILE's CODES table below is written independently from that same
 * measurement (not derived programmatically from the JSON — a table
 * generated from the rows it is checked against would be one instrument,
 * not two) and is CHECKED against the committed rows by the forced-host
 * tests (wasm-host-fs-p4.test.ts).
 *
 * THE FOUR TRANSCRIPTION TRAPS this file's structure is built to avoid
 * (fs-errno-rows.json, rev-26's fserrno-p4.out 4f383ce6): (a) EISDIR is
 * `read`/NO PATH for readFileSync, `open`/WITH the path for write/append —
 * carried as `codeOverrides` below (INC-26 P5, CP1 delta 29286fa4 B-4/
 * M-21: GENERALIZED from a single EISDIR-only `eisdirOverride` to a
 * per-CODE-NAME map once realpathSync needed a SECOND override, `ELOOP`
 * ->`stat` — never a code-keyed table for the ORDINARY case, design §6.3:
 * the row is keyed on (op,code), NOT on code alone — codeOverrides is the
 * NAMED EXCEPTION mechanism, not the rule); (b) the syscall literal is the
 * INTERNAL op (rm->`lstat`, readdir->
 * `scandir`, mkdtemp->`mkdtemp`), never the JS call name; (c) mkdtemp's
 * path in its OWN message is the TEMPLATE (prefix + "XXXXXX"), gotten for
 * free here by staging the TEMPLATE STRING as the path, not the bare
 * prefix; (d) existsSync NEVER THROWS — `existsSyncHelper` below has no
 * error path at all, matching design §6.2's PROBE-SHAPED rule.
 *
 * THE rm-ON-A-DIRECTORY SPECIAL CASE (S073's second sentence, CP1 delta
 * (e), measured s073-widening.out bf6bd4ee / this pass's own independent
 * re-measurement): Node's rmSync/rmOptsSync on a directory WITHOUT
 * `recursive` throws a DIFFERENT shape entirely — `.code` =
 * "ERR_FS_EISDIR" (not the ordinary "EISDIR"), a message with NO
 * "EISDIR:" prefix, UNQUOTED path, syscall `rm` — checked BEFORE the
 * ordinary 14-way table for op 14 specifically, never inside it. The
 * adapter (3E) maps this to the SAME EISDIR carrier value (-5) as the
 * ordinary code — the MODULE alone decides (op==14 && code==EISDIR)
 * means "render the special shape", exactly as op 1 decides its own
 * EISDIR exception, with no extra host signal needed. The tier renders
 * this as a PLAIN %Error (never a distinct SystemError class — S073's
 * own stated class divergence: Node's class differs, no non-Node lane
 * models it).
 *
 * THE UNKNOWN ARM (A-11): an errno outside the fourteen carries as
 * -(256+errno) (the SAME carrier kill's and chdir's own UNKNOWN arms use).
 * `.code` renders `E<n>` (NEVER a Node spelling) with the MODULE CONSTANT
 * text "Unknown system error -<n>" — hostStr kind 17 is NOT minted in P4.
 *
 * TWO SLOTS, TWO REGIONS, LIVE AT ONCE (design §2.6, R-8; abi.ts's own
 * doc): slot A (path) at the cursor, slot B (content, or — for length-
 * returning ops — the OUTPUT buffer) at `cursor + roundUp(aLenBytes, 2)`.
 * 2-BYTE ALIGNMENT IS REQUIRED because BOTH hosts read slot B through
 * `new Uint16Array(memory.buffer, ptr, len)`, which THROWS on an odd
 * offset (CP1 delta (d)) — an uncatchable crash, not subtle corruption.
 * ONE `ensureCapacity` call for the COMBINED size; neither slot advances
 * the cursor.
 *
 * ERROR CONSTRUCTION (CP1 delta (a)): every wrapper below is a STANDALONE
 * wasm function (own numbered locals, no `this.fn` dependency —
 * process.ts's `readHostStr` precedent exactly). On failure it writes the
 * PENDING EXCEPTION CELL via `deps.throwCoded` (assembler/errors/set-cell.ts's
 * `emitSetCellErrorCoded`, the minimal sibling of `emitSetCellError` this
 * pass adds) and returns a PLACEHOLDER value — it does NOT unwind itself.
 * The CALLER (emitter.ts's own dispatch arm) does
 * `code.call(...); this.emitPendingCheck();` immediately after, EXACTLY
 * `json.parse()`'s own existing call-site shape. */

/* INC-26 pass P5 (brief-p5-v3.md a8dc6daa/303; design-host-v7.txt cccf7d6e
 * §2.6, §3.3-§3.6, §6.2-§6.6, §8, §9 P5, §10(v), §11; ERRATA-design-v7-p3.txt
 * 9bc1bd26 E-P5-1..3) — SCOPE HEADER ONLY at CP1: this pass extends the P4
 * fs core with the fs tail, the fsp promise twins, the os tail, the stats
 * surface (mapType's `case "stats"`), and the #143 native rider. No
 * builder/generator/adapter code is added by this edit; it exists solely
 * to mark the pass boundary in this file ahead of the CP1 plan. */
import { Code } from "./code.js";
import type { IrBytesKind } from "../../ir/nodes.js";
import type { BytesStructType } from "./codeb/bytes-struct.js";
import { ModuleBuilder, type ValType } from "./module.js";
import { installPart } from "../../partial-class/install-part.js";
import { fsStagingPart } from "./fsb/staging.js";
import { fsThrowStatusPart } from "./fsb/throw-status.js";
import { fsReadOpsPart } from "./fsb/read-ops.js";
import { fsWatchPart } from "./fsb/watch.js";
import { fsWriteOpsPart } from "./fsb/write-ops.js";
import { fsSimpleOpsPart } from "./fsb/simple-ops.js";
import { fsRmPart } from "./fsb/rm.js";
import { fsAccessModePart } from "./fsb/access-mode.js";
import { fsTwoPathPart } from "./fsb/two-path.js";
import { fsFdSyncPart } from "./fsb/fd-sync.js";
import { fsFileHandlePart } from "./fsb/filehandle.js";
import { fsStatPart } from "./fsb/stat.js";
import { fsRealpathPart } from "./fsb/realpath.js";

export interface FsDeps {
  strRef: () => ValType;
  strType: () => number;
  /** `tsinter.fsCall`'s index, or a descriptive throw naming the op
   * (assembler/process/host-funcs.ts's `fsCallFuncOrThrow`). */
  fsCallFunc: (op: number) => number;
  /** `emitEnsureCapacity`'s own signature — `need` pushes ONE i32 (bytes
   * needed beyond the cursor) and is emitted TWICE by the callee. */
  ensureCapacity: (c: Code, need: () => void) => void;
  /** The output-stage bump-cursor global (emitter.ts's `cursorGlobal`). */
  stageCursor: () => number;
  /** Push a compile-time STRING LITERAL (assembler/strings/pooled-literals.ts's `pushStrLitInto`). */
  pushStrLit: (c: Code, value: string) => void;
  /** `%w.strConcat(ref,ref)->ref` — string concatenation. */
  concat: () => number;
  /** `%w.f64ToStr(f64)->str` — Node's exact Number->String. */
  f64ToStr: () => number;
  /** assembler/errors/set-cell.ts's `emitSetCellErrorCoded` (CP1 delta (a)): builds a
   * builtin error instance and writes it into the pending exception
   * cell; `pushCode` is a RUNTIME callback. Does NOT unwind; the caller
   * does, via `emitPendingCheck()` immediately after the wrapper call
   * returns. */
  throwCoded: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  /** A plain Error with literal `code` and `syscall` own properties into
   * the pending cell (the FileHandle's closed-handle Error). */
  throwSysErr: (c: Code, message: string, code: string, syscall: string) => void;
  /** INC-26 P5 (readFileSyncBytes/writeFileSyncBytes) — the SAME bytes-
   * array surface StreamBuilder's own deps already inject
   * (typedarrays.ts's BytesBuilder via assembler/builders/values.ts's `this.bytesB`), never
   * a second bytes representation. */
  bytesRef: () => ValType;
  bytesType: () => BytesStructType;
  /** `%w.bytes.new:u8(f64 len) -> bytesRef` — a fresh zero-filled array. */
  bytesNewLen: (kind: IrBytesKind) => number;
  /** `%w.bytes.set:u8(bytesRef, f64 index, f64 value) -> void`. */
  bytesSetElem: () => number;
  /** `%w.bytes.get:u8(bytesRef, f64 index) -> f64`. */
  bytesGetElem: () => number;
  /** `%w.bytes.length(bytesRef) -> f64`. */
  bytesLength: () => number;
  /** Unit G3: `tsinter.watchCall`'s index (abi.ts), or a descriptive throw
   * in a module that never reaches fs.watch. */
  watchCallFunc: () => number;
  /** `%w.cp.checkNul(value, lead) -> i32` (childproc.ts): ERR_INVALID_ARG_VALUE
   * into the pending cell when the value holds U+0000 (answers 0), else 1. */
  checkNul: () => number;
  /** `%w.cp.hasNul(s) -> i32`. */
  hasNul: () => number;
}

export class FsBuilder {
  readonly fns = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: FsDeps,
  ) {}

  strRef(): ValType {
    return this.deps.strRef();
  }
  strType(): number {
    return this.deps.strType();
  }

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.fs.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  }

  /* ── INC-26 P5 (brief-p5-v3.md §0.5/§4, CP1 delta 29286fa4 A-2/E-P5-1) —
   * the stats struct: a WasmGC struct of five fields (isFile/isDirectory/
   * isSymbolicLink as I32 booleans — mapType's OWN "bool" convention,
   * emitter.ts:9051 — size/mtimeMs as F64), populated from the FIXED
   * 20-byte slot-B record ops 7/8 write (abi.ts's E-P5-1 layout: three
   * boolean bytes + one pad byte at offsets 0-3, size f64 at offset 4,
   * mtimeMs f64 at offset 12). THE HOST WRITES THE TWO f64 FIELDS THROUGH
   * A DataView (N-1) — the MODULE's own read side is UNCONSTRAINED (wasm
   * loads carry an alignment HINT, never a requirement), so a plain
   * `f64.load`/`i32.load8_u` at the field's own byte offset is correct
   * regardless of slot B's 2-byte-only alignment.
   *
   * `i32Load8U()`/`f64Load()`/`i32Store()` are `Code`'s own methods
   * (code.ts, INC-26 P5 3C-1, brief-p5-delta-3c.txt 0c29d591,
   * PERMIT-HUNK — one hunk, beside the existing `i32Load16U`): a first
   * draft hand-encoded these as raw bytes through `Code.w` (its own
   * public `ByteWriter` field) because code.ts was absent from the
   * brief's §4 at the time; the lead's ruling corrected this — the
   * instruction surface belongs in code.ts as named methods, not as a
   * hand-encoded opcode no type check can see. Alignment hint 0
   * throughout (no alignment claimed), matching `i32Store8`/`i32Load16U`'s
   * own convention; the dynamic address (base + field offset) is
   * computed and pushed by the CALLER before each call, exactly like
   * those two methods. */

  statsTypeCache: number | undefined;

  /* ── fs/promises FileHandle (abi.ts ops 21/25-30) ─────────────────────
   * The handle is a struct holding the descriptor, -1 once closed. Every
   * helper leaves a failure in the pending cell (the caller's
   * emitFspSettled turns it into the rejection) and answers a dummy. */
  fhTypeCache: number | undefined;
}

/* FsBuilder's methods that live in part files (fsb/, partial-class/install-part.ts). */
installPart(FsBuilder, fsStagingPart);
installPart(FsBuilder, fsThrowStatusPart);
installPart(FsBuilder, fsReadOpsPart);
installPart(FsBuilder, fsWatchPart);
installPart(FsBuilder, fsWriteOpsPart);
installPart(FsBuilder, fsSimpleOpsPart);
installPart(FsBuilder, fsRmPart);
installPart(FsBuilder, fsAccessModePart);
installPart(FsBuilder, fsTwoPathPart);
installPart(FsBuilder, fsFdSyncPart);
installPart(FsBuilder, fsFileHandlePart);
installPart(FsBuilder, fsStatPart);
installPart(FsBuilder, fsRealpathPart);
