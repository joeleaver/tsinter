/* Assembler part: unit U, the undefined of a typed slot (SEMANTICS.md
 * S119). Its f64 pattern read as NaN, the missing / explicit field
 * flags, holes, the undefined on the stack tested, pushed and printed,
 * and dyn nullishness.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, isUnitType } from "../../../../ir/nodes.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { UNDEF_BOOL, UNDEF_F64_BITS, UNDEF_UNION_TAG } from "../../undef.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { CANONICAL_NAN, STR_VAL } from "../consts/layout.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const undefSlotUndefPart = {
  /* ── unit U: the undefined of a typed slot (SEMANTICS.md S119) ────────
   * f64: one signaling NaN (UNDEF_F64_BITS — arithmetic quiets it, so
   * `undefined + 1` is an ordinary NaN); bool: 2; string and every other
   * ref kind: null; a union: its undefined arm's interned instance, or
   * the reserved-tag (-1) instance when it has none. */

  /** Unit U: the f64 on the stack, with exactly the undefined pattern
   * replaced by NaN (ToNumber(undefined)); every other value, a real
   * signaling NaN included, keeps its bits (S100). */
  emitUndefPatternToNaN(this: Assembler, code: Code = this.fn.code): void {
    const t = this.acquireScratch(F64);
    code.localTee(t);
    code.i64ReinterpretF64();
    code.i64Const(UNDEF_F64_BITS);
    code.i64Eq();
    code.ifResult(F64);
    code.f64Const(CANONICAL_NAN);
    code.else_();
    code.localGet(t);
    code.end();
    this.releaseScratch(F64, t);
  },

  /** Unit U (SEMANTICS.md S119 (i)): the two flags that keep a plain record
   * field's undefined exact or loud: "missing" — a checked value lacked a
   * required key; "explicit" — a may-be-undefined value was stored in a
   * plain field and held undefined. */
  undefFlag(which: "missing" | "explicit"): number {
    const hit = this.undefFlags.get(which);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    this.undefFlags.set(which, g);
    return g;
  },

  /** %w.undef.absent(isUndef) → is this plain field a missing key? */
  fieldAbsentHelper(): number {
    if (this.fieldAbsentFunc !== null) return this.fieldAbsentFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.undef.absent");
    this.fieldAbsentFunc = idx;
    const c = new Code();
    c.localGet(0);
    c.globalGet(this.undefFlag("missing"));
    c.i32And();
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    c.globalGet(this.undefFlag("explicit"));
    c.ifVoid();
    this.emitFenceFatal(c, (x) =>
      this.pushStrLitInto(x, "telling a missing record key from a field holding an explicit undefined, in a program that has both, is not supported yet (SEMANTICS.md S119 (i))"));
    c.end();
    c.i32Const(1);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** The value of a plain record field is on the stack: note an explicit
   * undefined (S119 (i)). Only in a module where a value can lack a key,
   * and only for a value that may hold undefined. */
  emitNoteExplicitUndef(value: WExpr, t: IrType, loc: SrcLoc | undefined): void {
    if (!this.undefMarksLive) return;
    if (t.kind === "union" || t.kind === "dyn" || t.kind === "jsval" || t.kind === "void" || t.kind === "caught" || isUnitType(t)) return;
    const noUndef = (v: WExpr): boolean => {
      switch (v.kind) {
        case "numLit": case "strLit": case "boolLit": case "bin": case "unary": case "strConcat": case "toString":
        case "toBool": case "strEq": case "strCmp": case "unionIsTag": case "isUndef": case "arrayLit": case "recordLit":
        case "closure": case "new": case "regexLit": case "classRef":
          return true;
        // a copy carries keys, not values: a missing key stays missing
        case "recordGet":
          return v.spreadCopy === true;
        case "ternary":
          return noUndef(v.then as WExpr) && noUndef(v.else_ as WExpr);
        default:
          return false;
      }
    };
    if (noUndef(value)) return;
    const vt = this.mapType(t, loc);
    if (vt === null) return;
    const code = this.fn.code;
    const x = this.acquireScratch(vt);
    code.localTee(x);
    this.emitIsUndefOnStack(t);
    code.ifVoid();
    code.i32Const(1);
    code.globalSet(this.undefFlag("explicit"));
    code.end();
    code.localGet(x);
    this.releaseScratch(vt, x);
  },

  /** Unit U (SEMANTICS.md S119): the module's "a hole was made" flag — an
   * i32 global the first write past an array's end sets. */
  holesMadeGlobal(): number {
    this.holesMadeField ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    return this.holesMadeField;
  },

  /** Unit U (SEMANTICS.md S119 (h)): a concatenation's two operands, each
   * as the concatenation reads it (`flat` or as values), behind the `+`
   * NaN fence: where JS's `+` answers the number NaN (the string side
   * undefined against a number/boolean, or both string sides undefined)
   * the program ends at the pre-rendered fence; otherwise an undefined
   * operand reads as the text "undefined", as before. */
  emitConcatOperandsNaNFenced(e: Extract<WExpr, { kind: "strConcat" }>, flat: boolean): void {
    const code = this.fn.code;
    const vt = flat ? this.strRef : STR_VAL;
    const nan = e.undefNaN!;
    const walk = (x: WExpr): void => (flat ? this.walkExpr(x) : this.walkValue(x));
    const l = this.acquireScratch(vt);
    const r = this.acquireScratch(vt);
    walk(e.left as WExpr);
    code.localSet(l);
    walk(e.right as WExpr);
    code.localSet(r);
    if (nan.side === "left" || nan.side === "both") {
      code.localGet(l);
      code.refIsNull();
    }
    if (nan.side === "right" || nan.side === "both") {
      code.localGet(r);
      code.refIsNull();
    }
    if (nan.side === "both") code.i32And();
    if (nan.when !== undefined) {
      this.walkExpr(nan.when as WExpr);
      code.i32And();
    }
    code.ifVoid();
    this.emitFenceFatal(code, (x) => this.pushStrLitInto(x, nan.message), "");
    code.end();
    code.localGet(l);
    if (mayBeSlotUndef(e.left as WExpr)) this.emitStrUndefAsText(code, flat);
    code.localGet(r);
    if (mayBeSlotUndef(e.right as WExpr)) this.emitStrUndefAsText(code, flat);
    this.releaseScratch(vt, r);
    this.releaseScratch(vt, l);
  },

  /** Unit U: the string value on the stack, with its undefined (null)
   * replaced by the text "undefined" — JS's ToString of undefined, for
   * concatenation and templates. */
  emitStrUndefAsText(this: Assembler, code: Code = this.fn.code, flat = false): void {
    const vt = flat ? this.strRef : STR_VAL;
    const t = this.acquireScratch(vt);
    code.localTee(t);
    code.refIsNull();
    code.ifResult(vt);
    this.pushStrLitInto(code, "undefined");
    code.else_();
    code.localGet(t);
    code.end();
    this.releaseScratch(vt, t);
  },

  /** Pushes the undefined a plain slot of type `t` holds. */
  emitSlotUndef(this: Assembler, t: IrType, loc: SrcLoc | undefined, code: Code = this.fn.code): void {
    if (t.kind === "union") {
      const tag = this.undefinedArmTag(t.unionId);
      code.globalGet(this.unions.unitGlobal(tag >= 0 ? tag : UNDEF_UNION_TAG));
      return;
    }
    if (t.kind === "f64" || t.kind === "procStream") {
      code.i64Const(UNDEF_F64_BITS);
      code.f64ReinterpretI64();
      return;
    }
    if (t.kind === "bool") {
      code.i32Const(UNDEF_BOOL);
      return;
    }
    const vt = this.mapType(t, loc);
    if (vt === null) {
      code.unreachable();
      return;
    }
    if (vt.kind !== "ref") throw new Error(`slotUndef: '${t.kind}' maps to a non-ref ${vt.kind}`);
    code.refNull(vt.typeIndex);
  },

  /** A vector element of type `elem` on the stack: the reserved-tag
   * instance a hole or a read past the end leaves, as the union's own
   * undefined arm where it has one (a tag test on that arm then finds it).
   * Any other element stays as it is. */
  emitOwnUndefArm(elem: IrType, loc: SrcLoc | undefined): void {
    if (elem.kind !== "union" || this.undefinedArmTag(elem.unionId) < 0) return;
    const code = this.fn.code;
    const u = this.acquireScratch(this.unions.baseRef());
    code.localTee(u);
    code.structGet(this.unions.base(), 0);
    code.i32Const(UNDEF_UNION_TAG);
    code.i32Eq();
    this.openIfResult(this.unions.baseRef());
    this.emitSlotUndef(elem, loc);
    code.else_();
    code.localGet(u);
    this.close();
    this.releaseScratch(this.unions.baseRef(), u);
  },

  /** The value of type `t` on the stack → i32: does it hold its slot
   * kind's undefined? */
  emitIsUndefOnStack(this: Assembler, t: IrType, code: Code = this.fn.code, tagScratch?: number): void {
    if (t.kind === "union") {
      const undefTag = this.undefinedArmTag(t.unionId);
      code.structGet(this.unions.base(), 0);
      if (undefTag < 0) {
        code.i32Const(UNDEF_UNION_TAG);
        code.i32Eq();
        return;
      }
      // tag ∈ {-1 (reserved), the undefined arm's tag}
      const own = tagScratch === undefined;
      const tg = own ? this.acquireScratch(I32) : tagScratch;
      code.localTee(tg);
      code.i32Const(UNDEF_UNION_TAG);
      code.i32Eq();
      code.localGet(tg);
      code.i32Const(undefTag);
      code.i32Eq();
      code.i32Or();
      if (own) this.releaseScratch(I32, tg);
      return;
    }
    if (t.kind === "f64" || t.kind === "procStream") {
      code.i64ReinterpretF64();
      code.i64Const(UNDEF_F64_BITS);
      code.i64Eq();
      return;
    }
    if (t.kind === "bool") {
      code.i32Const(UNDEF_BOOL);
      code.i32Eq();
      return;
    }
    code.refIsNull();
  },

  /** `scr_dyn_is_nullish` inline: the two unit kinds, off the tag. The
   * short-circuit test behind `??` and `?.` over a dyn value — the
   * FALSY scalars (0, "", false) are emphatically not nullish. */
  emitDynNullish(s: number): void {
    const code = this.fn.code;
    const k = this.acquireScratch(I32);
    code.localGet(s);
    code.structGet(this.dyn.dynT(), DYN_KIND);
    code.localTee(k);
    code.i32Const(DK.UNDEF);
    code.i32Eq();
    code.localGet(k);
    code.i32Const(DK.NULL);
    code.i32Eq();
    code.i32Or();
    this.releaseScratch(I32, k);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitUndefPatternToNaN: (typeof undefSlotUndefPart)["emitUndefPatternToNaN"];
    undefFlag: (typeof undefSlotUndefPart)["undefFlag"];
    fieldAbsentHelper: (typeof undefSlotUndefPart)["fieldAbsentHelper"];
    emitNoteExplicitUndef: (typeof undefSlotUndefPart)["emitNoteExplicitUndef"];
    holesMadeGlobal: (typeof undefSlotUndefPart)["holesMadeGlobal"];
    emitConcatOperandsNaNFenced: (typeof undefSlotUndefPart)["emitConcatOperandsNaNFenced"];
    emitStrUndefAsText: (typeof undefSlotUndefPart)["emitStrUndefAsText"];
    emitSlotUndef: (typeof undefSlotUndefPart)["emitSlotUndef"];
    emitOwnUndefArm: (typeof undefSlotUndefPart)["emitOwnUndefArm"];
    emitIsUndefOnStack: (typeof undefSlotUndefPart)["emitIsUndefOnStack"];
    emitDynNullish: (typeof undefSlotUndefPart)["emitDynNullish"];
  }
}
