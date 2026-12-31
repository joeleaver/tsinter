/* Assembler part: unit U, the undefined of a typed slot (SEMANTICS.md
 * S119). Its f64 pattern read as NaN, the missing / explicit field
 * flags, holes, the undefined on the stack tested, pushed and printed,
 * and dyn nullishness.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, type IrType, type SrcLoc, isUnitType } from "../../../../ir/nodes.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { UNDEF_BOOL, UNDEF_F64_BITS, UNDEF_UNION_TAG } from "../../undef.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { asIrModule, type WExpr } from "../../smb/wir.js";
import { CANONICAL_NAN, STR_VAL } from "../consts/layout.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import { foldNegation } from "../../../float-fold.js";
import { isQuietNumber, isSureNumber, planSureNumbers, type SureNumbers } from "../../sure-numbers.js";
import { emitNumberOfSlot, negatedNaNHelper } from "../../typed/required-args.js";
import type { BytesElem } from "../../typedarrays.js";
import type { PlainRecordInfo } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** An f64's sign bit. */
const SIGN = BigInt.asIntN(64, 1n << 63n);

/** A plain field whose key may be missing, of the record an expression reads
 * it from or of the one in a local. */
export type AskedField =
  | { read: WExpr & { kind: "recordGet" } }
  | { local: number; info: PlainRecordInfo; field: string; type: IrType };

/** The field `undef.fieldAbsent` asks about: its argument is `isUndef` of the
 * field's read (the frontend's plainFieldPresent). */
export function askedField(arg: WExpr): AskedField {
  const read = arg.kind === "isUndef" ? (arg.operand as WExpr) : null;
  if (read?.kind !== "recordGet") throw new Error(`wasm emitter bug: undef.fieldAbsent asked of ${(read ?? arg).kind}, not of a record's field`);
  return { read };
}

