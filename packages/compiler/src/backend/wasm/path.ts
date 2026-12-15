/* INC-26 pass P2 (brief-p2-v2.md 89fd68aa; design-host-v7.txt cccf7d6e
 * §3.1/§5; cp1-plan-p2.txt 3a5721e2) — the path family: the deleted C
 * runtime's two function-by-function ports (posix, win32), transcribed into
 * the tier's `(array i16)` UTF-16 string idiom. A pure TRANSCRIPTION, not a
 * host contract (uri.ts is the precedent for that shape): no new import, no
 * register entry — the C runtime's path unit said "Nothing here throws:
 * these are pure string algorithms" (resolve consults getcwd like Node's,
 * modelled here by a HOST read, not a throw).
 *
 * STRING-BUILDING (CP1 §3/§3a): WasmGC arrays are fixed-length at
 * allocation (no array.grow), so PathBuf's realloc-as-you-go has no
 * literal wasm analogue. Every builder here follows uri.ts's percentEncode
 * idiom: a scratch `(array i16)` sized to a per-function CONSERVATIVE
 * bound (derived from the C source's own append calls, stated at each
 * function), a running output-length local, ONE `code.arrayCopy` trim
 * into an exact-size result at the end.
 *
 * THE CWD SNAPSHOT (D2 ERRATUM 1, DECISIONS.md): `resolve`/`win32Resolve`
 * consult the cwd. Measured directly against process.ts (CP1 §3a): P1
 * built "ensure*" snapshot globals for argv/env only — process.cwd's own
 * emitter.ts dispatch arm calls `%w.proc.readHostStr(HOST_STR_KIND_CWD,0)`
 * FRESH on every call, with no cache. So THIS file owns the one-host-
 * call-per-program property itself: `cwdSnapshot()` below is PathBuilder's
 * own memo (the same "null-check a nullable global, populate once" idiom
 * as process.ts's own `ensureArgv()`), reusing process.ts's `readHostStr`
 * (threaded in via deps) rather than a fresh hostStr call site. Neither
 * process.ts nor abi.ts is edited by this pass.
 *
 * THE SHORT-CIRCUIT AUDIT (design §5.4, brief §3B): `i32.and`/`i32.or` do
 * NOT short-circuit (uri.ts's own lesson, INC-25 P5). Every `&&`/`||` in
 * the C runtime's path unit whose right operand indexes a buffer,
 * dereferences a pointer, or calls a function is transcribed as a nested
 * `if` (or an equivalent branch/guard reordering), never a bare
 * `i32.and`/`i32.or` — the audit table (impl-p2/findings-p2.txt) enumerates
 * all 105 occurrences (the population corrected from the design's raw
 * 106/84 by excluding one PROSE occurrence inside a comment in that C
 * source; CP1 §4/DECISIONS.md) and cites the exact site in this file that
 * discharges (or need not discharge — NOT-APPLICABLE) each one.
 */
import { Code } from "./code.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import type { VecInfo } from "./arrays.js";
import { HOST_STR_KIND_CWD } from "./abi.js";
import { installPart } from "../../partial-class/install-part.js";
import { pathInternalsPart } from "./pathb/internals.js";
import { pathPosixComponentsPart } from "./pathb/posix-components.js";
import { pathPosixNormalizeJoinPart } from "./pathb/posix-normalize-join.js";
import { pathPosixResolvePart } from "./pathb/posix-resolve.js";
import { pathPosixRelativePart } from "./pathb/posix-relative.js";
import { pathWin32PredicatesPart } from "./pathb/win32-predicates.js";
import { pathWin32DirnameExtnamePart } from "./pathb/win32-dirname-extname.js";
import { pathWin32BasenamePart } from "./pathb/win32-basename.js";
import { pathWin32NormalizeRawPart } from "./pathb/win32-normalize-raw.js";
import { pathWin32JoinPart } from "./pathb/win32-join.js";
import { pathWin32ResolvePart } from "./pathb/win32-resolve.js";
import { pathWin32RelativePart } from "./pathb/win32-relative.js";

