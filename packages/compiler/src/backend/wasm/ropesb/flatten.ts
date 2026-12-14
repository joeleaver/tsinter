/* Ropes part: %w.str.flatten, the slow path of the flatten crossing: the
 * iterative leaf-by-leaf copy of a rope (views included) into a fresh
 * flat array, cached in the node.
 *
 * Installed on Ropes.prototype by installPart (ropes.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { STACK_SLOTS, EQ_HEAP, EQ_REF, LEN, L, R, SL_LEN, SL_BASE, SL_OFF } from "./layout.js";
import type { Ropes } from "../ropes.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const ropesFlattenPart = {
  /** %w.str.flatten (ref $rope) → (ref $chars) — the slow path: the
   * cached flat form, or a fresh array written leaf by leaf (iteratively,
   * see ropes.ts's header comment) and cached in the node. */
  flatten(): number {
    return this.cached("flatten", () => {
      const ropeRef: ValType = { kind: "ref", nullable: false, typeIndex: this.ropeType };
      const idx = this.mb.declareFunc(this.mb.funcType([ropeRef], [this.strRef(false)]), "%w.str.flatten");
      const nodesT = this.mb.arrayType(EQ_REF, true);
      const offsT = this.mb.arrayType(I32, true);
      const P = 0;
      const D = 1; // (ref null $chars) the result
      const NODES = 2;
      const OFFS = 3;
      const SP = 4;
      const CUR = 5; // eqref
      const OFF = 6;
      const N = 7; // (ref null $rope)
      const LL = 8;
      const CH = 9; // (ref null $chars)
      const locals: ValType[] = [
        this.strRef(true),
        { kind: "ref", nullable: true, typeIndex: nodesT },
        { kind: "ref", nullable: true, typeIndex: offsT },
        I32,
        EQ_REF,
        I32,
        { kind: "ref", nullable: true, typeIndex: this.ropeType },
        I32,
        this.strRef(true),
      ];
      const c = new Code();
      // Already flattened: the cached array.
      c.localGet(P);
      c.structGet(this.ropeType, R);
      c.refIsNull();
      c.ifVoid();
      c.localGet(P);
      c.structGet(this.ropeType, L);
      c.castChars(this.strType, false);
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(this.ropeType, LEN);
      c.arrayNewDefault(this.strType);
      c.localSet(D);
      c.block(); // $cache: both paths leave the filled array in D
      // Two flat children (the append-then-read step): two copies, no walk.
      c.localGet(P);
      c.structGet(this.ropeType, L);
      c.refTest(this.strType);
      c.localGet(P);
      c.structGet(this.ropeType, R);
      c.refTest(this.strType);
      c.i32And();
      c.ifVoid();
      {
        c.localGet(P);
        c.structGet(this.ropeType, L);
        c.castChars(this.strType, false);
        c.localSet(CH);
        c.localGet(D);
        c.i32Const(0);
        c.localGet(CH);
        c.i32Const(0);
        c.localGet(CH);
        c.arrayLen();
        c.localTee(LL);
        c.arrayCopy(this.strType, this.strType);
        c.localGet(P);
        c.structGet(this.ropeType, R);
        c.castChars(this.strType, false);
        c.localSet(CH);
        c.localGet(D);
        c.localGet(LL);
        c.localGet(CH);
        c.i32Const(0);
        c.localGet(CH);
        c.arrayLen();
        c.arrayCopy(this.strType, this.strType);
        c.br(1); // $cache
      }
      c.end();
      // The walk's stack: two module-level arrays made on first use
      // (flattening never re-enters: no callback runs inside it).
      const gNodes = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: nodesT }, true, (w) => {
        w.u8(0xd0);
        w.sleb(nodesT);
      });
      const gOffs = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: offsT }, true, (w) => {
        w.u8(0xd0);
        w.sleb(offsT);
      });
      c.globalGet(gNodes);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(STACK_SLOTS);
      c.arrayNewDefault(nodesT);
      c.globalSet(gNodes);
      c.i32Const(STACK_SLOTS);
      c.arrayNewDefault(offsT);
      c.globalSet(gOffs);
      c.end();
      c.globalGet(gNodes);
      c.localSet(NODES);
      c.globalGet(gOffs);
      c.localSet(OFFS);
      c.localGet(P);
      c.localSet(CUR);
      // Resume the newest continuation (or finish): inside a leaf's
      // ifVoid, so $done is 2 out and $walk 1.
      const popOrDone = (): void => {
        c.localGet(SP);
        c.i32Eqz();
        c.brIf(2); // $done
        c.localGet(SP);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(SP);
        c.localGet(NODES);
        c.localGet(SP);
        c.arrayGet(nodesT);
        c.localSet(CUR);
        // A popped slot keeps nothing alive.
        c.localGet(NODES);
        c.localGet(SP);
        c.refNull(EQ_HEAP);
        c.arraySet(nodesT);
        c.localGet(OFFS);
        c.localGet(SP);
        c.arrayGet(offsT);
        c.localSet(OFF);
        c.br(1); // $walk
      };
      c.block(); // $done
      c.loop(); // $walk
      {
        // A slice view leaf (strings unit S3): copy its span of the base.
        if (this.viewsLive) {
          const T = this.sliceType;
          c.localGet(CUR);
          c.refTest(T);
          c.ifVoid();
          c.localGet(D);
          c.localGet(OFF);
          c.localGet(CUR);
          c.refCast(T);
          c.structGet(T, SL_BASE);
          c.localGet(CUR);
          c.refCast(T);
          c.structGet(T, SL_OFF);
          c.localGet(CUR);
          c.refCast(T);
          c.structGet(T, SL_LEN);
          c.arrayCopy(this.strType, this.strType);
          popOrDone();
          c.end();
        }
        // A flat leaf: copy it at OFF, then resume the newest continuation.
        c.localGet(CUR);
        c.refTest(this.strType);
        c.ifVoid();
        {
          c.localGet(D);
          c.localGet(OFF);
          c.localGet(CUR);
          c.castChars(this.strType, false);
          c.localTee(CH);
          c.i32Const(0);
          c.localGet(CH);
          c.arrayLen();
          c.arrayCopy(this.strType, this.strType);
          popOrDone();
        }
        c.end();
        c.localGet(CUR);
        c.refCast(this.ropeType);
        c.localSet(N);
        // A flattened node is its cached array.
        c.localGet(N);
        c.structGet(this.ropeType, R);
        c.refIsNull();
        c.ifVoid();
        c.localGet(N);
        c.structGet(this.ropeType, L);
        c.localSet(CUR);
        c.br(1); // $walk
        c.end();
        c.localGet(N);
        c.structGet(this.ropeType, L);
        c.call(this.len());
        c.localSet(LL);
        // Walk into the SHORTER child; push the other as the continuation.
        c.localGet(LL);
        c.localGet(N);
        c.structGet(this.ropeType, LEN);
        c.localGet(LL);
        c.i32Sub();
        c.i32LeU();
        c.ifVoid();
        {
          c.localGet(NODES);
          c.localGet(SP);
          c.localGet(N);
          c.structGet(this.ropeType, R);
          c.arraySet(nodesT);
          c.localGet(OFFS);
          c.localGet(SP);
          c.localGet(OFF);
          c.localGet(LL);
          c.i32Add();
          c.arraySet(offsT);
          c.localGet(N);
          c.structGet(this.ropeType, L);
          c.localSet(CUR);
        }
        c.else_();
        {
          c.localGet(NODES);
          c.localGet(SP);
          c.localGet(N);
          c.structGet(this.ropeType, L);
          c.arraySet(nodesT);
          c.localGet(OFFS);
          c.localGet(SP);
          c.localGet(OFF);
          c.arraySet(offsT);
          c.localGet(N);
          c.structGet(this.ropeType, R);
          c.localSet(CUR);
          c.localGet(OFF);
          c.localGet(LL);
          c.i32Add();
          c.localSet(OFF);
        }
        c.end();
        c.localGet(SP);
        c.i32Const(1);
        c.i32Add();
        c.localSet(SP);
        c.br(0); // $walk
      }
      c.end();
      c.end();
      c.end(); // $cache
      // Cache in place: first = flat, second = empty.
      c.localGet(P);
      c.localGet(D);
      c.structSet(this.ropeType, L);
      c.localGet(P);
      c.refNull(EQ_HEAP);
      c.structSet(this.ropeType, R);
      c.localGet(D);
      c.refAsNonNull();
      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },
} satisfies ThisType<Ropes> & PartMethods;

declare module "../ropes.js" {
  interface Ropes {
    flatten: (typeof ropesFlattenPart)["flatten"];
  }
}
