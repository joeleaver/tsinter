/* DynBuilder part: the error view's guards (stack, slot keys, mirrors),
 * its list box, and the isError test.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { ERRV_PROBE } from "../../../ir/nodes.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, EQ_HEAP } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynErrorGuardsPart = {
  /** %w.dyn.errStackReset(err): `Error.captureStackTrace` over a typed
   * error — a `stack` a dynamic write gave its encoding reads as undefined
   * again (any error's unread stack, GH #135). Nothing before a crossing. */
  errStackReset(): number {
    return this.cached("errStackReset", [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], [], (idx) => {
      const c = new Code();
      const B = 1;
      const T = 2;
      c.localGet(0);
      c.structGet(this.deps.errT(), this.deps.errBox());
      this.errOwn.boxOrNull(c, T);
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(B));
      this.deps.lit(c, "stack");
      c.call(this.objGet());
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(B));
      this.deps.lit(c, "stack");
      c.globalGet(this.undefinedGlobal());
      c.call(this.objPut());
      this.mb.setBody(idx, [this.dynRef(), { kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    });
  },

  /** %w.dyn.errViewKind(obj, key) -> f64: GH #191's kind (class-views.ts)
   * of `key` on the error `obj` encodes; 0 for any other object or for an
   * error no mirrored class built. */
  errViewKind(): number {
    return this.cached("errViewKind", [this.objRef(), this.deps.strRef()], [F64], (idx) => {
      const c = new Code();
      const ERR = 2;
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(ERR);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      this.deps.errView!(c, "kind", (x) => {
        x.localGet(ERR);
        x.localGet(1);
      });
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  },

  /** `delete` or defineProperty of `stack`, `name` or `message` on any
   * error's encoding stops by name: Node's own `stack` is non-enumerable
   * (listings hide it here), but deleting it or redefining it can make an
   * own enumerable `stack` the listings would then miss; `name` and
   * `message` live in the error's typed slots, which keep no absent or
   * redefined state, and their listing follows the writes (err-own.ts). */
  errStackGuard(c: Code, pushDyn: (c: Code) => void, pushKey: (c: Code) => void, what: string): void {
    for (const key of ["stack", "name", "message"]) this.errSlotKeyGuard(c, pushDyn, pushKey, what, key);
  },

  errSlotKeyGuard(c: Code, pushDyn: (c: Code) => void, pushKey: (c: Code) => void, what: string, key: string): void {
    const why = key === "stack"
      ? "its listing keeps Node's non-enumerable stack hidden"
      : "the error keeps it in a typed slot, which has no absent or redefined state";
    pushDyn(c);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    this.objPayload(c, pushDyn);
    c.call(this.errLinkOf());
    c.refIsNull();
    c.i32Eqz();
    pushKey(c);
    this.deps.lit(c, key);
    c.call(this.deps.strEq());
    c.i32And();
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, `${what} '${key}' of an error held in a dynamic value is not supported yet (${why})`));
    c.end();
    c.end();
  },

  /** GH #191: an object-model change (`delete`, defineProperty, freeze,
   * setPrototypeOf) to a mirrored error's encoding stops by name — of one
   * of the instance's own members or `message` when `pushKey` is given, of
   * anything otherwise: its typed fields (and the struct's name and
   * message slots) keep no absent, non-writable or non-enumerable state. */
  errMirrorGuard(c: Code, pushDyn: (c: Code) => void, pushKey: ((c: Code) => void) | null, what: string): void {
    this.errProtoGuard(c, pushDyn, `${what} of`);
    if (this.deps.errView === undefined) return;
    pushDyn(c);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    this.objPayload(c, pushDyn);
    this.deps.lit(c, ERRV_PROBE);
    c.call(this.errViewKind());
    c.f64Const(9);
    c.f64Eq();
    if (pushKey !== null) {
      this.objPayload(c, pushDyn);
      pushKey(c);
      c.call(this.errViewKind());
      c.f64Const(0);
      c.f64Ne();
      pushKey(c);
      this.deps.lit(c, "message");
      c.call(this.deps.strEq());
      c.i32Or();
      c.i32And();
    }
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, `${what} of an Error subclass instance held in a dynamic value is not supported yet: its typed fields keep no such state (SEMANTICS.md S138)`));
    c.end();
    c.end();
  },

  /** %w.dyn.errListBox(d) → d, or for a mirrored error's encoding its
   * listing copy boxed (errListView): what JSON's member walk takes. */
  errListBox(): number {
    return this.cached("errListBox", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const P = 1;
      const V = 2;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(0));
      c.localTee(P);
      c.call(this.errListView());
      c.localTee(V);
      c.localGet(P);
      c.refEq();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.boxObj(c, (x) => x.localGet(V));
      this.mb.setBody(idx, [this.objRef(), this.objRef()], c.bytes());
    });
  },

  /** %w.dyn.errListView(obj) → obj, or for the encoding of an error whose
   * class mirrors it (GH #191) the listing copy (errUserView): what JSON
   * walks. */
  errListView(): number {
    return this.cached("errListView", [this.objRef()], [this.objRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      this.deps.lit(c, ERRV_PROBE);
      c.call(this.errViewKind());
      c.f64Const(9);
      c.f64Eq();
      c.ifResult(this.objRef());
      c.localGet(0);
      c.call(this.errUserView());
      c.else_();
      c.localGet(0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.errBoxOf(e) → the error encoding already built for `e`, or
   * NULL — fromError's scan without the build (GH #137: String(e) over a
   * caught error reads the members a dynamic write changed). */
  errBoxOf(): number {
    return this.cached("errBoxOf", [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], [this.dynRef()], (idx) => {
      // GH #146: the error's own slot (fromError).
      // A pending sentinel (err-own.ts) is no encoding.
      const c = new Code();
      c.localGet(0);
      c.structGet(this.deps.errT(), this.deps.errBox());
      this.errOwn.boxOrNull(c, 1);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    });
  },

  /** %w.dyn.isError(d) → i32 — `d instanceof Error` over a dyn value: the
   * reserved `%error` key's presence and nothing else, which is what
   * `dynTest` "error" asks (nodes.ts). Only `caughtToDyn` and the
   * error-rooted `dynFrom` mint the encoding, so the marker IS the
   * question. Subclass identity is a different question and a different
   * node (`dyn.errInstanceof`). */
  isError(): number {
    return this.cached("isError", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      if (this.viewsLive) {
        // A view is never an error's encoding; asking must not snapshot
        // it (toError's note).
        this.isView(c, (x) => x.localGet(0));
        c.i32Eqz();
        c.i32And();
      }
      // Nested rather than `i32.and`: the payload cast below is only
      // sound once the kind is known.
      c.ifResult(I32);
      this.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, "%error");
      c.call(this.objGet());
      c.refIsNull();
      c.i32Eqz();
      c.else_();
      c.i32Const(0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    errStackReset: (typeof dynErrorGuardsPart)["errStackReset"];
    errViewKind: (typeof dynErrorGuardsPart)["errViewKind"];
    errStackGuard: (typeof dynErrorGuardsPart)["errStackGuard"];
    errSlotKeyGuard: (typeof dynErrorGuardsPart)["errSlotKeyGuard"];
    errMirrorGuard: (typeof dynErrorGuardsPart)["errMirrorGuard"];
    errListBox: (typeof dynErrorGuardsPart)["errListBox"];
    errListView: (typeof dynErrorGuardsPart)["errListView"];
    errBoxOf: (typeof dynErrorGuardsPart)["errBoxOf"];
    isError: (typeof dynErrorGuardsPart)["isError"];
  }
}
