/* Assembler part: walkExprValue's libCall arms for fs.promises and the
 * bigint and kind tests of stats, signals, fs.watch, stdin and readline,
 * the library families' own emitters (bigint, crypto, zlib, tls, dgram,
 * http, net, buffer, timers and more), and Symbol.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING } from "../../../../../ir/nodes.js";
import { DYN_REF } from "../../../dynb/layout.js";
import { STAT_RAW } from "../../../fsb/tables.js";
import { emitFlatCast } from "../../../stringsb/flat.js";
import { Code } from "../../../code.js";
import { F64, I32 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallFsPromisesEventsPart = {
  /** walkExprValue's libCall arms for fs.promises and the bigint and kind
   * tests of stats, signals, fs.watch, stdin and readline, the library
   * families' own emitters (bigint, crypto, zlib, tls, dgram, http, net,
   * buffer, timers and more), and Symbol: a run of its if-chain (unit
   * E10b cut it into ordered segments). Returns false when none of them
   * matched, and walkExprValue tries the next segment. */
  walkLibCallFsPromisesEvents(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        // ── end INC-26 P5 (os tail) ───────────────────────────────────────
        // ── INC-26 P5 — the fsp twins (design §6.5, S074: SYNCHRONOUS
        // syscall + an already-settled promise, NO new async machinery) ──
        if (e.fn === "fsp.readFile") {
          this.emitFspSettled(code, this.strRef, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.readFileSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.readFileBytes") {
          this.emitFspSettled(code, this.bytesB.bytesRef(), () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.readFileSyncBytesHelper());
          });
          return;
        }
        if (e.fn === "fsp.writeFile") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.fs.writeFileSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.writeFileMode" || e.fn === "fsp.writeFileExclMode") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            this.walkExpr(e.args[2]!);
            code.call(this.toInt32Helper());
            code.call(e.fn === "fsp.writeFileMode" ? this.fs.writeFileModeSyncHelper() : this.fs.writeFileExclModeSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.rm") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            code.i32Const(0);
            code.i32Const(0);
            code.call(this.fs.rmPromiseHelper());
          });
          return;
        }
        if (e.fn === "fsp.stat") {
          this.emitFspSettled(code, this.fs.statsRef(), () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.statSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.open" || e.fn === "fsp.openNum" || e.fn.startsWith("fh.")) {
          this.emitFileHandleCall(code, e);
          return;
        }
        // The full stat record (fs.ts statFullHelper, op 24).
        if (e.fn === "fs.statBig" || e.fn === "fsp.statBig") {
          const k = e.args[1];
          if (k?.kind !== "strLit" || (k.value !== "stat" && k.value !== "lstat")) throw new Error(`emitter bug: ${e.fn} kind`);
          const helper = this.fs.statFullHelper(k.value);
          if (e.fn === "fsp.statBig") {
            this.emitFspSettled(code, this.fs.statsRef(), () => {
              this.walkExpr(e.args[0]!);
              code.call(helper);
            });
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(helper);
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.fstatBig") {
          // Node's getValidatedFd: an integer in [0, 2^31 - 1]
          const fdl = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(fdl);
          this.emitNetInt32Check(code, () => code.localGet(fdl), "fd", 0);
          code.localGet(fdl);
          this.releaseScratch(F64, fdl);
          code.call(this.toInt32Helper());
          code.call(this.fs.statFullHelper("fstat"));
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "stats.big") {
          const f = e.args[1];
          const slot = f?.kind === "strLit" ? STAT_RAW.indexOf(f.value) : -1;
          if (slot < 0) throw new Error("emitter bug: stats.big field");
          this.walkExpr(e.args[0]!);
          code.i32Const(slot);
          code.call(this.fs.statsRawHelper());
          // BigInt64Array: signed
          code.call(this.big.fromBits(true));
          return;
        }
        if (e.fn === "stats.num") {
          const f = e.args[1];
          const slot = f?.kind === "strLit" ? STAT_RAW.indexOf(f.value) : -1;
          if (slot < 0) throw new Error("emitter bug: stats.num field");
          this.walkExpr(e.args[0]!);
          code.i32Const(slot);
          code.call(this.fs.statsRawHelper());
          code.f64ConvertI64S();
          return;
        }
        if (e.fn === "stats.isKind") {
          const f = e.args[1];
          const want = f?.kind === "strLit" ? ({ block: 0o060000n, char: 0o020000n, fifo: 0o010000n, socket: 0o140000n } as Record<string, bigint>)[f.value] : undefined;
          if (want === undefined) throw new Error("emitter bug: stats.isKind kind");
          this.walkExpr(e.args[0]!);
          code.i32Const(STAT_RAW.indexOf("mode"));
          code.call(this.fs.statsRawHelper());
          code.i64Const(0o170000n);
          code.i64And();
          code.i64Const(want);
          code.i64Eq();
          return;
        }
        if (e.fn === "fsp.mkdir") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.mkdirSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.mkdirRecursive") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.mkdirRecursiveSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.mkdirRecursiveMode") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.toInt32Helper());
            code.call(this.fs.mkdirRecursiveModeSyncHelper());
          });
          return;
        }
        // paperclip's stdlib batch: each over its sync sibling's helper,
        // a failure rejecting at the await (emitFspSettled).
        if (e.fn === "fsp.realpath" || e.fn === "fsp.mkdtemp") {
          this.emitFspSettled(code, this.strRef, () => {
            this.walkExpr(e.args[0]!);
            code.call(e.fn === "fsp.realpath" ? this.fs.realpathNativeHelper() : this.fs.mkdtempSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.copyFile") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.fs.copyFileSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.access") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.fs.accessCheckedHelper());
          });
          return;
        }
        if (e.fn === "fsp.rmOpts") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            this.walkExpr(e.args[2]!);
            code.call(this.fs.rmPromiseHelper());
          });
          return;
        }
        if (e.fn === "fsp.unlink") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.unlinkSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.chmod") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.toInt32Helper());
            code.call(this.fs.chmodSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.readdir") {
          // Mirrors fs.readdirSync's OWN JSON-parse walk exactly (A-9's
          // rule: the parser is FORBID, used as-is) — but CANNOT reuse
          // that arm's own `emitPendingCheck()` calls verbatim: those
          // UNWIND the enclosing function, which is wrong for an fsp
          // twin (a failure here is a REJECTION, settled by
          // `emitFspSettled`'s own outer check, never a propagating
          // throw). Instead: check the pending cell EXPLICITLY after the
          // raw op, and skip `json.parse()` entirely on failure — calling
          // it on the raw helper's own null PLACEHOLDER would trap (a
          // null string ref), not fail gracefully.
          const stringVecKey = arrayOf(STRING) as IrType & { kind: "array" };
          const stringVecInfo = this.vecInfoFor(stringVecKey, undefined)!;
          const stringVecRefT = this.vecs.vecRef(stringVecInfo);
          this.emitFspSettled(code, stringVecRefT, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.readdirSyncRawHelper());
            const RAWJSON = this.acquireScratch(this.strRef);
            code.localSet(RAWJSON);
            code.globalGet(this.exc().kindG);
            code.ifResult(stringVecRefT);
            code.refNull(stringVecInfo.struct); // pending already — unread placeholder, emitFspSettled's own outer check settles the rejection
            code.else_();
            code.localGet(RAWJSON);
            code.call(this.json.parse());
            // json.parse() failing here (malformed host JSON) is not
            // reachable in practice (the host only ever returns valid
            // JSON on a successful raw read) but is still SAFE if it
            // somehow did: the vec-building code below runs on a
            // placeholder dyn value, and emitFspSettled's own outer
            // kindG check (now set BY json.parse()'s own failure) still
            // wins, settling the rejection correctly regardless of what
            // this branch computes.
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
            code.end();
            this.releaseScratch(this.strRef, RAWJSON);
          });
          return;
        }
        // ── end INC-26 P5 (fsp twins, all 10) ─────────────────────────────
        // ── end INC-26 P4 ──────────────────────────────────────────────
        if (e.fn === "process.onSignal" || e.fn === "process.offSignal") {
          // Unit G1 (hostev.ts; abi.ts sigCall, evPoll source 3) lifts
          // INC-26 P3's D5 refusal (Joe, 2026-10-25): delivery rides the
          // host's signal subscription. The listener is a `() => void`
          // closure, kept by identity for off.
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func" || cbType.params.length !== 0 || cbType.rest === true) {
            this.refuse(`libCall:${e.fn}:unexpected-callback-shape`, e.loc);
            code.unreachable();
            return;
          }
          const pair = this.closSigFor(cbType, e.loc);
          const want = this.closPairFor([], []);
          if (pair === null || pair.clos !== want.clos) {
            this.refuse(`libCall:${e.fn}:unexpected-callback-shape`, e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          if (e.fn === "process.onSignal") {
            this.walkExpr(e.args[2]!);
            code.call(this.hev.sigOnHelper());
          } else {
            code.call(this.hev.sigOffHelper());
          }
          return;
        }
        // Unit G3 (hostev.ts; abi.ts watchCall, evPoll source 4): fs.watch
        // starts now and throws Node's fs error on failure (pending check);
        // the listener is kept with its shape (none, (), (eventType)).
        if (e.fn === "fs.watch" || e.fn === "fs.watchCb") {
          let shape = 0;
          if (e.fn === "fs.watchCb") {
            const cbType = e.args[1]!.type;
            if (cbType.kind !== "func" || cbType.rest === true || cbType.params.length > 1) {
              this.refuse("libCall:fs.watchCb:unexpected-callback-shape", e.loc);
              code.unreachable();
              return;
            }
            shape = cbType.params.length === 0 ? 1 : 2;
            const pair = this.closSigFor(cbType, e.loc);
            const want = shape === 1 ? this.closPairFor([], []) : this.closPairFor([this.strVal], []);
            if (pair === null || pair.clos !== want.clos) {
              this.refuse("libCall:fs.watchCb:unexpected-callback-shape", e.loc);
              code.unreachable();
              return;
            }
          }
          this.walkExpr(e.args[0]!);
          if (shape === 0) code.refNull(-0x13);
          else this.walkExpr(e.args[1]!);
          code.i32Const(shape);
          code.call(this.hev.watchHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "watcher.close") {
          this.walkExpr(e.args[0]!);
          code.call(this.hev.watchCloseHelper());
          return;
        }
        // Unit G2 (hostev.ts; abi.ts stdinCall, evPoll source 5):
        // process.stdin's events, its for-await chunk source, and
        // node:readline's question / close slice.
        if (e.fn === "stdin.onData" || e.fn === "stdin.onEnd") {
          const data = e.fn === "stdin.onData";
          const cbType = e.args[0]!.type;
          if (cbType.kind !== "func" || cbType.rest === true) {
            this.refuse(`libCall:${e.fn}:unexpected-callback-shape`, e.loc);
            code.unreachable();
            return;
          }
          const adapter = this.streamAdapterFor(cbType, data, e.loc);
          if (adapter === null) {
            code.unreachable();
            return;
          }
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(e.args[0]!);
          code.structNew(adapter.env);
          this.walkExpr(e.args[1]!);
          code.call(data ? this.hev.stdinOnDataHelper() : this.hev.stdinOnEndHelper());
          return;
        }
        if (e.fn === "stdin.onError") {
          // The listener is accepted and never called: a host read error is
          // a named trap on this tier (SEMANTICS.md S097).
          this.walkExpr(e.args[0]!);
          code.drop();
          this.walkExpr(e.args[1]!);
          code.drop();
          return;
        }
        if (e.fn === "stdin.nextChunk") {
          code.call(this.hev.stdinNextChunkHelper());
          return;
        }
        if (e.fn === "rl.create") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.hev.rlCreateHelper());
          return;
        }
        if (e.fn === "rl.question") {
          const cbType = e.args[2]!.type;
          if (cbType.kind !== "func" || cbType.rest === true || cbType.params.length > 1) {
            this.refuse("libCall:rl.question:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          const shape = cbType.params.length === 0 ? 1 : 2;
          const pair = this.closSigFor(cbType, e.loc);
          const want = shape === 1 ? this.closPairFor([], []) : this.closPairFor([this.strVal], []);
          if (pair === null || pair.clos !== want.clos) {
            this.refuse("libCall:rl.question:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.i32Const(shape);
          code.call(this.hev.rlQuestionHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "rl.close") {
          this.walkExpr(e.args[0]!);
          code.call(this.hev.rlCloseHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "rl.onClose") {
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func" || cbType.rest === true || cbType.params.length !== 0) {
            this.refuse("libCall:rl.onClose:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          const pair = this.closSigFor(cbType, e.loc);
          if (pair === null || pair.clos !== this.closPairFor([], []).clos) {
            this.refuse("libCall:rl.onClose:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.hev.rlOnCloseHelper());
          return;
        }
        if (this.emitBigLibCall(e)) return;
        if (this.emitCryptoLibCall(e)) return;
        if (this.emitZlibLibCall(e)) return;
        if (this.emitTlsLibCall(e)) return;
        if (this.emitDgramLibCall(e)) return;
        if (this.emitHttpLibCall(e)) return;
        if (this.emitNetLibCall(e)) return;
        if (this.emitBufferLibCall(e)) return;
        if (this.emitTailLibCall(e)) return;
        if (this.emitTimerCall(e)) return;
        if (this.emitDcLibCall(e)) return;
        if (this.emitEmitterLibCall(e)) return;
        if (this.emitStreamLibCall(e)) return;
        if (this.emitAssertLibCall(e)) return;
        if (this.emitUrlLibCall(e)) return;
        if (this.emitQsLibCall(e)) return;
        // INC-27 U1: symbol construction, toString, the description
        // accessor, and the Symbol.for registry (sym.for / sym.keyFor).
        if (e.fn === "sym.new") {
          this.walkExpr(e.args[0]!);
          code.call(this.syms.newNamed());
          return;
        }
        if (e.fn === "sym.newAnon") {
          code.call(this.syms.newAnon());
          return;
        }
        if (e.fn === "sym.toString") {
          const sym = this.acquireScratch(this.syms.symRef());
          this.walkExpr(e.args[0]!);
          code.localTee(sym);
          code.refIsNull();
          this.openIfResult(this.strRef);
          this.pushStrLit("undefined"); // an empty slot (S119)
          code.else_();
          code.localGet(sym);
          code.call(this.syms.toStringHelper());
          this.close();
          this.releaseScratch(this.syms.symRef(), sym);
          return;
        }
        if (e.fn === "sym.desc") {
          // Result is the interned `string | undefined` union (ir/
          // validate.ts's own comment on this signature) — built INLINE
          // here, the map `get` intrinsic's own precedent
          // (emitMapIntrinsic's "get" case), never through a helper
          // function: structGet the DESC field directly, then wrap null
          // -> the union's undefined arm, non-null -> its string arm.
          if (e.type.kind !== "union") throw new Error("emitter bug: sym.desc result is not a union");
          const undefTag = this.undefinedArmTag(e.type.unionId);
          if (undefTag < 0) throw new Error("emitter bug: sym.desc union lacks its undefined arm");
          const valueTag = this.unionArmTag(e.type.unionId, STRING);
          if (valueTag < 0) throw new Error("emitter bug: sym.desc union lacks its string arm");
          const armSt = this.unionArmStruct(e.type.unionId, valueTag, e.loc);
          if (armSt === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.structGet(this.syms.structType(), this.syms.descField());
          const d = this.acquireScratch(this.strRef);
          code.localSet(d);
          code.localGet(d);
          code.refIsNull();
          this.openIfResult(this.unions.baseRef());
          code.globalGet(this.unions.undefGlobal());
          code.else_();
          code.i32Const(valueTag);
          code.localGet(d);
          code.structNew(armSt);
          this.close();
          this.releaseScratch(this.strRef, d);
          return;
        }
        if (e.fn === "sym.for") {
          this.walkExpr(e.args[0]!);
          code.call(this.syms.forHelper());
          return;
        }
        if (e.fn === "sym.keyFor") {
          // The IDENTICAL shape as sym.desc just above, over the KEY
          // field instead of DESC: a registered symbol's `key` is set
          // once, at `Symbol.for`'s own miss-path construction, and never
          // read back through the registry itself — the struct already
          // carries its own answer.
          if (e.type.kind !== "union") throw new Error("emitter bug: sym.keyFor result is not a union");
          const undefTag = this.undefinedArmTag(e.type.unionId);
          if (undefTag < 0) throw new Error("emitter bug: sym.keyFor union lacks its undefined arm");
          const valueTag = this.unionArmTag(e.type.unionId, STRING);
          if (valueTag < 0) throw new Error("emitter bug: sym.keyFor union lacks its string arm");
          const armSt = this.unionArmStruct(e.type.unionId, valueTag, e.loc);
          if (armSt === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.structGet(this.syms.structType(), this.syms.keyField());
          const k = this.acquireScratch(this.strRef);
          code.localSet(k);
          code.localGet(k);
          code.refIsNull();
          this.openIfResult(this.unions.baseRef());
          code.globalGet(this.unions.undefGlobal());
          code.else_();
          code.i32Const(valueTag);
          code.localGet(k);
          code.structNew(armSt);
          this.close();
          this.releaseScratch(this.strRef, k);
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallFsPromisesEvents: (typeof libCallFsPromisesEventsPart)["walkLibCallFsPromisesEvents"];
  }
}
