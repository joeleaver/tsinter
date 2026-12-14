/* Assembler part: node:querystring. Its libCalls and the null-prototype
 * dictionary qs.parse builds.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, type IrType, type SrcLoc, typeKey } from "../../../../ir/nodes.js";
import type { QsDict } from "../../querystring.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallQuerystringPart = {
  /** node:querystring — parse, stringify, escape, unescape
   * (querystring.ts). */
  emitQsLibCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "qs.escape":
        this.walkExpr(e.args[0]!);
        code.call(this.qs.escapeFn());
        this.emitPendingCheck();
        return true;
      case "qs.unescape":
        this.walkExpr(e.args[0]!);
        code.call(this.qs.unescapeFn());
        return true;
      case "qs.stringify": {
        // The object argument's dynamic conversion: directly here the
        // parse result's missing prototype is unobservable (stringify
        // reads its own entries only), so the null-prototype gate in
        // dynFromHelper stands aside for this one conversion.
        const obj = e.args[0]!;
        if (obj.kind === "dynFrom" && this.qsNullProtoType(obj.value.type)) {
          this.qsDynFromDirect = true;
          const h = this.dynFromHelper(obj.value.type, obj.loc);
          this.qsDynFromDirect = false;
          if (h === null) {
            code.unreachable();
            return true;
          }
          this.walkExpr(obj.value);
          code.call(h);
        } else {
          this.walkExpr(obj);
        }
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.call(this.qs.stringifyFn());
        this.emitPendingCheck();
        return true;
      }
      case "qs.parse": {
        const d = this.qsDict(e.type, e.loc);
        if (d === null) {
          code.unreachable();
          return true;
        }
        for (const a of e.args) this.walkExpr(a);
        code.call(this.qs.parseFn(d));
        return true;
      }
      default:
        return false;
    }
  },

  /** The qs.parse call site's dictionary record, walked off its own
   * result type exactly as ir/validate.ts checks it (a pure
   * index-signature record over a union with a string arm and a string[]
   * arm). Null with a refusal recorded when a part is out of tier. */
  qsDict(t: IrType, loc: SrcLoc | undefined): QsDict | null {
    if (t.kind !== "record") throw new Error("wasm emitter bug: qs.parse result is not a record");
    const shape = this.recordShapes.get(t.shapeId);
    const iv = shape?.indexValue;
    if (shape === undefined || iv === undefined || iv.kind !== "union" || shape.fields.length !== 0) {
      throw new Error("wasm emitter bug: qs.parse dict shape");
    }
    const def = this.unionDef(iv.unionId);
    const strTag = def.arms.findIndex((a) => a.kind === "string");
    const arrTag = def.arms.findIndex((a) => a.kind === "array" && a.elem.kind === "string");
    if (strTag < 0 || arrTag < 0) throw new Error("wasm emitter bug: qs.parse index union lacks its arms");
    const info = this.recordInfo(t.shapeId, loc, false);
    if (info === null || info.overflow === null) return null;
    const vec = this.vecInfoFor(def.arms[arrTag] as IrType & { kind: "array" }, loc);
    const strArm = this.unionArmStruct(iv.unionId, strTag, loc);
    const arrArm = this.unionArmStruct(iv.unionId, arrTag, loc);
    if (vec === null || strArm === null || arrArm === null) return null;
    return {
      key: typeKey(t),
      dictStruct: info.struct,
      mapRef: this.maps.mapRef(info.overflow),
      mapNew: this.maps.new_(info.overflow),
      mapGet: this.maps.get(info.overflow),
      mapSet: this.maps.set(info.overflow),
      unionBase: this.unions.base(),
      unionRef: this.unions.baseRef(),
      strArm,
      strTag,
      arrArm,
      arrTag,
      vecRef: this.vecs.vecRef(vec),
      vecNewLen: this.vecs.newLen(vec),
      vecPush: this.vecs.pushOne(vec),
    };
  },

  /** Is `t` a qs.parse result's record type in a module that reaches
   * qs.parse? Node's result has a null prototype, which the typed record
   * cannot show, so its printing, its ToString and its dynamic
   * conversion refuse by name (board #231 is the native lanes' side). */
  qsNullProtoType(t: IrType): boolean {
    return t.kind === "record" && this.qsParseShapes.has(t.shapeId);
  },

  /** The libCall a null-prototype record type comes from (the refusal's
   * name): qs.parse, or the FileHandle's fh.read / fh.write results. */
  nullProtoOrigin(t: IrType): string {
    return (t.kind === "record" ? this.qsParseShapes.get(t.shapeId) : undefined) ?? "qs.parse";
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitQsLibCall: (typeof libcallQuerystringPart)["emitQsLibCall"];
    qsDict: (typeof libcallQuerystringPart)["qsDict"];
    qsNullProtoType: (typeof libcallQuerystringPart)["qsNullProtoType"];
    nullProtoOrigin: (typeof libcallQuerystringPart)["nullProtoOrigin"];
  }
}
