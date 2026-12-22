/* Assembler part: the dyn match walker's body (dynMatch, C's sc_dm_N):
 * does a dyn value fit a type, building nothing.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType, SrcLoc } from "../../../../ir/nodes.js";
import { DK, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN } from "../../dynb/layout.js";
import { emitTypedIs } from "../../dyn-typed.js";
import { I32 } from "../../module.js";
import { emitStreamTextIs } from "./stream-text.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const dynMatchPart = {
  emitDynMatchBody(w: WalkerCtx, t: IrType, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const dyn = this.dyn;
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
        // JSON text never parses to undefined, but the tree can HOLD it
        // (a missing record key builds this arm), and it matches exactly.
        this.emitKindIs(c, DK.UNDEF);
        return true;
      case "dyn":
      // jsval ≡ dyn (increment 21): an island-value position (the elements
      // of an `any[] | undefined` parameter's array arm — corpus 2633's
      // `loadOthers(plugins)`) holds any value, exactly like `unknown`.
      case "jsval":
        // An `unknown` arm: every dyn value fits, undefined included.
        c.i32Const(1);
        return true;
      case "record": {
        const shape = this.recordShapes.get(t.shapeId);
        if (shape === undefined) return false;
        const fields = this.tupleOrCanonical(shape);
        if (shape.tuple) {
          // Arity is part of a tuple's type: width tolerance is an
          // object-key concept and does not apply here.
          this.emitKindIs(c, DK.ARR);
          c.ifVoid();
          const a = this.wlocal(w, dyn.arrRef());
          dyn.arrPayload(c, (x) => x.localGet(0));
          c.localSet(a);
          dyn.arrLen(c, (x) => x.localGet(a));
          c.i32Const(fields.length);
          c.i32Ne();
          c.ifVoid();
          c.i32Const(0);
          c.return_();
          c.end();
          for (let i = 0; i < fields.length; i++) {
            const inner = this.dynMatchHelper(fields[i]!.type, loc);
            if (inner === null) return false;
            dyn.arrGet(c, (x) => x.localGet(a), (x) => x.i32Const(i));
            c.call(inner);
            c.i32Eqz();
            c.ifVoid();
            c.i32Const(0);
            c.return_();
            c.end();
          }
          c.i32Const(1);
          c.return_();
          c.end();
          c.i32Const(0);
          return true;
        }
        this.emitKindIs(c, DK.OBJ);
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        {
          const o = this.wlocal(w, dyn.objRef());
          const m = this.wlocal(w, dyn.dynRef());
          dyn.objPayload(c, (x) => x.localGet(0));
          c.localSet(o);
          for (const f of fields) {
            // A dyn ('unknown') field matches ANY value, present or
            // missing — no test to emit at all.
            if (f.type.kind === "dyn") continue;
            // An added key (GH #307) is not part of the type: the check
            // takes its value only when it fits.
            if (f.added === true) continue;
            const inner = this.dynMatchHelper(f.type, loc);
            if (inner === null) return false;
            c.localGet(o);
            this.pushStrLitInto(c, f.name);
            c.call(dyn.objGet());
            c.localTee(m);
            c.refIsNull();
            c.ifVoid();
            // Missing. An optional-flavored field (an undefined-armed
            // union) still MATCHES — the absent key is that arm.
            if (this.undefinedArmTag2(f.type) < 0) {
              c.i32Const(0);
              c.return_();
            }
            c.else_();
            c.localGet(m);
            c.call(inner);
            c.i32Eqz();
            c.ifVoid();
            c.i32Const(0);
            c.return_();
            c.end();
            c.end();
          }
          // Width CAPTURE (increment 17 stage C): a hybrid shape's
          // UNDECLARED entries must fit the index signature's value type
          // too — the builder captures them, so matching them is what
          // makes discriminated-union dispatch over hybrid arms sound.
          // `dyn` value types accept anything (skip the scan entirely,
          // matching the declared-field `dyn` short-circuit above); a
          // MISSING declared field already returned false above, so this
          // scan only ever needs the SKIP test, never an absence check.
          if (shape.indexValue !== undefined && shape.indexValue.kind !== "dyn") {
            const iv = shape.indexValue;
            const inner = this.dynMatchHelper(iv, loc);
            if (inner === null) return false;
            const objT = dyn.objT();
            const entries = dyn.entriesArrayType();
            const entryT = dyn.entryT();
            const oN = this.wlocal(w, I32);
            const oI = this.wlocal(w, I32);
            const oE = this.wlocal(w, dyn.entryRef());
            c.localGet(o);
            c.structGet(objT, OBJ_LEN);
            c.localSet(oN);
            c.i32Const(0);
            c.localSet(oI);
            c.block();
            c.loop();
            c.localGet(oI);
            c.localGet(oN);
            c.i32GeU();
            c.brIf(1);
            c.localGet(o);
            c.structGet(objT, OBJ_ENTRIES);
            c.localGet(oI);
            c.arrayGet(entries);
            c.localSet(oE);
            this.emitDeclaredKeySkip(c, fields, (x) => {
              x.localGet(oE);
              x.structGet(entryT, ENTRY_KEY);
            });
            c.i32Eqz();
            c.ifVoid();
            c.localGet(oE);
            c.structGet(entryT, ENTRY_VALUE); this.dyn.guardCell(c);
            c.call(inner);
            c.i32Eqz();
            c.ifVoid();
            c.i32Const(0);
            c.return_();
            c.end();
            c.end();
            c.localGet(oI);
            c.i32Const(1);
            c.i32Add();
            c.localSet(oI);
            c.br(0);
            c.end();
            c.end();
          }
        }
        c.i32Const(1);
        return true;
      }
      case "bytes": {
        // A Uint32Array / Int32Array / Float32Array: a dynamic typed array
        // of that element kind (dyn-typed.ts).
        if (t.elem !== "u8") {
          if (!this.typedDynLive) {
            this.refuse(`dynMatch:bytes:${t.elem}`, loc);
            return false;
          }
          emitTypedIs(c, dyn, t.elem);
          return true;
        }
        // A membership TEST, not an extraction — the payload's own
        // content (and the isBuffer flag) don't affect whether a dyn
        // value's KIND is bytes<u8>, so this is exactly emitKindIs, like
        // every other non-composite arm above.
        // (Or a Readable.from stream's string, which the check turns into
        // bytes: stream-text.ts.)
        this.emitKindIs(c, DK.BYTES);
        if (this.objectStreamsLive) {
          emitStreamTextIs(c, dyn);
          c.i32Or();
        }
        return true;
      }
      case "array": {
        const inner = this.dynMatchHelper(t.elem, loc);
        if (inner === null) return false;
        this.emitKindIs(c, DK.ARR);
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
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
        c.i32Const(0);
        c.return_();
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
        const def = this.unionDef(t.unionId);
        for (let i = 0; i < def.arms.length; i++) {
          const inner = this.dynMatchHelper(def.arms[i]!, loc);
          if (inner === null) return false;
          c.localGet(0);
          c.call(inner);
          if (i > 0) c.i32Or();
        }
        return true;
      }
      default:
        this.refuse(`dynMatch:${t.kind}`, loc);
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitDynMatchBody: (typeof dynMatchPart)["emitDynMatchBody"];
  }
}
