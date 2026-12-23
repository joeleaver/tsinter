/* Assembler part: object keys over dyn and union values. Their hash,
 * SameValueZero normalization and equality helpers.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, isUnitType } from "../../../../ir/nodes.js";
import { VEC_IDH } from "../../vec/layout.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, VIEW_SIG, VIEW_TOKEN, OBJ_IDH } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { UNDEF_UNION_TAG } from "../../undef.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const keysDynUnionPart = {
  /** `%w.key.dynHash(d)` — a dynamic key's hash, consistent with svZero:
   * primitives by value, a view by its token's identity hash, a plain
   * object or array by its payload's, everything else one constant. */
  keyDynHashFn(): number {
    const dynT = this.dyn.dynT();
    const K = 1;
    const H = 2;
    const O = 3;
    const A = 4;
    const objRef = this.dyn.objRef();
    const arrRef = this.dyn.arrRef();
    return this.keyFn("dynHash", [this.dyn.dynRef()], [I32, I32, objRef, arrRef], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(DK.UNDEF);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.BOOL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.call(this.keyF64HashFn());
      c.return_();
      c.end();
      if (this.bigModule) {
        // by value
        c.localGet(K);
        c.i32Const(DK.BIGINT);
        c.i32Eq();
        c.ifVoid();
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.refCast(this.big.bigType);
        c.call(this.big.hash());
        c.return_();
        c.end();
      }
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.strType);
      c.call(this.keyStrHashFn());
      c.return_();
      c.end();
      if (this.unknownViewKeys.size > 0) {
        // Some view may show a copy (jsView `identity`): every object has
        // one hash, so that strictEq is asked, and stops by name there.
        for (const [i, kind] of [DK.UNDEF, DK.NULL, DK.SYMBOL, DK.FUNC].entries()) {
          c.localGet(K);
          c.i32Const(kind);
          c.i32Eq();
          if (i > 0) c.i32Or();
        }
        c.ifResult(I32);
        c.localGet(K);
        c.else_();
        c.i32Const(DK.OBJ);
        c.end();
        c.return_();
      }
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      // A view: its token's identity (strictEq compares tokens).
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refTest(this.dyn.viewT());
      c.ifVoid();
      this.dyn.viewField(c, (x) => x.localGet(0), VIEW_SIG);
      this.dyn.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
      c.call(this.keyViewTokHashFn());
      c.return_();
      c.end();
      if (this.idKeys) {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.refTest(this.dyn.objT());
        c.ifVoid();
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.refCast(this.dyn.objT());
        c.localSet(O);
        this.emitIdhRead(c, { struct: this.dyn.objT(), field: OBJ_IDH }, O, H);
        c.return_();
        c.end();
        if (arrRef.kind === "ref") {
          c.localGet(0);
          c.structGet(dynT, DYN_REF);
          c.refTest(arrRef.typeIndex);
          c.ifVoid();
          c.localGet(0);
          c.structGet(dynT, DYN_REF);
          c.refCast(arrRef.typeIndex);
          c.localSet(A);
          this.emitIdhRead(c, { struct: arrRef.typeIndex, field: VEC_IDH }, A, H);
          c.return_();
          c.end();
        }
      }
      c.end();
      c.localGet(K);
    });
  },

  /** `%w.key.dynNorm(d)` — a dynamic -0 key is stored as +0. */
  keyDynNormFn(): number {
    const name = "dynNorm";
    const hit = this.keyFns.get(name);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef], [dynRef]), `%w.key.${name}`);
    this.keyFns.set(name, idx);
    const c = new Code();
    const dynT = this.dyn.dynT();
    c.localGet(0);
    c.refIsNull();
    c.ifVoid();
    c.localGet(0);
    c.return_();
    c.end();
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.NUM);
    c.i32Eq();
    c.ifVoid();
    c.localGet(0);
    c.structGet(dynT, DYN_NUM);
    c.f64Const(0);
    c.f64Eq();
    c.ifVoid();
    this.dyn.boxSureNum(c, (x) => x.f64Const(0));
    c.return_();
    c.end();
    c.end();
    c.localGet(0);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%w.key.ueq:<id>` — SameValueZero over a union: strict equality OR
   * SameValue (the one pair strict equality misses is NaN, NaN). */
  keyUnionEqFn(unionId: string, loc: SrcLoc | undefined): number | null {
    const eq = this.unionEqHelper(unionId, false, loc);
    const sv = this.unionEqHelper(unionId, true, loc);
    if (eq === null || sv === null) return null;
    const base = this.unions.baseRef();
    return this.keyFn(`ueq:${unionId}`, [base, base], [], (c) => {
      c.localGet(0);
      c.localGet(1);
      c.call(eq);
      c.localGet(0);
      c.localGet(1);
      c.call(sv);
      c.i32Or();
    });
  },

  /** `%w.key.uhash:<id>` — per arm: primitives by value, object arms by
   * their identity hash, unit arms by tag. */
  keyUnionHashFn(unionId: string, loc: SrcLoc | undefined): number | null {
    const def = this.unionDef(unionId);
    const arms: { tag: number; arm: IrType; st: number; val: ValType }[] = [];
    for (let i = 0; i < def.arms.length; i++) {
      const arm = def.arms[i]!;
      if (isUnitType(arm)) continue;
      const st = this.unionArmStruct(unionId, i, loc);
      const val = this.mapType(arm, loc);
      if (st === null || val === null) return null;
      arms.push({ tag: i, arm, st, val });
    }
    const base = this.unions.baseRef();
    return this.keyFn(`uhash:${unionId}`, [base], [I32], (c) => {
      const TAG = 1;
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(UNDEF_UNION_TAG);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(this.unions.base(), 0);
      c.localSet(TAG);
      for (const { tag, arm, st, val } of arms) {
        c.localGet(TAG);
        c.i32Const(tag);
        c.i32Eq();
        c.ifVoid();
        c.localGet(0);
        c.refCast(st);
        c.structGet(st, 1);
        if (arm.kind === "f64") c.call(this.keyF64HashFn());
        else if (arm.kind === "string") c.call(this.keyStrHashFn());
        else if (arm.kind === "bigint") c.call(this.big.hash());
        else if (arm.kind === "bool") {
          // the payload is the i32 itself
        } else c.call(this.keyIdHashFn(arm, val));
        c.return_();
        c.end();
      }
      c.localGet(TAG);
    });
  },

  /** `%w.key.unorm:<id>` — a union's -0 number arm is stored as +0; null
   * when the union has no number arm. */
  keyUnionNormFn(unionId: string, loc: SrcLoc | undefined): number | null {
    const def = this.unionDef(unionId);
    const tag = def.arms.findIndex((a) => a.kind === "f64");
    if (tag < 0) return null;
    const st = this.unionArmStruct(unionId, tag, loc);
    if (st === null) return null;
    const name = `unorm:${unionId}`;
    const hit = this.keyFns.get(name);
    if (hit !== undefined) return hit;
    const base = this.unions.baseRef();
    const idx = this.mb.declareFunc(this.mb.funcType([base], [base]), `%w.key.${name}`);
    this.keyFns.set(name, idx);
    const c = new Code();
    c.localGet(0);
    c.refIsNull();
    c.ifVoid();
    c.localGet(0);
    c.return_();
    c.end();
    c.localGet(0);
    c.structGet(this.unions.base(), 0);
    c.i32Const(tag);
    c.i32Eq();
    c.ifVoid();
    c.localGet(0);
    c.refCast(st);
    c.structGet(st, 1);
    c.f64Const(0);
    c.f64Eq();
    c.ifVoid();
    c.i32Const(tag);
    c.f64Const(0);
    c.structNew(st);
    c.return_();
    c.end();
    c.end();
    c.localGet(0);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    keyDynHashFn: (typeof keysDynUnionPart)["keyDynHashFn"];
    keyDynNormFn: (typeof keysDynUnionPart)["keyDynNormFn"];
    keyUnionEqFn: (typeof keysDynUnionPart)["keyUnionEqFn"];
    keyUnionHashFn: (typeof keysDynUnionPart)["keyUnionHashFn"];
    keyUnionNormFn: (typeof keysDynUnionPart)["keyUnionNormFn"];
  }
}
