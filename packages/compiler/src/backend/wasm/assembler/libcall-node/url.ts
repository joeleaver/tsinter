/* Assembler part: node:url and the WHATWG URL / URLSearchParams
 * classes' libCalls (url-whatwg.ts).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, STRING } from "../../../../ir/nodes.js";
import { PLATFORM_ID_WIN32 } from "../../abi.js";
import { UrlEngine } from "../../url-whatwg.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallUrlPart = {
  /** node:url and the WHATWG URL / URLSearchParams classes — INC-29 U3
   * (url-whatwg.ts, Node's ada and lib/internal/url.js). The win32
   * pathToFileURL arm stays refused by name. */
  emitUrlLibCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    const W = (): UrlEngine => this.urlEngine;
    const args = (): void => {
      for (const a of e.args) this.walkExpr(a);
    };
    const simple = (fn: () => number, mayThrow: boolean): boolean => {
      args();
      code.call(fn());
      if (mayThrow) this.emitPendingCheck();
      return true;
    };
    switch (e.fn) {
      case "url.new":
        return simple(() => W().newFn(), true);
      case "url.newBase":
        return simple(() => W().newBaseFn(), true);
      case "url.canParse":
        return simple(() => W().canParseFn(), false);
      case "url.canParseBase":
        return simple(() => W().canParseBaseFn(), false);
      case "url.parse":
      case "url.parseBase": {
        // `URL | null` — the sp.get pattern: the engine answers the URL or
        // a null ref, never throws.
        if (e.type.kind !== "union") throw new Error(`emitter bug: ${e.fn} result is not a union`);
        const nullTag = this.unionDef(e.type.unionId).arms.findIndex((a) => a.kind === "nullT");
        const valueTag = this.unionArmTag(e.type.unionId, { kind: "url" });
        if (nullTag < 0 || valueTag < 0) throw new Error(`emitter bug: ${e.fn} union lacks its arms`);
        const armSt = this.unionArmStruct(e.type.unionId, valueTag, e.loc);
        if (armSt === null) {
          code.unreachable();
          return true;
        }
        args();
        code.call(e.fn === "url.parse" ? W().parseOrNullFn() : W().parseBaseOrNullFn());
        const d = this.acquireScratch(W().urlRef());
        code.localSet(d);
        code.localGet(d);
        code.refIsNull();
        this.openIfResult(this.unions.baseRef());
        code.globalGet(this.unions.unitGlobal(this.unionDef(e.type.unionId).arms, nullTag));
        code.else_();
        code.i32Const(valueTag);
        code.localGet(d);
        code.structNew(armSt);
        this.close();
        this.releaseScratch(W().urlRef(), d);
        return true;
      }
      case "url.href":
        return simple(() => W().hrefFn(), false);
      case "url.protocol":
        return simple(() => W().protocolFn(), false);
      case "url.host":
        return simple(() => W().hostFn(), false);
      case "url.hostname":
        return simple(() => W().hostnameFn(), false);
      case "url.username":
        return simple(() => W().usernameFn(), false);
      case "url.password":
        return simple(() => W().passwordFn(), false);
      case "url.port":
        return simple(() => W().portFn(), false);
      case "url.origin":
        return simple(() => W().originFn(), false);
      case "url.pathname":
        return simple(() => W().pathnameFn(), false);
      case "url.search":
        return simple(() => W().searchFn(), false);
      case "url.hash":
        return simple(() => W().hashFn(), false);
      case "url.searchParams":
        return simple(() => W().searchParamsFn(), false);
      case "url.fileURLToPathUrl":
        // S118: Node's win32 arm (drive letters, backslashes, UNC) is not
        // in the tier yet
        this.emitUnsupportedOn(code, PLATFORM_ID_WIN32, "url.fileURLToPath (Node's win32 arm)");
        return simple(() => W().fileToPathFn(), true);
      case "url.fileURLToPathStr":
        this.emitUnsupportedOn(code, PLATFORM_ID_WIN32, "url.fileURLToPath (Node's win32 arm)");
        return simple(() => W().fileStrToPathFn(), true);
      case "url.pathToFileURL":
        return simple(() => W().pathToFileFn(), true);
      case "url.pathToFileURLHost":
        // S118: the bare module's pathToFileURL is the host OS's flavor
        this.emitUnsupportedOn(code, PLATFORM_ID_WIN32, "url.pathToFileURL (Node's win32 arm)");
        return simple(() => W().pathToFileFn(), true);
      case "sp.new":
        return simple(() => W().spNewFn(), false);
      case "sp.parse":
        return simple(() => W().spParseFn(), false);
      case "sp.copy":
        return simple(() => W().spCopyFn(), false);
      case "sp.fromPairs":
        return simple(() => W().spFromPairsFn(e.checked !== undefined), true);
      case "sp.with": {
        const S = this.acquireScratch(W().spRef());
        this.walkExpr(e.args[0]!);
        code.localTee(S);
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.call(W().spAppendFn());
        code.localGet(S);
        this.releaseScratch(W().spRef(), S);
        return true;
      }
      case "sp.get": {
        if (e.type.kind !== "union") throw new Error("emitter bug: sp.get result is not a union");
        const nullTag = this.unionDef(e.type.unionId).arms.findIndex((a) => a.kind === "nullT");
        const valueTag = this.unionArmTag(e.type.unionId, STRING);
        if (nullTag < 0 || valueTag < 0) throw new Error("emitter bug: sp.get union lacks its arms");
        const armSt = this.unionArmStruct(e.type.unionId, valueTag, e.loc);
        if (armSt === null) {
          code.unreachable();
          return true;
        }
        args();
        code.call(W().spGetFn());
        const d = this.acquireScratch(this.strRef);
        code.localSet(d);
        code.localGet(d);
        code.refIsNull();
        this.openIfResult(this.unions.baseRef());
        code.globalGet(this.unions.unitGlobal(this.unionDef(e.type.unionId).arms, nullTag));
        code.else_();
        code.i32Const(valueTag);
        code.localGet(d);
        code.structNew(armSt);
        this.close();
        this.releaseScratch(this.strRef, d);
        return true;
      }
      case "sp.getAll":
        return simple(() => W().spGetAllFn(), false);
      case "sp.append":
        return simple(() => W().spAppendFn(), false);
      case "sp.set":
        return simple(() => W().spSetFn(), false);
      case "sp.delete":
        args();
        code.refNull(this.strType);
        code.call(W().spDeleteFn());
        return true;
      case "sp.deleteValue":
        return simple(() => W().spDeleteFn(), false);
      case "sp.has":
      case "sp.hasValue":
        args();
        if (e.fn === "sp.has") code.refNull(this.strType);
        code.call(W().spFindFn());
        code.i32Const(0);
        code.i32GeS();
        return true;
      case "sp.sort":
        return simple(() => W().spSortFn(), false);
      case "sp.size":
        args();
        code.call(W().spSizeFn());
        code.f64ConvertI32S();
        return true;
      case "sp.toString":
        return simple(() => W().spToStringFn(), false);
      case "dyn.toStringCoerce":
        // ToString with the object protocol: the one ToPrimitive (dyn
        // to-primitive.ts), through toStrUser.
        return simple(() => this.dyn.toStrUser(), true);
      case "sp.keyAt":
      case "sp.valAt":
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.i32TruncF64S();
        code.call(W().spAtFn(e.fn === "sp.valAt"));
        return true;
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitUrlLibCall: (typeof libcallUrlPart)["emitUrlLibCall"];
  }
}