export interface PathDeps {
  strRef: () => ValType;
  strType: () => number;
  /** process.ts's `%w.proc.readHostStr(kind, index) -> str` — the ONE
   * existing accessor every hostStr read in the tier goes through
   * (abi.ts §2.2's retry contract). PathBuilder calls it EXACTLY ONCE
   * per module instantiation (via `cwdSnapshot()`'s own memo below),
   * never once per `resolve()`/`win32Resolve()` call. */
  readHostStr: () => number;
  /** The `arrayOf(STRING)` VecInfo/ops process.ts already built for
   * argv — reused verbatim for join/resolve's packed-array argument
   * (the frontend lowers every call, including the 0-ary forms, into
   * ONE `arrayLit` of this exact shape; CP1 §2/design §5.2). Length is
   * `structGet(stringVecInfo().struct, LEN)` directly (every builder in
   * this codebase reads a vec's length that way — vec/layout.ts's own LEN
   * constant, imported above); `stringVecGet` is the bounds-checked
   * `%w.vec.get:<key>(vec, f64 index) -> str` function index. */
  stringVecInfo: () => VecInfo;
  stringVecRef: () => ValType;
  stringVecGet: () => number;
  /** `%w.vec.newLen:<key>(f64)->vec` and `%w.vec.set:<key>(vec,f64,elem)`
   * — used ONLY by `relative`/`win32Relative` to build the one-element
   * packs `scr_path_relative` passes to `resolve` internally. */
  stringVecNewLen: () => number;
  stringVecSet: () => number;
  /** emitter.ts's `%w.strEq(ref,ref)->i32` (content equality), the SAME
   * shared helper process.ts already reuses via its own `strEq` dep —
   * not a second helper under a new name (the CACHED lesson). */
  strEq: () => number;
  /** SEMANTICS.md S118 (ostables.ts): push 1 when the host's OS is win32. */
  emitIsWin32: (c: Code) => void;
}

