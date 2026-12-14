/* InspectBuilder part: the `<ref *N>` / `[Circular *N]` protocol: the
 * seen stack and the numbered table (eqref arrays and their growth),
 * circCheck, seenPush, refWrap and circular, the assertion renderer's
 * seen stack, showHidden's flag, and fnKind (a function's header
 * name).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { FN_PROTO } from "../dynb/layout.js";
import { F64, I32, type ValType } from "../module.js";
import { EQ_HEAP, EQ_REF } from "./consts.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspCircularPart = {
  /** Board #192: 1 while `dynHidden` renders — Node's showHidden. */
  hidden(): number {
    this.hiddenG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.hiddenG;
  },

  eqArr(): number {
    this.eqArrT ??= this.mb.arrayType(EQ_REF, true);
    return this.eqArrT;
  },

  eqArrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.eqArr() };
  },

  eqArrGlobal(field: "seenG" | "circG"): number {
    if (this[field] === null) {
      const t = this.eqArr();
      this[field] = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: t }, true, (w) => {
        w.u8(0xd0);
        w.sleb(t);
      });
    }
    return this[field]!;
  },

  seen(): number {
    return this.eqArrGlobal("seenG");
  },

  circ(): number {
    return this.eqArrGlobal("circG");
  },

  nseen(): number {
    this.nseenG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.nseenG;
  },

  ncirc(): number {
    this.ncircG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.ncircG;
  },

  /** Grow one of the eqref stacks, preserving `keep` entries. */
  growEq(name: string, global: () => number): number {
    return this.cached(name, [I32, I32], [], (idx) => {
      const arrT = this.eqArr();
      const c = new Code();
      const NEED = 0;
      const KEEP = 1;
      const CAP = 2;
      const NA = 3;
      c.globalGet(global());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(NEED);
      c.globalGet(global());
      c.arrayLen();
      c.i32LeU();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(global());
      c.arrayLen();
      c.localSet(CAP);
      c.end();
      c.localGet(CAP);
      c.i32Const(8);
      c.i32LtU();
      c.ifVoid();
      c.i32Const(8);
      c.localSet(CAP);
      c.end();
      c.block();
      c.loop();
      c.localGet(CAP);
      c.localGet(NEED);
      c.i32GeU();
      c.brIf(1);
      c.localGet(CAP);
      c.i32Const(1);
      c.i32Shl();
      c.localSet(CAP);
      c.localGet(CAP);
      c.i32Eqz();
      c.ifVoid();
      c.unreachable();
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(CAP);
      c.arrayNewDefault(arrT);
      c.localSet(NA);
      c.localGet(KEEP);
      c.ifVoid();
      c.localGet(NA);
      c.i32Const(0);
      c.globalGet(global());
      c.i32Const(0);
      c.localGet(KEEP);
      c.arrayCopy(arrT, arrT);
      c.end();
      c.localGet(NA);
      c.globalSet(global());
      this.mb.setBody(idx, [I32, this.eqArrRef()], c.bytes());
    });
  },

  /** `%w.insp.circId(v)` → the 1-based circular id, or 0. */
  circId(): number {
    return this.cached("circId", [EQ_REF], [I32], (idx) => {
      const c = new Code();
      const V = 0;
      const I = 1;
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(this.ncirc());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.circ());
      c.localGet(I);
      c.arrayGet(this.eqArr());
      c.localGet(V);
      c.refEq();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.insp.fnKind(d)` → the constructor name Node's inspect header
   * spells for the FUNC dyn `d` (GH #156): "Function", "AsyncFunction",
   * "GeneratorFunction" or "AsyncGeneratorFunction", from FN_PROTO's kind
   * bits. A box whose function's kind is not known reads "Function"
   * (SEMANTICS.md S020). */
  fnKind(): number {
    const dyn = this.deps.dyn();
    return this.cached("fnKind", [dyn.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const V = 1;
      dyn.stubFence(c, "inspect form");
      dyn.fnPayload(c, (x) => x.localGet(0));
      c.structGet(dyn.fnT(), FN_PROTO);
      c.i32Const(2);
      c.i32ShrU();
      c.i32Const(3);
      c.i32And();
      c.localSet(V);
      const names = ["Function", "AsyncFunction", "GeneratorFunction", "AsyncGeneratorFunction"];
      for (let k = 1; k < names.length; k++) {
        c.localGet(V);
        c.i32Const(k);
        c.i32Eq();
        c.ifVoid();
        this.deps.lit(c, names[k]!);
        c.return_();
        c.end();
      }
      this.deps.lit(c, names[0]!);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.insp.circCheck(v)` → the circular id as an f64, or 0 when `v` is
   * not on the current traversal path. Assigns the id on first detection,
   * which is what makes the numbering discovery-ordered. */
  circCheck(): number {
    return this.cached("circCheck", [EQ_REF], [F64], (idx) => {
      const c = new Code();
      const V = 0;
      const I = 1;
      const ID = 2;
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(this.nseen());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.seen());
      c.localGet(I);
      c.arrayGet(this.eqArr());
      c.localGet(V);
      c.refEq();
      c.ifVoid();
      c.localGet(V);
      c.call(this.circId());
      c.localSet(ID);
      c.localGet(ID);
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.ncirc());
      c.i32Const(1);
      c.i32Add();
      c.globalGet(this.ncirc());
      c.call(this.growEq("growCirc", () => this.circ()));
      c.globalGet(this.circ());
      c.globalGet(this.ncirc());
      c.localGet(V);
      c.arraySet(this.eqArr());
      c.globalGet(this.ncirc());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.ncirc());
      c.globalGet(this.ncirc());
      c.localSet(ID);
      c.end();
      c.localGet(ID);
      c.f64ConvertI32S();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.f64Const(0);
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** `%w.insp.seenPush(v)` — the value is now on the traversal path. */
  seenPush(): number {
    return this.cached("seenPush", [EQ_REF], [], (idx) => {
      const c = new Code();
      const V = 0;
      c.globalGet(this.nseen());
      c.i32Const(1);
      c.i32Add();
      c.globalGet(this.nseen());
      c.call(this.growEq("growSeen", () => this.seen()));
      c.globalGet(this.seen());
      c.globalGet(this.nseen());
      c.localGet(V);
      c.arraySet(this.eqArr());
      c.globalGet(this.nseen());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.nseen());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.cfSeenCheck(v)` -> i32 — TRUE iff `v` is already on the
   * SHARED seen stack (the SAME `seen()`/`nseen()` the console.log dyn
   * walker's own circCheck/seenPush/refWrap protocol uses — safe to
   * share since the two walkers are never active on the same native
   * call stack simultaneously, and `nseen` returns to 0 between
   * independent top-level walks: whichever one starts next finds it
   * already at 0). Unlike `circCheck`, this assigns NO circular id and
   * mutates NOTHING — it is exactly the "is this value already being
   * rendered" existence test `cfValue`'s own NAMED cycle trap (A.6)
   * needs, deliberately WITHOUT `circCheck`'s own `<ref *N>`
   * bookkeeping (design-p2.txt A.6: a named trap for the assert
   * renderer, not the full `<ref *N>`/`[Circular *N]` protocol that
   * console.log's own lane already owns and keeps). */
  cfSeenCheck(): number {
    return this.cached("cfSeenCheck", [EQ_REF], [I32], (idx) => {
      const c = new Code();
      const V = 0;
      const I = 1;
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(this.nseen());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.seen());
      c.localGet(I);
      c.arrayGet(this.eqArr());
      c.localGet(V);
      c.refEq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.insp.cfSeenPop()` -> void — the PLAIN pop half of the SHARED
   * seen stack, for `cfValue`'s own named-trap protocol: no `<ref *N>`
   * labeling (that is `refWrap`'s own job for the OTHER walker, which
   * this trap deliberately does not build). Every ARR/OBJ arm of
   * `cfValue` that pushes via `seenPush()` must call this on EVERY
   * exit path — B.4's own discipline (deqEnter/deqLeave), one level
   * up, for the renderer's own re-entrancy guard instead of the
   * comparison memo. */
  cfSeenPop(): number {
    return this.cached("cfSeenPop", [], [], (idx) => {
      const c = new Code();
      c.globalGet(this.nseen());
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(this.nseen());
      c.globalGet(this.seen());
      c.globalGet(this.nseen());
      c.refNull(EQ_HEAP);
      c.arraySet(this.eqArr());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.refWrap(v, s)` — pops the seen stack and prefixes `<ref *N> `
   * when the walk found `v` circular. */
  refWrap(): number {
    return this.cached("refWrap", [EQ_REF, this.deps.strRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.call(this.refWrapV());
      c.call(this.flat());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.refWrapV(v, s)` — `refWrap` over a RENDERING, answering one. */
  refWrapV(): number {
    return this.cached("refWrapV", [EQ_REF, EQ_REF], [EQ_REF], (idx) => {
      const c = new Code();
      const V = 0;
      const S = 1;
      const ID = 2;
      const MARK = 3;
      c.globalGet(this.nseen());
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.globalGet(this.nseen());
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(this.nseen());
      // Drop the slot so a finished render stops pinning the value.
      c.globalGet(this.seen());
      c.globalGet(this.nseen());
      c.refNull(EQ_HEAP);
      c.arraySet(this.eqArr());
      c.end();
      c.localGet(V);
      c.call(this.circId());
      c.localSet(ID);
      c.localGet(ID);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.globalGet(this.len());
      c.localSet(MARK);
      this.deps.lit(c, "<ref *");
      c.call(this.ibPuts());
      c.localGet(ID);
      c.f64ConvertI32S();
      c.call(this.deps.f64ToStr());
      c.call(this.ibPuts());
      this.deps.lit(c, "> ");
      c.call(this.ibPuts());
      c.localGet(S);
      c.call(this.ibPuts());
      c.localGet(MARK);
      c.call(this.ibTakeV());
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** `%w.insp.circular(id)` → `[Circular *N]`. */
  circular(): number {
    return this.cached("circular", [F64], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const ID = 0;
      const MARK = 1;
      c.globalGet(this.len());
      c.localSet(MARK);
      this.deps.lit(c, "[Circular *");
      c.call(this.ibPuts());
      c.localGet(ID);
      c.call(this.deps.f64ToStr());
      c.call(this.ibPuts());
      c.i32Const(0x5d); // ']'
      c.call(this.ibPutc());
      c.localGet(MARK);
      c.call(this.ibTake());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    hidden: (typeof inspCircularPart)["hidden"];
    eqArr: (typeof inspCircularPart)["eqArr"];
    eqArrRef: (typeof inspCircularPart)["eqArrRef"];
    eqArrGlobal: (typeof inspCircularPart)["eqArrGlobal"];
    seen: (typeof inspCircularPart)["seen"];
    circ: (typeof inspCircularPart)["circ"];
    nseen: (typeof inspCircularPart)["nseen"];
    ncirc: (typeof inspCircularPart)["ncirc"];
    growEq: (typeof inspCircularPart)["growEq"];
    circId: (typeof inspCircularPart)["circId"];
    fnKind: (typeof inspCircularPart)["fnKind"];
    circCheck: (typeof inspCircularPart)["circCheck"];
    seenPush: (typeof inspCircularPart)["seenPush"];
    cfSeenCheck: (typeof inspCircularPart)["cfSeenCheck"];
    cfSeenPop: (typeof inspCircularPart)["cfSeenPop"];
    refWrap: (typeof inspCircularPart)["refWrap"];
    refWrapV: (typeof inspCircularPart)["refWrapV"];
    circular: (typeof inspCircularPart)["circular"];
  }
}
