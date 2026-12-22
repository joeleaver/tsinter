/* DynBuilder part: ECMA-262 ToPrimitive over a dyn value — the ONE
 * implementation every conversion that runs a user toString / valueOf
 * shares (ToString, ToPropertyKey, ToNumber, the `+` operator, the
 * arithmetic and relational operators) — with String(x)'s symbol rule and
 * ToNumeric's symbol check beside it.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { emitBytesToPrimitive } from "./bytes-proto-text.js";
import { DK, DYN_KIND, OBJ_PROTO } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** ToPrimitive's preferred type. The `+` operator's DEFAULT hint is the
 * NUMBER order for every object a dyn value can hold (a Date, whose
 * @@toPrimitive prefers strings, cannot be one: SEMANTICS.md S149). */
export type PrimHint = "string" | "number";

export const dynToPrimitivePart = {
  /** %w.dyn.toPrimStr(d) / %w.dyn.toPrimNum(d) → ToPrimitive(d, hint), or
   * null with the exception pending. An object or a function runs
   * OrdinaryToPrimitive over its members, own or inherited through an A2
   * prototype link (primMemberInto): `toString` then `valueOf` for the
   * string hint, `valueOf` then `toString` for the number hint. A callable
   * member is called with the value as `this`; the first primitive answer
   * — a symbol or a BigInt included — is the result, a throw propagates,
   * and neither answering a primitive is Node's "Cannot convert object to
   * primitive value" TypeError.
   *
   * With no `toString` member to find, the inherited Object.prototype /
   * Function.prototype toString answers, and it runs no user code: the
   * value itself comes back, for the caller's ToString (toStr) to render
   * — every caller converts a non-primitive answer through it. A missing
   * `valueOf` is the inherited one, which answers the object: the next
   * member decides. A null-prototype object inherits neither, so with
   * neither member of its own it is the TypeError.
   *
   * An array is Array.prototype.toString (its inherited valueOf answers
   * itself), its elements' own conversions running here (toStrUser), boxed.
   * Every other kind is already primitive or keeps its own conversion, and
   * comes back as is. */
  toPrimitive(hint: PrimHint): number {
    const name = hint === "string" ? "toPrimStr" : "toPrimNum";
    return this.cached(name, [this.dynRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const vec = this.deps.arrVec();
      const c = new Code();
      const K = 1;
      const M = 2;
      const R = 3;
      const S = 4;
      emitBytesToPrimitive(this, c, M, hint); // GH #914
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.arm(c, K, [DK.ARR], () => {
        c.localGet(0);
        c.call(this.toStrUser());
        c.localTee(S);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        this.boxStr(c, (x) => x.localGet(S));
      });
      c.localGet(K);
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
      const callM = (member: string): void => {
        c.localGet(0);
        c.call(this.thisPush());
        c.localGet(M);
        c.i32Const(0);
        c.i32Const(0);
        c.arrayNewDefault(vec.bufType);
        c.structNew(vec.struct);
        this.deps.lit(c, member);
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
        c.call(this.kindIsPrim());
        c.ifVoid();
        c.localGet(R);
        c.return_();
        c.end();
      };
      /** No `toString` to find: the inherited one answers — the value
       * itself comes back — except on a null-prototype object, which
       * inherits nothing and goes on. */
      const inheritedToString = (): void => {
        if (this.deps.nullProtoToStr === undefined) {
          c.localGet(0);
          c.return_();
          return;
        }
        c.localGet(K);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        if (this.viewsLive) {
          // A view's prototype is never null, and asking its snapshot
          // would read every field — one with no dynamic form (a class's
          // Map) stopping a conversion that never reads it (GH #683).
          this.isView(c, (x) => x.localGet(0));
          c.i32Eqz();
          c.i32And();
        }
        c.ifResult(I32);
        this.objPayload(c, (x) => x.localGet(0));
        c.structGet(this.objT(), OBJ_PROTO);
        this.protoIsNull(c);
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(0);
        c.return_();
        c.end();
      };
      const order = hint === "string" ? ["toString", "valueOf"] : ["valueOf", "toString"];
      for (const member of order) {
        this.primMemberInto(c, 0, M, member, (x) => x.refNull(dynT));
        c.localGet(M);
        c.refIsNull();
        c.ifVoid();
        // A missing valueOf is the inherited one, answering the object.
        if (member === "toString") inheritedToString();
        c.else_();
        // A member that is not callable is skipped (OrdinaryToPrimitive's
        // IsCallable test).
        c.localGet(M);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifVoid();
        callM(member);
        c.end();
        c.end();
      }
      this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert object to primitive value"));
      c.refNull(dynT);
      this.mb.setBody(idx, [I32, this.dynRef(), this.dynRef(), this.deps.strRef()], c.bytes());
    });
  },

  /** %w.dyn.kindIsPrim(kind) → i32: is a dyn kind an ECMAScript primitive —
   * null, a boolean, a number, a string, undefined, a BigInt or a symbol? */
  kindIsPrim(): number {
    return this.cached("kindIsPrim", [I32], [I32], (idx) => {
      const c = new Code();
      // NULL BOOL NUM STR are 0..3.
      c.localGet(0);
      c.i32Const(DK.STR);
      c.i32LeU();
      for (const k of [DK.UNDEF, DK.BIGINT, DK.SYMBOL]) {
        c.localGet(0);
        c.i32Const(k);
        c.i32Eq();
        c.i32Or();
      }
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.numericSym(d) → d, or null with Node's "Cannot convert a
   * Symbol value to a number" TypeError pending when d is a symbol: the
   * symbol step of ToNumeric over a ToPrimitive answer (a BigInt passes —
   * it is numeric). The operators run it on each operand after its
   * ToPrimitive, before any number conversion. A module that holds no
   * symbol never calls it (symbolsLive). */
  numericSym(): number {
    return this.cached("numericSym", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.symArm(c, K, () => {
        this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert a Symbol value to a number"));
        c.refNull(this.dynT());
      });
      c.localGet(0);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** Does this module hold symbols in dynamic values (so numericSym has
   * something to find)? */
  symbolsLive(): boolean {
    return this.deps.sym !== undefined;
  },

  /** %w.dyn.stringCall(d) → `String(d)` (ECMA-262 22.1.1.1), or null with
   * the exception pending: a symbol is its descriptive string
   * ("Symbol(desc)"), where every other ToString of one is a TypeError;
   * anything else is ToString (toStrUser). */
  stringCall(): number {
    return this.cached("stringCall", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.symArm(c, K, () => {
        this.symPayload(c, 0);
        c.call(this.symToStr());
      });
      c.localGet(0);
      c.call(this.toStrUser());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    toPrimitive: (typeof dynToPrimitivePart)["toPrimitive"];
    kindIsPrim: (typeof dynToPrimitivePart)["kindIsPrim"];
    numericSym: (typeof dynToPrimitivePart)["numericSym"];
    symbolsLive: (typeof dynToPrimitivePart)["symbolsLive"];
    stringCall: (typeof dynToPrimitivePart)["stringCall"];
  }
}
