/* ObjModel part: own keys. The symbol-key test, getOwnPropertyNames'
 * combined order (ownNames) and the keys for-in visits (forInKeys).
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, DYN_REF, ENTRY_KEY, FN_CLOS, FN_PROTO, OBJ_ENTRIES, OBJ_LEN } from "../dynb/layout.js";
import { bytesOwnKeys } from "../dynb/bytes-proto-object.js";
import { bytesLink, bytesProtoLive } from "../dynb/bytes-proto.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { MARK_SHIFT } from "./layout.js";
import { KEY_ABSENT, forInGuard } from "../dynb/builtin-ctor-keys.js";
import { CONV_FNS, convFnKey, convFnOf, convFnOwnNames } from "../dynb/conv-fn-members.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omKeysPart = {
  /** %w.om.isSymKey(key) → i32: a well-known symbol's reserved key
   * (SYM_KEY_PREFIX), which no string-key walker lists. */
  isSymKey(): number {
    const strT = this.k.deps.strType();
    return this.fn("isSymKey", [this.strRef()], [I32], [{ kind: "ref", nullable: true, typeIndex: strT }], (c) => {
      // the whole reserved prefix (U+D800 '@' '@'): an ordinary key that
      // merely starts with a lone surrogate is a string key
      c.localGet(0);
      c.call(this.d.reservedKey());
    });
  },

  /** %w.om.hiddenHasSymKey(d) → i32 — does d hold a NON-enumerable
   * symbol-keyed property (a reserved key in its hidden table)? */
  hiddenHasSymKey(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    const entries = this.d.entriesArrayType();
    return this.fn("hiddenHasSymKey", [this.d.dynRef()], [I32], [this.linkedRef(), I32], (c) => {
      const LO = 1;
      const I = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.d.objPayload(c, (x) => x.localGet(0));
      c.refTest(L);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.d.objPayload(c, (x) => x.localGet(0));
      c.refCast(L);
      c.localSet(LO);
      this.forI(c, I, (x) => { x.localGet(LO); x.structGet(L, this.d.olProto() + 2); }, () => {
        c.localGet(LO);
        c.structGet(L, this.d.olProto() + 1);
        c.localGet(I);
        c.arrayGet(entries);
        c.structGet(this.d.entryT(), ENTRY_KEY);
        c.call(this.d.reservedKey());
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      });
      c.i32Const(0);
    });
  },

  /** %w.om.ownNames(target) → a fresh ARR of every own string key in
   * Node's order (array indices ascending, then creation order, the
   * non-enumerable keys included). */
  ownNames(): number {
    const dynT = this.d.dynT();
    const objT = this.d.objT();
    const L = this.d.objLinkedT();
    const entries = this.d.entriesArrayType();
    const entryT = this.d.entryT();
    return this.fn(
      "ownNames",
      [this.d.dynRef()],
      [this.d.dynRef()],
      [I32, this.d.objRef(), this.d.objRef(), I32, I32, this.d.entryRef(), I32, this.k.fnPropsRef(), this.d.dynRef(), this.d.arrRef(), this.d.dynRef()],
      (c) => {
        this.tplFence(c, "Object.getOwnPropertyNames (or Reflect.ownKeys)", (x) => x.globalGet(this.d.undefinedGlobal()));
      this.d.globalReflectGuard(c, (x) => x.localGet(0));
        const K = 1;
        const O = 2;
        const TMP = 3;
        const I = 4;
        const J = 5;
        const E = 6;
        const HN = 7;
        const FP = 8;
        const R = 9;
        const A = 10;
        const NAME = 11;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        // Merge one object's two tables into TMP in creation order.
        const merge = (): void => {
          c.localGet(O);
          c.refTest(L);
          c.ifResult(I32);
          c.localGet(O);
          c.refCast(L);
          c.structGet(L, this.d.olProto() + 2);
          c.else_();
          c.i32Const(0);
          c.end();
          c.localSet(HN);
          // for each main index i (0..len): first the hidden entries whose
          // marker is i, then main[i].
          c.i32Const(0);
          c.localSet(I);
          c.block();
          c.loop();
          c.localGet(I);
          c.localGet(O);
          c.structGet(objT, OBJ_LEN);
          c.i32GtS();
          c.brIf(1);
          this.forI(c, J, (x) => x.localGet(HN), () => {
            c.localGet(O);
            c.refCast(L);
            c.structGet(L, this.d.olProto() + 1);
            c.localGet(J);
            c.arrayGet(entries);
            c.localTee(E);
            this.entryFlags(c);
            c.i32Const(MARK_SHIFT);
            c.i32ShrU();
            c.localGet(I);
            c.i32Eq();
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            c.call(this.isSymKey());
            c.i32Eqz();
            c.i32And();
            c.ifVoid();
            c.localGet(TMP);
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            c.globalGet(this.d.undefinedGlobal());
            c.call(this.d.objAppend());
            c.end();
          });
          c.localGet(I);
          c.localGet(O);
          c.structGet(objT, OBJ_LEN);
          c.i32LtS();
          c.ifVoid();
          c.localGet(TMP);
          c.localGet(O);
          c.structGet(objT, OBJ_ENTRIES);
          c.localGet(I);
          c.arrayGet(entries);
          c.structGet(entryT, ENTRY_KEY);
          c.globalGet(this.d.undefinedGlobal());
          c.call(this.d.objAppend());
          c.end();
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
        };
        this.k.arm(c, K, [DK.OBJ], () => {
          this.d.pushNewObj(c, false);
          c.localSet(TMP);
          this.d.objPayload(c, (x) => x.localGet(0));
          c.localSet(O);
          merge();
          this.d.boxObj(c, (x) => x.localGet(TMP));
          c.i32Const(0);
          c.call(this.d.objWalk());
        });
        this.k.arm(c, K, [DK.FUNC], () => {
          // Node: length, name, then the program's own keys in creation
          // order — for an arrow or a method; String, Number and Boolean
          // have their own list (conv-fn-members.ts). An ordinary function
          // also lists `prototype` (and, sloppy, `arguments`/`caller`),
          // which this walk does not model: it stops by name.
          const pushNames = (names: readonly string[]): void => {
            for (const nm of names) {
              c.localGet(A);
              this.d.boxStr(c, (x) => this.lit(x, nm));
              c.call(this.k.deps.arrPush());
            }
          };
          this.d.pushNewArr(c);
          c.localSet(A);
          CONV_FNS.forEach((name, i) => {
            c.localGet(0);
            c.call(convFnOf(this.d));
            c.i32Const(i);
            c.i32Eq();
            c.ifVoid();
            for (const nm of convFnOwnNames(name)) {
              const fixed = nm === "length" || nm === "name";
              if (!fixed) {
                // (a deleted one is gone)
                c.localGet(0);
                this.lit(c, nm);
                c.call(convFnKey(this.d));
                c.i32Const(KEY_ABSENT);
                c.i32GtS();
                c.ifVoid();
              }
              pushNames([nm]);
              if (!fixed) c.end();
            }
            c.end();
          });
          c.localGet(0);
          c.call(convFnOf(this.d));
          c.i32Const(-1);
          c.i32Eq();
          c.ifVoid();
          this.d.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.d.fnT(), FN_PROTO);
          c.i32Const(3);
          c.i32And();
          c.i32Const(2);
          c.i32Ne();
          c.ifVoid();
          this.k.deps.fence(c, (x) => this.lit(x, "Object.getOwnPropertyNames of an ordinary function is not supported yet"));
          c.end();
          pushNames(["length", "name"]);
          c.end();
          this.d.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.d.fnT(), FN_CLOS);
          c.call(this.k.fnPropsFind());
          c.localTee(FP);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          this.d.pushNewObj(c, false);
          c.localSet(TMP);
          for (const f of [2, 1]) {
            this.d.objPayload(c, (x) => { x.localGet(FP); x.structGet(this.k.fnPropsT(), f); });
            c.localSet(O);
            merge();
          }
          this.d.boxObj(c, (x) => x.localGet(TMP));
          c.i32Const(0);
          c.call(this.d.objWalk());
          c.localSet(R);
          this.forI(c, I, (x) => this.d.arrLen(x, (y) => this.d.arrPayload(y, (z) => z.localGet(R))), () => {
            // (a built-in property read or replaced is in the table too)
            this.d.arrOwn(c, (x) => this.d.arrPayload(x, (y) => y.localGet(R)), (x) => x.localGet(I), "keys");
            c.localSet(NAME);
            for (const nm of ["length", "name"]) {
              c.localGet(NAME);
              this.d.boxStr(c, (x) => this.lit(x, nm));
              c.call(this.d.strictEq());
              if (nm === "name") c.i32Or();
            }
            c.localGet(0);
            c.localGet(NAME);
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, this.k.deps.strType());
            c.call(convFnKey(this.d));
            c.i32Const(KEY_ABSENT);
            c.i32GtS();
            c.i32Or();
            c.i32Eqz();
            c.ifVoid();
            c.localGet(A);
            c.localGet(NAME);
            c.call(this.k.deps.arrPush());
            c.end();
          });
          c.end();
          this.d.boxArr(c, (x) => x.localGet(A));
        });
        this.k.arm(c, K, [DK.ARR], () => {
          c.localGet(0);
          c.i32Const(0);
          c.call(this.d.objWalk());
          c.localSet(R);
          this.d.arrPayload(c, (x) => x.localGet(R));
          c.localSet(A);
          c.localGet(A);
          this.d.boxStr(c, (x) => this.lit(x, "length"));
          c.call(this.k.deps.arrPush());
          c.localGet(R);
        });
        this.k.arm(c, K, [DK.UNDEF, DK.NULL], () => {
          this.throwType(c, (x) => this.lit(x, "Cannot convert undefined or null to object"));
          c.refNull(dynT);
        });
        c.localGet(0);
        c.i32Const(0);
        c.call(this.d.objWalk());
      },
    );
  },

  /* ── for-in ─────────────────────────────────────────────────────────── */

  /** %w.om.forInKeys(v) → a fresh ARR of the keys for-in visits: each
   * object's own enumerable keys in order, up the chain, a key seen on a
   * nearer object (enumerable or not) skipped. */
  forInKeys(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    const entries = this.d.entriesArrayType();
    const entryT = this.d.entryT();
    return this.fn(
      "forInKeys",
      [this.d.dynRef()],
      [this.d.dynRef()],
      [I32, this.d.arrRef(), this.d.objRef(), this.d.dynRef(), this.d.dynRef(), I32, this.d.dynRef(), this.d.objRef(), I32],
      (c) => {
      this.d.globalReflectGuard(c, (x) => x.localGet(0));
        const K = 1;
        const OUT = 2;
        const SEEN = 3;
        const P = 4;
        const KEYS = 5;
        const I = 6;
        const KB = 7;
        const O = 8;
        const GUARD = 9;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        this.k.arm(c, K, [DK.UNDEF, DK.NULL], () => this.d.boxArr(c, (x) => this.d.pushNewArr(x)));
        const linked = bytesProtoLive(this.d);
        if (linked) {
          // GH #914: a byte array with a replaced prototype goes on to the
          // chain, after its indices
          c.localGet(0);
          c.call(bytesLink(this.d));
          c.localTee(P);
          c.refIsNull();
        }
        c.localGet(K);
        c.i32Const(DK.OBJ);
        c.i32Ne();
        if (linked) c.i32And();
        c.ifVoid();
        // arrays, strings, functions: own enumerable keys (no modeled
        // prototype carries enumerable keys)
        c.localGet(K);
        c.i32Const(DK.NUM);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.BOOL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.d.boxArr(c, (x) => this.d.pushNewArr(x));
        c.return_();
        c.end();
        this.k.arm(c, K, [DK.FUNC], () => {
          c.localGet(0);
          c.call(forInGuard(this.d));
          c.localGet(0);
          c.i32Const(0);
          c.call(this.d.objWalk());
        });
        c.localGet(0);
        c.i32Const(0);
        c.call(this.d.objWalk());
        c.return_();
        c.end();
        this.d.pushNewArr(c);
        c.localSet(OUT);
        this.d.pushNewObj(c, false);
        c.localSet(SEEN);
        if (linked) {
          c.localGet(P);
          c.refIsNull();
          c.ifResult(this.d.dynRef());
          c.localGet(0);
          c.else_();
          c.localGet(0);
          c.localGet(OUT);
          c.localGet(SEEN);
          c.call(bytesOwnKeys(this.d));
          c.localGet(P);
          c.call(this.protoBox());
          c.end();
        } else {
          c.localGet(0);
        }
        c.localSet(P);
        c.block();
        c.loop();
        c.localGet(P);
        c.refIsNull();
        c.brIf(1);
        c.localGet(GUARD);
        c.i32Const(1);
        c.i32Add();
        c.localTee(GUARD);
        c.i32Const(100000);
        c.i32GtU();
        c.brIf(1);
        c.localGet(P);
        c.i32Const(0);
        // GH #191 / #193: an error's encoding lists as the program sees it
        c.call(this.d.objWalkUser());
        c.localTee(KEYS);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        this.forI(c, I, (x) => this.d.arrLen(x, (y) => this.d.arrPayload(y, (z) => z.localGet(KEYS))), () => {
          this.d.arrOwn(c, (x) => this.d.arrPayload(x, (y) => y.localGet(KEYS)), (x) => x.localGet(I), "keys");
          c.localSet(KB);
          c.localGet(SEEN);
          c.localGet(KB);
          c.structGet(dynT, DYN_REF);
          emitFlatCast(c, this.k.deps.strType());
          c.call(this.ownIdx());
          c.i32Const(-1);
          c.i32Eq();
          c.ifVoid();
          c.localGet(OUT);
          c.localGet(KB);
          c.call(this.k.deps.arrPush());
          c.end();
        });
        // every own key of this level (both tables) is now seen
        this.d.objPayload(c, (x) => x.localGet(P));
        c.localSet(O);
        this.forI(c, I, (x) => { x.localGet(O); x.structGet(this.d.objT(), OBJ_LEN); }, () => {
          c.localGet(SEEN);
          c.localGet(O);
          c.structGet(this.d.objT(), OBJ_ENTRIES);
          c.localGet(I);
          c.arrayGet(entries);
          c.structGet(entryT, ENTRY_KEY);
          c.globalGet(this.d.undefinedGlobal());
          c.call(this.d.objAppend());
        });
        c.localGet(O);
        c.refTest(L);
        c.ifVoid();
        this.forI(c, I, (x) => { x.localGet(O); x.refCast(L); x.structGet(L, this.d.olProto() + 2); }, () => {
          c.localGet(SEEN);
          c.localGet(O);
          c.refCast(L);
          c.structGet(L, this.d.olProto() + 1);
          c.localGet(I);
          c.arrayGet(entries);
          c.structGet(entryT, ENTRY_KEY);
          c.globalGet(this.d.undefinedGlobal());
          c.call(this.d.objAppend());
        });
        c.end();
        // SEMANTICS.md S161: a record view's prototype literal's methods,
        // its enumerable inherited keys, come next (Node's walk of its
        // prototype object, which the view's own prototype box is not).
        if (this.d.viewInhLive) {
          c.localGet(P);
          c.call(this.d.viewInhKeys());
          c.localTee(KEYS);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          this.forI(c, I, (x) => this.d.arrLen(x, (y) => this.d.arrPayload(y, (z) => z.localGet(KEYS))), () => {
            this.d.arrOwn(c, (x) => this.d.arrPayload(x, (y) => y.localGet(KEYS)), (x) => x.localGet(I), "keys");
            c.localSet(KB);
            c.localGet(SEEN);
            c.localGet(KB);
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, this.k.deps.strType());
            c.call(this.ownIdx());
            c.i32Const(-1);
            c.i32Eq();
            c.ifVoid();
            c.localGet(OUT);
            c.localGet(KB);
            c.call(this.k.deps.arrPush());
            c.localGet(SEEN);
            c.localGet(KB);
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, this.k.deps.strType());
            c.globalGet(this.d.undefinedGlobal());
            c.call(this.d.objAppend());
            c.end();
          });
          c.end();
        }
        c.localGet(P);
        c.call(this.protoBox());
        c.localSet(P);
        c.br(0);
        c.end();
        c.end();
        this.d.boxArr(c, (x) => x.localGet(OUT));
      },
    );
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    isSymKey: (typeof omKeysPart)["isSymKey"];
    hiddenHasSymKey: (typeof omKeysPart)["hiddenHasSymKey"];
    ownNames: (typeof omKeysPart)["ownNames"];
    forInKeys: (typeof omKeysPart)["forInKeys"];
  }
}
