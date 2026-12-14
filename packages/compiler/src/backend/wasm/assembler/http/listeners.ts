/* Assembler part: INC-29 U2, node:http's listeners (http.ts over
 * net.ts): the callback adapters, and the optional string and number
 * arguments they pass.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, arrayOf, STRING, BYTES_U8 } from "../../../../ir/nodes.js";
import type { VecInfo } from "../../arrays.js";
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const httpListenersPart = {
  /** The string vector type (arrays of strings). */
  strVecInfo(): VecInfo {
    return this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
  },

  httpAdapterFor(
    kind: "reqres" | "inc" | "data" | "void",
    cbType: IrType & { kind: "func" },
    loc: SrcLoc | undefined,
  ): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const fixedParams: ValType[] =
      kind === "reqres" ? [this.http.incRef(), this.http.resRef()]
      : kind === "inc" ? [this.http.incRef()]
      : kind === "data" ? [this.bytesB.bytesRef()]
      : [];
    const want: IrType["kind"][] =
      kind === "reqres" ? ["httpReq", "httpRes"] : kind === "inc" ? ["httpReq"] : kind === "data" ? ["bytes"] : [];
    if (cbType.params.length > want.length) {
      this.refuse(`libCall:http.listener:${kind}:arity`, loc);
      return null;
    }
    const boxes: (number | null)[] = [];
    for (let i = 0; i < cbType.params.length; i++) {
      const p = cbType.params[i]!;
      if (p.kind === want[i]) {
        boxes.push(null);
      } else if (p.kind === "dyn") {
        const t: IrType = want[i] === "bytes" ? BYTES_U8 : ({ kind: want[i] } as IrType);
        const box = want[i] === "bytes" ? this.netBoxBufferFn() : this.dynFromHelper(t, loc);
        if (box === null) return null;
        boxes.push(box);
      } else {
        this.refuse(`libCall:http.listener:${kind}:${p.kind}`, loc);
        return null;
      }
    }
    const key = `${kind}:${user.clos}:${cbType.params.map((p) => p.kind).join(",")}`;
    const hit = this.httpAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const fixed = this.closPairFor(fixedParams, []);
    const env = this.mb.subStructType(
      `httpAdapterEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    const fn = this.mb.declareFunc(fixed.fn, `%w.http.adapter.${this.httpAdapterFns.size}`);
    const made = { fn, env };
    this.httpAdapterFns.set(key, made);
    const c = new Code();
    const U = 1 + fixedParams.length;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    for (let i = 0; i < cbType.params.length; i++) {
      c.localGet(1 + i);
      const box = boxes[i];
      if (box !== null && box !== undefined) c.call(box);
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    if (cbType.ret.kind !== "void") c.drop();
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  },

  /** Push the listener closure for `cbExpr` on an http list, or false
   * (refused). */
  emitHttpListener(cbExpr: WExpr, kind: "reqres" | "inc" | "data" | "void" | "err", fnName: string, loc: SrcLoc | undefined): boolean {
    const code = this.fn.code;
    const cbType = cbExpr.type;
    if (cbType.kind !== "func") {
      this.refuse(`libCall:${fnName}:callback-shape`, loc);
      return false;
    }
    if (cbType.rest === true) {
      this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", loc);
      return false;
    }
    if (kind === "err") {
      if (cbType.params.length > 1) {
        this.refuse(`libCall:${fnName}:callback-shape`, loc);
        return false;
      }
      const adapter = this.errorAdapterFor(cbType, loc);
      if (adapter === null) return false;
      this.mb.declareFuncRef(adapter.fn);
      code.refFunc(adapter.fn);
      this.walkExpr(cbExpr);
      code.structNew(adapter.env);
      return true;
    }
    const exact =
      cbType.ret.kind === "void" &&
      (kind === "void" ? cbType.params.length === 0
        : kind === "data" ? cbType.params.length === 1 && cbType.params[0]!.kind === "bytes"
        : kind === "inc" ? cbType.params.length === 1 && cbType.params[0]!.kind === "httpReq"
        : cbType.params.length === 2 && cbType.params[0]!.kind === "httpReq" && cbType.params[1]!.kind === "httpRes");
    if (exact) {
      this.walkExpr(cbExpr);
      return true;
    }
    const adapter = this.httpAdapterFor(kind, cbType, loc);
    if (adapter === null) return false;
    this.mb.declareFuncRef(adapter.fn);
    code.refFunc(adapter.fn);
    this.walkExpr(cbExpr);
    code.structNew(adapter.env);
    return true;
  },

  /** Push a `string | undefined` union of e.type from a nullable string
   * the caller pushes. */
  emitStrOrUndefined(t: IrType, push: () => void, fnName: string, loc: SrcLoc | undefined): boolean {
    const code = this.fn.code;
    if (t.kind !== "union") {
      this.refuse(`libCall:${fnName}:shape`, loc);
      return false;
    }
    const def = this.unionDef(t.unionId);
    const sTag = def.arms.findIndex((a) => a.kind === "string");
    const uTag = def.arms.findIndex((a) => a.kind === "undefinedT");
    const armSt = sTag < 0 ? null : this.unionArmStruct(t.unionId, sTag, loc);
    const unionVal = this.mapType(t, loc);
    if (def.arms.length !== 2 || uTag < 0 || armSt === null || unionVal === null) {
      this.refuse(`libCall:${fnName}:shape`, loc);
      return false;
    }
    const A = this.acquireScratch(this.strRef);
    push();
    code.localTee(A);
    code.refIsNull();
    this.openIfResult(unionVal);
    code.globalGet(this.unions.unitGlobal(uTag));
    code.else_();
    code.i32Const(sTag);
    code.localGet(A);
    code.structNew(armSt);
    this.close();
    this.releaseScratch(this.strRef, A);
    return true;
  },

  /** Push a `number | undefined` union of e.type from an f64 the caller
   * pushes (`isUndef` pushes the i32 that selects the undefined arm). */
  emitNumOrUndefined(t: IrType, pushNum: () => void, isUndef: () => void, fnName: string, loc: SrcLoc | undefined): boolean {
    const code = this.fn.code;
    if (t.kind !== "union") {
      this.refuse(`libCall:${fnName}:shape`, loc);
      return false;
    }
    const def = this.unionDef(t.unionId);
    const nTag = def.arms.findIndex((a) => a.kind === "f64");
    const uTag = def.arms.findIndex((a) => a.kind === "undefinedT");
    const armSt = nTag < 0 ? null : this.unionArmStruct(t.unionId, nTag, loc);
    const unionVal = this.mapType(t, loc);
    if (def.arms.length !== 2 || uTag < 0 || armSt === null || unionVal === null) {
      this.refuse(`libCall:${fnName}:shape`, loc);
      return false;
    }
    isUndef();
    this.openIfResult(unionVal);
    code.globalGet(this.unions.unitGlobal(uTag));
    code.else_();
    code.i32Const(nTag);
    pushNum();
    code.structNew(armSt);
    this.close();
    return true;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    strVecInfo: (typeof httpListenersPart)["strVecInfo"];
    httpAdapterFor: (typeof httpListenersPart)["httpAdapterFor"];
    emitHttpListener: (typeof httpListenersPart)["emitHttpListener"];
    emitStrOrUndefined: (typeof httpListenersPart)["emitStrOrUndefined"];
    emitNumOrUndefined: (typeof httpListenersPart)["emitNumOrUndefined"];
  }
}
