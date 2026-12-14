/* DynBuilder part: for-of over a dynamic value (its length, element and
 * done steps, holes as undefined), and an untyped Map's size, deep
 * equality, entries and walk.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { DK, DYN_KIND, OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP, OBJ_PROTO_WEAKSET } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynForOfMapsPart = {
  /** %w.dyn.iterHoleBox() → the interned box a live Map walk answers for
   * a deleted entry's slot (the for-of loop skips it; no program value is
   * ever it). */
  iterHoleBox(): number {
    return this.cached("iterHoleBox", [], [this.dynRef()], (idx) => {
      this.holeG ??= this.mb.addGlobal(this.dynRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.dynT());
      });
      const c = new Code();
      c.globalGet(this.holeG);
      c.refIsNull();
      c.ifVoid();
      this.boxObj(c, (x) => this.pushNewObj(x, false));
      c.globalSet(this.holeG);
      c.end();
      c.globalGet(this.holeG);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.forOfLen(pack) → f64: the for-of walk's bound, re-read every
   * step — an ARR's length, or an untyped Map's entry span (deleted
   * slots included: the walk skips them). */
  forOfLen(): number {
    return this.cached("forOfLen", [this.dynRef()], [F64], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifResult(F64);
      this.builtinMapOf(c, 0);
      c.call(this.deps.builtinTables!.mapFn("iterCount"));
      c.else_();
      this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(0)));
      c.f64ConvertI32U();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.forOfAt(pack, i) → the walk's element `i`: an ARR's element
   * (undefined past the end), or an untyped Map's live entry as a fresh
   * [key, value] pair, the hole box for a deleted slot. */
  forOfAt(): number {
    return this.cached("forOfAt", [this.dynRef(), F64], [this.dynRef()], (idx) => {
      const t = this.deps.builtinTables!;
      const c = new Code();
      const P = 2;
      const A = 3;
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifResult(this.dynRef());
      this.builtinMapOf(c, 0);
      c.localGet(1);
      c.call(t.mapFn("iterLive"));
      c.ifResult(this.dynRef());
      this.pushNewArr(c);
      c.localSet(P);
      c.localGet(P);
      this.builtinMapOf(c, 0);
      c.localGet(1);
      c.call(t.mapFn("iterKey"));
      c.call(this.arrPush());
      c.localGet(P);
      this.builtinMapOf(c, 0);
      c.localGet(1);
      c.call(t.mapFn("iterValue"));
      c.call(this.arrPush());
      this.boxArr(c, (x) => x.localGet(P));
      c.else_();
      c.call(this.iterHoleBox());
      c.end();
      c.else_();
      this.arrPayload(c, (x) => x.localGet(0));
      c.localSet(A);
      c.localGet(1);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(1);
      this.arrLen(c, (x) => x.localGet(A));
      c.f64ConvertI32U();
      c.f64Lt();
      c.i32And();
      c.ifResult(this.dynRef());
      this.arrGet(c, (x) => x.localGet(A), (x) => {
        x.localGet(1);
        x.i32TruncF64S();
      });
      c.else_();
      c.globalGet(this.undefinedGlobal());
      c.end();
      c.end();
      this.mb.setBody(idx, [this.arrRef(), this.arrRef()], c.bytes());
    });
  },

  /** %w.dyn.forOfDone(pack): the walk is over — an untyped Map's table
   * may compact again. */
  forOfDone(): number {
    return this.cached("forOfDone", [this.dynRef()], [], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifVoid();
      this.builtinMapOf(c, 0);
      c.call(this.deps.builtinTables!.mapFn("iterExit"));
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.builtinMapSize(d) → f64: an untyped Map's entry count (0 for
   * anything else). */
  builtinMapSize(): number {
    return this.cached("builtinMapSize", [this.dynRef()], [F64], (idx) => {
      const t = this.deps.builtinTables!;
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifResult(F64);
      this.builtinMapOf(c, 0);
      c.localTee(1);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(1);
      c.call(t.mapFn("size"));
      c.end();
      c.else_();
      c.f64Const(0);
      c.end();
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: t.mapT() }], c.bytes());
    });
  },

  /** %w.dyn.builtinMapDeepEq(a, b) → i32: do two untyped Maps hold deeply
   * equal entries (Node's mapEquiv): the same size, and for each entry of
   * `a` an entry of `b` under the same key (SameValueZero) whose value is
   * deeply equal. An object key `b` lacks by identity, which Node would
   * match by deep equality against `b`'s other object keys, stops by
   * name. */
  builtinMapDeepEq(): number {
    return this.cached("builtinMapDeepEq", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const t = this.deps.builtinTables!;
      const c = new Code();
      const TB = 2;
      const V = 3;
      const I = 4;
      const N = 5;
      const P = 6;
      const K = 7;
      const BV = 8;
      c.localGet(0);
      c.call(this.builtinMapSize());
      c.localGet(1);
      c.call(this.builtinMapSize());
      c.f64Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.builtinMapOf(c, 1);
      c.localSet(TB);
      c.localGet(0);
      c.call(this.builtinMapEntries());
      c.localSet(K);
      this.arrPayload(c, (x) => x.localGet(K));
      c.localSet(V);
      this.arrLen(c, (x) => x.localGet(V));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      this.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "pair");
      c.localSet(K);
      this.arrPayload(c, (x) => x.localGet(K));
      c.localSet(P);
      this.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
      c.localSet(K);
      c.localGet(TB);
      c.localGet(K);
      c.call(t.mapFn("get"));
      c.localSet(BV);
      c.ifVoid();
      this.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
      c.localGet(BV);
      c.call(this.deepEqDyn());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.else_();
      // Missing under that key: a primitive key decides (unequal); an
      // object key would need Node's deep key matching.
      c.localGet(K);
      c.structGet(this.dynT(), DYN_KIND);
      c.localTee(N);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.localGet(N);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.i32Or();
      c.localGet(N);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "deep equality of Maps whose object keys are not the same objects"));
      c.end();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: t.mapT() }, this.arrRef(), I32, I32, this.arrRef(), this.dynRef(), this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.builtinWeakSize(d) → f64: a WeakMap's or WeakSet's entry
   * count (0 for anything else) — what a showHidden inspection would
   * preview. */
  builtinWeakSize(): number {
    return this.cached("builtinWeakSize", [this.dynRef()], [F64], (idx) => {
      const t = this.deps.builtinTables!;
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.localTee(1);
      c.i32Const(OBJ_PROTO_WEAKMAP);
      c.i32Eq();
      c.ifResult(F64);
      this.builtinMapOf(c, 0);
      c.localTee(2);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(2);
      c.call(t.mapFn("size"));
      c.end();
      c.else_();
      c.localGet(1);
      c.i32Const(OBJ_PROTO_WEAKSET);
      c.i32Eq();
      c.ifResult(F64);
      this.builtinSetOf(c, 0);
      c.localTee(3);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(3);
      c.call(t.setFn("size"));
      c.end();
      c.else_();
      c.f64Const(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, { kind: "ref", nullable: true, typeIndex: t.mapT() }, { kind: "ref", nullable: true, typeIndex: t.setT() }], c.bytes());
    });
  },

  /** %w.dyn.builtinMapEntries(d) → a fresh ARR box of [key, value] ARR
   * pairs: the untyped Map `d`'s live entries in insertion order (the
   * snapshot a for-of, a spread or Array.from reads). */
  builtinMapEntries(): number {
    return this.builtinMapWalk("builtinMapEntries", "entries");
  },

  /** The same walk answering the keys, or the values. */
  builtinMapWalk(name: string, what: "entries" | "keys" | "values"): number {
    return this.cached(name, [this.dynRef()], [this.dynRef()], (idx) => {
      const t = this.deps.builtinTables!;
      const mapRef: ValType = { kind: "ref", nullable: true, typeIndex: t.mapT() };
      const c = new Code();
      const M = 1;
      const OUT = 2;
      const I = 3;
      const N = 4;
      const P = 5;
      this.builtinMapOf(c, 0);
      c.localSet(M);
      this.pushNewArr(c);
      c.localSet(OUT);
      c.localGet(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.call(t.mapFn("iterCount"));
      c.localSet(N);
      c.f64Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.f64Ge();
      c.brIf(1);
      c.localGet(M);
      c.localGet(I);
      c.call(t.mapFn("iterLive"));
      c.ifVoid();
      if (what === "entries") {
        this.pushNewArr(c);
        c.localSet(P);
        c.localGet(P);
        c.localGet(M);
        c.localGet(I);
        c.call(t.mapFn("iterKey"));
        c.call(this.arrPush());
        c.localGet(P);
        c.localGet(M);
        c.localGet(I);
        c.call(t.mapFn("iterValue"));
        c.call(this.arrPush());
        c.localGet(OUT);
        this.boxArr(c, (x) => x.localGet(P));
        c.call(this.arrPush());
      } else {
        c.localGet(OUT);
        c.localGet(M);
        c.localGet(I);
        c.call(t.mapFn(what === "keys" ? "iterKey" : "iterValue"));
        c.call(this.arrPush());
      }
      c.end();
      c.localGet(I);
      c.f64Const(1);
      c.f64Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(idx, [mapRef, this.arrRef(), F64, F64, this.arrRef()], c.bytes());
    });
  },

  /** The iteration helpers' prologue: replace the source in `local` by
   * iterSrc's answer. Nothing where builtinObjs is not live. */
  emitIterSrc(c: Code, local: number): void {
    if (!this.builtinObjsLive) return;
    c.localGet(local);
    c.call(this.iterSrc());
    c.localSet(local);
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    iterHoleBox: (typeof dynForOfMapsPart)["iterHoleBox"];
    forOfLen: (typeof dynForOfMapsPart)["forOfLen"];
    forOfAt: (typeof dynForOfMapsPart)["forOfAt"];
    forOfDone: (typeof dynForOfMapsPart)["forOfDone"];
    builtinMapSize: (typeof dynForOfMapsPart)["builtinMapSize"];
    builtinMapDeepEq: (typeof dynForOfMapsPart)["builtinMapDeepEq"];
    builtinWeakSize: (typeof dynForOfMapsPart)["builtinWeakSize"];
    builtinMapEntries: (typeof dynForOfMapsPart)["builtinMapEntries"];
    builtinMapWalk: (typeof dynForOfMapsPart)["builtinMapWalk"];
    emitIterSrc: (typeof dynForOfMapsPart)["emitIterSrc"];
  }
}
