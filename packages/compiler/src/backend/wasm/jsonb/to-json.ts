/* JsonBuilder part: the toJSON step of SerializeJSONProperty over a dyn
 * value. putDyn runs it in place (emitToJsonCall) for the root and array
 * elements. An object member runs it BEFORE the comma and key, through
 * `%w.json.toJson`, so a result with no JSON form drops the member
 * (GH #943).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND } from "../dynb/layout.js";
import { emitLinkedBytesToJson } from "./put-bytes-proto.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** The locals the toJSON step uses; the receiver is local 0. */
export interface ToJsonLocals {
  TJ: number; // the "toJSON" member
  AV: number; // the call's args vector (one element: the key, SB8)
  TR: number; // the call's result
  // The outer walk's buffer, seen stack, depth and circular flag, parked
  // around the call: a toJSON may call JSON.stringify itself.
  SAVEDBUF: number;
  SAVEDLEN: number;
  SAVEDSEEN: number;
  SAVEDSEENLEN: number;
  SAVEDDEPTH: number;
  SAVEDCIRC: number;
}

export const jbToJsonPart = {
  /** A `toJSON` that is an island getter is refused by name. */
  emitToJsonGetterFence(c: Code, TJ: number): void {
    const dyn = this.deps.dyn();
    if (dyn.accessorsLive) {
      // Unit A2: a `toJSON` that is an island GETTER would run from the
      // keyGet below, outside the reentrancy bracket the call itself
      // gets — refused by name.
      dyn.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, "toJSON");
      c.call(dyn.objGetRaw());
      c.localTee(TJ);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(TJ);
      dyn.isAccessorCell(c);
      c.ifVoid();
      dyn.refuseAccessor(c);
      c.unreachable();
      c.end();
      c.end();
    }
  },

  /** Where local 0 (an object) has a callable `toJSON`: call it, leave its
   * result in TR, then run `threw` if it threw, else `done`. Both return. */
  emitToJsonCall(c: Code, L: ToJsonLocals, threw: () => void, done: () => void): void {
    const dyn = this.deps.dyn();
    const dynT = dyn.dynT();
    const { TJ, AV, TR, SAVEDBUF, SAVEDLEN, SAVEDSEEN, SAVEDSEENLEN, SAVEDDEPTH, SAVEDCIRC } = L;
    if (dyn.errViewLive) {
      // GH #191: a mirrored error's toJSON method is called here (the
      // call-mode read; reading a method as a value stops)
      dyn.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, "toJSON");
      c.call(dyn.errLiveMemberCall());
      c.localTee(TJ);
      c.refIsNull();
      c.ifVoid();
      c.localGet(0);
      this.deps.lit(c, "toJSON");
      c.i32Const(0); // opt=false
      c.call(dyn.keyGetUnreplaced());
      c.localSet(TJ);
      c.end();
    } else {
      c.localGet(0);
      this.deps.lit(c, "toJSON");
      c.i32Const(0); // opt=false
      c.call(dyn.keyGetUnreplaced());
      c.localSet(TJ);
    }
    c.localGet(TJ);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    // SAVE: the outer walk's own progress, before handing control
    // to arbitrary user code that may reenter this SAME machinery.
    this.emitJbSwapOut(c, SAVEDBUF, SAVEDLEN);
    c.globalGet(this.seen());
    c.localSet(SAVEDSEEN);
    c.refNull(this.seenArr()); // isolate: the reentrant call gets a FRESH stack (jbEnter allocates on null), never touching the outer's frames
    c.globalSet(this.seen());
    c.globalGet(this.seenLen());
    c.localSet(SAVEDSEENLEN);
    c.globalGet(this.jbDepth());
    c.localSet(SAVEDDEPTH);
    c.globalGet(this.circHit());
    c.localSet(SAVEDCIRC);
    c.localGet(0);
    c.call(dyn.thisPush());
    c.localGet(TJ);
    dyn.pushNewArr(c);
    c.localSet(AV);
    c.localGet(AV);
    dyn.boxStr(c, (x) => x.globalGet(this.jbToJsonKey()));
    c.call(dyn.arrPush());
    c.localGet(AV);
    this.deps.lit(c, "value");
    c.call(dyn.callFn());
    c.localSet(TR);
    c.call(dyn.thisPop());
    // RESTORE: unconditionally — on the throw path the outer walk
    // is about to unwind anyway (nothing further reads this
    // state), and on the success path this is EXACTLY what makes
    // the container write that continues below pick up where it
    // left off, byte for byte and cycle-detection-frame for frame
    // (frame-for-frame is now LITERALLY true again: `v` itself was
    // NEVER pushed in this branch, so there is nothing of THIS
    // call's own to have leaked in the first place — N1's earlier
    // "add jbLeave here" patch is GONE, not merely redundant: with
    // jbEnter relocated below, this branch has no frame to leave).
    this.emitJbSwapIn(c, SAVEDBUF, SAVEDLEN);
    c.localGet(SAVEDSEEN);
    c.globalSet(this.seen());
    c.localGet(SAVEDSEENLEN);
    c.globalSet(this.seenLen());
    c.localGet(SAVEDDEPTH);
    c.globalSet(this.jbDepth());
    c.localGet(SAVEDCIRC);
    c.globalSet(this.circHit());
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    threw();
    c.end();
    done();
    c.end();
  },

  /** `%w.json.toJson(v)` → what serializes in v's place: the result of its
   * `toJSON` (key: jbToJsonKey), else v. Null with an exception pending. */
  toJson(): number {
    const dyn = this.deps.dyn();
    return this.cached("toJson", [dyn.dynRef()], [dyn.dynRef()], (idx) => {
      const dynT = dyn.dynT();
      const c = new Code();
      const locals: ToJsonLocals = { TJ: 1, AV: 2, TR: 3, SAVEDBUF: 4, SAVEDSEEN: 5, SAVEDSEENLEN: 6, SAVEDDEPTH: 7, SAVEDCIRC: 8, SAVEDLEN: 9 };
      emitLinkedBytesToJson(this, c); // GH #914
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      // A URL's toJSON answers a string, which putDyn writes itself.
      if (dyn.urlLive) {
        c.ifResult(I32);
        dyn.objPayload(c, (x) => x.localGet(0));
        c.refTest(dyn.objUrlT());
        c.i32Eqz();
        c.else_();
        c.i32Const(0);
        c.end();
      }
      c.ifVoid();
      this.emitToJsonGetterFence(c, locals.TJ);
      this.emitToJsonCall(c, locals, () => {
        c.refNull(dynT);
        c.return_();
      }, () => {
        c.localGet(locals.TR);
        c.return_();
      });
      c.end();
      c.localGet(0);
      this.mb.setBody(
        idx,
        [dyn.dynRef(), dyn.arrRef(), dyn.dynRef(), this.deps.strRef(), { kind: "ref", nullable: true, typeIndex: this.seenArr() }, I32, I32, I32, I32],
        c.bytes(),
      );
    });
  },

  /** Before an object member is written: run its toJSON into local `out`
   * and open the block that writes the member, entered only when the result
   * has a JSON form. The caller writes `out` with jbSkipToJson set, then
   * closes the block. */
  emitToJsonMember(c: Code, out: number, pushKey: () => void, pushValue: () => void, threw: () => void): void {
    pushKey();
    c.globalSet(this.jbToJsonKey());
    pushValue();
    c.call(this.toJson());
    c.localSet(out);
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    threw();
    c.end();
    [DK.UNDEF, DK.FUNC, DK.SYMBOL].forEach((kind, i) => {
      c.localGet(out);
      c.structGet(this.deps.dyn().dynT(), DYN_KIND);
      c.i32Const(kind);
      c.i32Eq();
      if (i > 0) c.i32Or();
    });
    c.i32Eqz();
    c.ifVoid();
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    emitToJsonGetterFence: (typeof jbToJsonPart)["emitToJsonGetterFence"];
    emitToJsonCall: (typeof jbToJsonPart)["emitToJsonCall"];
    toJson: (typeof jbToJsonPart)["toJson"];
    emitToJsonMember: (typeof jbToJsonPart)["emitToJsonMember"];
  }
}
