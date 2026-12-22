/* Assembler part: the dyn exact-shape walker's body (jsFits, unit U2b):
 * does a dyn value have exactly a type's shape.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, isVoidValueShape, type SrcLoc } from "../../../../ir/nodes.js";
import { DK, DYN_REF, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN, OBJ_PROTO } from "../../dynb/layout.js";
import { I32 } from "../../module.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const dynFitsPart = {
  emitDynFitsBody(w: WalkerCtx, t: IrType, loc: SrcLoc | undefined, lenient: boolean, width = false): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const fail0 = (): void => {
      c.i32Const(0);
      c.return_();
    };
    // A view (a typed value shared into dynamic code) is never copied.
    const noView = (): void => {
      if (!dyn.viewsLive) return;
      dyn.isView(c, (x) => x.localGet(0));
      c.ifVoid();
      fail0();
      c.end();
    };
    switch (t.kind) {
      case "f64":
        this.emitKindIs(c, DK.NUM);
        return true;
      case "bigint":
        this.emitKindIs(c, DK.BIGINT);
        return true;
      case "symbol":
        this.emitKindIs(c, DK.SYMBOL);
        return true;
      case "string":
        this.emitKindIs(c, DK.STR);
        return true;
      case "bool":
        this.emitKindIs(c, DK.BOOL);
        return true;
      case "nullT":
        this.emitKindIs(c, DK.NULL);
        return true;
      case "undefinedT":
        this.emitKindIs(c, DK.UNDEF);
        return true;
      case "dyn":
      case "jsval":
        // Shared by reference into the typed value: anything but an
        // accessor cell (which a typed slot would hold as the cell).
        this.emitKindIs(c, DK.JSVAL);
        c.i32Eqz();
        return true;
      case "record": {
        const shape = this.recordShapes.get(t.shapeId);
        if (shape === undefined) return false;
        if (isVoidValueShape(shape)) {
          // (dynCheckHelper keeps the value itself.)
          c.i32Const(1);
          return true;
        }
        if (shape.tuple) {
          const fields = this.tupleFieldOrder(shape);
          this.emitKindIs(c, DK.ARR);
          c.i32Eqz();
          c.ifVoid();
          fail0();
          c.end();
          noView();
          const a = this.wlocal(w, dyn.arrRef());
          dyn.arrPayload(c, (x) => x.localGet(0));
          c.localSet(a);
          dyn.arrLen(c, (x) => x.localGet(a));
          c.i32Const(fields.length);
          c.i32Ne();
          c.ifVoid();
          fail0();
          c.end();
          for (let i = 0; i < fields.length; i++) {
            const inner = this.dynFitsHelper(fields[i]!.type, loc, lenient);
            if (inner === null) return false;
            dyn.arrGet(c, (x) => x.localGet(a), (x) => x.i32Const(i));
            c.call(inner);
            c.i32Eqz();
            c.ifVoid();
            fail0();
            c.end();
          }
          c.i32Const(1);
          return true;
        }
        // Index signatures: the typed form's key order is not the
        // object's own in general — the dynamic arm keeps the object.
        if (shape.indexValue !== undefined) {
          // A pure index-signature record (no declared field): the checked
          // copy keeps every key in insertion order (S031), so under the
          // lenient test it fits when every value fits the signature.
          if (lenient && shape.fields.length === 0) {
            const iv = this.dynFitsHelper(shape.indexValue, loc, true);
            if (iv === null) return false;
            this.emitKindIs(c, DK.OBJ);
            c.i32Eqz();
            c.ifVoid();
            fail0();
            c.end();
            noView();
            const o = this.wlocal(w, dyn.objRef());
            const i = this.wlocal(w, I32);
            const n = this.wlocal(w, I32);
            c.localGet(0);
            c.structGet(dyn.dynT(), DYN_REF);
            c.refCast(dyn.objT());
            c.localTee(o);
            c.structGet(dyn.objT(), OBJ_PROTO);
            c.i32Const(0);
            c.i32Ne();
            c.ifVoid();
            fail0();
            c.end();
            c.localGet(o);
            c.structGet(dyn.objT(), OBJ_LEN);
            c.localSet(n);
            c.i32Const(0);
            c.localSet(i);
            c.block();
            c.loop();
            c.localGet(i);
            c.localGet(n);
            c.i32GeU();
            c.brIf(1);
            c.localGet(o);
            c.structGet(dyn.objT(), OBJ_ENTRIES);
            c.localGet(i);
            c.arrayGet(dyn.entriesArrayType());
            c.structGet(dyn.entryT(), ENTRY_VALUE);
            c.call(iv);
            c.i32Eqz();
            c.ifVoid();
            fail0();
            c.end();
            c.localGet(i);
            c.i32Const(1);
            c.i32Add();
            c.localSet(i);
            c.br(0);
            c.end();
            c.end();
            c.i32Const(1);
            return true;
          }
          c.i32Const(0);
          return true;
        }
        const fields = this.dynFieldOrder(shape);
        this.emitKindIs(c, DK.OBJ);
        c.i32Eqz();
        c.ifVoid();
        fail0();
        c.end();
        noView();
        const o = this.wlocal(w, dyn.objRef());
        const e = this.wlocal(w, dyn.entryRef());
        c.localGet(0);
        c.structGet(dyn.dynT(), DYN_REF);
        c.refCast(dyn.objT());
        c.localTee(o);
        // A plain object (no null prototype, no Map/Weak stand-in).
        c.structGet(dyn.objT(), OBJ_PROTO);
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        fail0();
        c.end();
        if (lenient) {
          // The fallback's test (S128 (a2)/(a3)/(b)): no key the type does
          // not declare and the declared order kept; a REQUIRED plain-typed
          // key may be missing (the checked copy marks it missing, S119 (i),
          // and it prints as Node prints the absent key), and so may an
          // optional one (GH #132: its absence is kept); another
          // undefined-armed one may not, nor an optional key holding undefined.
          const k = this.wlocal(w, I32);
          const n = this.wlocal(w, I32);
          c.localGet(o);
          c.structGet(dyn.objT(), OBJ_LEN);
          c.localSet(n);
          c.i32Const(0);
          c.localSet(k);
          // `width`: skip the entries whose key the type does not declare
          // (the declared ones keep their order and their checks).
          const skipUndeclared = (): void => {
            if (!width) return;
            c.block();
            c.loop();
            c.localGet(k);
            c.localGet(n);
            c.i32GeU();
            c.brIf(1);
            c.localGet(o);
            c.structGet(dyn.objT(), OBJ_ENTRIES);
            c.localGet(k);
            c.arrayGet(dyn.entriesArrayType());
            c.localSet(e);
            if (fields.length === 0) c.i32Const(0);
            fields.forEach((f, i) => {
              c.localGet(e);
              c.structGet(dyn.entryT(), ENTRY_KEY);
              this.pushStrLitInto(c, f.name);
              c.call(this.strEqHelper());
              if (i > 0) c.i32Or();
            });
            c.brIf(1);
            c.localGet(k);
            c.i32Const(1);
            c.i32Add();
            c.localSet(k);
            c.br(0);
            c.end();
            c.end();
          };
          for (const f of fields) {
            skipUndeclared();
            const inner = this.dynFitsHelper(f.type, loc, true);
            if (inner === null) return false;
            // Only a plain number, string or boolean slot carries S119's missing
            // mark (printing then omits the key, as Node does), and an
            // optional field's undefined arm is no own key (S091's key rule,
            // GH #132's fast path): any other absent key would print as
            // `key: undefined`.
            const optUndef = this.optionalUndefArmed(f);
            const mustBePresent = !(f.type.kind === "f64" || f.type.kind === "string" || f.type.kind === "bool") && !optUndef;
            c.localGet(k);
            c.localGet(n);
            c.i32LtU();
            c.ifVoid();
            c.localGet(o);
            c.structGet(dyn.objT(), OBJ_ENTRIES);
            c.localGet(k);
            c.arrayGet(dyn.entriesArrayType());
            c.localTee(e);
            c.structGet(dyn.entryT(), ENTRY_KEY);
            this.pushStrLitInto(c, f.name);
            c.call(this.strEqHelper());
            c.ifVoid();
            c.localGet(e);
            c.structGet(dyn.entryT(), ENTRY_VALUE);
            c.call(inner);
            c.i32Eqz();
            c.ifVoid();
            fail0();
            c.end();
            if (f.optional === true) this.failOnUndefEntry(c, e, fail0);
            c.localGet(k);
            c.i32Const(1);
            c.i32Add();
            c.localSet(k);
            // An undefined-armed (optional-flavored) field's absent key
            // would be built as that arm and printed as `key: undefined`:
            // it must be present.
            if (mustBePresent) {
              c.else_();
              fail0();
            }
            c.end();
            if (mustBePresent) {
              c.else_();
              fail0();
            }
            c.end();
          }
          skipUndeclared();
          c.localGet(k);
          c.localGet(n);
          c.i32Eq();
          return true;
        }
        c.localGet(o);
        c.structGet(dyn.objT(), OBJ_LEN);
        c.i32Const(fields.length);
        c.i32Ne();
        c.ifVoid();
        fail0();
        c.end();
        for (let i = 0; i < fields.length; i++) {
          const f = fields[i]!;
          const inner = this.dynFitsHelper(f.type, loc);
          if (inner === null) return false;
          c.localGet(o);
          c.structGet(dyn.objT(), OBJ_ENTRIES);
          c.i32Const(i);
          c.arrayGet(dyn.entriesArrayType());
          c.localTee(e);
          c.structGet(dyn.entryT(), ENTRY_KEY);
          this.pushStrLitInto(c, f.name);
          c.call(this.strEqHelper());
          c.i32Eqz();
          c.ifVoid();
          fail0();
          c.end();
          c.localGet(e);
          c.structGet(dyn.entryT(), ENTRY_VALUE);
          c.call(inner);
          c.i32Eqz();
          c.ifVoid();
          fail0();
          c.end();
          if (f.optional === true) this.failOnUndefEntry(c, e, fail0);
        }
        c.i32Const(1);
        return true;
      }
      case "array": {
        const inner = this.dynFitsHelper(t.elem, loc, lenient);
        if (inner === null) return false;
        this.emitKindIs(c, DK.ARR);
        c.i32Eqz();
        c.ifVoid();
        fail0();
        c.end();
        noView();
        const a = this.wlocal(w, dyn.arrRef());
        const i = this.wlocal(w, I32);
        const n = this.wlocal(w, I32);
        dyn.arrPayload(c, (x) => x.localGet(0));
        c.localSet(a);
        dyn.arrLen(c, (x) => x.localGet(a));
        c.localSet(n);
        c.i32Const(0);
        c.localSet(i);
        c.block();
        c.loop();
        c.localGet(i);
        c.localGet(n);
        c.i32GeU();
        c.brIf(1);
        dyn.arrGet(c, (x) => x.localGet(a), (x) => x.localGet(i));
        c.call(inner);
        c.i32Eqz();
        c.ifVoid();
        fail0();
        c.end();
        c.localGet(i);
        c.i32Const(1);
        c.i32Add();
        c.localSet(i);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(1);
        return true;
      }
      case "union": {
        // The arm the checked copy picks (its first width-tolerant
        // match, dynCheckHelper's union arm) must fit exactly.
        const def = this.unionDef(t.unionId);
        for (const arm of def.arms) {
          const match = this.dynMatchHelper(arm, loc);
          const fits = this.dynFitsHelper(arm, loc, lenient);
          if (match === null || fits === null) return false;
          c.localGet(0);
          c.call(match);
          c.ifVoid();
          c.localGet(0);
          c.call(fits);
          c.return_();
          c.end();
        }
        c.i32Const(0);
        return true;
      }
      default:
        // Every other target keeps the dynamic arm.
        c.i32Const(0);
        return true;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitDynFitsBody: (typeof dynFitsPart)["emitDynFitsBody"];
  }
}
