/* InspectBuilder part: the dyn walker itself (dynV, `%w.insp.dyn`'s body).
 *
 * dynV holds the locals and the shared closures and runs one step per kind
 * arm, in order; each step's emitter lives in dyn-walkb/ (scalars: the kind
 * read and the scalar arms; func, promise, arr, obj, bytes: one arm each, the
 * OBJ arm itself cut into steps) and reads the shared state from one
 * DynWalkFrame (dyn-walkb/frame.ts).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { bytesProtoLive } from "../dynb/bytes-proto.js";
import { DK, DYN_KIND, DYN_REF, VIEW_TOKEN } from "../dynb/layout.js";
import { F64, I32 } from "../module.js";
import { EQ_REF } from "./consts.js";
import type { DynWalkFrame } from "./dyn-walkb/frame.js";
import { emitScalarArms } from "./dyn-walkb/scalars.js";
import { emitFuncArm } from "./dyn-walkb/func.js";
import { emitPromiseArm } from "./dyn-walkb/promise.js";
import { emitArrArm } from "./dyn-walkb/arr.js";
import { emitObjArm } from "./dyn-walkb/obj.js";
import { emitBytesArm } from "./dyn-walkb/bytes.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspDynWalkPart = {
  /** `%w.insp.dynV(d, recurse, depth)` → the walk itself, answering a
   * RENDERING (inspect-buffer.ts) so a child is referenced by its parent,
   * never copied into it. RECURSIVE. */
  dynV(): number {
    const dyn = this.deps.dyn();
    return this.cached("dynV", [dyn.dynRef(), F64, F64], [EQ_REF], (idx) => {
      const dynT = dyn.dynT();
      const objT = dyn.objT();
      const strT = this.deps.strType();
      const strRef = this.deps.strRef();
      const c = new Code();
      const D = 0;
      const RECURSE = 1;
      const DEPTH = 2;
      const K = 3;
      const MARK = 4;
      const V = 5; // the ARR payload, or objWalk's entries vector
      const O = 6; // the OBJ payload
      const N = 7;
      const I = 8;
      const SHOWN = 9;
      const MORE = 10;
      const NP = 11; // nullProto
      const ID = 12; // the circular id (f64)
      const E = 13; // one element, or one [key, value] pair
      const P = 14; // the pair's payload vector
      const KS = 15; // the key's rendering
      const VS = 16; // the value's rendering
      const R = 17; // the composite's rendering
      const ENTS = 18; // objWalk's result box
      const NAME = 19; // the render name: keyGet(D,"name",0), tables-then-FN_NAME
      const AB = 20; // BYTES: the aliased $bytes ref (S014's amendment)
      const BASE = 21; // BYTES: the "Uint8Array(N) " prefix
      const CLOS = 22; // P4 SITE D: FUNC's FN_CLOS, the circCheck/seenPush/refWrap key
      const PREFIX = 23; // P4 SITE D: the "[Function: name]" piece, built before the block
      const CN = 24; // units U3 + U4: the prototype chain's constructor name (null: none / Object)
      const MK2 = 25; // units U3 + U4: the region mark the class prefix renders in
      const OID = 26; // the circular identity: the payload, or a VIEW's token
      const OC = 27; // ARR: the output entries pushed (inspect-arr-items.ts)
      const J = 28; // ARR: the end of a run of holes
      const KV = 29; // MAP: the key's rendering
      const BYTES_NAME = 30; // the name of a byte array with a replaced prototype (GH #914)
      /** OID := the composite's circular identity. A VIEW's payload is a
       * fresh snapshot per read, so its identity is the static value it
       * views (the token two views of one value share, and what the typed
       * printers push): a cycle through a typed record a dynamic slot
       * holds is found (S125 unit 2 review). */
      const identity = (payload: number): void => {
        if (dyn.viewsLive) {
          c.localGet(D);
          c.structGet(dyn.dynT(), DYN_REF);
          c.refTest(dyn.viewT());
          c.ifResult(EQ_REF);
          dyn.viewField(c, (x) => x.localGet(D), VIEW_TOKEN);
          c.else_();
          c.localGet(payload);
          c.end();
        } else {
          c.localGet(payload);
        }
        c.localSet(OID);
      };
      /** recurse + 1 — the depth children format at. */
      const deeper = (): void => {
        c.localGet(RECURSE);
        c.f64Const(1);
        c.f64Add();
      };
      /** The pending check every recursive step carries: a fence anywhere
       * in the tree abandons the render, and the arm that threw has
       * already reset the engine, so bailing touches nothing. */
      const bailIfPending = (): void => {
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.refNull(strT);
        c.return_();
        c.end();
      };
      /** `[Circular *N]` when `slot` holds an id the circular check just
       * assigned. */
      const circularAnswer = (): void => {
        c.localGet(ID);
        c.f64Const(0);
        c.f64Ne();
        c.ifVoid();
        c.localGet(ID);
        c.call(this.circular());
        c.return_();
        c.end();
      };

      const f: DynWalkFrame = {
        c, dyn, dynT, objT, strT, strRef, idx, D, RECURSE, DEPTH, K, MARK, V, O, N, I, SHOWN, MORE, NP, ID, E, P, KS,
        VS, R, ENTS, NAME, AB, BASE, CLOS, PREFIX, CN, MK2, OID, OC, J, KV, BYTES_NAME, identity, deeper, bailIfPending,
        circularAnswer,
      };

      emitScalarArms.call(this, f);
      emitFuncArm.call(this, f);
      emitPromiseArm.call(this, f);
      emitArrArm.call(this, f);
      emitObjArm.call(this, f);
      emitBytesArm.call(this, f);

      // HANDLE and JSVAL: see the header — no producer on this tier can
      // build one, so arriving here means a kind grew without an arm.
      // INC-29 U1: a node:net handle's rendering is not built — loud.
      if (this.deps.dyn().handleLive()) {
        c.localGet(D);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, `inspecting a ${this.deps.dyn().handleNoun()} is not supported yet`));
        c.refNull(this.deps.strType());
        c.return_();
        c.end();
      }
      c.unreachable();
      this.mb.setBody(
        idx,
        [
          I32, I32, dyn.arrRef(), dyn.objRef(), I32, I32, I32, I32, I32, F64,
          dyn.dynRef(), dyn.arrRef(), strRef, EQ_REF, EQ_REF, dyn.dynRef(), strRef,
          this.deps.bytesRefU8(), strRef, EQ_REF, strRef, strRef, I32, EQ_REF, I32, I32, EQ_REF,
          ...(bytesProtoLive(dyn) ? [strRef] : []),
        ],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    dynV: (typeof inspDynWalkPart)["dynV"];
  }
}