export class PathBuilder {
  readonly fns = new Map<string, number>();
  cwdGlobal: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: PathDeps,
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
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.path.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  }

  /* ── the cwd snapshot (D2 ERRATUM 1) ──────────────────────────────────── */

  cwdGlobalIdx(): number {
    if (this.cwdGlobal === null) {
      const t = this.strRef();
      if (t.kind !== "ref") throw new Error("emitter bug: strRef() must be a ref type");
      this.cwdGlobal = this.mb.addGlobal(t, true, (w) => {
        w.u8(0xd0); // ref.null
        w.sleb(t.typeIndex);
      });
    }
    return this.cwdGlobal;
  }

  /** `%w.path.cwdSnapshot() -> str` — D2 ERRATUM 1's own fix: process.ts
   * has no cwd cache (only argv/env got P1 "ensure*" snapshot globals),
   * so PathBuilder owns one. A null check on the interned global IS the
   * "loaded" flag, exactly `ensureArgv()`'s own idiom (process.ts) —
   * ONE `readHostStr(HOST_STR_KIND_CWD, 0)` call per module instance,
   * cached here, never re-read. */
  cwdSnapshotHelper(): number {
    return this.cached("cwdSnapshot", [], [this.strRef()], (idx) => {
      const c = new Code();
      c.globalGet(this.cwdGlobalIdx());
      c.refIsNull();
      c.ifVoid();
      c.i32Const(HOST_STR_KIND_CWD);
      c.i32Const(0); // index is ignored for this kind
      c.call(this.deps.readHostStr());
      c.globalSet(this.cwdGlobalIdx());
      c.end();
      c.globalGet(this.cwdGlobalIdx());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** INC-26 P3 (design-host-v7.txt §0.5 W5, brief-p3-v2.md §0.5) — the ONE
   * permitted path.ts hunk: `process.chdir`'s emitter arm calls this
   * DIRECTLY (never through a `cached()` function — it emits two
   * instructions inline at the CALLER's own code sink) on the SUCCESS
   * path only, immediately after a successful `chdir` host call.
   * WITHOUT this, `cwdSnapshotHelper`'s memo (above) would answer the
   * directory the module started in for the rest of the program's life —
   * `path.resolve()` and friends read the memo, never the host, so a
   * successful chdir that does not clear it is invisible to them. */
  invalidateCwdSnapshot(c: Code): void {
    const t = this.strRef();
    if (t.kind !== "ref") throw new Error("emitter bug: strRef() must be a ref type");
    c.refNull(t.typeIndex);
    c.globalSet(this.cwdGlobalIdx());
  }

  /* ── SEMANTICS.md S118: the bare module on a "host" build ─────────────── */

  /** `%w.path.host<Member>` — the bare `path` module's member when one
   * module runs on every OS: the win32 twin when the host's OS is win32
   * (Node's bare path IS path.win32 there), the posix one otherwise. The
   * same parameters and result as the pair it chooses between. */
  hostHelper(member: PathHostMember): number {
    const s = this.str();
    const vec = (): ValType => this.deps.stringVecRef();
    const spec: Record<PathHostMember, { params: ValType[]; result: ValType; posix: () => number; win32: () => number }> = {
      join: { params: [vec()], result: s, posix: () => this.joinHelper(), win32: () => this.win32JoinHelper() },
      resolve: { params: [vec()], result: s, posix: () => this.resolveHelper(), win32: () => this.win32ResolveHelper() },
      normalize: { params: [s], result: s, posix: () => this.normalizeHelper(), win32: () => this.win32NormalizeHelper() },
      dirname: { params: [s], result: s, posix: () => this.dirnameHelper(), win32: () => this.win32DirnameHelper() },
      basename: { params: [s, s], result: s, posix: () => this.basenameHelper(), win32: () => this.win32BasenameHelper() },
      extname: { params: [s], result: s, posix: () => this.extnameHelper(), win32: () => this.win32ExtnameHelper() },
      isAbsolute: { params: [s], result: I32, posix: () => this.isAbsoluteHelper(), win32: () => this.win32IsAbsoluteHelper() },
      relative: { params: [s, s], result: s, posix: () => this.relativeHelper(), win32: () => this.win32RelativeHelper() },
      toNamespacedPath: { params: [s], result: s, posix: () => this.toNamespacedPathHelper(), win32: () => this.win32ToNamespacedPathHelper() },
    };
    const sp = spec[member];
    return this.cached(`host_${member}`, sp.params, [sp.result], (idx) => {
      const win32 = sp.win32();
      const posix = sp.posix();
      const c = new Code();
      this.deps.emitIsWin32(c);
      c.ifResult(sp.result);
      sp.params.forEach((_, i) => c.localGet(i));
      c.call(win32);
      c.else_();
      sp.params.forEach((_, i) => c.localGet(i));
      c.call(posix);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  str(): ValType {
    return this.strRef();
  }
}

/* PathBuilder's methods that live in part files (pathb/, partial-class/install-part.ts). */
installPart(PathBuilder, pathInternalsPart);
installPart(PathBuilder, pathPosixComponentsPart);
installPart(PathBuilder, pathPosixNormalizeJoinPart);
installPart(PathBuilder, pathPosixResolvePart);
installPart(PathBuilder, pathPosixRelativePart);
installPart(PathBuilder, pathWin32PredicatesPart);
installPart(PathBuilder, pathWin32DirnameExtnamePart);
installPart(PathBuilder, pathWin32BasenamePart);
installPart(PathBuilder, pathWin32NormalizeRawPart);
installPart(PathBuilder, pathWin32JoinPart);
installPart(PathBuilder, pathWin32ResolvePart);
installPart(PathBuilder, pathWin32RelativePart);

export type PathHostMember = "join" | "resolve" | "normalize" | "dirname" | "basename" | "extname" | "isAbsolute" | "relative" | "toNamespacedPath";
