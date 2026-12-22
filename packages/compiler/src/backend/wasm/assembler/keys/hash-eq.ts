/* Assembler part: object keys (docs/design/object-keys.md). The
 * interned key-helper definer, the lazily assigned identity hash
 * (idh), and the hash and equality helpers of the scalar, string,
 * reference and typed-array-view key kinds.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, typeKey, RUNTIME_ERROR_CLASSES } from "../../../../ir/nodes.js";
import { VEC_IDH } from "../../vec/layout.js";
import { MAP_IDH } from "../../map/layout.js";
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import { valKey } from "../code-helpers.js";
import { ERR_IDH, EQ_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const keysHashEqPart = {
  keyFn(name: string, params: ValType[], locals: ValType[], body: (c: Code) => void): number {
    const hit = this.keyFns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, [I32]), `%w.key.${name}`);
    this.keyFns.set(name, idx);
    const c = new Code();
    body(c);
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  idhCounter(): number {
    this.idhCounterG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.idhCounterG;
  },

  /** Where `t`'s identity-hash slot lives, or null (a constant-hash kind). */
  idhSlotOf(t: IrType): { struct: number; field: number } | null {
    switch (t.kind) {
      case "record": {
        const info = this.recordInfo(t.shapeId, undefined, true);
        return info !== null && info.idh !== null ? { struct: info.struct, field: info.idh } : null;
      }
      case "array": {
        if (!this.idKeys) return null;
        const info = this.vecInfoFor(t, undefined);
        return info === null ? null : { struct: info.struct, field: VEC_IDH };
      }
      case "object": {
        if (RUNTIME_ERROR_CLASSES.has(t.className) || this.classes.errorRooted(t.className)) {
          if (!this.idKeys) return null;
          return { struct: this.exc().errT, field: ERR_IDH };
        }
        const info = this.classes.info(t.className, undefined, true);
        return info !== null && info.idh !== undefined ? { struct: info.struct, field: info.idh } : null;
      }
      case "map":
      case "set": {
        if (!this.maps.idSlot) return null;
        const info = this.mapInfoFor(t, undefined, true);
        return info === null ? null : { struct: info.struct, field: MAP_IDH };
      }
      default:
        return null;
    }
  },

  /** Pushes the identity hash of the ref in local `L` (typed as `slot`'s
   * struct or a subtype), assigning it on first use. `H` is i32 scratch.
   * The counter wraps after 2^32 assignments (i32.add): ids then repeat
   * (never 0, which means "unassigned": the wrap skips it, so an object's
   * hash never changes once read).
   * Repeats are only hash collisions — equality never reads the slot — so a
   * wrap costs probe length, never correctness. */
  emitIdhRead(c: Code, slot: { struct: number; field: number }, L: number, H: number): void {
    c.localGet(L);
    c.structGet(slot.struct, slot.field);
    c.localTee(H);
    c.i32Eqz();
    c.ifVoid();
    c.globalGet(this.idhCounter());
    c.i32Const(1);
    c.i32Add();
    c.localTee(H);
    // 0 means "unassigned": a wrapped counter skips it.
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(1);
    c.localSet(H);
    c.end();
    c.localGet(H);
    c.globalSet(this.idhCounter());
    c.localGet(L);
    c.localGet(H);
    c.structSet(slot.struct, slot.field);
    c.end();
    c.localGet(H);
  },

  /** `%w.key.idh:<type>(ref) -> i32` — an object key's identity hash. */
  keyIdHashFn(t: IrType, val: ValType): number {
    const slot = this.idhSlotOf(t);
    return this.keyFn(`idh:${slot === null ? "const" : typeKey(t)}`, [slot === null ? EQ_REF : val], [I32], (c) => {
      if (slot === null) {
        c.i32Const(0x2545f491);
        return;
      }
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      this.emitIdhRead(c, slot, 0, 1);
    });
  },

  keyRefEqFn(val: ValType): number {
    return this.keyFn(`refEq:${valKey(val)}`, [val, val], [], (c) => {
      c.localGet(0);
      c.localGet(1);
      c.refEq();
    });
  },

  /** `===` of two reference keys of type `t`. */
  keyEqFn(t: IrType, val: ValType): number {
    if (t.kind === "func") return this.keyFuncEqFn(val);
    if (t.kind === "bytes" && this.objectStreamsLive) return this.bytesText.sameFn();
    return this.keyRefEqFn(val);
  },

  /** A function key compares as `===` does: through the board-#89
   * identity unwrap (an adapted closure is its original). */
  keyFuncEqFn(val: ValType): number {
    return this.keyFn(`fnEq:${valKey(val)}`, [val, val], [], (c) => {
      c.localGet(0);
      c.call(this.universalUnwrapFn());
      c.localGet(1);
      c.call(this.universalUnwrapFn());
      c.refEq();
    });
  },

  keyI32EqFn(): number {
    return this.keyFn("i32Eq", [I32, I32], [], (c) => {
      c.localGet(0);
      c.localGet(1);
      c.i32Eq();
    });
  },

  keyBoolHashFn(): number {
    return this.keyFn("boolHash", [I32], [], (c) => c.localGet(0));
  },

  /** `%w.key.f64Hash(n)` — consistent with SameValueZero: every NaN one
   * hash, -0 with +0. */
  keyF64HashFn(): number {
    return this.keyFn("f64Hash", [F64], [], (c) => {
      c.localGet(0);
      c.localGet(0);
      c.f64Ne();
      c.ifVoid();
      c.i32Const(0x7ff80000);
      c.return_();
      c.end();
      c.localGet(0);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.i64ReinterpretF64();
      c.i64Const(-7046029254386353131n);
      c.i64Mul();
      c.i64Const(32n);
      c.i64ShrU();
      c.i32WrapI64();
    });
  },

  /** `%w.key.strHash(s)` — a polynomial hash over the code units (any
   * string value: flattened first). */
  keyStrHashFn(): number {
    const S = 1;
    const L = 2;
    const I = 3;
    const ACC = 4;
    return this.keyFn("strHash", [EQ_REF], [{ kind: "ref", nullable: true, typeIndex: this.strType }, I32, I32, I32], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(0);
      this.emitFlat(c);
      c.localTee(S);
      c.arrayLen();
      c.localSet(L);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(ACC);
      c.i32Const(31);
      c.i32Mul();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.i32Add();
      c.localSet(ACC);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ACC);
    });
  },

  /** `%w.key.viewTokHash(sig, token)` — declared on first use, its body
   * built once every function is walked (finalizeKeyViewHash). */
  keyViewTokHashFn(): number {
    this.viewTokHashIdx ??= this.mb.declareFunc(this.mb.funcType([I32, EQ_REF], [I32]), "%w.key.viewTokHash");
    return this.viewTokHashIdx;
  },

  finalizeKeyViewHash(): void {
    if (this.viewTokHashIdx === null) return;
    const c = new Code();
    for (const [sig, t] of this.viewSigTypes) {
      const slot = this.idhSlotOf(t);
      const val = this.mapTypeSoft(t);
      if (slot === null || val.kind !== "ref") continue;
      c.localGet(0);
      c.i32Const(sig);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      c.refCast(slot.struct);
      c.call(this.keyIdHashFn(t, val));
      c.return_();
      c.end();
    }
    c.i32Const(0x2545f491);
    this.mb.setBody(this.viewTokHashIdx, [], c.bytes());
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    keyFn: (typeof keysHashEqPart)["keyFn"];
    idhCounter: (typeof keysHashEqPart)["idhCounter"];
    idhSlotOf: (typeof keysHashEqPart)["idhSlotOf"];
    emitIdhRead: (typeof keysHashEqPart)["emitIdhRead"];
    keyIdHashFn: (typeof keysHashEqPart)["keyIdHashFn"];
    keyEqFn: (typeof keysHashEqPart)["keyEqFn"];
    keyRefEqFn: (typeof keysHashEqPart)["keyRefEqFn"];
    keyFuncEqFn: (typeof keysHashEqPart)["keyFuncEqFn"];
    keyI32EqFn: (typeof keysHashEqPart)["keyI32EqFn"];
    keyBoolHashFn: (typeof keysHashEqPart)["keyBoolHashFn"];
    keyF64HashFn: (typeof keysHashEqPart)["keyF64HashFn"];
    keyStrHashFn: (typeof keysHashEqPart)["keyStrHashFn"];
    keyViewTokHashFn: (typeof keysHashEqPart)["keyViewTokHashFn"];
    finalizeKeyViewHash: (typeof keysHashEqPart)["finalizeKeyViewHash"];
  }
}
