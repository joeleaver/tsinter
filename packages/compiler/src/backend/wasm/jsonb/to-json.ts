/* JsonBuilder part: the toJSON step of SerializeJSONProperty over a dyn
 * value. putDyn runs it in place (emitToJsonCall) for the root and array
 * elements. An object member runs it BEFORE the comma and key, through
 * `%w.json.toJson`, so a result with no JSON form drops the member
 * (GH #943).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { DK, DYN_KIND, DYN_REF, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN } from "../dynb/layout.js";
import { bytesProtoLive, pushHasBytesLink } from "../dynb/bytes-proto.js";
import { bytesToJson, bytesToJsonHidden } from "../dynb/bytes-proto-json.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** The outer walk's buffer, seen stack, depth and circular flag, parked
 * around user code: it may call JSON.stringify itself. */
export interface WalkLocals {
  SAVEDBUF: number;
  SAVEDLEN: number;
  SAVEDSEEN: number;
  SAVEDSEENLEN: number;
  SAVEDDEPTH: number;
  SAVEDCIRC: number;
}

/** The locals the toJSON step uses; the receiver is local 0. */
export interface ToJsonLocals extends WalkLocals {
  TJ: number; // the "toJSON" member
  AV: number; // the call's args vector (one element: the key, SB8)
  TR: number; // the call's result
  KEY: number; // the key, while a getter named toJSON runs (accessors only)
}

