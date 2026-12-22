/* InspectBuilder part: assert's recursive failure-message printer (cfValue).
 *
 * cfValue holds the locals and runs one step per kind arm, in order; each
 * step's emitter lives in cf-valueb/ (scalars: the kind read and the leaf
 * kinds; func, bytes, arr, obj: one composite arm each) and reads the shared
 * state from one CfValueFrame (cf-valueb/frame.ts).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { bytesName } from "../dynb/bytes-proto-name.js";
import { bytesPrinted } from "../dynb/bytes-proto-object.js";
import { bytesLink, bytesProtoLive, pushHasBytesLink } from "../dynb/bytes-proto.js";
import { I32, type ValType } from "../module.js";
import { ASSERT_RENDER_DEPTH_OPTION, EQ_REF } from "./consts.js";
import type { CfValueFrame } from "./cf-valueb/frame.js";
import { emitScalarArms } from "./cf-valueb/scalars.js";
import { emitFuncArm } from "./cf-valueb/func.js";
import { emitBytesArm } from "./cf-valueb/bytes.js";
import { emitArrArm } from "./cf-valueb/arr.js";
import { emitObjArm } from "./cf-valueb/obj.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspCfValuePart = {
  /** `%w.assert.cfValue(d, indent, rt) -> void` — increment 23 P2a's
   * dedicated recursive printer for `assert.eqDyn`'s failure message
   * (design-p2.txt A.1-A.6). Deliberately NOT inspect.ts's own layout
   * engine (`begin`/`entry`/`moreItems`/`end`, the frame stack, the
   * `<ref *N>` protocol): under assertion_error.js's `compact: false`,
   * `reduceToSingleString` collapses to a five-line layout rule with
   * BOTH grouping and single-lining dead, so threading that mode
   * through the shared layout engine would add a live branch to every
   * OTHER call site (console.log, `%o`/`%O`) for a mechanism only this
   * caller needs — design-p2.txt A.0's own verdict. What IS reused,
   * unchanged: `pushMark`/`ibPutc`/`ibPuts`/`ibSpaces`/`ibTake`/
   * `indentGlobal` (the append-buffer leaf pieces), `%w.insp.str` (the
   * string arm, INCLUDING its 10000-cap and multi-line split),
   * `%w.insp.key` (the key ladder), and `%w.strCmpU16` (the entry
   * sort comparator). `indent` is the column this value's OWN
   * continuation lines start at; `rt` is Node's own `recurseTimes`, 0
   * at the top level — the two move together in THIS design but are
   * not interchangeable (A.1: the `insp.str` handoff needs `indent`,
   * the elision gate needs `rt`).
   *
   * CYCLES — A SCOPED-DOWN DECISION FROM A.6's OWN RECOMMENDATION
   * (flagged at freeze, not silently taken): design-p2.txt A.6
   * recommends a dedicated SEEN STACK with a NAMED TRAP on re-entering
   * a value already being rendered, distinct from ordinary depth
   * elision — reach is "zero in the six" either way, since `eqDyn`
   * itself still refuses by name through the whole of P2 (H-2's
   * split: P2b, not P2a, wires the libCall), so NO compiled program
   * can reach this renderer AT ALL yet, cyclic or not. This pass
   * builds the cheaper property instead: RT alone is already a hard
   * bound on recursion (every ARR/OBJ arm increments it before
   * recursing, and each arm's elision gate fires by RT > 1000
   * regardless of WHY the nesting is that deep), so a genuine cycle
   * degrades to the SAME `[Object]`/`[Array]` elision text an
   * ordinary very-deep-but-finite structure would get, rather than a
   * distinct named trap — no crash, no wrong-but-silent divergence
   * from the elision path's own already-registered behavior, just a
   * COARSER signal than A.6's own ideal. The dedicated seen-stack
   * (a growable dyn-ref vector, push on ARR/OBJ entry, pop on every
   * exit — B.4's OWN discipline, one level up) is real, understood,
   * and deferred to whenever `eqDyn` actually becomes reachable (P2b
   * or later), where a cycle first becomes an observable shape rather
   * than a hypothetical one. */
  cfValue(): number {
    const dyn = this.deps.dyn();
    return this.cached("cfValue", [dyn.dynRef(), I32, I32], [], (idx) => {
      const dynT = dyn.dynT();
      const strRefT = this.deps.strRef();
      const entriesRefT: ValType = { kind: "ref", nullable: true, typeIndex: dyn.entriesArrayType() };
      const strArrRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.cfEntryStrArr() };
      const D = 0;
      const INDENT = 1;
      const RT = 2;
      const K = 3;
      // local 4: unused since P4 (was FN_NAME's raw read; the FUNC arm
      // now sources its render name through keyGet — see FNM below).
      const BREF = 5;
      const ISBUF = 6;
      const BLEN = 7;
      const BI = 8;
      const AVEC = 9;
      const ALEN = 10;
      const AI = 11;
      const OP = 12;
      const ONULLP = 13;
      const OLEN = 14;
      const OENTRIES = 15;
      const OI = 16;
      const OENTRY = 17;
      const OMARK = 18;
      const OSTRARR = 19;
      const SJ = 20;
      const SIDX = 21;
      const STMP = 22;
      // P4 SITE D: the FUNC arm's own locals — a separate namespace from
      // the OBJ arm's O*/S* locals above (FUNC's entries come from
      // objWalk's [key,value] PAIRS, not a raw $entry array, so the
      // unwrapping shape differs even though the sort/emit pipeline is
      // the same one, reused).
      const FNM = 23; // the render name: keyGet(D,"name",0)
      const FCLOS = 24; // FN_CLOS — the cfSeenCheck/seenPush key
      const FENTS = 25; // objWalk's boxed ARR result
      const FVEC = 26; // FENTS unwrapped to its raw ARR payload
      const FLEN = 27;
      const FI = 28;
      const FPAIR = 29; // one [key,value] pair, as a dyn ARR value
      const FPP = 30; // FPAIR unwrapped to its raw ARR payload
      const FMARK = 31;
      const FSTRARR = 32;
      const FSJ = 33;
      const FSIDX = 34;
      const FSTMP = 35;
      const AJ = 36; // the ARR arm's hole-run end (GH #214 H1)
      const NULLED = 37; // the value is a byte array whose prototype is now null (GH #914)
      const BYTES_NAME = 38; // the text before a byte array's braces (GH #914)
      const c = new Code();
      const putLit = (s: string): void => {
        this.deps.lit(c, s);
        c.call(this.ibPuts());
      };
      const putc = (ch: string): void => {
        c.i32Const(ch.charCodeAt(0));
        c.call(this.ibPutc());
      };
      const spaces = (pushN: () => void): void => {
        pushN();
        c.call(this.ibSpaces());
      };

      const linked = bytesProtoLive(dyn);
      if (linked) {
        // GH #914: a byte array with a replaced prototype prints as the
        // object it now looks like, after BYTES_NAME
        c.localGet(D);
        c.localGet(RT);
        c.f64ConvertI32S();
        c.f64Const(ASSERT_RENDER_DEPTH_OPTION);
        c.call(bytesName(dyn));
        c.localSet(BYTES_NAME);
        pushHasBytesLink(dyn, c, D);
        c.ifVoid();
        dyn.objPayload(c, (x) => {
          x.localGet(D);
          x.call(bytesLink(dyn));
        });
        c.call(dyn.om.protoEnd());
        c.i32Const(1);
        c.i32Eq();
        c.localSet(NULLED);
        c.localGet(D);
        c.call(bytesPrinted(dyn, true));
        c.localSet(D);
        c.end();
      }

      const f: CfValueFrame = {
        c, dyn, dynT, D, INDENT, RT, K, BREF, ISBUF, BLEN, BI, AVEC, ALEN, AI, OP, ONULLP, OLEN, OENTRIES, OI, OENTRY,
        OMARK, OSTRARR, SJ, SIDX, STMP, FNM, FCLOS, FENTS, FVEC, FLEN, FI, FPAIR, FPP, FMARK, FSTRARR, FSJ, FSIDX, FSTMP,
        AJ, NULLED: linked ? NULLED : null, BYTES_NAME: linked ? BYTES_NAME : null, putLit, putc, spaces,
      };

      emitScalarArms.call(this, f);
      emitFuncArm.call(this, f);
      emitBytesArm.call(this, f);
      emitArrArm.call(this, f);
      emitObjArm.call(this, f);

      // Exhaustive over DK's 12 kinds; every arm the steps emit returns. The
      // remaining three (HANDLE, PROMISE, JSVAL) trap — A.5's own
      // recommendation, a BARE unreachable with no placeholder: none is
      // constructible on this tier reaching this call (JSVAL never,
      // 0.1; HANDLE has no producer; PROMISE's producer cannot reach
      // eqDyn — none of the six does), and a knowingly-wrong placeholder
      // string would need an S-entry to authorize a divergence that buys
      // no claim, which A.5 explicitly rejects porting C's forms for.
      c.unreachable();

      this.mb.setBody(
        idx,
        [
          I32, strRefT, this.deps.bytesRefU8(), I32, I32, I32, dyn.arrRef(), I32, I32, dyn.objRef(), I32, I32,
          entriesRefT, I32, dyn.entryRef(), I32, strArrRefT, I32, I32, strRefT,
          // P4 SITE D — the FUNC arm's own locals (FNM..FSTMP, 23-35).
          strRefT, EQ_REF, dyn.dynRef(), dyn.arrRef(), I32, I32, dyn.dynRef(), dyn.arrRef(), I32, strArrRefT, I32,
          I32, strRefT, I32,
          ...(linked ? [I32, strRefT] : []),
        ],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    cfValue: (typeof inspCfValuePart)["cfValue"];
  }
}
