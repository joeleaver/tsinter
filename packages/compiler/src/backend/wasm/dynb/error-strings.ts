/* DynBuilder part: an error's string form and its name and message
 * parts, and the error view's write-through and live members.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { ERRV_PROBE } from "../../../ir/nodes.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_REF, EQ_HEAP } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynErrorStringsPart = {
  /** %w.dyn.errStr(obj) → the ERROR encoding's text: Error.prototype
   * .toString (ES2025 20.5.3.4) over the `name`/`message` members the
   * `%error` marker sits beside — Node's `String(err)`, which carries no
   * stack either. `name` is "Error" when it holds undefined and its
   * ToString otherwise, `message` the empty string when it holds
   * undefined (GH #137: `e.name = 5` prints "5: m", `e.name = ""` the
   * message alone); the ": " joins only two non-empty sides. A member the
   * box does not own (a marker-carrying object, S025; a delete on a
   * dynamic object is refused by name) contributes "". */
  errStr(): number {
    return this.cached("errStr", [this.objRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const NS = 1;
      const MS = 2;
      const CM = 3;
      const CS = 4;
      const A = 5;
      c.localGet(0);
      c.call(this.errNamePart());
      c.localSet(NS);
      c.localGet(0);
      c.call(this.errMsgPart());
      c.localSet(MS);
      // A Node internal error renders through NodeError's own toString:
      // `Name [CODE]: message` — keyed, as errToStrHelper keys it, on the
      // error's STAMPED code slot ("ERR_…"), never on a `code` member a
      // program wrote (Error.prototype.toString ignores those).
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(CM);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CM);
      c.structGet(this.deps.errT(), this.deps.errCode());
      c.localTee(CS);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CS);
      c.arrayLen();
      c.i32Const(4);
      c.i32GeU();
      c.ifVoid();
      [0x45, 0x52, 0x52, 0x5f].forEach((u, i) => {
        c.localGet(CS);
        c.i32Const(i);
        c.arrayGetU(this.deps.strType());
        c.i32Const(u);
        c.i32Eq();
        if (i > 0) c.i32And();
      });
      c.localSet(A);
      c.end();
      c.end();
      c.end();
      c.localGet(NS);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(MS);
      c.return_();
      c.end();
      c.localGet(MS);
      c.arrayLen();
      c.i32Eqz();
      c.localGet(A);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(NS);
      c.return_();
      c.end();
      c.localGet(A);
      c.ifVoid();
      c.localGet(NS);
      this.deps.lit(c, " [");
      c.call(this.deps.concat());
      c.localGet(CS);
      c.call(this.deps.concat());
      this.deps.lit(c, "]");
      c.call(this.deps.concat());
      c.localSet(NS);
      c.end();
      c.localGet(NS);
      this.deps.lit(c, ": ");
      c.call(this.deps.concat());
      c.localGet(MS);
      c.call(this.deps.concat());
      this.mb.setBody(idx, [this.deps.strRef(), this.deps.strRef(), { kind: "ref", nullable: true, typeIndex: this.deps.errT() }, this.deps.strRef(), I32], c.bytes());
    });
  },

  /** One member of the error encoding as Error.prototype.toString reads
   * it: undefined → `undef`, a string as is, anything else its ToString
   * (toStr: total, fencing a user toString); absent → `absent()`. */
  errPart(key: string, undef: string, absent: (c: Code) => void): (idx: number) => void {
    return (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const M = 1;
      c.localGet(0);
      this.deps.lit(c, key);
      c.call(this.errLiveMember());
      c.localTee(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.return_();
      c.end();
      c.localGet(0);
      this.deps.lit(c, key);
      c.call(this.objGet());
      c.localTee(M);
      c.refIsNull();
      c.ifVoid();
      absent(c);
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(M);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifVoid();
      this.deps.lit(c, undef);
      c.return_();
      c.end();
      c.localGet(M);
      c.call(this.toStr());
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    };
  },

  /** %w.dyn.errNamePart(obj) → the `name` side of errStr (see there). */
  errNamePart(): number {
    return this.cached("errNamePart", [this.objRef()], [this.deps.strRef()], this.errPart("name", "Error", (c) => this.deps.lit(c, "")));
  },

  /** %w.dyn.errMsgPart(obj) → the `message` side of errStr (see there). */
  errMsgPart(): number {
    return this.cached("errMsgPart", [this.objRef()], [this.deps.strRef()], this.errPart("message", "", (c) => this.deps.lit(c, "")));
  },

  /** %w.dyn.objPutW(obj, key, v): objPut, then — when `obj` is an
   * error's encoding (errLinkOf, constant time) — errWriteThrough. Every
   * writer of an object's members from user code goes through here: a
   * keyed or dot write, Object.assign's copies. */
  objPutW(): number {
    return this.cached("objPutW", [this.objRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      const L = 3;
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(L);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(L);
      c.localGet(1);
      c.localGet(2);
      c.call(this.errWriteThrough());
      // GH #191: the instance's own member took it (its field, whose
      // entry the store mirrored, or its setter).
      c.ifVoid();
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.objPut());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  },

  /** GH #137: set once any error's encoding is given a member beyond
   * `name` / `message` (an own `toString`, say). Until then String(e) of
   * a typed error answers from its slots without looking for its
   * encoding (errExtraWritten), which is what keeps that conversion
   * constant time. */
  errExtraGlobal(): number {
    this.errExtraG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.errExtraG;
  },

  /** %w.dyn.errWriteThrough(e, key, v): after `enc[key] = v` on the
   * encoding of error `e` (GH #137). The error and its encoding are one
   * JS value, so `name` / `message` holding a string write the error's
   * slot as well — every typed reader (`(e as Error).name`, its
   * `toString()`, the uncaught report) sees it, and every dynamic reader
   * of those two members reads the slot (keyGet, errNamePart, errMsgPart).
   * A non-string `name` or `message` cannot live in the slot and is a
   * named fence. Any other key marks errExtraGlobal. */
  errWriteThrough(): number {
    return this.cached("errWriteThrough", [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }, this.deps.strRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const errT = this.deps.errT();
      const c = new Code();
      for (const [key, slot] of [["name", this.deps.errName()], ["message", this.deps.errMessage()]] as const) {
        c.localGet(1);
        this.deps.lit(c, key);
        c.call(this.deps.strEq());
        c.ifVoid();
        c.localGet(2);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Ne();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `assigning a non-string '${key}' to an error held in a dynamic value is not supported yet`));
        c.i32Const(0);
        c.return_();
        c.end();
        if (key === "message") {
          // GH #193: whether the write makes an own enumerable message.
          c.localGet(0);
          c.call(this.errMessageWriting());
        }
        c.localGet(0);
        c.localGet(2);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.structSet(errT, slot);
        if (key === "name") {
          c.localGet(0);
          c.call(this.errNameOwned());
        }
        c.i32Const(0);
        c.return_();
        c.end();
      }
      const view = this.deps.errView;
      if (view !== undefined) {
        // GH #191: a user Error subclass's own field or accessor.
        view(c, "set", (x) => {
          x.localGet(0);
          x.localGet(1);
          x.localGet(2);
        });
        c.f64Const(0);
        c.f64Ne();
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      }
      c.i32Const(1);
      c.globalSet(this.errExtraGlobal());
      c.i32Const(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.errLiveMember(obj, key) → when `obj` is an error's encoding
   * and `key` is `name` or `message`, that slot of the error as a STR box
   * ("" for an empty slot); NULL otherwise (GH #137). */
  errLiveMember(): number {
    return this.cached("errLiveMember", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const errT = this.deps.errT();
      const c = new Code();
      const L = 2;
      const S = 3;
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(L);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      for (const [key, slot] of [["name", this.deps.errName()], ["message", this.deps.errMessage()]] as const) {
        c.localGet(1);
        this.deps.lit(c, key);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.boxStr(c, (x) => {
          x.localGet(L);
          x.structGet(errT, slot);
          x.localTee(S);
          x.refIsNull();
          x.ifResult(this.deps.strRef());
          this.deps.lit(x, "");
          x.else_();
          x.localGet(S);
          x.end();
        });
        c.return_();
        c.end();
      }
      const view = this.deps.errView;
      if (view !== undefined) {
        // GH #191: a user Error subclass's own field, method or accessor,
        // read live off the instance (an expando: the entries, below).
        const KD = 4;
        view(c, "kind", (x) => {
          x.localGet(L);
          x.localGet(1);
        });
        c.localTee(KD);
        c.f64Const(0);
        c.f64Gt();
        c.localGet(KD);
        c.f64Const(5);
        c.f64Lt();
        c.i32And();
        c.ifVoid();
        view(c, "get", (x) => {
          x.localGet(L);
          x.localGet(1);
        });
        c.return_();
        c.end();
        // a method read as a value: Node hands out the prototype's own,
        // unbound function (identity, `this` from the call site); a call
        // through the read runs (errLiveMemberCall)
        c.localGet(KD);
        c.f64Const(5);
        c.f64Eq();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "reading a method of an Error subclass instance held in a dynamic value as a value (not calling it) is not supported yet (SEMANTICS.md S138)"));
        c.refNull(this.dynT());
        c.return_();
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: errT }, this.deps.strRef(), F64], c.bytes());
    });
  },

  /** %w.dyn.errLiveMemberCall(obj, key) → errLiveMember for a read that is
   * called at once (`e.m(...)`, JSON's toJSON): a mirrored error's method
   * answers, bound to the instance, the call's own receiver (GH #191). */
  errLiveMemberCall(): number {
    return this.cached("errLiveMemberCall", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const L = 2;
      if (this.deps.errView !== undefined) {
        c.localGet(0);
        this.deps.lit(c, ERRV_PROBE);
        c.call(this.errViewKind());
        c.f64Const(9);
        c.f64Eq();
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.call(this.errViewKind());
        c.f64Const(5);
        c.f64Eq();
        c.ifVoid();
        c.localGet(0);
        c.call(this.errLinkOf());
        c.localSet(L);
        this.deps.errView(c, "get", (x) => {
          x.localGet(L);
          x.localGet(1);
        });
        c.return_();
        c.end();
        c.end();
      }
      c.localGet(0);
      c.localGet(1);
      c.call(this.errLiveMember());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  },

  /** %w.dyn.errFieldSync(err, key): after a typed write of the field `key`
   * of an error whose encoding mirrors it (GH #191): the encoding's entry
   * takes the new value (and, for a property first assigned now, its
   * place). Nothing before the error first crosses. */
  errFieldSync(): number {
    return this.cached("errFieldSync", [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }, this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const B = 2;
      const V = 3;
      const T = 4;
      c.localGet(0);
      c.structGet(this.deps.errT(), this.deps.errBox());
      this.errOwn.boxOrNull(c, T);
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.deps.errView!(c, "get", (x) => {
        x.localGet(0);
        x.localGet(1);
      });
      c.localSet(V);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(B));
      c.localGet(1);
      c.localGet(V);
      c.call(this.objPut());
      this.mb.setBody(idx, [this.dynRef(), this.dynRef(), { kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    });
  },

  /** %w.dyn.errNameOwned(err): after a write of `name` from outside the
   * class (typed or dynamic): err-own.ts nameWritten (GH #191, GH #193). */
  errNameOwned(): number {
    return this.errOwn.nameWritten();
  },

  /** %w.dyn.errMessageWriting(err): before a write of `message` (typed or
   * dynamic): err-own.ts messageWriting (GH #193). */
  errMessageWriting(): number {
    return this.errOwn.messageWriting();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    errStr: (typeof dynErrorStringsPart)["errStr"];
    errPart: (typeof dynErrorStringsPart)["errPart"];
    errNamePart: (typeof dynErrorStringsPart)["errNamePart"];
    errMsgPart: (typeof dynErrorStringsPart)["errMsgPart"];
    objPutW: (typeof dynErrorStringsPart)["objPutW"];
    errExtraGlobal: (typeof dynErrorStringsPart)["errExtraGlobal"];
    errWriteThrough: (typeof dynErrorStringsPart)["errWriteThrough"];
    errLiveMember: (typeof dynErrorStringsPart)["errLiveMember"];
    errLiveMemberCall: (typeof dynErrorStringsPart)["errLiveMemberCall"];
    errFieldSync: (typeof dynErrorStringsPart)["errFieldSync"];
    errNameOwned: (typeof dynErrorStringsPart)["errNameOwned"];
    errMessageWriting: (typeof dynErrorStringsPart)["errMessageWriting"];
  }
}
