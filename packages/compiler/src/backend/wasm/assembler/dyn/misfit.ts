/* Assembler part: where a parsed value does not fit a type exactly (GH
 * #1056; dyn/new-results.ts builds a typed value only from one that does).
 *
 * "Exactly" is what makes the typed value and the parsed one the same to
 * every reader: each record has all the type's keys, those with `?` too, in
 * the order the typed record lists them, and no other; every leaf has the
 * declared kind; a union takes the arm the checked copy picks
 * (dynCheckHelper: the first that matches), which then has to fit exactly.
 *
 * Why a key with `?` has to be there: a typed record tells an absent one
 * from one that holds `undefined` by its shape's `optional` flag, and types
 * that differ only in `?` share a shape. Code lowered before the first type
 * with the `?` is mapped, `console.log`'s printer for the shape included,
 * takes the key for a required one (GH #1066), and a checked conversion
 * marks fields that have no `?` (GH #1247).
 *
 * The walk covers the types the front end lists as buildable
 * (island-views/new-results.ts): number, string, boolean, null, undefined,
 * unknown, and lists, tuples, records and unions of them. JSON holds no
 * view, accessor or prototype, so none is looked for.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { typeKey, type IrRecordShape, type IrType, type SrcLoc } from "../../../../ir/nodes.js";
import type { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { DK, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN } from "../../dynb/layout.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** A piece of a misfit's text: fixed, or a string `push` leaves. */
type Piece = string | ((c: Code) => void);

