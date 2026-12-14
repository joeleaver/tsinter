/* Assembler part: INC-29 U1, node:net's listeners. The adapters that
 * put a user callback on a 'data' or 'connection' list, once
 * listeners, the optional void callbacks, and the bound close and
 * override closures.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType, SrcLoc } from "../../../../ir/nodes.js";
import type { NetList } from "../../netb/lists.js";
import { Code } from "../../code.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const netListenersPart = {
  netAdapterFor(kind: "data" | "sock", cbType: IrType & { kind: "func" }, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const p = cbType.params[0];
    const key = `${kind}:${user.clos}:${p === undefined ? "-" : p.kind}`;
    const hit = this.netAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const fixedParam = kind === "data" ? this.bytesB.bytesRef() : this.net.sockRef();
    const fixed = this.closPairFor([fixedParam], []);
    let box: number | null = null;
    if (p !== undefined) {
      if (p.kind === "dyn") {
        box = kind === "data" ? this.netBoxBufferFn() : this.dynFromHelper({ kind: "netSocket" }, loc);
        if (box === null) return null;
      } else {
        this.refuse(`libCall:net.listener:${kind}:${p.kind}`, loc);
        return null;
      }
    }
    const env = this.mb.subStructType(
      `netAdapterEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    const fn = this.mb.declareFunc(fixed.fn, `%w.net.adapter.${this.netAdapterFns.size}`);
    const made = { fn, env };
    this.netAdapterFns.set(key, made);
    const c = new Code();
    const U = 2;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    if (p !== undefined) {
      c.localGet(1);
      if (box !== null) c.call(box);
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  },

  /** Push the listener closure for `cbExpr` on a list taking `arg`, or
   * false (refused). A callback already of the list's own closure type is
   * stored as it is. */
  emitNetListener(cbExpr: WExpr, arg: NetList["arg"], fnName: string, loc: SrcLoc | undefined): boolean {
    const code = this.fn.code;
    const cbType = cbExpr.type;
    if (cbType.kind !== "func" || cbType.ret.kind !== "void") {
      this.refuse(`libCall:${fnName}:callback-shape`, loc);
      return false;
    }
    if (cbType.rest === true) {
      this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", loc);
      return false;
    }
    const p = cbType.params[0];
    if (cbType.params.length > 1) {
      this.refuse(`libCall:${fnName}:callback-shape`, loc);
      return false;
    }
    if (arg === "void") {
      if (p !== undefined) {
        this.refuse(`libCall:${fnName}:callback-shape`, loc);
        return false;
      }
      this.walkExpr(cbExpr);
      return true;
    }
    if (arg === "err") {
      const adapter = this.errorAdapterFor(cbType, loc);
      if (adapter === null) return false;
      this.mb.declareFuncRef(adapter.fn);
      code.refFunc(adapter.fn);
      this.walkExpr(cbExpr);
      code.structNew(adapter.env);
      return true;
    }
    const direct = arg === "data" ? p?.kind === "bytes" && p.elem === "u8" : p?.kind === "netSocket";
    if (direct) {
      this.walkExpr(cbExpr);
      return true;
    }
    const adapter = this.netAdapterFor(arg, cbType, loc);
    if (adapter === null) return false;
    this.mb.declareFuncRef(adapter.fn);
    code.refFunc(adapter.fn);
    this.walkExpr(cbExpr);
    code.structNew(adapter.env);
    return true;
  },

  /** The `on`/`once` literal of a listener libCall, or null (refused). */
  netOnce(arg: WExpr | undefined, fnName: string, loc: SrcLoc | undefined): boolean | null {
    if (arg === undefined) return false;
    if (arg.kind !== "boolLit") {
      this.refuse(`libCall:${fnName}:dynamic-once`, loc);
      return null;
    }
    return arg.value;
  },

  /** Push a `(() => void) | undefined` union (or a plain `() => void`, or
   * nothing) as a nullable void closure. */
  emitNetOptionalVoidCb(cbExpr: WExpr | undefined, fnName: string, loc: SrcLoc | undefined): boolean {
    const code = this.fn.code;
    const pair = this.closPairFor([], []);
    if (cbExpr === undefined) {
      code.refNull(pair.clos);
      return true;
    }
    const t = cbExpr.type;
    if (t.kind === "func") return this.emitNetListener(cbExpr, "void", fnName, loc);
    if (t.kind === "union") {
      const def = this.unionDef(t.unionId);
      const fTag = def.arms.findIndex((a) => a.kind === "func" && a.params.length === 0 && a.ret.kind === "void");
      const uTag = def.arms.findIndex((a) => a.kind === "undefinedT");
      const armSt = fTag < 0 ? null : this.unionArmStruct(t.unionId, fTag, loc);
      if (def.arms.length !== 2 || fTag < 0 || uTag < 0 || armSt === null) {
        this.refuse(`libCall:${fnName}:callback-shape`, loc);
        return false;
      }
      const U = this.acquireScratch(this.unions.baseRef());
      this.walkExpr(cbExpr);
      code.localTee(U);
      code.structGet(this.unions.base(), 0);
      code.i32Const(fTag);
      code.i32Eq();
      this.openIfResult({ kind: "ref", nullable: true, typeIndex: pair.clos });
      code.localGet(U);
      code.refCast(armSt);
      code.structGet(armSt, 1);
      code.else_();
      code.refNull(pair.clos);
      this.close();
      this.releaseScratch(this.unions.baseRef(), U);
      return true;
    }
    this.refuse(`libCall:${fnName}:callback-shape`, loc);
    return false;
  },

  netCloseBindFor(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): { fn: number; env: number; pair: { clos: number; fn: number } } | null {
    const pair = this.closSigFor(t, loc);
    if (pair === null) return null;
    const u = t.params[0];
    if (u === undefined || u.kind !== "union" || t.params.length !== 1 || (t.ret.kind !== "void" && t.ret.kind !== "netServer")) {
      this.refuse("libCall:net.serverCloseBind:shape", loc);
      return null;
    }
    const def = this.unionDef(u.unionId);
    const fTag = def.arms.findIndex((a) => a.kind === "func");
    const fArm = def.arms[fTag];
    if (fArm === undefined || fArm.kind !== "func" || fArm.params.length !== 0 || fArm.ret.kind !== "void") {
      // A callback taking the error: Node's ERR_SERVER_NOT_RUNNING reaches
      // it on a server that is not listening; not built.
      this.refuse("libCall:net.serverCloseBind:err-callback", loc);
      return null;
    }
    const armSt = this.unionArmStruct(u.unionId, fTag, loc);
    if (armSt === null) return null;
    const key = `${pair.clos}`;
    const hit = this.netCloseBindFns.get(key);
    if (hit !== undefined) return { ...hit, pair };
    const env = this.mb.subStructType(
      `netCloseBindEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
        { storage: this.net.srvRef(), mutable: false },
      ],
      pair.clos,
    );
    const fn = this.mb.declareFunc(pair.fn, `%w.net.closeBind.${this.netCloseBindFns.size}`);
    this.netCloseBindFns.set(key, { fn, env });
    const vpair = this.closPairFor([], []);
    const c = new Code();
    const V = 2;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(V);
    c.localGet(V);
    c.localGet(1);
    c.structGet(this.unions.base(), 0);
    c.i32Const(fTag);
    c.i32Eq();
    c.ifResult({ kind: "ref", nullable: true, typeIndex: vpair.clos });
    c.localGet(1);
    c.refCast(armSt);
    c.structGet(armSt, 1);
    c.else_();
    c.refNull(vpair.clos);
    c.end();
    c.call(this.net.srvCloseHelper());
    if (t.ret.kind === "netServer") c.localGet(V);
    this.mb.setBody(fn, [this.net.srvRef()], c.bytes());
    return { fn, env, pair };
  },

  netOverrideFor(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(t, loc);
    if (user === null) return null;
    const u = t.params[0];
    if (u === undefined || u.kind !== "union" || t.params.length !== 1) {
      this.refuse("libCall:net.serverSetCloseOverride:shape", loc);
      return null;
    }
    const def = this.unionDef(u.unionId);
    const uTag = def.arms.findIndex((a) => a.kind === "undefinedT");
    if (uTag < 0) {
      this.refuse("libCall:net.serverSetCloseOverride:shape", loc);
      return null;
    }
    const key = `${user.clos}`;
    const hit = this.netOverrideFns.get(key);
    if (hit !== undefined) return hit;
    const vpair = this.closPairFor([], []);
    const env = this.mb.subStructType(
      `netOverrideEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: vpair.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      vpair.clos,
    );
    const fn = this.mb.declareFunc(vpair.fn, `%w.net.override.${this.netOverrideFns.size}`);
    const made = { fn, env };
    this.netOverrideFns.set(key, made);
    const c = new Code();
    const U = 1;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    c.globalGet(this.unions.unitGlobal(uTag));
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    if (t.ret.kind !== "void") c.drop();
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    netAdapterFor: (typeof netListenersPart)["netAdapterFor"];
    emitNetListener: (typeof netListenersPart)["emitNetListener"];
    netOnce: (typeof netListenersPart)["netOnce"];
    emitNetOptionalVoidCb: (typeof netListenersPart)["emitNetOptionalVoidCb"];
    netCloseBindFor: (typeof netListenersPart)["netCloseBindFor"];
    netOverrideFor: (typeof netListenersPart)["netOverrideFor"];
  }
}
