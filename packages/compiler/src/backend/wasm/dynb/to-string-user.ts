/* DynBuilder part: the user-visible string forms: primitive members,
 * util.format's %s, and ToString over a value's own toString.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { SYMBOL_TO_STRING } from "./array-text.js";
import { DK, DYN_KIND } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynToStringUserPart = {
  /** Local `m` = the member `name` OrdinaryToPrimitive consults on the
   * object or function in local `d`, or null when there is none to find
   * (the inherited Object.prototype / Function.prototype member then
   * answers): an object's own member, else its A2 prototype chain's, with
   * an accessor read through its getter (`this` = the object; a getter
   * throw returns `onPending`'s value from the enclosing function); a
   * function's own property. The one member lookup, shared by toStrMember and
   * ToPrimitive (to-primitive.ts). */
  primMemberInto(c: Code, d: number, m: number, name: string, onPending: (c: Code) => void): void {
    const dynT = this.dynT();
    c.localGet(d);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    c.localGet(d);
    this.deps.lit(c, name);
    c.call(this.fnOwnGet());
    c.localSet(m);
    c.else_();
    if (this.viewsLive) {
      // A record view (unit H, class-views.ts): its own member through the
      // accessor — a class view answers its methods and getters there —
      // and none to find when it answers undefined.
      this.isView(c, (x) => x.localGet(d));
      c.ifVoid();
      c.localGet(d);
      this.deps.lit(c, name);
      c.call(this.viewGetK());
      c.localTee(m);
      c.refIsNull();
      c.ifVoid();
      onPending(c);
      c.return_();
      c.end();
      c.localGet(m);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifVoid();
      c.refNull(dynT);
      c.localSet(m);
      c.end();
      c.else_();
    }
    this.objPayload(c, (x) => x.localGet(d));
    this.deps.lit(c, name);
    c.call(this.protoLinkLive || this.accessorsLive ? this.memberLookup() : this.objGet());
    c.localSet(m);
    c.localGet(m);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    this.resolveCellInto(c, d, m, onPending);
    c.end();
    if (this.viewsLive) c.end();
    c.end();
  },

  /** %w.dyn.fmtSUser(d) → i32 (GH #134): does util.format's `%s` String()
   * this value rather than inspect it — an object whose `toString`, own
   * or inherited through an A2 link, is a function (Node's
   * hasBuiltInToString answers false: the member is not a built-in
   * prototype's). An accessor member refuses by name (Node runs the
   * getter to decide). Every other value answers 0. */
  fmtSUser(): number {
    return this.cached("fmtSUser", [this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const M = 1;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.errProtoGuard(c, (x) => x.localGet(0), "util.format's %s over");
      this.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, "toString");
      c.call(this.protoLinkLive || this.accessorsLive ? this.memberLookup() : this.objGet());
      c.localTee(M);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      if (this.accessorsLive) {
        // Node's hasBuiltInToString reads the member — a getter runs,
        // and its answer decides. Not modelled: refuse by name.
        c.localGet(M);
        this.isAccessorCell(c);
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "util.format's %s over an object whose toString is a getter is not supported yet"));
        c.unreachable();
        c.end();
      }
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.toStrMember(recv, what, hasArg) → dyn (GH #134): the
   * member rung of the method call `recv.toString()` (the emitter's
   * dyn.toString). An object or function with a `toString` member to
   * find, own or inherited, calls it with `this` = recv and answers its
   * STRING result; a member that is not callable throws Node's "<what> is
   * not a function". Null with the exception pending on a throw. With no
   * member to find (or a receiver of another kind) the receiver itself
   * comes back, and the caller's kind dispatch answers — a STRING
   * receiver's own text is that answer. Two shapes refuse by name: an
   * explicit argument (the call site's encoding, which the member would
   * receive) and a member answering a non-string (the call's IR type is
   * string). */
  toStrMember(): number {
    return this.cached("toStrMember", [this.dynRef(), this.deps.strRef(), I32], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const vec = this.deps.arrVec();
      const c = new Code();
      const K = 3;
      const M = 4;
      const R = 5;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.localGet(K);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.primMemberInto(c, 0, M, "toString", (x) => x.refNull(dynT));
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      c.localGet(1);
      c.call(this.notFn());
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(2);
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "calling an object's own toString member with an argument is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.thisPush());
      c.localGet(M);
      c.i32Const(0);
      c.i32Const(0);
      c.arrayNewDefault(vec.bufType);
      c.structNew(vec.struct);
      this.deps.lit(c, "toString");
      c.call(this.callFn());
      c.localSet(R);
      c.call(this.thisPop());
      c.localGet(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(R);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Ne();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "an own toString member that answers a non-string value, called as a method, is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, this.dynRef(), this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.toStrUser(d) → ToString(d), or null with the exception
   * pending (GH #134). `${u}`, a dynamic array's join, parseInt's
   * argument and the concatenation operators convert through this (and
   * `String(u)`, through stringCall): a symbol — the value itself, or an
   * object's ToPrimitive answer — is Node's "Cannot convert a Symbol value
   * to a string" TypeError (GH #600). An object or a function converts its
   * ToPrimitive with the STRING hint (to-primitive.ts), whose answer —
   * the object itself when its inherited toString answers — renders
   * through toStr. An array is Array.prototype.toString — join(",") — over
   * this same conversion of each element (arrText: a loop over nested
   * arrays, a RangeError past MAX_JOIN_DEPTH of them). Every other kind runs
   * no user code and is toStr. */
  toStrUser(): number {
    return this.cached("toStrUser", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const R = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      const symThrows = (): void => {
        this.deps.throwTypeError(c, (x) => this.deps.lit(x, SYMBOL_TO_STRING));
        c.refNull(this.deps.strType());
      };
      this.symArm(c, K, symThrows);
      this.typedArm(c, 0, K, () => {
        c.localGet(0);
        c.call(this.toStr());
      });
      this.arm(c, K, [DK.OBJ, DK.FUNC], () => {
        c.localGet(0);
        c.call(this.toPrimitive("string"));
        c.localTee(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.deps.strType());
        c.return_();
        c.end();
        if (this.deps.sym !== undefined) {
          c.localGet(R);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.SYMBOL);
          c.i32Eq();
          c.ifVoid();
          symThrows();
          c.return_();
          c.end();
        }
        c.localGet(R);
        c.call(this.toStr());
      });
      this.arm(c, K, [DK.ARR], () => {
        c.localGet(0);
        c.call(this.arrText());
      });
      c.localGet(0);
      c.call(this.toStr());
      this.mb.setBody(idx, [I32, this.dynRef()], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    primMemberInto: (typeof dynToStringUserPart)["primMemberInto"];
    fmtSUser: (typeof dynToStringUserPart)["fmtSUser"];
    toStrMember: (typeof dynToStringUserPart)["toStrMember"];
    toStrUser: (typeof dynToStringUserPart)["toStrUser"];
  }
}
