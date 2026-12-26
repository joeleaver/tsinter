/* Assembler part: walkExprValue's libCall arms for path (posix and
 * win32), the host choices (fs open flags, os, stream high-water mark)
 * and process identity: arch, versions, pid, TTY and columns.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { F64 as IR_F64 } from "../../../../../ir/nodes.js";
import {
  HOST_NUM_KIND_COLUMNS,
  HOST_NUM_KIND_GID,
  HOST_NUM_KIND_IS_TTY,
  HOST_NUM_KIND_PID,
  HOST_NUM_KIND_UID,
  HOST_STR_KIND_ARCH,
  HOST_STR_KIND_EXEC_PATH,
  PLATFORM_ID_DARWIN,
  PLATFORM_ID_WIN32,
  HOST_STR_KIND_VERSIONS_NODE,
  HOST_STR_KIND_VERSIONS_OPENSSL,
} from "../../../abi.js";
import type { PathHostMember } from "../../../path.js";
import { Code } from "../../../code.js";
import { F64 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallPathHostPart = {
  /** walkExprValue's libCall arms for path (posix and win32), the host
   * choices (fs open flags, os, stream high-water mark) and process
   * identity: arch, versions, pid, TTY and columns: a run of its
   * if-chain (unit E10b cut it into ordered segments). Returns false
   * when none of them matched, and walkExprValue tries the next segment. */
  walkLibCallPathHost(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        // ── end INC-26 P1 ──────────────────────────────────────────────
        // ── INC-26 pass P2 (brief-p2-v2.md 89fd68aa; design-host-v7.txt
        // cccf7d6e §3.1/§5) — the path family: the nine posix keys and
        // their nine win32 twins, transcribed from the former C runtime's
        // path code. NO new import, NO register entry; resolve/win32Resolve
        // read the cwd through P1's process.ts readHostStr accessor via
        // PathBuilder's own snapshot cache (path.ts, NEW). Dispatch arms
        // land here, between P1's block and the cross-file libCall fallbacks
        // below. 871 -> 880.
        if (e.fn === "path.join") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.joinHelper());
          return;
        }
        if (e.fn === "path.resolve") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.resolveHelper());
          return;
        }
        if (e.fn === "path.normalize") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.normalizeHelper());
          return;
        }
        if (e.fn === "path.dirname") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.dirnameHelper());
          return;
        }
        if (e.fn === "path.basename") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.path.basenameHelper());
          return;
        }
        if (e.fn === "path.extname") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.extnameHelper());
          return;
        }
        if (e.fn === "path.isAbsolute") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.isAbsoluteHelper());
          return;
        }
        if (e.fn === "path.relative") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.path.relativeHelper());
          return;
        }
        if (e.fn === "path.toNamespacedPath") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.toNamespacedPathHelper());
          return;
        }
        if (e.fn === "path.win32Join") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32JoinHelper());
          return;
        }
        // SEMANTICS.md S118: the bare module on a "host" build — the posix
        // or the win32 member by the host's OS at run time
        if (e.fn.startsWith("path.host")) {
          const m = e.fn.slice("path.host".length);
          const member = (m[0]!.toLowerCase() + m.slice(1)) as PathHostMember;
          for (const a of e.args) this.walkExpr(a);
          if (this.undefSlots && (member === "join" || member === "resolve")) {
            code.call(this.pathArgsCheckHelper(member === "resolve"));
            this.emitPendingCheck();
          }
          code.call(this.path.hostHelper(member));
          return;
        }
        // S118: path.sep / path.delimiter / os.EOL — [posix, win32]
        if (e.fn === "fs.oFlag") {
          const val = (i: number): number => {
            const a = e.args[i]!;
            if (a.kind !== "numLit") throw new Error("emitter bug: fs.oFlag args");
            return a.value;
          };
          this.os.emitPlatformIs(code, PLATFORM_ID_DARWIN);
          code.ifResult(F64);
          code.f64Const(val(1));
          code.else_();
          this.os.emitPlatformIs(code, PLATFORM_ID_WIN32);
          code.ifResult(F64);
          if (val(2) < 0) {
            this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, "this fs.constants O_ flag is undefined on win32"), null);
            code.f64Const(0);
          } else code.f64Const(val(2));
          code.else_();
          code.f64Const(val(0));
          code.end();
          code.end();
          return;
        }
        if (e.fn === "os.hostChoice") {
          this.os.emitPlatformIs(code, PLATFORM_ID_WIN32);
          code.ifResult(this.strRef);
          this.walkExpr(e.args[1]!);
          code.else_();
          this.walkExpr(e.args[0]!);
          code.end();
          return;
        }
        // S118: stream.getDefaultHighWaterMark(false), the host OS's
        if (e.fn === "stream.hostDefaultHwm") {
          this.os.emitDefaultHwmF64(code);
          return;
        }
        if (e.fn === "path.win32Resolve") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32ResolveHelper());
          return;
        }
        if (e.fn === "path.win32Normalize") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32NormalizeHelper());
          return;
        }
        if (e.fn === "path.win32Dirname") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32DirnameHelper());
          return;
        }
        if (e.fn === "path.win32Basename") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.path.win32BasenameHelper());
          return;
        }
        if (e.fn === "path.win32Extname") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32ExtnameHelper());
          return;
        }
        if (e.fn === "path.win32IsAbsolute") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32IsAbsoluteHelper());
          return;
        }
        if (e.fn === "path.win32Relative") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.path.win32RelativeHelper());
          return;
        }
        if (e.fn === "path.win32ToNamespacedPath") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32ToNamespacedPathHelper());
          return;
        }
        // ── end INC-26 P2 ──────────────────────────────────────────────
        // ── INC-26 pass P3 — the process tail (brief-p3-v2.md ffbf2fdf/
        // 371; design-host-v7.txt cccf7d6e §2.7/§3.2/§4.3/§9 P3;
        // DECISIONS.md P3-J1..J4, CP1 delta D-1/D-2/D-3). Host-fact reads,
        // kill/killNum (D4's own errno enumeration), cpuPrevValidate,
        // activeResources (timers.ts's REFFED counts, no host), stdin's
        // two keys, the warning surface, and Joe's five widened #138
        // keys. 880 -> 891.
        if (
          e.fn === "process.arch" ||
          e.fn === "process.execPath" ||
          e.fn === "process.versionsNode" ||
          e.fn === "process.versionsOpenssl"
        ) {
          const kind =
            e.fn === "process.arch"
              ? HOST_STR_KIND_ARCH
              : e.fn === "process.execPath"
                ? HOST_STR_KIND_EXEC_PATH
                : e.fn === "process.versionsNode"
                  ? HOST_STR_KIND_VERSIONS_NODE
                  : HOST_STR_KIND_VERSIONS_OPENSSL;
          code.i32Const(kind);
          code.i32Const(0); // index is ignored for these kinds
          code.call(this.proc.readHostStr());
          return;
        }
        if (e.fn === "process.pid" || e.fn === "process.getuid" || e.fn === "process.getgid") {
          const kind = e.fn === "process.pid" ? HOST_NUM_KIND_PID : e.fn === "process.getuid" ? HOST_NUM_KIND_UID : HOST_NUM_KIND_GID;
          code.i32Const(kind);
          code.i32Const(0); // arg ignored for these kinds
          code.call(this.hostNumFuncOrThrow());
          return;
        }
        if (e.fn === "undef.fieldAbsent") {
          if (!this.undefMarksLive) {
            code.i32Const(0); // no value can lack a key: the plain answer
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(this.fieldAbsentHelper());
          return;
        }
        if (e.fn === "undef.fieldMaybeAbsent") {
          if (!this.undefMarksLive) {
            code.i32Const(0);
            return;
          }
          this.walkExpr(e.args[0]!);
          code.globalGet(this.undefFlag("missing"));
          code.i32And();
          return;
        }
        if (e.fn === "process.isTTY") {
          code.i32Const(HOST_NUM_KIND_IS_TTY);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.hostNumFuncOrThrow());
          code.f64Const(0);
          code.f64Ne();
          // GH #88: Node's non-TTY stream has no isTTY property — the read
          // is `undefined`, the bool slot's undefined (2) under Unit U
          // (SEMANTICS.md S119): 1 stays 1, 0 becomes 2.
          if (this.undefSlots) {
            code.i32Const(1);
            code.i32Xor();
            code.i32Const(1);
            code.i32Add();
          }
          return;
        }
        if (e.fn === "process.columns") {
          // R-2/envGet's own precedent: the result is the module's
          // interned `number | undefined` union. -1 is the host's "no
          // width" sentinel (abi.ts §2.3).
          const unionId = e.type.kind === "union" ? e.type.unionId : null;
          if (unionId === null) {
            this.refuse("libCall:process.columns:unexpected-result-shape", e.loc);
            code.unreachable();
            return;
          }
          const undefTag = this.undefinedArmTag(unionId);
          // R-A (INC-26 P4, cp1-plan-p4.txt §4): the aliased IR F64 —
          // module.ts's own `F64` (the WASM ValType) shadows the IMPORTED
          // `ir/nodes.js` one at this call site, and `unionArmTag` expects
          // the IR type. P3 sidestepped the collision with an inline
          // `{ kind: "f64" }` literal (identical value, annotation-only
          // difference from the real IR_F64 const); this pass names the
          // alias explicitly instead.
          const f64Tag = this.unionArmTag(unionId, IR_F64);
          if (undefTag < 0 || f64Tag < 0) {
            this.refuse("libCall:process.columns:unexpected-union-shape", e.loc);
            code.unreachable();
            return;
          }
          const f64St = this.unionArmStruct(unionId, f64Tag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (f64St === null || unionVal === null) {
            code.unreachable();
            return;
          }
          code.i32Const(HOST_NUM_KIND_COLUMNS);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.hostNumFuncOrThrow());
          const tmp = this.acquireScratch(F64);
          code.localSet(tmp);
          code.localGet(tmp);
          code.f64Const(-1);
          code.f64Eq();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.undefGlobal());
          code.else_();
          code.i32Const(f64Tag);
          code.localGet(tmp);
          code.structNew(f64St);
          this.close();
          this.releaseScratch(F64, tmp);
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallPathHost: (typeof libCallPathHostPart)["walkLibCallPathHost"];
  }
}
