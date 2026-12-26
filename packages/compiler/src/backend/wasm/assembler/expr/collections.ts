/* Assembler part: walkExprValue's arms for string equality, comparison
 * and concatenation, arrays, maps, sets and records.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { BUF, LEN } from "../../vec/layout.js";
import { dynElemHooks, emitVecRead } from "../../dyn-array.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { inInt32 } from "../../i32.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import { emitRecordFieldGet, emitRecordFieldInit, emitRecordNewDefault, recordAllocStruct, recordHasField } from "../record/fields.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

const MISSING_ORDER_STOP = "reading the key order of a record that is missing (undefined) is not supported yet (SEMANTICS.md S091)";

export const exprCollectionsPart = {
  /** walkExprValue's arms for string equality, comparison and
   * concatenation, arrays, maps, sets and records: a segment of its
   * switch (unit E10 cut it into ordered segments). walkExprValue routes
   * each of this switch's labels here. */
  walkExprCollections(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      case "strEq":
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        code.call(this.strEqHelper());
        if (e.negated) code.i32Eqz();
        return;

      case "strCmp": {
        if (this.undefSlots && (mayBeSlotUndef(e.left as WExpr) || mayBeSlotUndef(e.right as WExpr))) {
          // Unit U (SEMANTICS.md S119): a relational comparison with an
          // undefined side compares NaN — false for every operator.
          const l = this.acquireScratch(this.strRef);
          const r = this.acquireScratch(this.strRef);
          this.walkExpr(e.left);
          code.localSet(l);
          this.walkExpr(e.right);
          code.localSet(r);
          code.localGet(l);
          code.refIsNull();
          code.localGet(r);
          code.refIsNull();
          code.i32Or();
          this.openIfResult(I32);
          code.i32Const(0);
          code.else_();
          code.localGet(l);
          code.localGet(r);
          code.call(this.strCmpHelper(e.utf16 === true));
          code.i32Const(0);
          if (e.op === "<") code.i32LtS();
          else if (e.op === "<=") code.i32LeS();
          else if (e.op === ">") code.i32GtS();
          else code.i32GeS();
          this.close();
          this.releaseScratch(this.strRef, r);
          this.releaseScratch(this.strRef, l);
          return;
        }
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        code.call(this.strCmpHelper(e.utf16 === true));
        code.i32Const(0);
        if (e.op === "<") code.i32LtS();
        else if (e.op === "<=") code.i32LeS();
        else if (e.op === ">") code.i32GtS();
        else code.i32GeS();
        return;
      }

      case "strConcat":
        // A VALUE: a concatenation node at 13 code units or more
        // (strings unit S2, ropes.ts) — `s += x` in a loop is linear.
        if (e.undefNaN !== undefined) {
          this.emitConcatOperandsNaNFenced(e, false);
        } else {
          this.walkValue(e.left);
          if (this.undefSlots && mayBeSlotUndef(e.left as WExpr)) this.emitStrUndefAsText();
          this.walkValue(e.right);
          if (this.undefSlots && mayBeSlotUndef(e.right as WExpr)) this.emitStrUndefAsText();
        }
        code.call(this.ropes.cat());
        this.emitPendingCheck(); // past the length limit: RangeError
        return;

      case "arrayLit": {
        if (e.type.kind !== "array") throw new Error("arrayLit with a non-array type");
        const info = this.vecInfoFor(e.type, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (e.holes === true) {
          // Unit U (SEMANTICS.md S119 (b)): an elision is a hole — raise
          // the module's holes flag before building.
          code.i32Const(1);
          code.globalSet(this.holesMadeGlobal());
        }
        const spreads = new Set(e.spreads ?? []);
        // Fast path — plain literals build the exact-size buffer straight
        // off the stack (array.new_fixed caps at 10000 operands).
        if (spreads.size === 0 && e.elems.length <= 10000) {
          code.i32Const(e.elems.length);
          for (const el of e.elems) this.walkValue(el);
          code.arrayNewFixed(info.bufType, e.elems.length);
          code.structNew(info.struct);
          return;
        }
        // Spread path: build incrementally IN SOURCE ORDER — a spread
        // copies its source's elements at ITS position, before later
        // element expressions run (JS-exact: [...xs, xs.push(9)] must not
        // see the push in the spread's copy).
        const vec = this.acquireScratch(this.vecs.vecRef(info));
        code.i32Const(0);
        code.i32Const(0);
        code.arrayNewDefault(info.bufType);
        code.structNew(info.struct);
        code.localSet(vec);
        e.elems.forEach((el, i) => {
          code.localGet(vec);
          this.walkValue(el);
          code.call(spreads.has(i) ? this.vecs.pushSpread(info) : this.vecs.pushOne(info));
        });
        code.localGet(vec);
        this.releaseScratch(this.vecs.vecRef(info), vec);
        return;
      }

      case "arrayNewLen": {
        if (e.type.kind !== "array") throw new Error("arrayNewLen with a non-array type");
        const info = this.vecInfoFor(e.type, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.length);
        code.call(this.vecs.newLen(info));
        // Board #174 (INC-27 U4): newLen leaves every slot at the element's
        // wasm default — a null ref for a union element — where JS reads
        // `undefined` from a mapper-less `Array.from<T>({ length })`. A union
        // element is filled with the unions' undefined instance, and an
        // `any[]` with the undefined box (a null dyn slot is a hole,
        // GH #214), so every read is Node's.
        if (e.type.elem.kind === "union" || dynElemHooks(() => this.dyn).owns(info)) {
          const vref = this.vecs.vecRef(info);
          const v = this.acquireScratch(vref);
          const i = this.acquireScratch(I32);
          code.localSet(v);
          code.i32Const(0);
          code.localSet(i);
          const breakPos = this.openBlock();
          const loopPos = this.openLoop();
          code.localGet(i);
          code.localGet(v);
          code.structGet(info.struct, LEN);
          code.i32GeS();
          this.brTo(breakPos, true);
          code.localGet(v);
          code.structGet(info.struct, BUF);
          code.localGet(i);
          this.vecs.emitUndef(code, info);
          code.arraySet(info.bufType);
          code.localGet(i);
          code.i32Const(1);
          code.i32Add();
          code.localSet(i);
          this.brTo(loopPos, false);
          this.close();
          this.close();
          code.localGet(v);
          this.releaseScratch(I32, i);
          this.releaseScratch(vref, v);
        }
        return;
      }

      case "arrayGet": {
        const at = e.arr.type;
        if (at.kind !== "array") throw new Error("arrayGet on a non-array receiver");
        const info = this.vecInfoFor(at, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (this.undefSlots && e.index.type.kind === "f64" && inInt32(this.rangeOf(e.index))) {
          // Perf unit P1: an int32-valued index, read as an i32.
          this.walkExpr(e.arr);
          this.walkI32Exact(e.index);
          const mark = (e.arr as { undefRecv?: string }).undefRecv;
          if ((mark === undefined || mark === "\0") && !this.recvProven(e.arr as WExpr)) {
            const vr = this.mapType(at, e.loc);
            if (vr !== null) {
              const ai = this.acquireScratch(I32);
              const ar = this.acquireScratch(vr);
              code.localSet(ai);
              code.localTee(ar);
              code.refIsNull();
              this.openIf();
              code.localGet(ai);
              code.f64ConvertI32S();
              code.call(this.undefIndexThrowHelper());
              this.emitUnwind();
              this.close();
              code.localGet(ar);
              code.localGet(ai);
              this.releaseScratch(vr, ar);
              this.releaseScratch(I32, ai);
            }
          }
          code.call(this.vecs.getOrUndefI32(info));
          return;
        }
        this.walkExpr(e.arr);
        this.walkExpr(e.index);
        // An array slot holding undefined, indexed: Node's catchable
        // TypeError "Cannot read properties of undefined (reading '<i>')",
        // the index evaluated first as V8 does (S119 (a)). A literal index
        // the lowerer marked was tested already (emitMarkedRecvCheck).
        const mark = (e.arr as { undefRecv?: string }).undefRecv;
        if (this.undefSlots && (mark === undefined || mark === "\0") && !this.recvProven(e.arr as WExpr) && e.index.type.kind === "f64") {
          const vr = this.mapType(at, e.loc);
          if (vr !== null) {
            const ai = this.acquireScratch(F64);
            const ar = this.acquireScratch(vr);
            code.localSet(ai);
            code.localTee(ar);
            code.refIsNull();
            this.openIf();
            code.localGet(ai);
            code.call(this.undefIndexThrowHelper());
            this.emitUnwind();
            this.close();
            code.localGet(ar);
            code.localGet(ai);
            this.releaseScratch(vr, ar);
            this.releaseScratch(F64, ai);
          }
        }
        if (this.undefSlots) {
          // Unit U (SEMANTICS.md S119): an index naming no element reads
          // undefined.
          code.call(this.vecs.getOrUndef(info));
          return;
        }
        code.call(this.vecs.get(info));
        return;
      }

      case "arrIntrinsic":
        this.emitArrIntrinsic(e);
        return;

      case "mapNew": {
        if (e.type.kind !== "map") throw new Error("mapNew with a non-map type");
        const info = this.mapInfoFor(e.type, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (e.seed === undefined || e.seed.length === 0) {
          code.call(this.maps.new_(info));
          return;
        }
        // Construct empty + set() each pair in SOURCE order (a repeated
        // key overwrites — set()'s own contract already gives "first
        // position wins, last write wins" for free, matching Node).
        const mapRef = this.maps.mapRef(info);
        const mp = this.acquireScratch(mapRef);
        code.call(this.maps.new_(info));
        code.localSet(mp);
        for (const pair of e.seed) {
          code.localGet(mp);
          this.walkExpr(pair.key);
          this.walkExpr(pair.value);
          code.call(this.maps.set(info));
        }
        code.localGet(mp);
        this.releaseScratch(mapRef, mp);
        return;
      }

      case "mapIntrinsic":
        this.emitMapIntrinsic(e);
        return;

      case "setNew": {
        if (e.type.kind !== "set") throw new Error("setNew with a non-set type");
        const info = this.mapInfoFor(e.type, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (e.seed === undefined) {
          code.call(this.maps.new_(info));
          return;
        }
        const seedType = e.seed.type;
        if (seedType.kind !== "array") throw new Error("setNew seed is not an array");
        const vecInfo = this.vecInfoFor(seedType, e.loc);
        if (vecInfo === null) {
          code.unreachable();
          return;
        }
        const mapRef = this.maps.mapRef(info);
        const mp = this.acquireScratch(mapRef);
        code.call(this.maps.new_(info));
        code.localSet(mp);
        code.localGet(mp);
        this.walkExpr(e.seed);
        code.call(this.maps.addAll(info, vecInfo.struct, (c) => emitVecRead(c, vecInfo, dynElemHooks(() => this.dyn), "get")));
        code.localGet(mp);
        this.releaseScratch(mapRef, mp);
        return;
      }

      case "setIntrinsic":
        this.emitSetIntrinsic(e);
        return;

      case "tupleOpen":
      case "tupleLength":
      case "tupleCheck":
        if (e.tuple.type.kind !== "record") throw new Error(`${e.kind} of a non-tuple`);
        this.walkExpr(e.tuple);
        if (e.kind === "tupleLength") this.emitUndefRecvFence(e.tuple, "length", code);
        this.emitTupleOp(e.kind, e.tuple.type.shapeId, e.loc);
        return;

      case "recordLit": {
        if (e.type.kind !== "record") throw new Error("recordLit with a non-record type");
        const info = this.recordInfo(e.type.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        // A tuple that can open, written out in order: like an array
        // literal's, its elements go straight from the stack into the new
        // struct.
        if (info.tuple && info.open !== null && e.fields.every((f, i) => f.name === String(i) && f.drop !== true && f.overflow !== true)) {
          this.emitTupleOpenHeader(code, info.open);
          for (const f of e.fields) {
            this.walkValue(f.value);
            this.emitNoteExplicitUndef(f.value as WExpr, f.value.type, e.loc);
          }
          code.structNew(info.open.ext);
          return;
        }
        // Allocate with defaults, fill in SOURCE order (JS evaluation
        // order) — canonical struct layout never reorders effects.
        const recRef: ValType = { kind: "ref", nullable: true, typeIndex: recordAllocStruct(info) };
        const rec = this.acquireScratch(recRef);
        emitRecordNewDefault(code, info);
        code.localSet(rec);
        if (info.overflow !== null) {
          // Hybrid shape: the overflow map is ALWAYS a fresh empty map at
          // construction (as the deleted C runtime did), set
          // BEFORE any field value evaluates (allocation itself has no
          // observable effects, so this is safe ahead of source order —
          // increment-17 stage A's mapNew seed-pair contract: "construct
          // empty, then interleave writes"). The field's declared wasm
          // type is nullable (structNewDefault needs every field
          // defaultable, and a non-nullable ref never is) — this write is
          // what keeps it non-null in practice for every later read.
          code.localGet(rec);
          code.call(this.maps.new_(info.overflow));
          code.structSet(info.struct, info.fieldIndex.size);
        }
        for (const f of e.fields) {
          if (f.drop === true) {
            // The mapping dropped this field: the expression still runs
            // in its source-order slot; nothing stores.
            this.walkExpr(f.value);
            if (f.value.type.kind !== "void") code.drop();
            continue;
          }
          if (f.overflow === true) {
            // An undeclared key of a hybrid shape — insert into the
            // overflow map in list order, interleaved with declared
            // writes (nodes.ts's recordLit doc: "one list keeps JS
            // source-order evaluation").
            if (info.overflow === null) {
              throw new Error(`wasm emitter bug: recordLit overflow field ${f.name} on non-hybrid shape ${e.type.shapeId}`);
            }
            code.localGet(rec);
            code.structGet(info.struct, info.fieldIndex.size);
            this.pushStrLit(f.name);
            this.walkExpr(f.value);
            code.call(this.maps.set(info.overflow));
            continue;
          }
          if (!recordHasField(info, f.name)) throw new Error(`recordLit field ${f.name} not on shape ${e.type.shapeId}`);
          code.localGet(rec);
          this.walkValue(f.value);
          this.emitNoteExplicitUndef(f.value as WExpr, f.value.type, e.loc);
          emitRecordFieldInit(code, info, f.name);
        }
        code.localGet(rec);
        this.releaseScratch(recRef, rec);
        return;
      }

      case "recordGet": {
        const info = this.recordInfo(e.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (!recordHasField(info, e.field)) throw new Error(`recordGet field ${e.field} not on shape ${e.shapeId}`);
        const closed = info.tuple ? this.closedTupleSlot(e.obj as WExpr) : null;
        if (closed !== null && info.tuple && info.open !== null) {
          code.localGet(closed);
          this.emitTupleClosedGet(code, info.open, e.field);
          return;
        }
        this.walkExpr(e.obj);
        if (e.spreadCopy === true && this.undefSlots && !this.recvProven(e.obj as WExpr)) {
          // `{ ...r }` over a slot holding undefined copies nothing: JS's
          // spread ignores undefined, so the field is a missing key
          // (SEMANTICS.md S119 (i)).
          const rt = this.mapType(e.obj.type, e.loc);
          const ft = this.mapType(e.type, e.loc);
          if (rt === null || ft === null) {
            code.unreachable();
            return;
          }
          const o = this.acquireScratch(rt);
          code.localTee(o);
          code.refIsNull();
          this.openIfResult(ft);
          if (this.undefMarksLive) {
            code.i32Const(1);
            code.globalSet(this.undefFlag("missing"));
          }
          this.emitSlotUndef(e.type, e.loc);
          code.else_();
          code.localGet(o);
          emitRecordFieldGet(code, info, e.field);
          this.close();
          this.releaseScratch(rt, o);
          return;
        }
        this.emitUndefRecvFence(e.obj, e.field, code);
        if (info.tuple) this.emitTupleGetInline(info, e.field, e.single === true);
        else emitRecordFieldGet(code, info, e.field);
        return;
      }

      case "recordKeyGet": {
        const objT = e.obj.type;
        if (objT.kind !== "record") throw new Error("recordKeyGet on a non-record receiver");
        const helper = this.recordKeyGetHelper(objT.shapeId, e.type, e.overflowOnly === true, e.loc);
        if (helper === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.obj);
        this.walkExpr(e.key);
        code.call(helper);
        return;
      }

      case "recordOrder": {
        // GH #132: the order slot, or the fast path's undefined (null).
        const info = this.recordInfo(e.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (info.order === null) {
          this.walkExpr(e.obj);
          code.drop();
          if (e.hi === true) code.f64Const(0);
          else this.emitSlotUndef(e.type, e.loc);
          return;
        }
        this.walkExpr(e.obj);
        const slot = info.order.of(e.kind, e.hi === true);
        if (this.lateOptional && !this.recvProven(e.obj as WExpr)) {
          // The lowering proved the record there (record-order/held.ts):
          // this is the last guard, should the proof be wrong. A missing one
          // is not on the fast path: that would give it its type's keys.
          const rt = this.mapType(e.obj.type, e.loc);
          if (rt === null) {
            code.unreachable();
            return;
          }
          const o = this.acquireScratch(rt);
          code.localTee(o);
          code.refIsNull();
          this.openIf();
          this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, MISSING_ORDER_STOP));
          this.close();
          code.localGet(o);
          code.structGet(info.struct, slot);
          this.releaseScratch(rt, o);
          return;
        }
        code.structGet(info.struct, slot);
        return;
      }

      case "recordOvfKeys": {
        const objT = e.obj.type;
        if (objT.kind !== "record") throw new Error("recordOvfKeys on a non-record receiver");
        const info = this.recordInfo(objT.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (info.overflow === null) throw new Error(`emitter bug: recordOvfKeys on non-hybrid shape ${objT.shapeId}`);
        if (e.type.kind !== "array") throw new Error("recordOvfKeys result is not an array");
        const vecInfo = this.vecInfoFor(e.type, e.loc);
        if (vecInfo === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.obj);
        // An attribute-carrying record lists its enumerable keys unless
        // the node asks for all of them (assembler/extras/attr-keys.ts).
        const shape = this.recordShapes.get(objT.shapeId)!;
        const attrs = e.all !== true && this.recordAttrSlot(shape) !== null;
        const recT = { kind: "ref" as const, nullable: true, typeIndex: info.struct };
        const rec = attrs ? this.acquireScratch(recT) : -1;
        if (attrs) code.localTee(rec);
        code.structGet(info.struct, info.fieldIndex.size);
        code.call(this.maps.keysJsOrder(info.overflow, vecInfo.struct, vecInfo.bufType));
        if (attrs) {
          this.emitVisibleOvfKeys(code, vecInfo, shape, info.struct, () => code.localGet(rec));
          this.releaseScratch(recT, rec);
        }
        if (e.part !== undefined) code.call(this.ovfKeysPartHelper(vecInfo, e.part));
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprCollections: (typeof exprCollectionsPart)["walkExprCollections"];
  }
}
