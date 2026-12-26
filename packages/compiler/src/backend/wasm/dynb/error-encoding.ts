/* DynBuilder part: the ERROR encoding, and the identity that rides it:
 * the error link and dyn-error types, from and to an error, and the
 * cache.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32, type ValType } from "../module.js";
import { DK, DYN_KIND, DYN_REF, ENTRY_KEY, ENTRY_VALUE, OBJ_LEN, OBJ_ENTRIES, EQ_HEAP } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynErrorEncodingPart = {
  /** `$errLink` — the marker's payload: the error, and the encoding it
   * marks (GH #137). */
  errLinkT(): number {
    if (this.errLinkType !== null) return this.errLinkType;
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.errT() };
    const objRef = this.objRef();
    this.errLinkType = this.mb.openStructType("dyn:errLink", [
      { storage: errRef, mutable: false },
      { storage: objRef, mutable: false },
    ]);
    return this.errLinkType;
  },

  /** `$errDyn` — one cache entry: the error, its box, and the next link. */
  errDynT(): number {
    if (this.errDynType !== null) return this.errDynType;
    // selfStructType's contract: nothing inside `make` may intern a type.
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.errT() };
    const dynRef = this.dynRef();
    this.errDynType = this.mb.selfStructType("dyn:errDyn", (self) => [
      { storage: errRef, mutable: false },
      { storage: dynRef, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: false },
    ]);
    return this.errDynType;
  },

  errDynHead(): number {
    if (this.errDynHeadGlobal !== null) return this.errDynHeadGlobal;
    const t = this.errDynT();
    this.errDynHeadGlobal = this.mb.addGlobal(
      { kind: "ref", nullable: true, typeIndex: t },
      true,
      (w) => {
        w.u8(0xd0); // ref.null $errDyn
        w.sleb(t);
      },
    );
    return this.errDynHeadGlobal;
  },

  /** %w.dyn.fromError(e) → the `%error` OBJ for this error instance, the
   * SAME box every time — `scr_dyn_from_error` ported. `e` may be any
   * error the tier can build: the builtin `errT` or a user class that
   * subtypes it, and both read their name/message/%code from errT's own
   * slots. A null `name` or `message` contributes the empty string rather
   * than a STR box over a null payload (C's fields are never null; ours
   * are typed nullable, so the guard is the honest reading).
   *
   * The members it writes are ordinary own entries, so they ENUMERATE
   * where Node's Error hides its own — SEMANTICS.md S021. */
  fromError(): number {
    return this.cached(
      "fromError",
      [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }],
      [this.dynRef()],
      (idx) => {
        const errT = this.deps.errT();
        const c = new Code();
        const B = 1;
        const O = 2;
        const D = 3;
        const S = 4;
        // GH #146: this error's box if it has one already — its own slot,
        // constant time (the list scan this replaces made a loop of fresh
        // crossings quadratic).
        // GH #193: anything else in the slot is null or the pending
        // markers sentinel (err-own.ts), placed once this build is done.
        c.localGet(0);
        c.structGet(errT, this.deps.errBox());
        c.localTee(B);
        c.refTest(this.dynT());
        c.ifVoid();
        c.localGet(B);
        c.refCast(this.dynT());
        c.return_();
        c.end();
        // A carried value with a dynamic form was answered just above.
        if (this.deps.errCarried !== undefined) {
          this.deps.errCarried(c, (x) => x.localGet(0));
          c.ifVoid();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "reading a caught value that has no dynamic form is not supported yet (SEMANTICS.md S022)"),
          );
          c.end();
        }
        // SEMANTICS.md S138: an instance of a program's own Error subclass
        // with OWN data (fields, parameter properties, `this.x = …`) would
        // lose it in the encoding, which carries name, message and code
        // only: the crossing stops by name (#191 carries them).
        if (this.deps.errStopTest !== undefined) {
          this.deps.errStopTest(c, (x) => x.localGet(0));
          c.ifVoid();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "an instance of an Error subclass with own properties (fields, parameter properties, this.x assignments) crossing into a dynamic value (unknown, any, a catch binding) — the dynamic error carries only name, message and code (SEMANTICS.md S138)"),
          );
          c.end();
        }
        // A first crossing builds the encoding.
        this.pushNewObj(c, false);
        c.localSet(O);
        const view = this.deps.errView;
        const KS = 5;
        if (view !== undefined) {
          // GH #191: an instance of a user Error subclass the frontend
          // mirrors: its own keys present now, in Node's order (keys()
          // stops by name where that order is unknown). Taken before the
          // encoding exists, so a stop leaves nothing half-built.
          view(c, "keys", (x) => x.localGet(0));
          c.localSet(KS);
        }
        const put = (key: string, pushValue: () => void): void => {
          c.localGet(O);
          this.deps.lit(c, key);
          pushValue();
          c.call(this.objPut());
        };
        // The marker's VALUE is unobservable through any surface but the
        // keyed read; C stores `true` and so does this.
        // GH #137: the marker is `true` to every reader, and its unused
        // ref field carries `{ error, owner }` — the encoding's O(1) link
        // back (errLinkOf). The link answers only for the object it was
        // built in, so a copy of the marker (`c[k] = e[k]` over the keys)
        // and user data (`{"%error": true}` from JSON.parse, S025) never
        // reach the error.
        put("%error", () => {
          c.i32Const(DK.BOOL);
          c.f64Const(1);
          c.localGet(0);
          c.localGet(O);
          c.structNew(this.errLinkT());
          c.structNew(this.dynT());
        });
        // GH #191: the mirrored keys' places, ahead of errT's own members
        // (an own `name` listed where the class sets it); their values
        // follow once the encoding is published (below).
        const KA = 6;
        const KN = 7;
        const KI = 8;
        const KK = 9;
        const eachKey = (body: () => void): void => {
          c.localGet(KS);
          c.structGet(this.dynT(), DYN_KIND);
          c.i32Const(DK.ARR);
          c.i32Eq();
          c.ifVoid();
          this.arrPayload(c, (x) => x.localGet(KS));
          c.localSet(KA);
          this.arrLen(c, (x) => x.localGet(KA));
          c.localSet(KN);
          c.i32Const(0);
          c.localSet(KI);
          c.block();
          c.loop();
          c.localGet(KI);
          c.localGet(KN);
          c.i32GeU();
          c.brIf(1);
          this.arrOwn(c, (x) => x.localGet(KA), (x) => x.localGet(KI), "keys");
          c.structGet(this.dynT(), DYN_REF);
          emitFlatCast(c, this.deps.strType());
          c.localSet(KK);
          body();
          c.localGet(KI);
          c.i32Const(1);
          c.i32Add();
          c.localSet(KI);
          c.br(0);
          c.end();
          c.end();
          c.end();
        };
        if (view !== undefined) {
          eachKey(() => {
            c.localGet(O);
            c.localGet(KK);
            c.globalGet(this.undefinedGlobal());
            c.call(this.objPut());
          });
        }
        const strSlot = (slot: number): void => {
          this.boxStr(c, (x) => {
            x.localGet(0);
            x.structGet(errT, slot);
            x.localTee(S);
            x.refIsNull();
            x.ifResult(this.deps.strRef());
            this.deps.lit(x, "");
            x.else_();
            x.localGet(S);
            x.end();
          });
        };
        put("name", () => strSlot(this.deps.errName()));
        put("message", () => strSlot(this.deps.errMessage()));
        // `code` is present only when stamped — C's `if (e->code)`.
        c.localGet(0);
        c.structGet(errT, this.deps.errCode());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        put("code", () => {
          this.boxStr(c, (x) => {
            x.localGet(0);
            x.structGet(errT, this.deps.errCode());
          });
        });
        c.end();
        this.deps.fromErrorExtra?.(c, 0, O);
        this.boxObj(c, (x) => x.localGet(O));
        c.localSet(D);
        // Publish before answering, so the next crossing finds it.
        c.localGet(0);
        c.localGet(D);
        c.structSet(errT, this.deps.errBox());
        if (view !== undefined) {
          // GH #191: the own members' values, after publishing (a field
          // holding the error itself finds this encoding).
          eachKey(() => {
            c.localGet(O);
            c.localGet(KK);
            view(c, "get", (x) => {
              x.localGet(0);
              x.localGet(KK);
            });
            c.call(this.objPut());
          });
        }
        // GH #193: markers written before this crossing, in their places.
        this.errOwn.placePending(c, B, O);
        c.localGet(D);
        this.mb.setBody(
          idx,
          [
            { kind: "ref", nullable: true, typeIndex: EQ_HEAP },
            this.objRef(),
            this.dynRef(),
            this.deps.strRef(),
            ...(this.deps.errView !== undefined ? [this.dynRef(), this.arrRef(), I32, I32, this.deps.strRef()] : []),
          ],
          c.bytes(),
        );
      },
    );
  },

  /** %w.dyn.errCachePut(err, d) — enter one (error, box) pair at the head
   * of the identity cache fromError and toError scan (INC-27 U5): the
   * rebuilt error of an ALIEN `%error` object (the emitter's
   * errFromDynHelper, C's scr_errdyn_put) so its next crossing answers
   * the same box. GH #146: the error's own slot answers fromError, and
   * the list (now holding these alien pairs only) answers toError. */
  errCachePut(): number {
    return this.cached(
      "errCachePut",
      [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }, this.dynRef()],
      [],
      (idx) => {
        const entryT = this.errDynT();
        const head = this.errDynHead();
        const c = new Code();
        c.localGet(0);
        c.localGet(1);
        c.structSet(this.deps.errT(), this.deps.errBox());
        c.localGet(0);
        c.localGet(1);
        c.globalGet(head);
        c.structNew(entryT);
        c.globalSet(head);
        this.mb.setBody(idx, [], c.bytes());
      },
    );
  },

  /** %w.dyn.toError(d) → the errRef `d` was boxed from, or NULL — the
   * REVERSE of `fromError()`, new for the dyn-adapter phase's completion-
   * callback done-mint (a `cb(err)` err argument arrives as a plain dyn
   * value; `afterWriteCore`/`finalDoneCore`/etc. all take a typed errRef,
   * so a truthy-and-`isError()` argument needs to unbox back to the
   * SAME real instance, not a reconstruction — Node's own `cb(existingErr)`
   * observably preserves identity, e.g. a later `err === original`
   * check). A real encoding (fromError's) answers through its marker's
   * link (GH #137), constant time; the scan below finds only the alien
   * pairs errCachePut enters (GH #146: fromError no longer lists its
   * own). */
  toError(): number {
    return this.cached(
      "toError",
      [this.dynRef()],
      [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }],
      (idx) => {
        // GH #137: the encoding's marker carries the error (fromError), so
        // a real encoding is a read. Anything else that reached the cache
        // (a parsed object carrying the marker, narrowed to an Error once:
        // S025) is found by the scan, as before.
        const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.errT() };
        const entryT = this.errDynT();
        const head = this.errDynHead();
        const c = new Code();
        const N = 1;
        const L = 2;
        c.localGet(0);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        if (this.viewsLive) {
          // A view is never an error's encoding (errors cross as errors):
          // asking must not snapshot it, which reads every member (GH #683).
          this.isView(c, (x) => x.localGet(0));
          c.i32Eqz();
          c.i32And();
        }
        c.ifVoid();
        this.objPayload(c, (x) => x.localGet(0));
        c.call(this.errLinkOf());
        c.localTee(L);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(L);
        c.return_();
        c.end();
        c.end();
        c.globalGet(head);
        c.localSet(N);
        c.block();
        c.loop();
        c.localGet(N);
        c.refIsNull();
        c.brIf(1);
        c.localGet(N);
        c.structGet(entryT, 1); // dynRef
        c.localGet(0);
        c.refEq();
        c.ifVoid();
        c.localGet(N);
        c.structGet(entryT, 0); // errRef
        c.return_();
        c.end();
        c.localGet(N);
        c.structGet(entryT, 2);
        c.localSet(N);
        c.br(0);
        c.end();
        c.end();
        c.refNull(this.deps.errT());
        this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: entryT }, errRef], c.bytes());
      },
    );
  },

  /** %w.dyn.errProtoFence(obj, key) — SEMANTICS.md S138. When `obj` is
   * the encoding of an instance of one of the program's own Error
   * subclasses whose class chain declares a prototype method or accessor
   * named `key`, the read, call or `in` that asked ends the program by name
   * (the encoding has no prototype members: Node would find it). Any other
   * object or key: nothing (it reads undefined, as in Node). */
  errProtoFence(): number {
    return this.cached("errProtoFence", [this.objRef(), this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const ERR = 2;
      const declares = this.deps.errProtoDeclares;
      if (declares !== undefined) {
        c.localGet(0);
        c.call(this.errLinkOf());
        c.localTee(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ERR);
        c.localGet(1);
        c.call(declares());
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "a method or accessor of an Error subclass read, called or tested with 'in' through a dynamic value (unknown, any, a catch binding) — the dynamic error carries no prototype members (SEMANTICS.md S138)"),
        );
        c.end();
        c.end();
      }
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  },

  /** %w.dyn.errLinkOf(obj) → the error an encoding was built from, or NULL
   * for any other object (GH #137): the marker is the encoding's FIRST
   * entry (fromError puts it first, and an entry never moves) and its ref
   * field holds the error. Constant time — one entry read and one key
   * compare — so a write to any object can afford to ask. */
  errLinkOf(): number {
    return this.cached("errLinkOf", [this.objRef()], [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], (idx) => {
      const objT = this.objT();
      const entryT = this.entryT();
      const errT = this.deps.errT();
      const c = new Code();
      const E = 1;
      const V = 2;
      const K = 3;
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.i32Eqz();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.i32Const(0);
      c.arrayGet(this.entriesArrayType());
      c.localTee(E);
      c.structGet(entryT, ENTRY_KEY);
      c.arrayLen();
      c.i32Const(6);
      c.i32Ne();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      c.localGet(E);
      c.structGet(entryT, ENTRY_KEY);
      this.deps.lit(c, "%error");
      c.call(this.deps.strEq());
      c.i32Eqz();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      c.localGet(E);
      c.structGet(entryT, ENTRY_VALUE);
      c.localTee(V);
      c.refIsNull();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      // The link answers only inside the object it was built in.
      const linkT = this.errLinkT();
      c.localGet(V);
      c.structGet(this.dynT(), DYN_REF);
      c.refTest(linkT);
      c.i32Eqz();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      c.localGet(V);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(linkT);
      c.localTee(K);
      c.structGet(linkT, 1);
      c.localGet(0);
      c.refEq();
      c.ifResult({ kind: "ref", nullable: true, typeIndex: errT });
      c.localGet(K);
      c.structGet(linkT, 0);
      c.else_();
      c.refNull(errT);
      c.end();
      this.mb.setBody(idx, [this.entryRef(), this.dynRef(), { kind: "ref", nullable: true, typeIndex: linkT }], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    errLinkT: (typeof dynErrorEncodingPart)["errLinkT"];
    errDynT: (typeof dynErrorEncodingPart)["errDynT"];
    errDynHead: (typeof dynErrorEncodingPart)["errDynHead"];
    fromError: (typeof dynErrorEncodingPart)["fromError"];
    errCachePut: (typeof dynErrorEncodingPart)["errCachePut"];
    toError: (typeof dynErrorEncodingPart)["toError"];
    errProtoFence: (typeof dynErrorEncodingPart)["errProtoFence"];
    errLinkOf: (typeof dynErrorEncodingPart)["errLinkOf"];
  }
}
