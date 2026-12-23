/* Assembler part: INC-29 U1, the checked-dynamic HANDLE surface of
 * node:net. A socket's chunk and a Buffer crossing into dyn, the bytes
 * payload check, the dyn listener adapters, and the key reads of a
 * boxed Socket or Server.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { BYTES_U8 } from "../../../../ir/nodes.js";
import { DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type FieldType, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const netDynValuesPart = {
  /** `%w.net.dynChunk(sock, chunk, cb)` — write / end of a checked-dynamic
   * chunk: a string or a Buffer, else Node's ERR_INVALID_ARG_TYPE (and
   * ERR_STREAM_NULL_VALUES for null). write answers its boolean. */
  netDynChunkFn(write: boolean): number {
    const hit = this.netDynChunkFields.get(write);
    if (hit !== undefined) return hit;
    const dynRefT = this.dyn.dynRef();
    const ecRef: ValType = { kind: "ref", nullable: true, typeIndex: this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []).clos };
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.net.sockRef(), dynRefT, ecRef], write ? [I32] : []),
      write ? "%w.net.dynWrite" : "%w.net.dynEnd",
    );
    this.netDynChunkFields.set(write, idx);
    const c = new Code();
    const S = 0;
    const D = 1;
    const CB = 2;
    const K = 3;
    const B = 4;
    const dynT = this.dyn.dynT();
    c.localGet(D);
    c.structGet(dynT, 0);
    c.localSet(K);
    // A string: its UTF-8 bytes, its own length.
    c.localGet(K);
    c.i32Const(3);
    c.i32Eq();
    c.ifVoid();
    c.localGet(S);
    c.localGet(D);
    c.structGet(dynT, 2);
    emitFlatCast(c, this.strType);
    c.call(this.bytesB.fromStrHelper("utf8", "internal"));
    c.localGet(D);
    c.structGet(dynT, 2);
    emitFlatCast(c, this.strType);
    c.arrayLen();
    c.localGet(CB);
    c.call(write ? this.net.sockWriteHelper() : this.net.sockEndHelper());
    c.return_();
    c.end();
    c.localGet(K);
    c.i32Const(7);
    c.i32Eq();
    c.ifVoid();
    c.localGet(D);
    c.refNull(this.dyn.pathT());
    c.call(this.dynBytesPayloadFn());
    c.localSet(B);
    c.localGet(S);
    c.localGet(B);
    c.localGet(B);
    c.structGet(this.bytesB.bytesType(), 2);
    c.localGet(CB);
    c.call(write ? this.net.sockWriteHelper() : this.net.sockEndHelper());
    c.return_();
    c.end();
    // end(): undefined and null are "no chunk" (chunk != null).
    if (!write) {
      c.localGet(K);
      c.i32Const(6);
      c.i32Eq();
      c.localGet(K);
      c.i32Eqz();
      c.i32Or();
      c.ifVoid();
      c.localGet(S);
      c.refNull(this.bytesB.bytesType());
      c.i32Const(0);
      c.localGet(CB);
      c.call(this.net.sockEndHelper());
      c.return_();
      c.end();
    } else {
      c.localGet(K);
      c.i32Eqz();
      c.ifVoid();
      this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => this.pushStrLitInto(c2, "May not write null values to stream"), "ERR_STREAM_NULL_VALUES");
      c.i32Const(0);
      c.return_();
      c.end();
    }
    this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => {
      this.pushStrLitInto(c2, `The "chunk" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received `);
      c2.localGet(D);
      c2.call(this.dyn.specificType());
      c2.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
    if (write) c.i32Const(0);
    this.mb.setBody(idx, [I32, this.bytesB.bytesRef()], c.bytes());
    return idx;
  },

  /** `(dyn BYTES) -> bytes` — the Buffer a dyn BYTES box carries (its
   * payload, unboxed by the dynCheck walker). */
  dynBytesPayloadFn(): number {
    if (this.dynBytesPayloadField !== null) return this.dynBytesPayloadField;
    const check = this.dynCheckHelper(BYTES_U8, undefined);
    if (check === null) throw new Error("emitter bug: the bytes dynCheck walker refused");
    this.dynBytesPayloadField = check;
    return check;
  },

  netDynEnvT(closT: number, fnT: number): number {
    const hit = this.netDynEnvFields.get(closT);
    if (hit !== undefined) return hit;
    const env = this.mb.subStructType(
      `netDynEnv:${closT}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fnT }, mutable: false },
        this.dynFieldT(),
        this.dynFieldT(),
      ],
      closT,
    );
    this.netDynEnvFields.set(closT, env);
    return env;
  },

  dynFieldT(): FieldType {
    return { storage: this.dyn.dynRef(), mutable: false };
  },

  netDynAdapter(name: string, pair: { clos: number; fn: number }, args: ((c: Code) => void)[]): number {
    const hit = this.netDynAdapterFns.get(name);
    if (hit !== undefined) return hit;
    const fn = this.mb.declareFunc(pair.fn, `%w.net.dynAdapter.${name}`);
    this.netDynAdapterFns.set(name, fn);
    const env = this.netDynEnvT(pair.clos, pair.fn);
    const c = new Code();
    const nparams = name === "void" || name === "close" ? 1 : name === "httpReqRes" ? 3 : 2;
    const R = nparams;
    // this = the receiver, for the call's duration (dyn.this()).
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 2);
    c.call(this.dyn.thisPush());
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.i32Const(args.length);
    for (const a of args) a(c);
    c.arrayNewFixed(this.dynArgsBufType(), args.length);
    c.structNew(this.dynArrStructType());
    this.pushStrLitInto(c, "listener");
    c.call(this.dyn.callFn());
    c.localSet(R);
    c.call(this.dyn.thisPop());
    this.mb.setBody(fn, [this.dyn.dynRef()], c.bytes());
    return fn;
  },

  /** Push a closure of `pair`'s type wrapping the dyn function in `fnLocal`
   * called with `recvLocal` as this. */
  emitNetDynListener(c: Code, kind: "void" | "close" | "data" | "err" | "cb" | "sock", fnLocal: number, recvLocal: number): void {
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const pair =
      kind === "void" || kind === "close" ? this.closPairFor([], [])
      : kind === "data" ? this.closPairFor([this.bytesB.bytesRef()], [])
      : kind === "sock" ? this.closPairFor([this.net.sockRef()], [])
      : this.closPairFor([errRef], []);
    const args: ((c: Code) => void)[] =
      kind === "void" ? []
      : kind === "close" ? [(x) => this.dyn.boxBool(x, (y) => y.globalGet(this.net.emitArgGlobal()))]
      : kind === "data" ? [(x) => {
          x.localGet(1);
          x.call(this.netBoxBufferFn());
        }]
      : kind === "sock" ? [(x) => {
          x.localGet(1);
          x.call(this.dynFromHelper({ kind: "netSocket" }, undefined)!);
        }]
      : kind === "err" ? [(x) => {
          x.localGet(1);
          x.call(this.dyn.fromError());
        }]
      : [(x) => {
          // A write / end callback: (null) on success, (err) else.
          x.localGet(1);
          x.refIsNull();
          x.ifResult(this.dyn.dynRef());
          x.globalGet(this.dyn.nullGlobal());
          x.else_();
          x.localGet(1);
          x.call(this.dyn.fromError());
          x.end();
        }];
    const fn = this.netDynAdapter(kind, pair, args);
    const env = this.netDynEnvT(pair.clos, pair.fn);
    this.mb.declareFuncRef(fn);
    c.refFunc(fn);
    c.localGet(fnLocal);
    c.localGet(recvLocal);
    c.structNew(env);
  },

  /** `(bytes) -> dyn` — a socket's chunk crossing into dyn: a Buffer (the
   * isBuffer flag set; S037's generic crossing cannot know it, this one
   * does). Aliases, never copies (S014). */
  netBoxBufferFn(): number {
    if (this.netBoxBufferField !== null) return this.netBoxBufferField;
    const idx = this.mb.declareFunc(this.mb.funcType([this.bytesB.bytesRef()], [this.dyn.dynRef()]), "%w.net.boxBuffer");
    this.netBoxBufferField = idx;
    const c = new Code();
    this.dyn.boxBytes(c, (x) => {
      this.dyn.pushNewBytesPayload(
        x,
        (y) => y.localGet(0),
        (y) => y.i32Const(1),
      );
    });
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `(d, key) -> dyn` — a handle's property read. */
  netHandleKeyGetFn(): number {
    if (this.netHandleKeyGetField !== null) return this.netHandleKeyGetField;
    const dynRefT = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT, this.strRef], [dynRefT]), "%w.net.handleKeyGet");
    this.netHandleKeyGetField = idx;
    const c = new Code();
    const D = 0;
    const KEY = 1;
    const S = 2;
    const V = 3;
    const A = 4;
    const dynT = this.dyn.dynT();
    const is = (key: string): void => {
      c.localGet(KEY);
      this.pushStrLitInto(c, key);
      c.call(this.strEqHelper());
    };
    const boolProp = (key: string, push: () => void): void => {
      is(key);
      c.ifVoid();
      this.dyn.boxBool(c, () => push());
      c.return_();
      c.end();
    };
    c.localGet(D);
    c.structGet(dynT, DYN_NUM);
    c.f64Const(1);
    c.f64Eq();
    c.ifVoid();
    c.localGet(D);
    c.structGet(dynT, DYN_REF);
    c.refCast(this.net.sockType());
    c.localSet(S);
    boolProp("destroyed", () => {
      c.localGet(S);
      c.call(this.net.destroyedHelper());
    });
    boolProp("writable", () => {
      c.localGet(S);
      c.call(this.net.writableGetterHelper());
    });
    boolProp("readable", () => {
      c.localGet(S);
      c.call(this.net.readableHelper());
    });
    is("bytesWritten");
    c.ifVoid();
    this.dyn.boxSureNum(c, () => {
      c.localGet(S);
      c.call(this.net.bytesWrittenHelper());
    });
    c.return_();
    c.end();
    is("remoteAddress");
    c.ifVoid();
    c.localGet(S);
    c.call(this.net.remoteAddressHelper());
    c.localTee(A);
    c.refIsNull();
    c.ifResult(dynRefT);
    c.globalGet(this.dyn.undefinedGlobal());
    c.else_();
    this.dyn.boxStr(c, () => c.localGet(A));
    c.end();
    c.return_();
    c.end();
    c.end();
    // Anything else: the loud fence, naming the property.
    this.emitFenceFatal(c, (c2) => {
      this.pushStrLitInto(c2, "reading the property '");
      c2.localGet(KEY);
      c2.call(this.concatHelper());
      this.pushStrLitInto(c2, "' of a net handle is not supported yet");
      c2.call(this.concatHelper());
    }, null);
    c.refNull(dynT);
    this.mb.setBody(idx, [this.net.sockRef(), this.net.srvRef(), this.strRef], c.bytes());
    void V;
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    netDynChunkFn: (typeof netDynValuesPart)["netDynChunkFn"];
    dynBytesPayloadFn: (typeof netDynValuesPart)["dynBytesPayloadFn"];
    netDynEnvT: (typeof netDynValuesPart)["netDynEnvT"];
    dynFieldT: (typeof netDynValuesPart)["dynFieldT"];
    netDynAdapter: (typeof netDynValuesPart)["netDynAdapter"];
    emitNetDynListener: (typeof netDynValuesPart)["emitNetDynListener"];
    netBoxBufferFn: (typeof netDynValuesPart)["netBoxBufferFn"];
    netHandleKeyGetFn: (typeof netDynValuesPart)["netHandleKeyGetFn"];
  }
}
