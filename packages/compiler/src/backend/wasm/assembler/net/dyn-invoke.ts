/* Assembler part: INC-29 U1, the method calls on a boxed node:net
 * Socket or Server (the checked-dynamic HANDLE surface).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { NET_LISTS, type NetList } from "../../netb/lists.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const netDynInvokePart = {
  /** The dispatch function for `d.<method>(...args)` on a handle, or null
   * when the surface does not model `method` at all. */
  netHandleInvokeFn(method: string): number | null {
    if (this.netHandleInvokeFns.has(method)) return this.netHandleInvokeFns.get(method)!;
    const sockMethods = ["on", "once", "addListener", "write", "end", "setNoDelay", "destroy", "destroySoon", "pause", "resume"];
    const srvMethods = ["on", "once", "addListener", "close"];
    if (!sockMethods.includes(method) && !srvMethods.includes(method)) {
      this.netHandleInvokeFns.set(method, null);
      return null;
    }
    const dynRefT = this.dyn.dynRef();
    const arrRefT = this.dyn.arrRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT, arrRefT, this.strRef], [dynRefT]), `%w.net.handleInvoke:${method}`);
    this.netHandleInvokeFns.set(method, idx);
    const c = new Code();
    const D = 0;
    const ARGS = 1;
    const S = 3;
    const V = 4;
    const ARGC = 5;
    const A0 = 6;
    const A1 = 7;
    const A2 = 8;
    const CB = 9;
    const NAME = 10;
    const B = 11;
    const VCB = 12;
    const dynT = this.dyn.dynT();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const ecPair = this.closPairFor([errRef], []);
    const vPair = this.closPairFor([], []);
    const kindOf = (local: number): void => {
      c.localGet(local);
      c.structGet(dynT, DYN_KIND);
    };
    const isKind = (local: number, k: number): void => {
      kindOf(local);
      c.i32Const(k);
      c.i32Eq();
    };
    const fence = (what: string): void => {
      this.emitFenceFatal(c, (c2) => this.pushStrLitInto(c2, `${what} on a net handle is not supported yet`), null);
      c.refNull(dynT);
      c.return_();
    };
    // The arguments, undefined past the end.
    this.dyn.arrLen(c, (x) => x.localGet(ARGS));
    c.localSet(ARGC);
    [A0, A1, A2].forEach((local, i) => {
      c.i32Const(i);
      c.localGet(ARGC);
      c.i32LtU();
      c.ifResult(dynRefT);
      this.dyn.arrOwn(c, (x) => x.localGet(ARGS), (x) => x.i32Const(i), "arg");
      c.else_();
      c.globalGet(this.dyn.undefinedGlobal());
      c.end();
      c.localSet(local);
    });
    const isSock = (): void => {
      c.localGet(D);
      c.structGet(dynT, DYN_NUM);
      c.f64Const(1);
      c.f64Eq();
    };
    const castSock = (): void => {
      c.localGet(D);
      c.structGet(dynT, DYN_REF);
      c.refCast(this.net.sockType());
      c.localSet(S);
    };
    const castSrv = (): void => {
      c.localGet(D);
      c.structGet(dynT, DYN_REF);
      c.refCast(this.net.srvType());
      c.localSet(V);
    };
    const strArg = (local: number, value: string): void => {
      c.localGet(local);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.strType);
      this.pushStrLitInto(c, value);
      c.call(this.strEqHelper());
    };
    if (method === "on" || method === "once" || method === "addListener") {
      const once = method === "once" ? 1 : 0;
      // checkListener(listener) first.
      isKind(A1, DK.FUNC);
      c.i32Eqz();
      c.ifVoid();
      this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => {
        this.pushStrLitInto(c2, `The "listener" argument must be of type function. Received `);
        c2.localGet(A1);
        c2.call(this.dyn.specificType());
        c2.call(this.concatHelper());
      }, "ERR_INVALID_ARG_TYPE");
      c.refNull(dynT);
      c.return_();
      c.end();
      isKind(A0, DK.STR);
      c.i32Eqz();
      c.ifVoid();
      fence(`'${method}' with a non-string event`);
      c.end();
      const add = (owner: "sock" | "srv", list: NetList, kind: "void" | "close" | "data" | "err" | "sock", after?: () => void): void => {
        c.localGet(owner === "sock" ? S : V);
        this.emitNetDynListener(c, kind, A1, D);
        c.i32Const(once);
        c.i32Const(0);
        c.call(this.net.addHelper(list));
        if (after !== undefined) after();
        c.localGet(D);
        c.return_();
      };
      const L = NET_LISTS;
      isSock();
      c.ifVoid();
      castSock();
      for (const [ev, list, kind] of [
        ["data", L.L_DATA, "data"],
        ["end", L.L_END, "void"],
        ["close", L.L_CLOSE, "close"],
        ["error", L.L_ERROR, "err"],
        ["connect", L.L_CONNECT, "void"],
        ["finish", L.L_FINISH, "void"],
      ] as const) {
        strArg(A0, ev);
        c.ifVoid();
        add("sock", list, kind, ev === "data" ? () => {
          c.localGet(S);
          c.call(this.net.dataAddedHelper());
        } : undefined);
        c.end();
      }
      c.else_();
      castSrv();
      for (const [ev, list, kind] of [
        ["connection", L.LV_CONN, "sock"],
        ["listening", L.LV_LISTENING, "void"],
        ["close", L.LV_CLOSE, "void"],
        ["error", L.LV_ERROR, "err"],
      ] as const) {
        strArg(A0, ev);
        c.ifVoid();
        add("srv", list, kind);
        c.end();
      }
      c.end();
      // Another event name: not modelled.
      this.emitFenceFatal(c, (c2) => {
        this.pushStrLitInto(c2, `'${method}' for the event '`);
        c2.localGet(A0);
        c2.structGet(dynT, DYN_REF);
        emitFlatCast(c2, this.strType);
        c2.call(this.concatHelper());
        this.pushStrLitInto(c2, "' on a net handle is not supported yet");
        c2.call(this.concatHelper());
      }, null);
      c.refNull(dynT);
    } else if (method === "close") {
      // Server.prototype.close([cb]) — a socket has no close member.
      isSock();
      c.ifVoid();
      this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => {
        c2.localGet(2);
        this.pushStrLitInto(c2, " is not a function");
        c2.call(this.concatHelper());
      }, null);
      c.refNull(dynT);
      c.return_();
      c.end();
      castSrv();
      c.refNull(vPair.clos);
      c.localSet(VCB);
      isKind(A0, DK.FUNC);
      c.ifVoid();
      // close(cb) on a server that is not listening: Node hands cb an
      // ERR_SERVER_NOT_RUNNING; not built.
      c.localGet(V);
      c.call(this.net.srvListeningHelper());
      c.i32Eqz();
      c.ifVoid();
      fence("close(cb) while not listening");
      c.end();
      this.emitNetDynListener(c, "void", A0, D);
      c.localSet(VCB);
      c.end();
      c.localGet(V);
      c.localGet(VCB);
      c.call(this.net.srvCloseHelper());
      c.localGet(D);
    } else {
      // The Socket members.
      isSock();
      c.i32Eqz();
      c.ifVoid();
      this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => {
        c2.localGet(2);
        this.pushStrLitInto(c2, " is not a function");
        c2.call(this.concatHelper());
      }, null);
      c.refNull(dynT);
      c.return_();
      c.end();
      castSock();
      if (method === "write" || method === "end") {
        const chunk = A0;
        // (chunk, cb) / (chunk, encoding, cb); end also takes (cb).
        c.refNull(ecPair.clos);
        c.localSet(CB);
        if (method === "end") {
          isKind(A0, DK.FUNC);
          c.ifVoid();
          this.emitNetDynListener(c, "cb", A0, D);
          c.localSet(CB);
          c.globalGet(this.dyn.undefinedGlobal());
          c.localSet(A0);
          c.end();
        }
        isKind(A1, DK.FUNC);
        c.ifVoid();
        this.emitNetDynListener(c, "cb", A1, D);
        c.localSet(CB);
        c.else_();
        // An encoding (Writable.write's own ladder): falsy is the default
        // utf8; utf8 is built; a name Buffer does not know — a string, or
        // a truthy number or boolean — is Node's ERR_UNKNOWN_ENCODING
        // TypeError, catchable (GH #86 review); a known name this tier
        // does not build, and any other kind, stays the fence.
        const unknownEnc = (pushName: (x: Code) => void): void => {
          this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => {
            this.pushStrLitInto(c2, "Unknown encoding: ");
            pushName(c2);
            c2.call(this.concatHelper());
          }, "ERR_UNKNOWN_ENCODING");
          c.refNull(dynT);
          c.return_();
        };
        isKind(A1, DK.UNDEF);
        isKind(A1, DK.NULL);
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        isKind(A1, DK.STR);
        c.ifVoid();
        c.localGet(A1);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.strType);
        c.arrayLen();
        c.i32Eqz();
        strArg(A1, "utf8");
        c.i32Or();
        strArg(A1, "utf-8");
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(A1);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.strType);
        c.call(this.bytesB.isEncodingHelper());
        strArg(A1, "buffer");
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        unknownEnc((x) => {
          x.localGet(A1);
          x.structGet(dynT, DYN_REF);
          emitFlatCast(x, this.strType);
        });
        c.end();
        fence(`'${method}' with an encoding other than utf8`);
        c.end();
        c.else_();
        isKind(A1, DK.NUM);
        isKind(A1, DK.BOOL);
        c.i32Or();
        c.ifVoid();
        c.localGet(A1);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.localGet(A1);
        c.structGet(dynT, DYN_NUM);
        c.localGet(A1);
        c.structGet(dynT, DYN_NUM);
        c.f64Eq();
        c.i32And();
        c.ifVoid();
        unknownEnc((x) => {
          x.localGet(A1);
          x.call(this.dyn.toStr());
        });
        c.end();
        c.else_();
        fence(`'${method}' with an encoding other than utf8`);
        c.end();
        c.end();
        c.end();
        isKind(A2, DK.FUNC);
        c.ifVoid();
        this.emitNetDynListener(c, "cb", A2, D);
        c.localSet(CB);
        c.end();
        c.end();
        c.localGet(S);
        c.localGet(chunk);
        c.localGet(CB);
        c.call(this.netDynChunkFn(method === "write"));
        if (method === "write") {
          c.localSet(NAME);
          c.globalGet(this.exc().kindG);
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
          this.dyn.boxBool(c, (x) => x.localGet(NAME));
        } else {
          c.globalGet(this.exc().kindG);
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
          c.localGet(D);
        }
      } else if (method === "setNoDelay") {
        c.localGet(S);
        isKind(A0, DK.UNDEF);
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(A0);
        c.call(this.dyn.truthy());
        c.end();
        c.call(this.net.setNoDelayHelper());
        c.localGet(D);
      } else if (method === "destroy") {
        isKind(A0, DK.UNDEF);
        isKind(A0, DK.NULL);
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        fence("destroy(err)");
        c.end();
        c.localGet(S);
        c.refNull(this.exc().errT);
        c.call(this.net.destroyHelper());
        c.localGet(D);
      } else if (method === "destroySoon") {
        c.localGet(S);
        c.call(this.net.destroySoonHelper());
        c.globalGet(this.dyn.undefinedGlobal());
      } else {
        c.localGet(S);
        c.call(method === "pause" ? this.net.pauseHelper() : this.net.resumeHelper());
        c.localGet(D);
      }
    }
    this.mb.setBody(
      idx,
      [this.net.sockRef(), this.net.srvRef(), I32, dynRefT, dynRefT, dynRefT, { kind: "ref", nullable: true, typeIndex: ecPair.clos }, I32, this.bytesB.bytesRef(), { kind: "ref", nullable: true, typeIndex: vPair.clos }],
      c.bytes(),
    );
    void B;
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    netHandleInvokeFn: (typeof netDynInvokePart)["netHandleInvokeFn"];
  }
}