export const jbToJsonPart = {
  /** Bumped whenever user code runs inside a walk (a toJSON, a getter): an
   * object walk whose count has moved reads its members live (GH #945). */
  jbUserRuns(): number {
    this.jbUserRunsG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.jbUserRunsG;
  },

  /** liveMember's second answer: where the next member is likely to be. */
  jbLiveAt(): number {
    this.jbLiveAtG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.jbLiveAtG;
  },

  /** Before user code: park the outer walk's state, since that code may
   * reenter this SAME machinery, and count the run. */
  emitWalkPark(c: Code, L: WalkLocals): void {
    c.globalGet(this.jbUserRuns());
    c.i32Const(1);
    c.i32Add();
    c.globalSet(this.jbUserRuns());
    this.emitJbSwapOut(c, L.SAVEDBUF, L.SAVEDLEN);
    c.globalGet(this.seen());
    c.localSet(L.SAVEDSEEN);
    c.refNull(this.seenArr()); // isolate: the reentrant call gets a FRESH stack (jbEnter allocates on null), never touching the outer's frames
    c.globalSet(this.seen());
    c.globalGet(this.seenLen());
    c.localSet(L.SAVEDSEENLEN);
    c.globalGet(this.jbDepth());
    c.localSet(L.SAVEDDEPTH);
    c.globalGet(this.circHit());
    c.localSet(L.SAVEDCIRC);
  },

  /** After it, thrown or not: the outer walk picks up where it left off. */
  emitWalkResume(c: Code, L: WalkLocals): void {
    this.emitJbSwapIn(c, L.SAVEDBUF, L.SAVEDLEN);
    c.localGet(L.SAVEDSEEN);
    c.globalSet(this.seen());
    c.localGet(L.SAVEDSEENLEN);
    c.globalSet(this.seenLen());
    c.localGet(L.SAVEDDEPTH);
    c.globalSet(this.jbDepth());
    c.localGet(L.SAVEDCIRC);
    c.globalSet(this.circHit());
  },

  /** Where local 0's `toJSON` (own or inherited) is a getter: run it as
   * any user code runs inside a walk, leaving its answer in TJ, and `threw`
   * where it threw. Else TJ is null, and an ordinary read finds the member. */
  emitToJsonGetter(c: Code, L: ToJsonLocals, threw: () => void): void {
    const dyn = this.deps.dyn();
    const strT = this.deps.strType();
    dyn.objPayload(c, (x) => x.localGet(0));
    this.deps.lit(c, "toJSON");
    c.call(dyn.memberLookup());
    c.localTee(L.TJ);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(L.TJ);
    dyn.isAccessorCell(c);
    c.ifVoid();
    // the key waits in a local: a nested stringify writes the global
    c.globalGet(this.jbToJsonKey());
    c.localSet(L.KEY);
    this.emitWalkPark(c, L);
    c.localGet(0);
    c.localGet(L.TJ);
    c.call(dyn.callGetter());
    c.localSet(L.TJ);
    this.emitWalkResume(c, L);
    c.localGet(L.KEY);
    emitFlatCast(c, strT);
    c.globalSet(this.jbToJsonKey());
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    threw();
    c.end();
    c.else_();
    c.refNull(dyn.dynT());
    c.localSet(L.TJ);
    c.end();
    c.end();
  },

  /** `%w.json.liveMember(v, key, at)` → Get(v, key) now: the own entry
   * (searched outward from position `at`, the one after the last member
   * found, so a walk in listing order finds each at once), else the
   * prototype chain's; a view of a typed value reads the original's member;
   * a getter run with `this` = v; undefined where there is none. Null with
   * the getter's exception pending. jbLiveAt = the next call's `at`. */
  liveMember(): number {
    const dyn = this.deps.dyn();
    return this.cached("liveMember", [dyn.dynRef(), this.deps.strRef(), I32], [dyn.dynRef()], (idx) => {
      const c = new Code();
      const AT = 2;
      const O = 3;
      const N = 4;
      const D = 5;
      const E = 6;
      const M = 7;
      const saved: WalkLocals = { SAVEDBUF: 8, SAVEDLEN: 9, SAVEDSEEN: 10, SAVEDSEENLEN: 11, SAVEDDEPTH: 12, SAVEDCIRC: 13 };
      const I = 14;
      if (dyn.viewsLive) {
        // a view of a typed value: its one member, never a snapshot
        dyn.isView(c, (x) => x.localGet(0));
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.call(dyn.viewMemberNow());
        c.localTee(M);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dyn.dynT());
        c.return_();
        c.end();
        c.else_();
      }
      dyn.objPayload(c, (x) => x.localGet(0));
      if (dyn.errViewLive) {
        // GH #191: a mirrored error's member, as the walk lists it
        c.localGet(1);
        c.call(dyn.errListMember());
      }
      c.localTee(O);
      c.structGet(dyn.objT(), OBJ_LEN);
      c.localSet(N);
      c.localGet(AT);
      c.localGet(N);
      c.i32GtU();
      c.ifVoid();
      c.localGet(N);
      c.localSet(AT);
      c.end();
      // outward from AT: AT, AT-1, AT+1, AT-2, ... (index keys are listed
      // ascending wherever they sit, so the next may be on either side)
      c.block();
      c.loop();
      for (const up of [true, false]) {
        c.localGet(AT);
        c.localGet(D);
        if (up) {
          c.i32Add();
        } else {
          c.i32Sub();
          c.i32Const(1);
          c.i32Sub();
        }
        c.localTee(I);
        c.localGet(N);
        c.i32LtU(); // below zero is past the end too
        c.ifVoid();
        c.localGet(O);
        c.structGet(dyn.objT(), OBJ_ENTRIES);
        c.localGet(I);
        c.arrayGet(dyn.entriesArrayType());
        c.localTee(E);
        c.structGet(dyn.entryT(), ENTRY_KEY);
        c.localGet(1);
        c.call(this.deps.strEq());
        c.ifVoid();
        c.localGet(E);
        c.structGet(dyn.entryT(), ENTRY_VALUE);
        c.localSet(M);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(AT);
        c.br(3);
        c.end();
        c.end();
      }
      c.localGet(D);
      c.i32Const(1);
      c.i32Add();
      c.localTee(D);
      c.localGet(N);
      c.i32LtU();
      c.brIf(0);
      c.end();
      c.end();
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      if (dyn.protoLinkLive || dyn.objModelLive) {
        // deleted since, or made non-enumerable: what a read answers now
        c.localGet(O);
        c.localGet(1);
        c.call(dyn.memberLookup());
        c.localSet(M);
      }
      // (else the entries just searched are every place it could be)
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      c.globalGet(dyn.undefinedGlobal());
      c.localSet(M);
      c.end();
      c.end();
      if (dyn.viewsLive) c.end();
      if (dyn.accessorsLive) {
        c.localGet(M);
        dyn.isAccessorCell(c);
        c.ifVoid();
        this.emitWalkPark(c, saved);
        c.localGet(0);
        c.localGet(M);
        c.call(dyn.callGetter());
        c.localSet(M);
        this.emitWalkResume(c, saved);
        c.end();
      }
      c.localGet(AT);
      c.globalSet(this.jbLiveAt());
      c.localGet(M);
      this.mb.setBody(
        idx,
        [
          dyn.objRef(),
          I32,
          I32,
          dyn.entryRef(),
          dyn.dynRef(),
          this.deps.strRef(),
          I32,
          { kind: "ref", nullable: true, typeIndex: this.seenArr() },
          I32,
          I32,
          I32,
          I32, // I
        ],
        c.bytes(),
      );
    });
  },

  /** At a member's turn in putDyn's object walk (the object in local 0, the
   * listed [key, value] pair in `P`): where user code has run since the
   * listing, or the value is a getter, put the live value in the pair. */
  emitLiveValue(c: Code, P: number, RUNS: number, AT: number): void {
    const dyn = this.deps.dyn();
    const strT = this.deps.strType();
    c.globalGet(this.jbUserRuns());
    c.localGet(RUNS);
    c.i32Ne();
    if (dyn.accessorsLive) {
      dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
      dyn.isAccessorCell(c);
      c.i32Or();
    }
    c.ifVoid();
    dyn.arrSet(c, (x) => x.localGet(P), (x) => x.i32Const(1), (x) => {
      x.localGet(0);
      dyn.arrOwn(x, (y) => y.localGet(P), (y) => y.i32Const(0), "pair");
      x.structGet(dyn.dynT(), DYN_REF);
      emitFlatCast(x, strT);
      x.localGet(AT);
      x.call(this.liveMember());
    });
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    c.globalGet(this.jbLiveAt());
    c.localSet(AT);
    c.end();
  },

  /** Where local 0 (an object) has a callable `toJSON`: call it, leave its
   * result in TR, then run `threw` if it threw, else `done`. Both return. */
  emitToJsonCall(c: Code, L: ToJsonLocals, threw: () => void, done: () => void): void {
    const dyn = this.deps.dyn();
    const { TJ } = L;
    if (dyn.accessorsLive) {
      this.emitToJsonGetter(c, L, threw);
      c.localGet(TJ);
      c.refIsNull();
      c.ifVoid();
    }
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
    if (dyn.accessorsLive) c.end();
    this.emitToJsonInvoke(c, L, threw, done);
  },

  /** Where local 0 is a byte array whose prototype was replaced: the same
   * step, `toJSON` read through the new prototype (bytes-proto-json.ts), a
   * getter run as any user code runs inside a walk. */
  emitBytesToJsonCall(c: Code, L: ToJsonLocals, threw: () => void, done: () => void): void {
    const dyn = this.deps.dyn();
    if (!bytesProtoLive(dyn)) return;
    pushHasBytesLink(dyn, c, 0);
    c.ifVoid();
    if (dyn.accessorsLive) {
      // the key waits in a local: a nested stringify writes the global
      c.globalGet(this.jbToJsonKey());
      c.localSet(L.KEY);
      this.emitWalkPark(c, L);
    }
    c.localGet(0);
    c.call(bytesToJson(dyn));
    c.localSet(L.TJ);
    if (dyn.accessorsLive) {
      this.emitWalkResume(c, L);
      c.localGet(L.KEY);
      emitFlatCast(c, this.deps.strType());
      c.globalSet(this.jbToJsonKey());
    }
    c.localGet(L.TJ);
    c.refIsNull();
    c.ifVoid();
    threw();
    c.end();
    this.emitToJsonInvoke(c, L, threw, done);
    c.end();
  },

  /** Calls the member in TJ where it is a function: emitToJsonCall's `threw`
   * and `done`. */
  emitToJsonInvoke(c: Code, L: ToJsonLocals, threw: () => void, done: () => void): void {
    const dyn = this.deps.dyn();
    const { TJ, AV, TR } = L;
    c.localGet(TJ);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    this.emitWalkPark(c, L);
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
    this.emitWalkResume(c, L);
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    threw();
    c.end();
    done();
    c.end();
  },

  /** `%w.json.toJson(v)` → what serializes in v's place: the result of its
   * `toJSON` (key: jbToJsonKey), else v. Null with an exception pending.
   * Leaves jbSkipToJson for the putDyn that writes the answer: 1, or 0
   * where v is not an object with members (a Buffer or URL, whose built-in
   * toJSON putDyn writes, is still to be asked; a byte array whose prototype
   * was replaced has been, and lists its indices, unless its toJSON is one
   * that can't be called, which putDyn answers). */
  toJson(): number {
    const dyn = this.deps.dyn();
    return this.cached("toJson", [dyn.dynRef()], [dyn.dynRef()], (idx) => {
      const dynT = dyn.dynT();
      const c = new Code();
      const locals: ToJsonLocals = { TJ: 1, AV: 2, TR: 3, SAVEDBUF: 4, SAVEDSEEN: 5, SAVEDSEENLEN: 6, SAVEDDEPTH: 7, SAVEDCIRC: 8, SAVEDLEN: 9, KEY: 10 };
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
      const threw = (): void => {
        c.refNull(dynT);
        c.return_();
      };
      const done = (): void => {
        c.i32Const(1);
        c.globalSet(this.jbSkipToJson());
        c.localGet(locals.TR);
        c.return_();
      };
      this.emitToJsonCall(c, locals, threw, done);
      c.i32Const(1);
      c.globalSet(this.jbSkipToJson());
      c.localGet(0);
      c.return_();
      c.end();
      this.emitBytesToJsonCall(c, locals, threw, done);
      if (bytesProtoLive(dyn)) {
        pushHasBytesLink(dyn, c, 0);
        c.localGet(0);
        c.call(bytesToJsonHidden(dyn));
        c.i32Eqz();
        c.i32And();
      } else {
        c.i32Const(0);
      }
      c.globalSet(this.jbSkipToJson());
      c.localGet(0);
      this.mb.setBody(
        idx,
        [dyn.dynRef(), dyn.arrRef(), dyn.dynRef(), this.deps.strRef(), { kind: "ref", nullable: true, typeIndex: this.seenArr() }, I32, I32, I32, I32, ...(dyn.accessorsLive ? [this.deps.strRef()] : [])],
        c.bytes(),
      );
    });
  },

  /** Before an object member is written: run its toJSON into local `out`
   * and open the block that writes the member, entered only when the result
   * has a JSON form. The caller writes `out` with putDyn (jbSkipToJson is
   * set for it), then closes the block. */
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
    jbUserRuns: (typeof jbToJsonPart)["jbUserRuns"];
    jbLiveAt: (typeof jbToJsonPart)["jbLiveAt"];
    emitWalkPark: (typeof jbToJsonPart)["emitWalkPark"];
    emitWalkResume: (typeof jbToJsonPart)["emitWalkResume"];
    liveMember: (typeof jbToJsonPart)["liveMember"];
    emitLiveValue: (typeof jbToJsonPart)["emitLiveValue"];
    emitToJsonGetter: (typeof jbToJsonPart)["emitToJsonGetter"];
    emitToJsonCall: (typeof jbToJsonPart)["emitToJsonCall"];
    emitBytesToJsonCall: (typeof jbToJsonPart)["emitBytesToJsonCall"];
    emitToJsonInvoke: (typeof jbToJsonPart)["emitToJsonInvoke"];
    toJson: (typeof jbToJsonPart)["toJson"];
    emitToJsonMember: (typeof jbToJsonPart)["emitToJsonMember"];
  }
}