export const dynMisfitPart = {
  /** %w.dyn.misfit:<typeKey> (dyn, path) -> string: null when the value fits
   * `t` exactly, else the first place where it does not, by its path from
   * the root and the key: `$[1].spot has the undeclared key 'z'`. */
  dynMisfitHelper(t: IrType, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.dynMisfitFns.get(key);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef(), this.dyn.pathRef()], [this.strRef]), `%w.dyn.misfit:${key}`);
    this.dynMisfitFns.set(key, idx);
    const w = this.newWalker(2);
    if (!this.emitMisfitBody(w, t, loc)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  },

  /** Returns `<path><pieces>` from a misfit walker. */
  emitMisfit(c: Code, pieces: readonly Piece[]): void {
    c.localGet(1);
    c.call(this.dyn.pathRender());
    for (const p of pieces) {
      if (typeof p === "string") this.pushStrLitInto(c, p);
      else p(c);
      c.call(this.concatHelper());
    }
    c.return_();
  },

  /** Returns the misfit of a value whose kind is not `t`'s. */
  emitKindMisfit(c: Code, t: IrType): void {
    const kind: Piece = (x) => {
      x.localGet(0);
      x.call(this.dyn.kindName());
    };
    this.emitMisfit(c, [" is ", kind, `, not ${this.dynDescOf(t)}`]);
  },

  /** The kind a dynamic value of type `t` has; null for any. */
  dynKindOfType(t: IrType): number | null {
    switch (t.kind) {
      case "f64":
        return DK.NUM;
      case "string":
        return DK.STR;
      case "bool":
        return DK.BOOL;
      case "nullT":
        return DK.NULL;
      case "undefinedT":
        return DK.UNDEF;
      case "array":
        return DK.ARR;
      case "record":
        return this.recordShapes.get(t.shapeId)?.tuple === true ? DK.ARR : DK.OBJ;
      default:
        return null;
    }
  },

  /** Calls the misfit walker of `t` on the value and path the callbacks
   * push, and returns its answer unless that is null. False: refused. */
  emitInnerMisfit(w: WalkerCtx, t: IrType, loc: SrcLoc | undefined, pushValue: (c: Code) => void, pushPath: (c: Code) => void): boolean {
    const inner = this.dynMisfitHelper(t, loc);
    if (inner === null) return false;
    const c = w.c;
    const found = this.wlocal(w, this.strRef);
    pushValue(c);
    pushPath(c);
    c.call(inner);
    c.localTee(found);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(found);
    c.return_();
    c.end();
    return true;
  },

  emitMisfitBody(w: WalkerCtx, t: IrType, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const dyn = this.dyn;
    if (t.kind === "union") return this.emitUnionMisfit(w, t.unionId, t, loc);
    if (t.kind === "dyn" || t.kind === "jsval") {
      c.refNull(this.strType);
      return true;
    }
    const kind = this.dynKindOfType(t);
    if (kind === null) return false;
    this.emitKindIs(c, kind);
    c.i32Eqz();
    c.ifVoid();
    this.emitKindMisfit(c, t);
    c.end();
    if (t.kind === "record") {
      const shape = this.recordShapes.get(t.shapeId);
      if (shape === undefined) return false;
      const whole = shape.tuple === true ? this.emitTupleMisfit(w, shape, loc)
        : shape.indexValue !== undefined ? this.emitDictionaryMisfit(w, shape.indexValue, loc)
        : this.emitRecordMisfit(w, shape, loc);
      if (!whole) return false;
    } else if (t.kind === "array") {
      const a = this.wlocal(w, dyn.arrRef());
      dyn.arrPayload(c, (x) => x.localGet(0));
      c.localSet(a);
      const whole = this.emitCounted(w, () => dyn.arrLen(c, (x) => x.localGet(a)), (i) =>
        this.emitInnerMisfit(w, t.elem, loc,
          (x) => dyn.arrGet(x, (y) => y.localGet(a), (y) => y.localGet(i)),
          (x) => dyn.pushPathIndex(x, (y) => y.localGet(1), (y) => y.localGet(i))));
      if (!whole) return false;
    }
    c.refNull(this.strType);
    return true;
  },

  /** Runs `body` for i = 0 .. n - 1, `pushCount` leaving n; its answer. */
  emitCounted(w: WalkerCtx, pushCount: () => void, body: (i: number) => boolean): boolean {
    const c = w.c;
    const i = this.wlocal(w, I32);
    const n = this.wlocal(w, I32);
    pushCount();
    c.localSet(n);
    c.i32Const(0);
    c.localSet(i);
    c.block();
    c.loop();
    c.localGet(i);
    c.localGet(n);
    c.i32GeU();
    c.brIf(1);
    const whole = body(i);
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
    return whole;
  },

  emitTupleMisfit(w: WalkerCtx, shape: IrRecordShape, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const fields = this.tupleFieldOrder(shape);
    const a = this.wlocal(w, dyn.arrRef());
    dyn.arrPayload(c, (x) => x.localGet(0));
    c.localSet(a);
    dyn.arrLen(c, (x) => x.localGet(a));
    c.i32Const(fields.length);
    c.i32Ne();
    c.ifVoid();
    this.emitMisfit(c, [` does not have length ${fields.length}`]);
    c.end();
    return fields.every((f, i) =>
      this.emitInnerMisfit(w, f.type, loc,
        (x) => dyn.arrGet(x, (y) => y.localGet(a), (y) => y.i32Const(i)),
        (x) => dyn.pushPathIndex(x, (y) => y.localGet(1), (y) => y.i32Const(i))));
  },

  /** A record of an index signature alone keeps every key, in the order it
   * came. `__proto__`, an own key in parsed JSON, reads as the prototype. */
  emitDictionaryMisfit(w: WalkerCtx, value: IrType, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const o = this.wlocal(w, dyn.objRef());
    const e = this.wlocal(w, dyn.entryRef());
    const key = (x: Code): void => {
      x.localGet(e);
      x.structGet(dyn.entryT(), ENTRY_KEY);
    };
    dyn.objPayload(c, (x) => x.localGet(0));
    c.localSet(o);
    const count = (): void => {
      c.localGet(o);
      c.structGet(dyn.objT(), OBJ_LEN);
    };
    return this.emitCounted(w, count, (i) => {
      c.localGet(o);
      c.structGet(dyn.objT(), OBJ_ENTRIES);
      c.localGet(i);
      c.arrayGet(dyn.entriesArrayType());
      c.localSet(e);
      key(c);
      this.pushStrLitInto(c, "__proto__");
      c.call(this.strEqHelper());
      c.ifVoid();
      this.emitMisfit(c, [" has the key '__proto__'"]);
      c.end();
      return this.emitInnerMisfit(w, value, loc,
        (x) => {
          x.localGet(e);
          x.structGet(dyn.entryT(), ENTRY_VALUE);
        },
        (x) => dyn.pushPathKey(x, (y) => y.localGet(1), key));
    });
  },

  /** The object's entries against the declared fields, both in order. */
  emitRecordMisfit(w: WalkerCtx, shape: IrRecordShape, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const fields = this.dynFieldOrder(shape);
    const o = this.wlocal(w, dyn.objRef());
    const k = this.wlocal(w, I32);
    const n = this.wlocal(w, I32);
    /** The declared key the walk stopped at, null after the last. */
    const at = this.wlocal(w, this.strRef);
    /** What the stop adds where that key is missing. */
    const lacking = this.wlocal(w, this.strRef);
    dyn.objPayload(c, (x) => x.localGet(0));
    c.localTee(o);
    c.structGet(dyn.objT(), OBJ_LEN);
    c.localSet(n);
    c.i32Const(0);
    c.localSet(k);
    const entry = (x: Code, part: number): void => {
      x.localGet(o);
      x.structGet(dyn.objT(), OBJ_ENTRIES);
      x.localGet(k);
      x.arrayGet(dyn.entriesArrayType());
      x.structGet(dyn.entryT(), part);
    };
    const key = (x: Code): void => entry(x, ENTRY_KEY);
    c.block();
    for (const f of fields) {
      c.localGet(k);
      c.localGet(n);
      c.i32LtU();
      c.ifResult(I32);
      key(c);
      this.pushStrLitInto(c, f.name);
      c.call(this.strEqHelper());
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      const whole = this.emitInnerMisfit(w, f.type, loc,
        (x) => entry(x, ENTRY_VALUE),
        (x) => dyn.pushPathKey(x, (y) => y.localGet(1), (y) => this.pushStrLitInto(y, f.name)));
      if (!whole) return false;
      c.localGet(k);
      c.i32Const(1);
      c.i32Add();
      c.localSet(k);
      c.else_();
      this.pushStrLitInto(c, f.name);
      c.localSet(at);
      this.pushStrLitInto(c, this.optionalUndefArmed(f) ? ` (needed even where the type has '${f.name}?')` : "");
      c.localSet(lacking);
      c.br(1);
      c.end();
    }
    c.localGet(k);
    c.localGet(n);
    c.i32Eq();
    c.ifVoid();
    c.refNull(this.strType);
    c.return_();
    c.end();
    c.end();
    // The entry at `k` is not the declared key the walk expected there.
    c.localGet(k);
    c.localGet(n);
    c.i32LtU();
    c.ifVoid();
    this.emitDeclaredKeySkip(c, fields, key);
    c.i32Eqz();
    c.ifVoid();
    this.emitMisfit(c, [" has the undeclared key '", key, "'"]);
    c.end();
    c.localGet(o);
    c.localGet(at);
    c.call(dyn.objGet());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    // Types with the same keys share one order, the first one's (S041).
    const order = fields.map((f) => f.name).join(", ");
    this.emitMisfit(c, [" has the key '", (x) => x.localGet(at), `' out of order: all types with these keys share the order ${order}`]);
    c.end();
    c.end();
    this.emitMisfit(c, [" lacks the key '", (x) => x.localGet(at), "'", (x) => x.localGet(lacking)]);
    return true;
  },

  /** Where one arm alone has the value's kind, that arm says what does not
   * fit; among several, the first the checked copy would match. */
  emitUnionMisfit(w: WalkerCtx, unionId: string, t: IrType, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const arms = this.unionDef(unionId).arms;
    const kinds = arms.map((a) => this.dynKindOfType(a));
    for (const [i, arm] of arms.entries()) {
      const kind = kinds[i]!;
      if (kind !== null && !kinds.includes(null) && kinds.filter((k) => k === kind).length === 1) {
        this.emitKindIs(c, kind);
      } else {
        const match = this.dynMatchHelper(arm, loc);
        if (match === null) return false;
        c.localGet(0);
        c.call(match);
      }
      const inner = this.dynMisfitHelper(arm, loc);
      if (inner === null) return false;
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.call(inner);
      c.return_();
      c.end();
    }
    for (const kind of [DK.OBJ, DK.ARR]) {
      if (kinds.filter((k) => k === kind).length < 2) continue;
      this.emitKindIs(c, kind);
      c.ifVoid();
      this.emitMisfit(c, [" fits no member of its union type"]);
      c.end();
    }
    this.emitKindMisfit(c, t);
    return true;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dynMisfitHelper: (typeof dynMisfitPart)["dynMisfitHelper"];
    emitMisfit: (typeof dynMisfitPart)["emitMisfit"];
    emitKindMisfit: (typeof dynMisfitPart)["emitKindMisfit"];
    dynKindOfType: (typeof dynMisfitPart)["dynKindOfType"];
    emitInnerMisfit: (typeof dynMisfitPart)["emitInnerMisfit"];
    emitMisfitBody: (typeof dynMisfitPart)["emitMisfitBody"];
    emitCounted: (typeof dynMisfitPart)["emitCounted"];
    emitTupleMisfit: (typeof dynMisfitPart)["emitTupleMisfit"];
    emitDictionaryMisfit: (typeof dynMisfitPart)["emitDictionaryMisfit"];
    emitRecordMisfit: (typeof dynMisfitPart)["emitRecordMisfit"];
    emitUnionMisfit: (typeof dynMisfitPart)["emitUnionMisfit"];
  }
}
