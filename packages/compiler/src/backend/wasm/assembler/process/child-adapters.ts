/* Assembler part: the adapters a child-process listener goes through
 * (INC-28 U2): 'exit' / 'close', 'error', and the stdio streams' data.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType, SrcLoc } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processChildAdaptersPart = {
  exitAdapterFor(cbType: IrType & { kind: "func" }, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const key = `${user.clos}:${cbType.params.map((p) => (p.kind === "union" ? p.unionId : p.kind)).join(",")}`;
    const hit = this.exitAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const fixed = this.closPairFor([I32, F64, I32], []);
    const env = this.mb.subStructType(
      `cpaExitEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    // Each parameter: the union value builder, resolved BEFORE the body.
    const params: { unionVal: ValType; empty: number; valueTag: number; armSt: number; isSignal: boolean }[] = [];
    for (const [i, p] of cbType.params.entries()) {
      if (p.kind !== "union") return null;
      const def = this.unionDef(p.unionId);
      const isSignal = i === 1;
      const emptyTag = def.arms.findIndex((a) => a.kind === "nullT");
      const valueTag = def.arms.findIndex((a) => a.kind === (isSignal ? "string" : "f64"));
      const armSt = this.unionArmStruct(p.unionId, valueTag, loc);
      const unionVal = this.mapType(p, loc);
      if (emptyTag < 0 || valueTag < 0 || armSt === null || unionVal === null) return null;
      params.push({ unionVal, empty: this.unions.unitGlobal(def.arms, emptyTag), valueTag, armSt, isSignal });
    }
    const fn = this.mb.declareFunc(fixed.fn, `%w.cpa.exitAdapter.${this.exitAdapterFns.size}`);
    const made = { fn, env };
    this.exitAdapterFns.set(key, made);
    const c = new Code();
    const HAS = 1;
    const CODE = 2;
    const SIG = 3;
    const U = 4;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    for (const p of params) {
      c.localGet(p.isSignal ? SIG : HAS);
      c.ifResult(p.unionVal);
      c.i32Const(p.valueTag);
      if (p.isSignal) {
        c.localGet(SIG);
        c.call(this.cp.signalNameHelper());
      } else {
        c.localGet(CODE);
      }
      c.structNew(p.armSt);
      c.else_();
      c.globalGet(p.empty);
      c.end();
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  },

  errorAdapterFor(cbType: IrType & { kind: "func" }, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const key = `${user.clos}:${cbType.params.length}`;
    const hit = this.errorAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const fixed = this.closPairFor([errRef], []);
    let paramVal: ValType | null = null;
    if (cbType.params.length === 1) {
      paramVal = this.mapType(cbType.params[0]!, loc);
      if (paramVal === null) return null;
    }
    const env = this.mb.subStructType(
      `cpaErrorEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    const fn = this.mb.declareFunc(fixed.fn, `%w.cpa.errorAdapter.${this.errorAdapterFns.size}`);
    const made = { fn, env };
    this.errorAdapterFns.set(key, made);
    const c = new Code();
    const ERR = 1;
    const U = 2;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    if (paramVal !== null) {
      c.localGet(ERR);
      if (paramVal.kind === "ref" && paramVal.typeIndex !== this.exc().errT) c.refCast(paramVal.typeIndex);
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  },

  streamAdapterFor(cbType: IrType & { kind: "func" }, data: boolean, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const p = cbType.params[0];
    const key = `${data ? "d" : "e"}:${user.clos}:${p === undefined ? "-" : p.kind === "union" ? `u${p.unionId}` : p.kind}`;
    const hit = this.streamAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const bytesRef = this.bytesB.bytesRef();
    const fixed = data ? this.closPairFor([bytesRef], []) : this.closPairFor([], []);
    let wrap: { unionVal: ValType; tag: number; armSt: number } | null = null;
    if (p !== undefined) {
      if (!data) return null;
      if (p.kind === "union") {
        const def = this.unionDef(p.unionId);
        const tag = def.arms.findIndex((a) => a.kind === "bytes" && a.elem === "u8");
        const armSt = tag < 0 ? null : this.unionArmStruct(p.unionId, tag, loc);
        const unionVal = this.mapType(p, loc);
        if (armSt === null || unionVal === null) {
          this.refuse("libCall:stream.onData:unexpected-callback-shape", loc);
          return null;
        }
        wrap = { unionVal, tag, armSt };
      } else if (!(p.kind === "bytes" && p.elem === "u8")) {
        this.refuse("libCall:stream.onData:unexpected-callback-shape", loc);
        return null;
      }
    }
    const env = this.mb.subStructType(
      `cpaStreamEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    const fn = this.mb.declareFunc(fixed.fn, `%w.cpa.streamAdapter.${this.streamAdapterFns.size}`);
    const made = { fn, env };
    this.streamAdapterFns.set(key, made);
    const c = new Code();
    const CHUNK = 1;
    const U = data ? 2 : 1;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    if (p !== undefined) {
      if (wrap !== null) {
        c.i32Const(wrap.tag);
        c.localGet(CHUNK);
        c.structNew(wrap.armSt);
      } else {
        c.localGet(CHUNK);
      }
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    exitAdapterFor: (typeof processChildAdaptersPart)["exitAdapterFor"];
    errorAdapterFor: (typeof processChildAdaptersPart)["errorAdapterFor"];
    streamAdapterFor: (typeof processChildAdaptersPart)["streamAdapterFor"];
  }
}
