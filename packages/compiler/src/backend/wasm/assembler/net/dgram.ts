/* Assembler part: INC-29 U4, node:dgram (dgram.ts): the 'message'
 * listener adapters and the dgram libCalls.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType, SrcLoc } from "../../../../ir/nodes.js";
import { DGRAM_LISTS } from "../../dgramb/layout.js";
import { Code } from "../../code.js";
import { F64, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const netDgramPart = {
  dgramMsgAdapterFor(cbType: IrType & { kind: "func" }, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const p0 = cbType.params[0];
    const p1 = cbType.params[1];
    if (p0 !== undefined && !(p0.kind === "bytes" && p0.elem === "u8")) {
      this.refuse("libCall:dgram.onMessage:callback-shape", loc);
      return null;
    }
    let rinfo: { struct: number; fieldIndex: Map<string, number> } | null = null;
    if (p1 !== undefined) {
      if (p1.kind !== "record") {
        this.refuse("libCall:dgram.onMessage:callback-shape", loc);
        return null;
      }
      const info = this.recordInfo(p1.shapeId, loc, false);
      if (info === null || info.tuple || info.overflow !== null) {
        this.refuse("libCall:dgram.onMessage:callback-shape", loc);
        return null;
      }
      rinfo = info;
    }
    const key = `${user.clos}:${p1 === undefined ? "-" : (p1 as { shapeId: string }).shapeId}:${cbType.params.length}`;
    const hit = this.dgramMsgAdapters.get(key);
    if (hit !== undefined) return hit;
    const fixed = this.closPairFor([this.bytesB.bytesRef(), this.strVal, this.strVal, F64, F64], []);
    const env = this.mb.subStructType(
      `dgramMsgEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    const fn = this.mb.declareFunc(fixed.fn, `%w.dgram.msgAdapter.${this.dgramMsgAdapters.size}`);
    const made = { fn, env };
    this.dgramMsgAdapters.set(key, made);
    const c = new Code();
    const U = 6;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    if (p0 !== undefined) c.localGet(1);
    if (rinfo !== null) {
      const R = 7;
      this.emitNewRuntimeRecord(c, (p1 as { shapeId: string }).shapeId, R, ["address", "family", "port", "size"], loc);
      const put = (name: string, push: () => void): void => {
        const idx = rinfo!.fieldIndex.get(name);
        if (idx === undefined) return;
        c.localGet(R);
        push();
        c.structSet(rinfo!.struct, idx);
      };
      put("address", () => c.localGet(2));
      put("family", () => c.localGet(3));
      put("port", () => c.localGet(4));
      put("size", () => c.localGet(5));
      c.localGet(R);
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    const locals: ValType[] = [{ kind: "ref", nullable: true, typeIndex: user.clos }];
    if (rinfo !== null) locals.push({ kind: "ref", nullable: true, typeIndex: rinfo.struct });
    this.mb.setBody(fn, locals, c.bytes());
    return made;
  },

  emitDgramLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (!e.fn.startsWith("dgram.")) return false;
    const code = this.fn.code;
    const unreach = (): true => {
      code.unreachable();
      return true;
    };
    if (this.netModule && this.cpEventModule) {
      this.refuse("libCall:net:with-spawn", e.loc);
      return unreach();
    }
    const d = this.dgram;
    const arg = (i: number): void => this.walkExpr(e.args[i]!);
    const vnull = (): void => code.refNull(this.closPairFor([], []).clos);
    const statement = (fn: number): true => {
      code.call(fn);
      code.drop();
      this.emitPendingCheck();
      return true;
    };
    const voidCb = (i: number): boolean => this.emitNetListener(e.args[i]!, "void", e.fn, e.loc);
    const on = (list: (typeof DGRAM_LISTS)[keyof typeof DGRAM_LISTS], push: () => boolean): boolean => {
      const once = this.netOnce(e.args[2], e.fn, e.loc);
      if (once === null) return unreach();
      arg(0);
      if (!push()) return unreach();
      code.i32Const(once ? 1 : 0);
      code.i32Const(0);
      code.call(d.addFn(list));
      return true;
    };
    switch (e.fn) {
      case "dgram.createSocket":
        arg(0);
        code.call(d.newFn());
        return true;
      case "dgram.bind":
      case "dgram.bindCb":
      case "dgram.connect":
      case "dgram.connectCb": {
        arg(0);
        arg(1);
        arg(2);
        if (e.fn.endsWith("Cb")) {
          if (!voidCb(3)) return unreach();
        } else {
          vnull();
        }
        return statement(e.fn.startsWith("dgram.bind") ? d.bindFn() : d.connectFn());
      }
      case "dgram.sendStr":
      case "dgram.sendBytes":
        arg(0);
        arg(1);
        if (e.fn === "dgram.sendStr") code.call(this.bytesB.fromStrHelper("utf8", "internal"));
        arg(2);
        arg(3);
        return statement(d.sendTypedFn());
      case "dgram.sendChk":
        for (let i = 0; i < 7; i++) arg(i);
        return statement(d.sendChkFn());
      case "dgram.address": {
        if (e.type.kind !== "record") {
          this.refuse("libCall:dgram.address:shape", e.loc);
          return unreach();
        }
        const info = this.recordInfo(e.type.shapeId, e.loc, false);
        if (info === null || info.tuple || info.overflow !== null) return unreach();
        const U = this.acquireScratch(d.udpRef());
        const R = this.acquireScratch({ kind: "ref", nullable: true, typeIndex: info.struct });
        arg(0);
        code.localTee(U);
        statement(d.addressCheckFn());
        this.emitNewRuntimeRecord(code, e.type.shapeId, R, ["address", "family", "port"], e.loc);
        const put = (name: string, push: () => void): void => {
          const idx = info.fieldIndex.get(name);
          if (idx === undefined) return;
          code.localGet(R);
          push();
          code.structSet(info.struct, idx);
        };
        put("address", () => {
          code.localGet(U);
          code.call(d.addrStrFn());
        });
        put("family", () => this.pushStrLitInto(code, "IPv4"));
        put("port", () => {
          code.localGet(U);
          code.call(d.addrPortFn());
        });
        code.localGet(R);
        this.releaseScratch({ kind: "ref", nullable: true, typeIndex: info.struct }, R);
        this.releaseScratch(d.udpRef(), U);
        return true;
      }
      case "dgram.close":
      case "dgram.closeCb":
        arg(0);
        if (e.fn === "dgram.closeCb") {
          if (!voidCb(1)) return unreach();
        } else {
          vnull();
        }
        return statement(d.closeFn());
      case "dgram.unref":
      case "dgram.ref":
        arg(0);
        code.call(d.refFn(e.fn === "dgram.ref"));
        return true;
      case "dgram.onMessage":
        return on(DGRAM_LISTS.MESSAGE, () => {
          const cb = e.args[1]!;
          if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" || cb.type.params.length > 2) {
            this.refuse("libCall:dgram.onMessage:callback-shape", e.loc);
            return false;
          }
          const adapter = this.dgramMsgAdapterFor(cb.type, e.loc);
          if (adapter === null) return false;
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(cb);
          code.structNew(adapter.env);
          return true;
        });
      case "dgram.onError":
        return on(DGRAM_LISTS.ERROR, () => this.emitHttpListener(e.args[1]!, "err", e.fn, e.loc));
      case "dgram.onListening":
        return on(DGRAM_LISTS.LISTENING, () => voidCb(1));
      case "dgram.onClose":
        return on(DGRAM_LISTS.CLOSE, () => voidCb(1));
      case "dgram.onConnect":
        return on(DGRAM_LISTS.CONNECT, () => voidCb(1));
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dgramMsgAdapterFor: (typeof netDgramPart)["dgramMsgAdapterFor"];
    emitDgramLibCall: (typeof netDgramPart)["emitDgramLibCall"];
  }
}
