/* Assembler part: dynamic-keyed record access. The read and write helper
 * per shape, the surfacing of a read value, and the TypeError of a
 * fixed-shape write's missing key.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, isUnitType, typeEquals, typeKey } from "../../../../ir/nodes.js";
import { keyedReadSurface } from "../../../../ir/keyed-read-surface.js";
import { Code } from "../../code.js";
import { emitRecordFieldGet, emitRecordFieldSet } from "./fields.js";
import { I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const recordKeyedAccessPart = {
  /** Surfaces a value of type `vt` (already on the stack via `pushRaw`)
   * as the target type `t`. WHICH conversion applies is the IR's rule
   * (keyed-read-surface.ts — the frontend and the validator ask the same
   * one): IDENTITY when they already agree, a `dynFrom` conversion when
   * `t` is `dyn`, a re-tag when `vt` is a union each arm of which is one
   * of `t`'s, or an arm-into-union wrap when `t` is a union `vt` is one
   * arm of. This method owns only the codegen of each. Shared by
   * recordKeyGetHelper (a declared field or an overflow hit) — mirrors C's
   * inline `surface` closure in `recordKeyGetHelper`
   * (emit-walkers.ts:1785-1804) exactly. `ok` (the caller's success flag)
   * goes false on an out-of-tier conversion; nothing after that point
   * matters, since the caller discards the half-built body via
   * `walkerDead`. */
  emitKeyedReadSurface(c: Code, vt: IrType, t: IrType, loc: SrcLoc | undefined, pushRaw: () => void, fail: () => void): void {
    const how = keyedReadSurface(vt, t, (id) => this.unionDef(id).arms);
    if (how === null) throw new Error(`emitter bug: keyed read cannot surface ${typeKey(vt)} as ${typeKey(t)}`);
    switch (how.kind) {
      case "same":
        pushRaw();
        return;
      case "dyn": {
        const inner = this.dynFromHelper(vt, loc);
        if (inner === null) {
          fail();
          return;
        }
        pushRaw();
        c.call(inner);
        return;
      }
      case "retag": {
        // The box re-tagged, its payload passed on (GH #773).
        if (vt.kind !== "union" || t.kind !== "union") throw new Error(`emitter bug: keyed read re-tag of ${typeKey(vt)} as ${typeKey(t)}`);
        const def = this.unionDef(t.unionId);
        const from = this.unionDef(vt.unionId).arms;
        if (from.some((a, i) => !isUnitType(a) && this.unionArmStruct(t.unionId, how.tags[i]!, loc) === null)) {
          fail();
          return;
        }
        const toTag = (a: IrType): number => def.arms.findIndex((x) => typeEquals(x, a));
        const retag = this.unions.retag(vt.unionId, from, t.unionId, toTag, (x) => this.mapTypeSoft(x),
          (tTag) => this.unionClasses.refine(t.unionId, def.arms, tTag));
        pushRaw();
        c.call(retag);
        return;
      }
      case "arm": {
        if (t.kind !== "union") throw new Error(`emitter bug: keyed read arm wrap into ${typeKey(t)}`);
        const def = this.unionDef(t.unionId);
        const st = this.unionArmStruct(t.unionId, how.tag, loc);
        if (st === null) {
          fail();
          return;
        }
        pushRaw();
        this.emitSlotBox(c, t.unionId, def.arms, how.tag, st);
        return;
      }
    }
  },

  /** %w.rkg.<n> — the dynamic-keyed record READ helper for one (shape,
   * result type[, overflowOnly]): `(record, key) -> T`. Declared fields
   * answer FIRST (a string-switch — field access exactness is preserved:
   * a declared name always answers from the struct slot), skipped
   * entirely when `overflowOnly` (a literal key that names no declared
   * field), then the overflow map on index-signature shapes. A MISSING
   * key answers the undefined dyn singleton (T dyn), the undefined arm
   * (T undefined-armed union), or TRAPS (S003's array-OOB stance — the
   * checker claimed T and no undefined is representable; on declared-
   * only shapes tsc's keyof check makes this unreachable without an `as`
   * smuggle, nodes.ts:4431-4433). Never THROWS (may-throw.ts has no
   * recordKeyGet case) — a trap stands in for the type-unsound smuggle
   * that alone can reach it, same S003 bridge every other OOB trap uses. */
  recordKeyGetHelper(shapeId: string, t: IrType, overflowOnly: boolean, loc: SrcLoc | undefined): number | null {
    const key = `${shapeId}|${typeKey(t)}${overflowOnly ? "|ovf" : ""}`;
    const hit = this.recordKeyGetFns.get(key);
    if (hit !== undefined) return hit;
    const shape = this.recordShapes.get(shapeId);
    if (shape === undefined) throw new Error(`emitter bug: keyed read of unknown shape ${shapeId}`);
    const info = this.recordInfo(shapeId, loc, false);
    const resultVal = this.mapType(t, loc);
    if (info === null || resultVal === null) return null;
    const recVal: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
    const idx = this.mb.declareFunc(this.mb.funcType([recVal, this.strRef], [resultVal]), `%w.rkg.${this.recordKeyGetFns.size}`);
    this.recordKeyGetFns.set(key, idx);
    const c = new Code();
    const R = 0;
    const K = 1;
    let n = 2;
    const locals: ValType[] = [];
    let ok = true;
    const fail = (): void => {
      ok = false;
    };

    if (!overflowOnly) {
      for (const f of shape.fields) {
        c.localGet(K);
        this.pushStrLitInto(c, f.name);
        c.call(this.strEqHelper());
        c.ifVoid();
        this.emitKeyedReadSurface(c, f.type, t, loc, () => {
          c.localGet(R);
          emitRecordFieldGet(c, info, f.name);
        }, fail);
        c.return_();
        c.end();
        if (!ok) return this.walkerDead(idx);
      }
    }
    if (shape.indexValue !== undefined) {
      if (info.overflow === null) throw new Error(`emitter bug: shape ${shapeId} has an index signature but recordInfo built no overflow`);
      const FOUND = n++;
      const VAL = n++;
      locals.push(I32, info.overflow.valVal);
      c.localGet(R);
      c.structGet(info.struct, info.fieldIndex.size);
      c.localGet(K);
      c.call(this.maps.get(info.overflow));
      c.localSet(VAL);
      c.localSet(FOUND);
      c.localGet(FOUND);
      c.ifVoid();
      this.emitKeyedReadSurface(c, shape.indexValue, t, loc, () => c.localGet(VAL), fail);
      c.return_();
      c.end();
      if (!ok) return this.walkerDead(idx);
    }
    // The miss path: dyn's own undefined singleton, an undefined-armed
    // union's interned unit instance, or a trap — never a throw.
    if (t.kind === "dyn") {
      c.globalGet(this.dyn.undefinedGlobal());
    } else if (t.kind === "union") {
      c.globalGet(this.unions.undefGlobal());
    } else if (this.undefSlots) {
      // Unit U (SEMANTICS.md S119): the plain slot's own undefined —
      // Node's answer for a key the record does not have.
      this.emitSlotUndef(t, loc, c);
    } else {
      c.unreachable();
    }
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  /** The catchable TypeError a fixed-shape (no index signature) write's
   * key MISS throws: `"Cannot add property '<key>' to a fixed-shape
   * object"`, `k` interpolated at RUNTIME (the message is dynamic; the
   * prefix/suffix are literals, concatenated). MEASURED against the C
   * lane directly, before N4 deleted it (Node has no analogous behavior
   * at all here — JS would silently ADD the property — so the C lane's
   * own inherited behavior was the match target, per the standing rule
   * for invented divergences with no Node witness):
   * `box.setUnchecked("nope", ...)` on a `createMockable`-shaped fixed
   * record threw exactly `TypeError: Cannot add property 'nope' to a
   * fixed-shape object` on the C lane, uncaught in Node (see
   * SEMANTICS.md for the
   * registered entry). Sets the pending-exception cell; the CALLER
   * unwinds (recordKeySetHelper's own body has nothing left to do after
   * this — a void function's implicit end is the return). */
  emitRecordKeyMiss(c: Code, K: number): void {
    // GH #86 review (SEMANTICS.md S033, S122): Node adds the property, so
    // the miss is a tsinter limit — it ENDS the program.
    this.emitFenceFatal(c, (cc) => {
      this.pushStrLitInto(cc, "Cannot add property '");
      cc.localGet(K);
      cc.call(this.concatHelper());
      this.pushStrLitInto(cc, "' to a fixed-shape object");
      cc.call(this.concatHelper());
    });
  },

  /** %w.rks.<n> — the dynamic-keyed record WRITE helper for one shape:
   * `(record, key, V) -> ()`. `V`'s wasm type is `iv` — the shape's OWN
   * index-signature value type, or (a signature-free shape whose
   * declared fields all share exactly one type — the "mockable module"
   * uniform-dispatch pattern the frontend also lowers to recordKeySet,
   * confirmed reachable via tests/corpus/2470-mockable-module-shape.js;
   * nodes.ts:1193's "index-signature shapes only" doc comment underclaims
   * this second path) the first declared field's type. A declared key
   * writes THROUGH to its struct slot: when `iv.kind === "dyn"` AND the
   * shape has a real index signature, `V` itself arrives as `dyn` and
   * EVERY declared field validates its OWN type out of it via dynCheck
   * (a mismatch throws the catchable TypeError, field untouched — JS
   * would store anything, the documented S009-adjacent divergence);
   * otherwise `typeEquals(f.type, iv)` holds by the frontend's
   * consistency guarantee and the store is direct, no conversion. An
   * undeclared key inserts/replaces in the overflow map (index-signature
   * shapes) or throws `emitRecordKeyMiss` (signature-free shapes — the
   * monomorphic-struct divergence, measured above). MAY THROW exactly
   * when may-throw.ts's recordKeySet case says: not `overflowOnly`, and
   * either the shape is signature-free or its index value is dyn with at
   * least one declared field to validate. WasmGC deletes every RC
   * release the C reference does on a replaced/rejected value — real GC,
   * nothing here retains or releases. */
  recordKeySetHelper(shapeId: string, loc: SrcLoc | undefined): number | null {
    const hit = this.recordKeySetFns.get(shapeId);
    if (hit !== undefined) return hit;
    const shape = this.recordShapes.get(shapeId);
    if (shape === undefined) throw new Error(`emitter bug: keyed write of unknown shape ${shapeId}`);
    const info = this.recordInfo(shapeId, loc, false);
    if (info === null) return null;
    const iv = shape.indexValue ?? shape.fields[0]?.type;
    if (iv === undefined) throw new Error(`emitter bug: keyed write on field-free non-overflow shape ${shapeId}`);
    const ivVal = this.mapType(iv, loc);
    if (ivVal === null) return null;
    const recVal: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
    const idx = this.mb.declareFunc(this.mb.funcType([recVal, this.strRef, ivVal], []), `%w.rks.${this.recordKeySetFns.size}`);
    this.recordKeySetFns.set(shapeId, idx);
    const c = new Code();
    const R = 0;
    const K = 1;
    const V = 2;
    let n = 3;
    const locals: ValType[] = [];
    let ok = true;
    // A validated declared field needs V to arrive as dyn (the whole
    // function's OWN parameter type) — checked once, not per field: if
    // iv.kind isn't dyn, or there's no real index signature, every field
    // strictly equals iv by the frontend's guarantee and stores directly.
    const validate = iv.kind === "dyn" && shape.indexValue !== undefined;

    for (const f of shape.fields) {
      c.localGet(K);
      this.pushStrLitInto(c, f.name);
      c.call(this.strEqHelper());
      c.ifVoid();
      if (validate) {
        const inner = this.dynCheckHelper(f.type, loc);
        if (inner === null) {
          ok = false;
        } else {
          const fVal = this.mapType(f.type, loc);
          if (fVal === null) throw new Error(`emitter bug: dynCheckHelper succeeded but mapType failed for ${typeKey(f.type)}`);
          const nv = n++;
          locals.push(fVal);
          c.localGet(V);
          this.dyn.pushPathKey(c, (x) => x.refNull(this.dyn.pathT()), (x) => this.pushStrLitInto(x, f.name));
          c.call(inner);
          c.localSet(nv);
          this.emitWalkerPending(c, null);
          c.localGet(R);
          c.localGet(nv);
          emitRecordFieldSet(c, info, f.name);
          if (this.storeMayCreateKey(info, shapeId, f.type, null)) this.emitKeyStored(c, info, shapeId, f.name, f.type, R, nv);
        }
      } else {
        c.localGet(R);
        c.localGet(V);
        emitRecordFieldSet(c, info, f.name);
        if (this.storeMayCreateKey(info, shapeId, f.type, null)) this.emitKeyStored(c, info, shapeId, f.name, f.type, R, V);
      }
      c.return_();
      c.end();
      if (!ok) return this.walkerDead(idx);
    }

    if (shape.indexValue !== undefined) {
      if (info.overflow === null) throw new Error(`emitter bug: shape ${shapeId} has an index signature but recordInfo built no overflow`);
      c.localGet(R);
      c.structGet(info.struct, info.fieldIndex.size);
      c.localGet(K);
      c.localGet(V);
      c.call(this.maps.set(info.overflow));
    } else {
      this.emitRecordKeyMiss(c, K);
    }
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitKeyedReadSurface: (typeof recordKeyedAccessPart)["emitKeyedReadSurface"];
    recordKeyGetHelper: (typeof recordKeyedAccessPart)["recordKeyGetHelper"];
    emitRecordKeyMiss: (typeof recordKeyedAccessPart)["emitRecordKeyMiss"];
    recordKeySetHelper: (typeof recordKeyedAccessPart)["recordKeySetHelper"];
  }
}