export const undefSlotUndefPart = {
  /* ── unit U: the undefined of a typed slot (SEMANTICS.md S119) ────────
   * f64: one signaling NaN (UNDEF_F64_BITS — arithmetic quiets it, so
   * `undefined + 1` is an ordinary NaN); bool: 2; string and every other
   * ref kind: null; a union, with or without an undefined arm: the one
   * interned instance with the reserved tag (-1; unions.ts's header). */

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

  /** The negation on the stack, as JavaScript has it. Negating only flips
   * the sign bit, so it would keep the payload of a slot's undefined, and
   * would make that undefined of its mirror image, a NaN a program can read
   * from bytes (GH #939). Any other number costs one compare. */
  emitNegatedNaN(this: Assembler, code: Code = this.fn.code): void {
    const t = this.acquireScratch(F64);
    code.localTee(t);
    code.i64ReinterpretF64();
    code.i64Const(SIGN);
    code.i64Or();
    code.i64Const(UNDEF_F64_BITS);
    code.i64Eq();
    code.ifResult(F64);
    code.localGet(t);
    code.call(negatedNaNHelper(this.bytesB));
    code.else_();
    code.localGet(t);
    code.end();
    this.releaseScratch(F64, t);
  },

  /** The number a float array, a DataView, a float write, Math.fround or
   * Math.f16round converts: an empty slot's undefined, or a NaN arithmetic
   * made of it, reads as NaN. Adds nothing where the value is surely a
   * number. */
  walkFloatStored(this: Assembler, value: WExpr): void {
    if (!this.undefSlots || this.isSureValue(value)) {
      this.walkFloatRaw(value);
      return;
    }
    this.walkExpr(value);
    if (value.kind === "jsExit" || value.kind === "dynCheck") {
      // A box holds no NaN arithmetic made of a slot's undefined
      // (DynBuilder.boxNum), so another NaN keeps its bits.
      this.emitUndefPatternToNaN();
      return;
    }
    const code = this.fn.code;
    const t = this.acquireScratch(F64);
    code.localSet(t);
    emitNumberOfSlot(this.bytesB, code, t);
    this.releaseScratch(F64, t);
  },

  /** A sure number on its way into bytes. No slot holds it, so a negation
   * may leave the undefined pattern there, as Node leaves those bits. */
  walkFloatRaw(this: Assembler, value: WExpr): void {
    const code = this.fn.code;
    if (value.kind === "unary" && value.op === "-" && foldNegation(value) === undefined) {
      this.walkFloatRaw(value.operand as WExpr);
      code.f64Neg();
    } else if (value.kind === "libCall" && value.fn === "math.abs") {
      this.walkFloatRaw(value.args[0] as WExpr);
      code.f64Abs();
    } else {
      this.walkExpr(value);
    }
  },

  /** sure-numbers.ts's question of a value in the current function. */
  isSureValue(this: Assembler, value: WExpr): boolean {
    this.sureNumbers ??= planSureNumbers(asIrModule(this.mod), this.i32Plan);
    return isSureNumber(value as IrExpr, this.bindingIn(this.sureNumbers));
  },

  /** Is the value in the current function surely no signaling NaN
   * (isQuietNumber)? */
  isQuietValue(this: Assembler, value: WExpr): boolean {
    this.quietNumbers ??= planSureNumbers(asIrModule(this.mod), this.i32Plan, isQuietNumber);
    return isQuietNumber(value as IrExpr, this.bindingIn(this.quietNumbers));
  },

  /** Is a binding of the current function an i32, or in `plan`? */
  bindingIn(this: Assembler, { globals, locals }: SureNumbers): (localId: string) => boolean {
    const local = locals.get(this.fn.fn.name);
    return (id) => this.isI32Binding(id) || globals.has(id) || local?.has(id) === true;
  },

  /** Must a copy of the number[] `source` into a byte array of `elem` look
   * for empty slots? Not where it is a literal of sure numbers, or a byte
   * array's elements. */
  fromMayStoreSlotUndef(this: Assembler, elem: BytesElem, source: WExpr): boolean {
    if (!this.undefSlots || (elem !== "f32" && elem !== "f64")) return false;
    if (source.kind === "bytesIntrinsic" && source.method === "toArray") return false;
    if (source.kind !== "arrayLit") return true;
    return !(source.elems as WExpr[]).every((x) => this.isSureValue(x));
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

  /** GH #1001: are the marks on only for the ambient unions' crossing
   * (IrModule.crossingOnly)? */
  marksForCrossing(): boolean {
    return this.undefMarksLive && asIrModule(this.mod).crossingOnly?.includes("undefMarksLive") === true;
  },

  /** An i32 global, set once a use of the crossing has read its global
   * (jsOp getProp's `crossing`). The program without the crossing has
   * stopped by then. */
  crossingBegunGlobal(): number {
    this.crossingBegunField ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    return this.crossingBegunField;
  },

  /** %w.undef.absent(isUndef) → is this plain field a missing key? With both
   * flags set it cannot tell, and stops. Where the marks are on only for the
   * crossing, the program without it has none and answers "present"
   * everywhere, so this does too until the crossing has begun, whatever the
   * flags say (GH #1042). It is the flags' only reader, called by
   * emitFieldAbsent alone. */
  fieldAbsentHelper(): number {
    if (this.fieldAbsentFunc !== null) return this.fieldAbsentFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.undef.absent");
    this.fieldAbsentFunc = idx;
    const c = new Code();
    c.localGet(0);
    c.globalGet(this.undefFlag("missing"));
    c.i32And();
    if (this.marksForCrossing()) {
      c.globalGet(this.crossingBegunGlobal());
      c.i32And();
    }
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

  /** Is the key of the plain field missing? Leaves 0 or 1. Everything that
   * asks does it here, in a module with the marks (undefMarksLive). */
  emitFieldAbsent(this: Assembler, asked: AskedField, code: Code = this.fn.code): void {
    let type: IrType;
    if ("read" in asked) {
      type = asked.read.type;
      // (A string's undefined is its null value, as `isUndef` tests it.)
      if (type.kind === "string") this.walkValue(asked.read);
      else this.walkExpr(asked.read);
    } else {
      const { info, field } = asked;
      type = asked.type;
      code.localGet(asked.local);
      code.structGet(info.struct, info.fieldIndex.get(field)!);
    }
    this.emitIsUndefOnStack(type, code);
    code.call(this.fieldAbsentHelper());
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
      code.globalGet(this.unions.undefGlobal());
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

  /** The value of type `t` on the stack → i32: does it hold its slot
   * kind's undefined? */
  emitIsUndefOnStack(this: Assembler, t: IrType, code: Code = this.fn.code): void {
    if (t.kind === "union") {
      code.structGet(this.unions.base(), 0);
      code.i32Const(UNDEF_UNION_TAG);
      code.i32Eq();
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

  /** Pushes whether the union box in local `u` is null or undefined, off
   * its tag (left in the i32 local `t`): one of `unitTags`, its null and
   * undefined arms', or the reserved tag of an undefined it has no arm for
   * (SEMANTICS.md S119). */
  emitUnionNullish(unitTags: number[], u: number, t: number): void {
    const code = this.fn.code;
    code.localGet(u);
    code.structGet(this.unions.base(), 0);
    code.localSet(t);
    unitTags.forEach((tag, i) => {
      code.localGet(t);
      code.i32Const(tag);
      code.i32Eq();
      if (i > 0) code.i32Or();
    });
    if (this.undefSlots && !unitTags.includes(UNDEF_UNION_TAG)) {
      code.localGet(t);
      code.i32Const(UNDEF_UNION_TAG);
      code.i32Eq();
      code.i32Or();
    }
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
    emitNegatedNaN: (typeof undefSlotUndefPart)["emitNegatedNaN"];
    walkFloatRaw: (typeof undefSlotUndefPart)["walkFloatRaw"];
    walkFloatStored: (typeof undefSlotUndefPart)["walkFloatStored"];
    isQuietValue: (typeof undefSlotUndefPart)["isQuietValue"];
    bindingIn: (typeof undefSlotUndefPart)["bindingIn"];
    isSureValue: (typeof undefSlotUndefPart)["isSureValue"];
    fromMayStoreSlotUndef: (typeof undefSlotUndefPart)["fromMayStoreSlotUndef"];
    undefFlag: (typeof undefSlotUndefPart)["undefFlag"];
    marksForCrossing: (typeof undefSlotUndefPart)["marksForCrossing"];
    crossingBegunGlobal: (typeof undefSlotUndefPart)["crossingBegunGlobal"];
    fieldAbsentHelper: (typeof undefSlotUndefPart)["fieldAbsentHelper"];
    emitFieldAbsent: (typeof undefSlotUndefPart)["emitFieldAbsent"];
    emitNoteExplicitUndef: (typeof undefSlotUndefPart)["emitNoteExplicitUndef"];
    holesMadeGlobal: (typeof undefSlotUndefPart)["holesMadeGlobal"];
    emitConcatOperandsNaNFenced: (typeof undefSlotUndefPart)["emitConcatOperandsNaNFenced"];
    emitStrUndefAsText: (typeof undefSlotUndefPart)["emitStrUndefAsText"];
    emitSlotUndef: (typeof undefSlotUndefPart)["emitSlotUndef"];
    emitIsUndefOnStack: (typeof undefSlotUndefPart)["emitIsUndefOnStack"];
    emitUnionNullish: (typeof undefSlotUndefPart)["emitUnionNullish"];
    emitDynNullish: (typeof undefSlotUndefPart)["emitDynNullish"];
  }
}
