/* DynBuilder part: the user-visible string forms: primitive members, the
 * join stack's cycle check, util.format's %s, and String(x) over a
 * value's own toString.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { VEC_LEN, emitArrGetLive } from "../dyn-array.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, DYN_REF, OBJ_PROTO } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynToStringUserPart = {
  /** Local `m` = the member `name` OrdinaryToPrimitive consults on the
   * object or function in local `d`, or null when there is none to find
   * (the inherited Object.prototype / Function.prototype member then
   * answers): an object's own member, else its A2 prototype chain's, with
   * an accessor read through its getter (`this` = the object; a getter
   * throw returns `onPending`'s value from the enclosing function); a
   * function's own property. The emitter's emitPrimMemberGet, here so
   * toStrUser can share it. */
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

  /** The arrays whose ToString / join is running, innermost last — V8's
   * join stack (CycleProtectedArrayJoin): an array met again while its own
   * join runs renders "" instead of recursing (GH #134 review). */
  joinStack(): number {
    this.joinStackG ??= this.mb.addGlobal(this.arrRef(), true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(this.deps.arrVec().struct);
    });
    return this.joinStackG;
  },

  /** %w.dyn.joinEnter(arr) → i32: 0 when the array is already being
   * joined (the caller answers ""), else 1 with it pushed — the caller
   * then calls joinLeave on every way out. */
  joinEnter(): number {
    return this.cached("joinEnter", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const S = 1;
      const I = 2;
      const N = 3;
      const g = this.joinStack();
      c.globalGet(g);
      c.refIsNull();
      c.ifVoid();
      this.pushNewArr(c);
      c.globalSet(g);
      c.end();
      c.globalGet(g);
      c.localSet(S);
      this.arrLen(c, (x) => x.localGet(S));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrOwn(c, (x) => x.localGet(S), (x) => x.localGet(I), "internal");
      c.structGet(this.dynT(), DYN_REF);
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refEq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(S);
      c.localGet(0);
      c.call(this.arrPush());
      c.i32Const(1);
      this.mb.setBody(idx, [this.arrRef(), I32, I32], c.bytes());
    });
  },

  /** %w.dyn.joinLeave() — pops joinEnter's push. */
  joinLeave(): number {
    return this.cached("joinLeave", [], [], (idx) => {
      const c = new Code();
      const v = this.deps.arrVec();
      const g = this.joinStack();
      c.globalGet(g);
      c.globalGet(g);
      c.structGet(v.struct, VEC_LEN);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(v.struct, VEC_LEN);
      this.mb.setBody(idx, [], c.bytes());
    });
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

  /** %w.dyn.toPrimStr(d) → ToPrimitive(d, hint "string"), or null with
   * the exception pending: an object or a function runs
   * OrdinaryToPrimitive over its members, own or inherited through an A2
   * prototype link — a callable `toString` is called with the value as
   * `this`, then `valueOf`; the first primitive answer (a symbol or a
   * BigInt included) is the result, a throw propagates, and neither
   * answering a primitive is Node's "Cannot convert object to primitive
   * value" TypeError. With no `toString` member to find, the inherited
   * Object.prototype / Function.prototype member answers its text (toStr),
   * boxed — except on a null-prototype object, which inherits nothing and
   * goes on to valueOf. Every other kind comes back as is (an array's
   * conversion is the caller's: toStrUser joins it). ToString (toStrUser)
   * and ToPropertyKey (toPropertyKey) both convert through this, so a
   * symbol answer is a TypeError to one and a symbol key to the other. */
  toPrimStr(): number {
    return this.cached("toPrimStr", [this.dynRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const vec = this.deps.arrVec();
      const c = new Code();
      const K = 1;
      const M = 2;
      const R = 3;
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
      /** Calls the FUNC member in M with the value as `this` and no
       * arguments: a throw returns null; a primitive answer is returned.
       * An object answer falls through. */
      const callM = (name: string): void => {
        c.localGet(0);
        c.call(this.thisPush());
        c.localGet(M);
        c.i32Const(0);
        c.i32Const(0);
        c.arrayNewDefault(vec.bufType);
        c.structNew(vec.struct);
        this.deps.lit(c, name);
        c.call(this.callFn());
        c.localSet(R);
        c.call(this.thisPop());
        c.localGet(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        // NULL BOOL NUM STR, UNDEF, BIGINT SYMBOL: the primitive kinds.
        c.localGet(R);
        c.structGet(dynT, DYN_KIND);
        c.localTee(K);
        c.i32Const(DK.STR);
        c.i32LeU();
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.i32Or();
        c.localGet(K);
        c.i32Const(DK.BIGINT);
        c.i32Eq();
        c.i32Or();
        c.localGet(K);
        c.i32Const(DK.SYMBOL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.localGet(R);
        c.return_();
        c.end();
      };
      const mIsFunc = (): void => {
        c.localGet(M);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
      };
      /** The inherited toString's answer, which runs no user code. */
      const inherited = (): void => {
        this.boxStr(c, (x) => {
          x.localGet(0);
          x.call(this.toStr());
        });
        c.return_();
      };
      const onPending = (x: Code): void => x.refNull(dynT);
      this.primMemberInto(c, 0, M, "toString", onPending);
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      // No toString to find: the inherited one — except on a
      // null-prototype object, which goes on to valueOf.
      if (this.deps.nullProtoToStr !== undefined) {
        c.localGet(K);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifResult(I32);
        this.objPayload(c, (x) => x.localGet(0));
        c.structGet(this.objT(), OBJ_PROTO);
        this.protoIsNull(c);
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Eqz();
        c.ifVoid();
        inherited();
        c.end();
      } else {
        inherited();
      }
      c.else_();
      mIsFunc();
      c.ifVoid();
      callM("toString");
      c.end();
      c.end();
      this.primMemberInto(c, 0, M, "valueOf", onPending);
      c.localGet(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      mIsFunc();
      c.ifVoid();
      callM("valueOf");
      c.end();
      c.end();
      // The inherited valueOf answers the object itself.
      this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert object to primitive value"));
      c.refNull(dynT);
      this.mb.setBody(idx, [I32, this.dynRef(), this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.toStrUser(d) → ToString(d), or null with the exception
   * pending (GH #134). `String(u)`, `${u}`, a dynamic array's join and
   * the concatenation operators convert through this: an object or a
   * function converts its ToPrimitive with the STRING hint (toPrimStr) —
   * a symbol answer is Node's "Cannot convert a Symbol value to a string"
   * TypeError. An array is Array.prototype.toString — join(",") — over
   * this same conversion of each element (a null or undefined element
   * renders empty). Every other kind runs no user code and is toStr. */
  toStrUser(): number {
    return this.cached("toStrUser", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const concat = this.deps.concat();
      const c = new Code();
      const K = 1;
      const R = 3;
      const OUT = 4;
      const A = 5;
      const N = 6;
      const I = 7;
      const E = 8;
      const S = 9;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.typedArm(c, 0, K, () => {
        c.localGet(0);
        c.call(this.toStr());
      });
      this.arm(c, K, [DK.OBJ, DK.FUNC], () => {
        c.localGet(0);
        c.call(this.toPrimStr());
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
          this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert a Symbol value to a string"));
          c.refNull(this.deps.strType());
          c.return_();
          c.end();
        }
        c.localGet(R);
        c.call(this.toStr());
      });
      this.arm(c, K, [DK.ARR], () => {
        this.deps.lit(c, "");
        c.localSet(OUT);
        // V8's join-stack cycle guard: an array already being converted
        // renders "".
        c.localGet(0);
        c.call(this.joinEnter());
        c.i32Eqz();
        c.ifVoid();
        c.localGet(OUT);
        c.return_();
        c.end();
        this.arrPayload(c, (x) => x.localGet(0));
        c.localSet(A);
        this.arrLen(c, (x) => x.localGet(A));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        c.localGet(OUT);
        this.deps.lit(c, ",");
        c.call(concat);
        c.localSet(OUT);
        c.end();
        emitArrGetLive(this, c, (x) => x.localGet(A), (x) => x.localGet(I)); // §3.2: a conversion may shrink it
        c.localTee(E);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(E);
        c.call(idx);
        c.localTee(S);
        c.refIsNull();
        c.ifVoid();
        c.call(this.joinLeave());
        c.refNull(this.deps.strType());
        c.return_();
        c.end();
        c.localGet(OUT);
        c.localGet(S);
        c.call(concat);
        c.localSet(OUT);
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.call(this.joinLeave());
        c.localGet(OUT);
      });
      c.localGet(0);
      c.call(this.toStr());
      this.mb.setBody(
        idx,
        [I32, this.dynRef(), this.dynRef(), this.deps.strRef(), this.arrRef(), I32, I32, this.dynRef(), this.deps.strRef()],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    primMemberInto: (typeof dynToStringUserPart)["primMemberInto"];
    joinStack: (typeof dynToStringUserPart)["joinStack"];
    joinEnter: (typeof dynToStringUserPart)["joinEnter"];
    joinLeave: (typeof dynToStringUserPart)["joinLeave"];
    fmtSUser: (typeof dynToStringUserPart)["fmtSUser"];
    toStrMember: (typeof dynToStringUserPart)["toStrMember"];
    toPrimStr: (typeof dynToStringUserPart)["toPrimStr"];
    toStrUser: (typeof dynToStringUserPart)["toStrUser"];
  }
}
