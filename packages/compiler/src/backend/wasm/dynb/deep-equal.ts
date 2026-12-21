/* DynBuilder part: deepEqDyn: assert.deepStrictEqual over dynamic
 * values.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { deepEqSlots } from "../dyn-array.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { RE_F_LAST_INDEX } from "../regex-value.js";
import { F64, I32 } from "../module.js";
import {
  DK,
  DYN_KIND,
  DYN_NUM,
  DYN_REF,
  ENTRY_KEY,
  ENTRY_VALUE,
  FN_CLOS,
  OBJ_LEN,
  OBJ_ENTRIES,
  OBJ_PROTO,
  OBJ_PROTO_MAP,
  OBJ_PROTO_WEAKMAP,
  BYTES_PAYLOAD_IS_BUFFER,
} from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynDeepEqualPart = {
  /** %w.dyn.deepEqDyn(a, b) → i32 — B.2's kind-wise deep walk
   * (increment 23 P2a), wired to P1's OWN deqEnter/deqLeave cycle memo
   * for the ARR and OBJ arms (B.4: "the dyn walk wants the IDENTICAL
   * coinductive step" — no second memo; injected via DynDeps). The
   * ref.eq fast path is Node's own `val1===val2` (innerDeepEqual's
   * first line), checked BEFORE the memo is ever consulted, exactly
   * like the static per-type deepEqHelper's own wrapper. JSVAL is
   * `unreachable` alongside HANDLE (0.1, dyn.ts:93-108 — no island
   * fence, no pending check, no placeholder: the ~40 C lines that
   * exist only to serve JSVAL are simply not ported).
   * B.4's CAVEAT, honored on every exit of the ARR/OBJ walk: deqEnter
   * is matched by deqLeave on EVERY path out, not just the final
   * success return — the length gate, the null-proto gate, the
   * key-absent gate, and each per-element/per-value mismatch all pop
   * before returning false; only a genuine WALK verdict (0) reaches
   * the recursive walk at all, matching the wrapper shape P1's own
   * deepEqHelper uses for the static composite types. */
  deepEqDyn(): number {
    return this.cached("deepEqDyn", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const fnT = this.fnT();
      const objT = this.objT();
      const bytesPayloadT = this.bytesPayloadT();
      const entryT = this.entryT();
      const entriesArrT = this.entriesArrayType();
      const arrRefT = this.arrRef();
      const objRefT = this.objRef();
      const entryRefT = this.entryRef();
      const sameF64 = this.deps.sameValueF64();
      const strEqFn = this.deps.strEq();
      const equalsBytes = this.deps.bytesEquals();
      const deqEnter = this.deps.deqEnter();
      const deqLeave = this.deps.deqLeave();
      const objGetFn = this.objGet();
      const c = new Code();
      const A = 0;
      const B = 1;
      const KA = 2;
      const KB = 3;
      const DQ = 4;
      const ARRA = 5;
      const ARRB = 6;
      const AI = 7;
      const AN = 8;
      const OBJA = 9;
      const OBJB = 10;
      const OI = 11;
      const ON = 12;
      const ENTRY = 13;
      const KEY = 14;
      const BV = 15;

      // Node's val1===val2, innerDeepEqual's own first line — BEFORE the
      // memo is ever consulted.
      c.localGet(A);
      c.localGet(B);
      c.refEq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      // an array-extending interface's value (view-extras.ts)
      this.viewExtrasFence(c, A, "deep equality");
      this.viewExtrasFence(c, B, "deep equality");

      c.localGet(A);
      c.structGet(dynT, DYN_KIND);
      c.localTee(KA);
      c.localGet(B);
      c.structGet(dynT, DYN_KIND);
      c.localTee(KB);
      const typedDeps = this.deps.typed;
      if (typedDeps !== undefined) {
        // Unit I: deep equality over a dynamic typed array is not modeled.
        this.isTyped(c, A, KA);
        this.isTyped(c, B, KB);
        c.i32Or();
        c.ifVoid();
        typedDeps.refuse(c, "deep equality over a typed array held in a dynamic value is not supported yet");
        c.unreachable();
        c.end();
      }
      const acc = this.deps.accessors;
      if (acc !== undefined) {
        // Unit A2: an accessor member reached as a value (the a-side walk
        // below hands entry values straight in): Node's comparison reads
        // it through the getter; this walk cannot, so it refuses by name.
        c.localGet(KA);
        c.i32Const(DK.JSVAL);
        c.i32Eq();
        c.localGet(KB);
        c.i32Const(DK.JSVAL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        acc.refuse(c);
        c.unreachable();
        c.end();
      }
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();

      // UNDEF, NULL -> 1
      c.localGet(KA);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(KA);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();

      // BIGINT -> by value
      this.bigArm(c, KA, () => {
        this.bigPayload(c, A);
        this.bigPayload(c, B);
        c.call(this.deps.big!.eq());
      });
      // SYMBOL -> by identity
      this.symArm(c, KA, () => {
        this.symPayload(c, A);
        this.symPayload(c, B);
        c.refEq();
      });

      // BOOL -> the shared num slot, exact (0/1)
      c.localGet(KA);
      c.i32Const(DK.BOOL);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.structGet(dynT, DYN_NUM);
      c.localGet(B);
      c.structGet(dynT, DYN_NUM);
      c.f64Eq();
      c.return_();
      c.end();

      // NUM -> SameValue (Object.is: NaN==NaN, +0 != -0)
      c.localGet(KA);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.structGet(dynT, DYN_NUM);
      c.localGet(B);
      c.structGet(dynT, DYN_NUM);
      c.call(sameF64);
      c.return_();
      c.end();

      // STR -> content
      c.localGet(KA);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localGet(B);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.call(strEqFn);
      c.return_();
      c.end();

      // FUNC -> FN_CLOS ref.eq (B.1a: the box is a boundary artifact, never the identity)
      c.localGet(KA);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.fnPayload(c, (x) => x.localGet(A));
      c.structGet(fnT, FN_CLOS);
      this.pushFnIdent(c);
      this.fnPayload(c, (x) => x.localGet(B));
      c.structGet(fnT, FN_CLOS);
      this.pushFnIdent(c);
      c.refEq();
      c.return_();
      c.end();

      // PROMISE -> payload identity (B.6: Node-exact, not an approximation)
      c.localGet(KA);
      c.i32Const(DK.PROMISE);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.structGet(dynT, DYN_REF);
      c.localGet(B);
      c.structGet(dynT, DYN_REF);
      c.refEq();
      c.return_();
      c.end();

      // HANDLE, JSVAL -> unconstructible here; trap rather than borrow an answer (A.5/0.1)
      if (this.deps.handle !== undefined) {
        // INC-29 U1: one handle equals itself; any other comparison of
        // handles is fenced.
        c.localGet(KA);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.ifVoid();
        c.localGet(A);
        c.structGet(dynT, DYN_REF);
        c.localGet(B);
        c.structGet(dynT, DYN_REF);
        c.refEq();
        c.localGet(A);
        c.structGet(dynT, DYN_NUM);
        c.localGet(B);
        c.structGet(dynT, DYN_NUM);
        c.f64Eq();
        c.i32And();
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        this.handleFence(c, "deep equality");
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(KA);
        c.i32Const(DK.JSVAL);
        c.i32Eq();
        c.ifVoid();
        c.unreachable();
        c.end();
      } else {
        c.localGet(KA);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.localGet(KA);
        c.i32Const(DK.JSVAL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.unreachable();
        c.end();
      }

      // BYTES -> the prototype gate (isBuffer), then content
      c.localGet(KA);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.ifVoid();
      this.bytesPayload(c, (x) => x.localGet(A));
      c.structGet(bytesPayloadT, BYTES_PAYLOAD_IS_BUFFER);
      this.bytesPayload(c, (x) => x.localGet(B));
      c.structGet(bytesPayloadT, BYTES_PAYLOAD_IS_BUFFER);
      c.i32Eq();
      c.ifVoid();
      this.bytesPayloadBytes(c, (x) => x.localGet(A));
      this.bytesPayloadBytes(c, (x) => x.localGet(B));
      c.call(equalsBytes);
      c.return_();
      c.end();
      c.i32Const(0);
      c.return_();
      c.end();

      // ARR -> the cycle memo, then length + per-index deepEqDyn
      c.localGet(KA);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.localGet(B);
      c.call(deqEnter);
      c.localSet(DQ);
      c.localGet(DQ);
      c.f64Const(1);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(DQ);
      c.f64Const(2);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(A));
      c.localSet(ARRA);
      this.arrPayload(c, (x) => x.localGet(B));
      c.localSet(ARRB);
      this.arrLen(c, (x) => x.localGet(ARRA));
      c.localSet(AN);
      this.arrLen(c, (x) => x.localGet(ARRB));
      c.localGet(AN);
      c.i32Ne();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(AI);
      c.block();
      c.loop();
      c.localGet(AI);
      c.localGet(AN);
      c.i32GeS();
      c.brIf(1);
      this.arrHas(c, (x) => x.localGet(ARRA), (x) => x.localGet(AI));
      this.arrHas(c, (x) => x.localGet(ARRB), (x) => x.localGet(AI));
      c.call(deepEqSlots(this));
      c.i32Eqz();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(AI);
      c.i32Const(1);
      c.i32Add();
      c.localSet(AI);
      c.br(0);
      c.end();
      c.end();
      c.call(deqLeave);
      c.i32Const(1);
      c.return_();
      c.end();

      // OBJ -> the cycle memo, the null-proto gate, key-count + a-into-b value walk
      c.localGet(KA);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.localGet(B);
      c.call(deqEnter);
      c.localSet(DQ);
      c.localGet(DQ);
      c.f64Const(1);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(DQ);
      c.f64Const(2);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(A));
      c.localSet(OBJA);
      this.objPayload(c, (x) => x.localGet(B));
      c.localSet(OBJB);
      const urlDeps = this.deps.url;
      if (urlDeps !== undefined) {
        // Unit I: deep equality over a URL is not modeled.
        c.localGet(OBJA);
        c.refTest(this.objUrlT());
        c.localGet(OBJB);
        c.refTest(this.objUrlT());
        c.i32Or();
        c.ifVoid();
        urlDeps.refuse(c);
        c.unreachable();
        c.end();
      }
      if (this.regexLive) {
        // Unit F1: two island RegExps are equal when their source,
        // flags and lastIndex are (Node's areSimilarRegExps); a RegExp
        // and a plain object differ by prototype.
        const reT = this.deps.regex!.reType();
        const reOf = (o: number): void => {
          c.localGet(o);
          c.refCast(this.objRegexT());
          c.structGet(this.objRegexT(), this.objPayloadSlot());
          c.refCast(reT);
        };
        c.localGet(OBJA);
        c.refTest(this.objRegexT());
        c.localGet(OBJB);
        c.refTest(this.objRegexT());
        c.i32Ne();
        c.ifVoid();
        c.call(deqLeave);
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(OBJA);
        c.refTest(this.objRegexT());
        c.ifVoid();
        reOf(OBJA);
        c.structGet(reT, 0);
        reOf(OBJB);
        c.structGet(reT, 0);
        c.call(strEqFn);
        reOf(OBJA);
        c.structGet(reT, 1);
        reOf(OBJB);
        c.structGet(reT, 1);
        c.call(strEqFn);
        c.i32And();
        reOf(OBJA);
        c.structGet(reT, RE_F_LAST_INDEX);
        reOf(OBJB);
        c.structGet(reT, RE_F_LAST_INDEX);
        c.f64Eq();
        c.i32And();
        c.i32Eqz();
        c.ifVoid();
        c.call(deqLeave);
        c.i32Const(0);
        c.return_();
        c.end();
        c.end();
      }
      const link = this.deps.protoLink;
      if (link !== undefined) {
        // Unit A2: Node's strict comparison compares the PROTOTYPES of
        // two objects; a linked island object's is not Object.prototype,
        // and this walk does not compare chains, so it refuses by name.
        if (this.objModelLive) {
          // Units U3 + U4: every object is linked here; only two objects
          // whose prototype links differ refuse (one shared link, or none,
          // compares as before).
          const pOf = (local: number): void => {
            c.localGet(local);
            c.refTest(this.objLinkedT());
            c.ifResult(this.dynRef());
            c.localGet(local);
            c.refCast(this.objLinkedT());
            c.structGet(this.objLinkedT(), this.olProto());
            c.else_();
            c.refNull(this.dynT());
            c.end();
          };
          pOf(OBJA);
          pOf(OBJB);
          c.refEq();
          c.i32Eqz();
        } else {
          c.localGet(OBJA);
          c.refTest(this.objLinkedT());
          c.localGet(OBJB);
          c.refTest(this.objLinkedT());
          c.i32Or();
        }
        c.ifVoid();
        link.refuse(c);
        c.unreachable();
        c.end();
      }
      c.localGet(OBJA);
      c.structGet(objT, OBJ_PROTO);
      c.localGet(OBJB);
      c.structGet(objT, OBJ_PROTO);
      c.i32Ne();
      if (this.builtinObjsLive) {
        // A WeakMap or WeakSet equals only itself (Node compares weak
        // collections by reference; the ref.eq fast path above already
        // answered that case), board #218.
        c.localGet(OBJA);
        c.structGet(objT, OBJ_PROTO);
        c.i32Const(OBJ_PROTO_WEAKMAP);
        c.i32GeU();
        c.i32Or();
      }
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      if (this.builtinTablesLive) {
        // GH #183/#185: two untyped Maps compare their entries too.
        c.localGet(OBJA);
        c.structGet(objT, OBJ_PROTO);
        c.i32Const(OBJ_PROTO_MAP);
        c.i32Eq();
        c.ifVoid();
        c.localGet(A);
        c.localGet(B);
        c.call(this.builtinMapDeepEq());
        c.i32Eqz();
        c.ifVoid();
        c.call(deqLeave);
        c.i32Const(0);
        c.return_();
        c.end();
        c.end();
      }
      c.localGet(OBJA);
      c.structGet(objT, OBJ_LEN);
      c.localSet(ON);
      c.localGet(OBJB);
      c.structGet(objT, OBJ_LEN);
      c.localGet(ON);
      c.i32Ne();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(OI);
      c.block();
      c.loop();
      c.localGet(OI);
      c.localGet(ON);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OBJA);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(OI);
      c.arrayGet(entriesArrT);
      c.localTee(ENTRY);
      c.structGet(entryT, ENTRY_KEY);
      c.localSet(KEY);
      c.localGet(OBJB);
      c.localGet(KEY);
      c.call(objGetFn);
      c.localTee(BV);
      c.refIsNull();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(ENTRY);
      c.structGet(entryT, ENTRY_VALUE);
      c.localGet(BV);
      c.call(this.deepEqDyn());
      c.i32Eqz();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(OI);
      c.i32Const(1);
      c.i32Add();
      c.localSet(OI);
      c.br(0);
      c.end();
      c.end();
      c.call(deqLeave);
      c.i32Const(1);
      c.return_();
      c.end();

      // Exhaustive over DK's 12 kinds; every arm above returns or traps.
      c.unreachable();
      this.mb.setBody(
        idx,
        [I32, I32, F64, arrRefT, arrRefT, I32, I32, objRefT, objRefT, I32, I32, entryRefT, this.deps.strRef(), this.dynRef()],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    deepEqDyn: (typeof dynDeepEqualPart)["deepEqDyn"];
  }
}
