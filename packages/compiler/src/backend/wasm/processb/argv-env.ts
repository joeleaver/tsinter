/* ProcessBuilder part: the argv and env snapshot (D2, abi.ts §2.4): their
 * lazily allocated globals, readHostStr (the one hostStr retry-contract
 * reader), process.argv, and process.env's lookup, set, unset and pairs.
 *
 * Installed on ProcessBuilder.prototype by installPart (process.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { LEN } from "../vec/layout.js";
import {
  HOST_NUM_KIND_ARGC,
  HOST_NUM_KIND_ENV_PAIR_COUNT,
  HOST_STR_KIND_ARGV,
  HOST_STR_KIND_ENV_KEY,
  HOST_STR_KIND_ENV_VALUE,
} from "../abi.js";
import type { ProcessBuilder } from "../process.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const processArgvEnvPart = {
  /* ── globals, allocated lazily on first use ───────────────────────────── */

  /** `addGlobal`'s init writer needs the VEC's own type index (not `eq`) so
   * the global's declared type and its zero-value init agree — a thin
   * wrapper so every nullable-vec global below shares one correct
   * ref.null encoding instead of repeating the heap-type arithmetic. */
  initNullVecGlobal(): number {
    const vecRefT = this.deps.stringVecRef();
    if (vecRefT.kind !== "ref") throw new Error("emitter bug: stringVecRef() must be a ref type");
    return this.mb.addGlobal(vecRefT, true, (w) => {
      w.u8(0xd0);
      w.sleb(vecRefT.typeIndex);
    });
  },

  argvGlobalIdx(): number {
    if (this.argvGlobal === null) this.argvGlobal = this.initNullVecGlobal();
    return this.argvGlobal;
  },

  envKeysGlobalIdx(): number {
    if (this.envKeysGlobal === null) this.envKeysGlobal = this.initNullVecGlobal();
    return this.envKeysGlobal;
  },

  envValuesGlobalIdx(): number {
    if (this.envValuesGlobal === null) this.envValuesGlobal = this.initNullVecGlobal();
    return this.envValuesGlobal;
  },

  /* ── the ONE retry-contract reader every hostStr call goes through ────── */

  /** `%w.proc.readHostStr(kind, index) -> string` — abi.ts §2.2's retry
   * contract, implemented once. Starts with a 64-code-unit stack buffer at
   * the output staging cursor (emitEnsureCapacity, never advanced —
   * M-17); on `len > cap` it grows to exactly `len` and asks again, in a
   * loop (not merely twice) so a host that under-answers more than once is
   * still served correctly. `len === -1` ("no such datum") is an emitter-
   * bug trap here: every caller in this file bounds its own index by a
   * count it just read from the SAME host, so a well-behaved host never
   * answers -1 to a call this function makes. */
  readHostStr(): number {
    return this.cached("readHostStr", [I32, I32], [this.strRef()], (idx) => {
      const c = new Code();
      const KIND = 0;
      const INDEX = 1;
      const CAP = 2;
      const LEN = 3;
      const RESULT = 4;
      const I = 5;
      c.i32Const(64);
      c.localSet(CAP);
      c.block();
      c.loop();
      this.deps.ensureCapacity(c, () => {
        c.localGet(CAP);
        c.i32Const(2);
        c.i32Mul();
      });
      c.localGet(KIND);
      c.localGet(INDEX);
      c.globalGet(this.deps.stageCursor());
      c.localGet(CAP);
      c.call(this.deps.hostStrFunc());
      c.localSet(LEN);
      c.localGet(LEN);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.unreachable(); // emitter bug: an index this file itself bounded went out of range
      c.end();
      c.localGet(LEN);
      c.localGet(CAP);
      c.i32LeS();
      c.brIf(1); // sized correctly on the first (or a later) try — done
      c.localGet(LEN);
      c.localSet(CAP);
      c.br(0); // retry with the exact size the host just reported
      c.end();
      c.end();
      // Build the result string and copy LEN code units in from the
      // staging cursor via i32.load16_u — this file's first INBOUND read
      // (codeb/memory.ts i32Load16U's own note: every prior caller only ever wrote memory).
      c.localGet(LEN);
      c.arrayNewDefault(this.strType());
      c.localSet(RESULT);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(RESULT);
      c.localGet(I);
      c.globalGet(this.deps.stageCursor());
      c.localGet(I);
      c.i32Const(2);
      c.i32Mul();
      c.i32Add();
      c.i32Load16U();
      c.arraySet(this.strType());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(RESULT);
      // Extra locals, in index order (CAP=2, LEN=3, RESULT=4, I=5) — NOT
      // declaration order in the source above; setBody's array is keyed
      // by wasm local INDEX, and getting this wrong is a silent type
      // mismatch the validator catches only if two types happen to
      // collide in size, never a TypeScript-visible bug.
      this.mb.setBody(idx, [I32, I32, this.strRef(), I32], c.bytes());
    });
  },

  /* ── argv (D2, abi.ts §2.4) ────────────────────────────────────────────── */

  /** `%w.proc.ensureArgv()` — idempotent; a null check on the interned
   * global IS the "loaded" flag (no separate boolean needed). */
  ensureArgv(): number {
    return this.cached("ensureArgv", [], [], (idx) => {
      const c = new Code();
      const ARGC = 0;
      const I = 1;
      c.globalGet(this.argvGlobalIdx());
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.call(this.deps.stringVecNewLen());
      c.globalSet(this.argvGlobalIdx());
      // hostNum kind 0 (argc). A negative/NaN answer is a host-contract
      // violation this file traps on rather than silently miscounts —
      // i32TruncF64S already traps on NaN/out-of-range, which is exactly
      // the defensive behaviour a malformed count deserves here.
      c.i32Const(HOST_NUM_KIND_ARGC);
      c.i32Const(0);
      c.call(this.deps.hostNumFunc());
      c.i32TruncF64S();
      c.localSet(ARGC);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(ARGC);
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.argvGlobalIdx());
      c.i32Const(HOST_STR_KIND_ARGV);
      c.localGet(I);
      c.call(this.readHostStr());
      c.call(this.deps.stringVecPushOne());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  argvGlobalForRead(): number {
    return this.argvGlobalIdx();
  },

  /* ── env (D2, abi.ts §2.4) ─────────────────────────────────────────────── */

  ensureEnv(): number {
    return this.cached("ensureEnv", [], [], (idx) => {
      const c = new Code();
      const N = 0;
      const I = 1;
      c.globalGet(this.envKeysGlobalIdx());
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.call(this.deps.stringVecNewLen());
      c.globalSet(this.envKeysGlobalIdx());
      c.f64Const(0);
      c.call(this.deps.stringVecNewLen());
      c.globalSet(this.envValuesGlobalIdx());
      c.i32Const(HOST_NUM_KIND_ENV_PAIR_COUNT);
      c.i32Const(0);
      c.call(this.deps.hostNumFunc());
      c.i32TruncF64S();
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.envKeysGlobalIdx());
      c.i32Const(HOST_STR_KIND_ENV_KEY);
      c.localGet(I);
      c.call(this.readHostStr());
      c.call(this.deps.stringVecPushOne());
      c.globalGet(this.envValuesGlobalIdx());
      c.i32Const(HOST_STR_KIND_ENV_VALUE);
      c.localGet(I);
      c.call(this.readHostStr());
      c.call(this.deps.stringVecPushOne());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** `%w.proc.envCut(s)`: `s` up to its first NUL, itself if it has none. A
   * C string ends there, and so do a name and a value where Node writes a
   * variable or looks one up (GH #1002). A string slot that holds undefined
   * (null: `process.env[process.argv[9]!]`) is the text "undefined". */
  envCut(): number {
    return this.cached("envCut", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const S = 0;
      const I = 1;
      const R = 2;
      c.localGet(S);
      c.refIsNull();
      c.ifVoid();
      this.deps.pushStrLit(c, "undefined");
      c.return_();
      c.end();
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(S);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType());
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.arrayNewDefault(this.strType());
      c.localSet(R);
      c.localGet(R);
      c.i32Const(0);
      c.localGet(S);
      c.i32Const(0);
      c.localGet(I);
      c.arrayCopy(this.strType(), this.strType());
      c.localGet(R);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(S);
      this.mb.setBody(idx, [I32, this.strRef()], c.bytes());
    });
  },

  /** `%w.proc.envGet(key) -> nullable string` — a linear scan; the union
   * wrap (found ? string arm : the interned undefined singleton) is the
   * DISPATCH ARM's job (emitter.ts), matching `error.code`'s own
   * precedent — the union's arm tags are per-call-site facts this file
   * has no business knowing. */
  envGetLookup(): number {
    return this.cached("envGet", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const KEY = 0;
      const N = 1;
      const I = 2;
      c.localGet(KEY);
      c.call(this.envCut());
      c.localSet(KEY);
      c.call(this.ensureEnv());
      c.globalGet(this.envKeysGlobalIdx());
      c.structGet(this.deps.stringVecInfo().struct, LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.envKeysGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.localGet(KEY);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.globalGet(this.envValuesGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.refNull(this.strType());
      // KEY is param 0; extra locals are N=1, I=2 only.
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** `%w.proc.envSet(key, value)`. setenv(3) takes no empty name and none
   * holding a `=`; Node ignores its refusal, so such a write does nothing
   * here (a stored one would also reach a child as another variable).
   *
   * Name and value end at their first NUL (envCut).
   *
   * The value goes through UTF-8, as Node stores it (GH #867): a lone
   * surrogate becomes U+FFFD, and a well-formed string is not copied. The
   * NAME is kept as written: `process.env` as a value is an ordinary record
   * whose lookups compare raw keys, so a name converted here would no longer
   * be found there under the name the program wrote. */
  envSet(): number {
    return this.cached("envSet", [this.strRef(), this.strRef()], [], (idx) => {
      const c = new Code();
      const KEY = 0;
      const VALUE = 1;
      const N = 2;
      const I = 3;
      c.localGet(KEY);
      c.call(this.envCut());
      c.localSet(KEY);
      c.localGet(KEY);
      c.arrayLen();
      c.localSet(N);
      c.localGet(N);
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(I);
      c.loop();
      c.localGet(KEY);
      c.localGet(I);
      c.arrayGetU(this.strType());
      c.i32Const(0x3d); // "="
      c.i32Eq();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localTee(I);
      c.localGet(N);
      c.i32LtS();
      c.brIf(0);
      c.end();
      c.localGet(VALUE);
      c.call(this.envCut());
      c.call(this.deps.toWellFormed());
      c.localSet(VALUE);
      c.call(this.ensureEnv());
      c.globalGet(this.envKeysGlobalIdx());
      c.structGet(this.deps.stringVecInfo().struct, LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.envKeysGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.localGet(KEY);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.globalGet(this.envValuesGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.localGet(VALUE);
      c.call(this.deps.stringVecSet());
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(this.envKeysGlobalIdx());
      c.localGet(KEY);
      c.call(this.deps.stringVecPushOne());
      c.globalGet(this.envValuesGlobalIdx());
      c.localGet(VALUE);
      c.call(this.deps.stringVecPushOne());
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  envUnset(): number {
    return this.cached("envUnset", [this.strRef()], [], (idx) => {
      const c = new Code();
      const KEY = 0;
      const N = 1;
      const I = 2;
      c.localGet(KEY);
      c.call(this.envCut());
      c.localSet(KEY);
      c.call(this.ensureEnv());
      c.globalGet(this.envKeysGlobalIdx());
      c.structGet(this.deps.stringVecInfo().struct, LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.envKeysGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.localGet(KEY);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.globalGet(this.envKeysGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.f64Const(1);
      c.call(this.deps.stringVecSplice());
      c.drop();
      c.globalGet(this.envValuesGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.f64Const(1);
      c.call(this.deps.stringVecSplice());
      c.drop();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  envPairs(): number {
    return this.cached("envPairs", [], [this.deps.stringVecRef()], (idx) => {
      const c = new Code();
      const N = 0;
      const I = 1;
      const RESULT = 2;
      c.call(this.ensureEnv());
      c.globalGet(this.envKeysGlobalIdx());
      c.structGet(this.deps.stringVecInfo().struct, LEN);
      c.localSet(N);
      c.f64Const(0);
      c.call(this.deps.stringVecNewLen());
      c.localSet(RESULT);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(RESULT);
      c.globalGet(this.envKeysGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.call(this.deps.stringVecPushOne());
      c.localGet(RESULT);
      c.globalGet(this.envValuesGlobalIdx());
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.call(this.deps.stringVecPushOne());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(RESULT);
      this.mb.setBody(idx, [I32, I32, this.deps.stringVecRef()], c.bytes());
    });
  },
} satisfies ThisType<ProcessBuilder> & PartMethods;

declare module "../process.js" {
  interface ProcessBuilder {
    initNullVecGlobal: (typeof processArgvEnvPart)["initNullVecGlobal"];
    argvGlobalIdx: (typeof processArgvEnvPart)["argvGlobalIdx"];
    envKeysGlobalIdx: (typeof processArgvEnvPart)["envKeysGlobalIdx"];
    envValuesGlobalIdx: (typeof processArgvEnvPart)["envValuesGlobalIdx"];
    readHostStr: (typeof processArgvEnvPart)["readHostStr"];
    ensureArgv: (typeof processArgvEnvPart)["ensureArgv"];
    argvGlobalForRead: (typeof processArgvEnvPart)["argvGlobalForRead"];
    ensureEnv: (typeof processArgvEnvPart)["ensureEnv"];
    envGetLookup: (typeof processArgvEnvPart)["envGetLookup"];
    envCut: (typeof processArgvEnvPart)["envCut"];
    envSet: (typeof processArgvEnvPart)["envSet"];
    envUnset: (typeof processArgvEnvPart)["envUnset"];
    envPairs: (typeof processArgvEnvPart)["envPairs"];
  }
}
