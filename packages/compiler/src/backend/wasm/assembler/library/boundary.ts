/* Assembler part: library mode, values across the boundary. The
 * integer range checks (%lib.toI32, %lib.toI64{S,U}), TS values to and
 * from their wasm values per boundary class, and host import calls.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type SrcLoc, type IrWasmLibClass, wasmLibListElemSize } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { F64, I32, I64, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { MEMORY_MODULE, isPointerCls } from "../consts/library.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libBoundaryPart = {
  /** `%lib.toI32(x, lo, hi, site, cls) → i32`: an integral f64 in [lo, hi],
   * else the fence. */
  libToI32(): number {
    if (this.libToI32Func !== null) return this.libToI32Func;
    const S = this.strRef;
    const idx = this.mb.declareFunc(this.mb.funcType([F64, F64, F64, S, S], [I32]), "%lib.toI32");
    this.libToI32Func = idx;
    const c = new Code();
    c.localGet(0);
    c.localGet(0);
    c.f64Trunc();
    c.f64Eq();
    c.localGet(0);
    c.localGet(1);
    c.f64Ge();
    c.i32And();
    c.localGet(0);
    c.localGet(2);
    c.f64Le();
    c.i32And();
    c.ifVoid();
    c.localGet(0);
    c.i64TruncF64S();
    c.i32WrapI64();
    c.return_();
    c.end();
    c.localGet(3);
    c.localGet(4);
    c.localGet(0);
    c.call(this.f64ToStrHelper());
    c.call(this.libFence());
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%lib.toI64{S,U}(big, site) → i64`: a bigint in s64 / u64 range, else
   * the fence. */
  libToI64(signed: boolean): number {
    const memo = signed ? this.libToI64S : this.libToI64U;
    if (memo !== null) return memo;
    const S = this.strRef;
    const bigRef: ValType = { kind: "ref", nullable: true, typeIndex: this.big.bigType };
    const idx = this.mb.declareFunc(this.mb.funcType([bigRef, S], [I64]), signed ? "%lib.toI64S" : "%lib.toI64U");
    if (signed) this.libToI64S = idx;
    else this.libToI64U = idx;
    const c = new Code();
    const W = 2;
    // fits ⟺ fromBits(wrap(x)) == x
    c.localGet(0);
    c.call(this.big.toBitsWrap());
    c.localSet(W);
    c.localGet(W);
    c.call(this.big.fromBits(signed));
    c.localGet(0);
    c.call(this.big.eq());
    c.ifVoid();
    c.localGet(W);
    c.return_();
    c.end();
    c.localGet(1);
    this.pushStrLitInto(c, signed ? "s64" : "u64");
    c.localGet(0);
    c.call(this.big.toStr10());
    c.call(this.libFence());
    c.unreachable();
    this.mb.setBody(idx, [I64], c.bytes());
    return idx;
  },

  /** TS value (on the stack) → its wasm value(s) for a boundary class,
   * checked where SEMANTICS.md S143 says. */
  libOutbound(c: Code, cls: IrWasmLibClass, site: string, loc: SrcLoc | undefined): void {
    switch (cls) {
      case "bool":
        return;
      case "f64":
        c.canonNaN();
        return;
      case "f32":
        c.canonNaN();
        c.f32DemoteF64();
        return;
      case "s32":
      case "u32": {
        c.f64Const(cls === "s32" ? -2147483648 : 0);
        c.f64Const(cls === "s32" ? 2147483647 : 4294967295);
        this.pushStrLitInto(c, site);
        this.pushStrLitInto(c, cls);
        c.call(this.libToI32());
        return;
      }
      case "s64":
      case "u64":
        this.pushStrLitInto(c, site);
        c.call(this.libToI64(cls === "s64"));
        return;
      case "string":
        // UTF-8 at the cursor (lone surrogates become U+FFFD: S144)
        this.emitFlat(c);
        c.call(this.libStageStr());
        return;
      case "list<u8>":
      case "list<s32>":
      case "list<u32>":
      case "list<f32>":
      case "list<f64>":
        c.call(this.libStageList(wasmLibListElemSize(cls)!));
        return;
      default:
        this.refuse(`library:class:${cls}`, loc);
    }
  },

  /** wasm value(s) (on the stack) of a boundary class → its TS value.
   * `buffer`: a list<u8> the program declares a Buffer. */
  libInbound(c: Code, cls: IrWasmLibClass, buffer: boolean, loc: SrcLoc | undefined): void {
    switch (cls) {
      case "f64":
        return;
      case "f32":
        c.f64PromoteF32();
        return;
      case "s32":
        c.f64ConvertI32S();
        return;
      case "u32":
        c.f64ConvertI32U();
        return;
      case "bool":
        c.i32Const(0);
        c.i32Ne();
        return;
      case "s64":
      case "u64":
        c.call(this.big.fromBits(cls === "s64"));
        return;
      case "string":
        c.i32Const(1);
        c.call(this.libMemToBytes("internal"));
        c.call(this.bytesB.toStrHelper("utf8"));
        return;
      case "list<u8>":
      case "list<s32>":
      case "list<u32>":
      case "list<f32>":
      case "list<f64>":
        c.i32Const(wasmLibListElemSize(cls)!);
        c.call(this.libMemToBytes(buffer ? "Buffer" : "Uint8Array"));
        return;
      default:
        this.refuse(`library:class:${cls}`, loc);
    }
  },

  /** A host import call (IR hostCall). Pointer-class arguments are staged
   * into the scratch arena, valid until the import returns: the cursor is
   * restored after the call, so a loop of calls does not grow memory. */
  walkHostCall(e: Extract<WExpr, { kind: "hostCall" }>): void {
    if (e.module === MEMORY_MODULE) {
      this.walkMemCall(e);
      return;
    }
    const code = this.fn.code;
    const key = `${e.module}.${e.name}`;
    const imp = this.lib?.imports.find((i) => i.module === e.module && i.name === e.name);
    const idx = this.libImports.get(key);
    if (imp === undefined || idx === undefined) throw new Error(`emitter bug: host call ${key} with no import`);
    const pointers = imp.params.some((p) => isPointerCls(p));
    let saved = -1;
    if (pointers) {
      saved = this.acquireScratch(I32);
      code.globalGet(this.cursorGlobal);
      code.localSet(saved);
    }
    e.args.forEach((a, i) => {
      this.walkValue(a);
      this.libOutbound(code, imp.params[i]!, `argument ${i + 1} of ${key}`, e.loc);
    });
    code.call(idx);
    if (pointers) {
      code.localGet(saved);
      code.globalSet(this.cursorGlobal);
      this.releaseScratch(I32, saved);
    }
    if (imp.result !== null) this.libInbound(code, imp.result, e.bytesKind === "Buffer", e.loc);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    libToI32: (typeof libBoundaryPart)["libToI32"];
    libToI64: (typeof libBoundaryPart)["libToI64"];
    libOutbound: (typeof libBoundaryPart)["libOutbound"];
    libInbound: (typeof libBoundaryPart)["libInbound"];
    walkHostCall: (typeof libBoundaryPart)["walkHostCall"];
  }
}
