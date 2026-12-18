/* Assembler part: the dyn validating extractor's body (dynCheck, C's
 * sc_dc_N): validate a dyn tree against a type and build the typed
 * value, or throw the path-annotated TypeError.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { recordOrderFields, type IrType, type SrcLoc, isUnitType, typeKey } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, ENTRY_KEY, ENTRY_VALUE, FN_CLOS, FN_SIG, OBJ_ENTRIES, OBJ_LEN } from "../../dynb/layout.js";
import { emitTypedExit } from "../../dyn-typed.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { I32, type ValType } from "../../module.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const dynCheckPart = {
  emitDynCheckBody(w: WalkerCtx, t: IrType, loc: SrcLoc | undefined, val: ValType): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const want = this.dynDescOf(t);
    const kindGuard = (k: number): void => {
      this.emitKindIs(c, k);
      c.i32Eqz();
      c.ifVoid();
      this.emitWalkerFail(w, want, val, (x) => x.localGet(1), (x) => x.localGet(0));
      c.end();
    };
    // Unit U (SEMANTICS.md S119): a dynamic `undefined` entering a typed
    // slot is no mismatch on the WasmGC lanes — the slot holds it, as
    // Node's does. (A union with an undefined arm takes it below.)
    if (this.undefSlots && t.kind !== "dyn" && t.kind !== "jsval" && !(t.kind === "union" && this.undefinedArmTag(t.unionId) >= 0)) {
      this.emitKindIs(c, DK.UNDEF);
      c.ifVoid();
      if (t.kind === "string") c.refNull(this.strType);
      else this.emitSlotUndef(t, loc, c);
      c.return_();
      c.end();
    }
    switch (t.kind) {
      case "f64":
        kindGuard(DK.NUM);
        c.localGet(0);
        c.structGet(dyn.dynT(), DYN_NUM);
        return true;
      case "bigint":
        kindGuard(DK.BIGINT);
        c.localGet(0);
        c.structGet(dyn.dynT(), DYN_REF);
        c.refCast(this.big.bigType);
        return true;
      case "symbol":
        kindGuard(DK.SYMBOL);
        c.localGet(0);
        c.structGet(dyn.dynT(), DYN_REF);
        c.refCast(this.syms.structType());
        return true;
      case "bool":
        kindGuard(DK.BOOL);
        c.localGet(0);
        c.structGet(dyn.dynT(), DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        return true;
      case "string":
        kindGuard(DK.STR);
        c.localGet(0);
        c.structGet(dyn.dynT(), DYN_REF);
        emitFlatCast(c, this.strType);
        return true;
      case "dyn":
      // jsval ≡ dyn: an island-value slot passes through BY REFERENCE, the
      // same as jsExit's own array<jsval> arm (S044).
      case "jsval":
        // An `unknown` slot: the subtree passes through as-is — nothing
        // to validate, nothing to build.
        c.localGet(0);
        return true;
      case "httpReq":
      case "httpRes":
      case "httpClientReq": {
        // INC-29 U2: an http handle comes back by reference — a HANDLE
        // whose tag names the class (3 IncomingMessage, 4 ServerResponse,
        // 5 ClientRequest); anything else is the ordinary check failure.
        if (val.kind !== "ref") return false;
        kindGuard(DK.HANDLE);
        c.localGet(0);
        c.structGet(dyn.dynT(), DYN_NUM);
        c.f64Const(t.kind === "httpReq" ? 3 : t.kind === "httpRes" ? 4 : 5);
        c.f64Ne();
        c.ifVoid();
        this.emitWalkerFail(w, want, val, (x) => x.localGet(1), (x) => x.localGet(0));
        c.end();
        c.localGet(0);
        c.structGet(dyn.dynT(), DYN_REF);
        c.refCast(val.typeIndex);
        return true;
      }
      case "record": {
        const shape = this.recordShapes.get(t.shapeId);
        const info = this.recordInfo(t.shapeId, loc, false);
        if (shape === undefined || info === null) return false;
        if (shape.tuple) {
          const fields = this.tupleFieldOrder(shape);
          kindGuard(DK.ARR);
          const a = this.wlocal(w, dyn.arrRef());
          dyn.arrPayload(c, (x) => x.localGet(0));
          c.localSet(a);
          dyn.arrLen(c, (x) => x.localGet(a));
          c.i32Const(fields.length);
          c.i32Ne();
          c.ifVoid();
          // Arity failures carry their OWN message — the element type is
          // not what went wrong.
          this.emitWalkerFail(
            w,
            `array of length ${fields.length}`,
            val,
            (x) => x.localGet(1),
            (x) => x.localGet(0),
          );
          c.end();
          const r = this.wlocal(w, val);
          c.structNewDefault(info.struct);
          c.localSet(r);
          for (let i = 0; i < fields.length; i++) {
            const f = fields[i]!;
            const inner = this.dynCheckHelper(f.type, loc);
            const slot = info.fieldIndex.get(f.name);
            if (inner === null || slot === undefined) return false;
            c.localGet(r);
            dyn.arrGet(c, (x) => x.localGet(a), (x) => x.i32Const(i));
            dyn.pushPathIndex(c, (x) => x.localGet(1), (x) => x.i32Const(i));
            c.call(inner);
            c.structSet(info.struct, slot);
            this.emitWalkerPending(c, val);
          }
          c.localGet(r);
          return true;
        }
        kindGuard(DK.OBJ);
        // SEMANTICS.md S161: a value that has one of a prototype literal's
        // method names would lose it in the typed copy (whose prototype
        // id is unset): stop by name.
        for (const name of shape.protoMethods ?? []) {
          c.localGet(0);
          this.pushStrLitInto(c, name);
          c.call(dyn.hasKey());
          c.ifVoid();
          this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, `Dynamic code handing typed code a value that has the method '${name}' of a prototype literal, as a record of its shape (the typed copy would lose it), is not supported yet (SEMANTICS.md S161)`), "SC1090");
          c.end();
        }
        {
          const o = this.wlocal(w, dyn.objRef());
          const m = this.wlocal(w, dyn.dynRef());
          const r = this.wlocal(w, val);
          dyn.objPayload(c, (x) => x.localGet(0));
          c.localSet(o);
          c.structNewDefault(info.struct);
          c.localSet(r);
          if (info.overflow !== null) {
            // Hybrid shape: a fresh empty overflow map at construction,
            // exactly like recordLit's contract — the field's declared
            // wasm type is nullable (structNewDefault needs every field
            // defaultable) and this write is what keeps it non-null.
            c.localGet(r);
            c.call(this.maps.new_(info.overflow));
            c.structSet(info.struct, info.fieldIndex.size);
          }
          // CANONICAL order, matching the C and LLVM walkers: this is the
          // order that decides WHICH bad field a record with several
          // reports first, so it has to be the shape's identity rather
          // than its source spelling (see dynFieldOrder).
          for (const f of this.tupleOrCanonical(shape)) {
            const slot = info.fieldIndex.get(f.name);
            if (slot === undefined) return false;
            const utag = this.undefinedArmTag2(f.type);
            c.localGet(o);
            this.pushStrLitInto(c, f.name);
            c.call(dyn.objGet());
            c.localSet(m);
            if (f.type.kind === "dyn") {
              // An `unknown` field: a present key passes through, a
              // missing one IS the undefined value (JS's missing-property
              // read), never a failure.
              c.localGet(r);
              c.localGet(m);
              c.refIsNull();
              c.ifResult(dyn.dynRef());
              c.globalGet(dyn.undefinedGlobal());
              c.else_();
              c.localGet(m);
              c.end();
              c.structSet(info.struct, slot);
              continue;
            }
            const inner = this.dynCheckHelper(f.type, loc);
            if (inner === null) return false;
            c.localGet(m);
            c.refIsNull();
            if (f.added === true) {
              // An added key (GH #307) is not part of the type: a value that
              // does not fit its slot is dropped with the source's other
              // undeclared keys, never a failure.
              const fits = this.dynMatchHelper(f.type, loc);
              if (fits === null) return false;
              c.ifResult(I32);
              c.i32Const(1);
              c.else_();
              c.localGet(m);
              c.call(fits);
              c.i32Eqz();
              c.end();
            }
            c.ifVoid();
            if (utag >= 0) {
              // Optional-flavored field: the ABSENT key builds the
              // undefined arm's interned immortal instance.
              c.localGet(r);
              c.globalGet(this.unions.undefGlobal());
              c.structSet(info.struct, slot);
            } else if (this.undefSlots) {
              // Unit U (SEMANTICS.md S119): a missing required key reads
              // as the field's own undefined, as Node's does.
              c.localGet(r);
              this.emitSlotUndef(f.type, loc, c);
              c.structSet(info.struct, slot);
              c.i32Const(1);
              c.globalSet(this.undefFlag("missing"));
            } else {
              // Missing and required: the failure names the FIELD's path
              // and a null `got`, which kindName renders "undefined" —
              // so an absent key reports exactly like a present one
              // holding undefined.
              this.emitWalkerFail(
                w,
                this.dynDescOf(f.type),
                val,
                (x) => dyn.pushPathKey(x, (y) => y.localGet(1), (y) => this.pushStrLitInto(y, f.name)),
                (x) => x.refNull(dyn.dynT()),
              );
            }
            c.else_();
            if (this.undefMarksLive && utag < 0 && !isUnitType(f.type)) {
              // S119 (i): the key is present, holding undefined: explicit.
              c.localGet(m);
              c.structGet(dyn.dynT(), DYN_KIND);
              c.i32Const(DK.UNDEF);
              c.i32Eq();
              c.ifVoid();
              c.i32Const(1);
              c.globalSet(this.undefFlag("explicit"));
              c.end();
            }
            c.localGet(r);
            c.localGet(m);
            dyn.pushPathKey(c, (x) => x.localGet(1), (x) => this.pushStrLitInto(x, f.name));
            c.call(inner);
            c.structSet(info.struct, slot);
            this.emitWalkerPending(c, val);
            c.end();
          }
          if (shape.indexValue !== undefined) {
            if (info.overflow === null) {
              throw new Error(`wasm emitter bug: shape ${t.shapeId} has an index signature but recordInfo built no overflow`);
            }
            // Width CAPTURE: every entry the declared-field loop above
            // did NOT already consume inserts into the overflow map — a
            // `dyn` value type retains the subtree as-is (nothing to
            // validate, matching the declared `dyn`-field arm above and
            // C's `ev = scr_dyn_retain(e->value)`); a concrete value type
            // validates through dynCheckHelper with a path naming the
            // RUNTIME key, exactly like a declared field's own path.
            const iv = shape.indexValue;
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
            this.emitDeclaredKeySkip(c, this.tupleOrCanonical(shape), (x) => {
              x.localGet(oE);
              x.structGet(entryT, ENTRY_KEY);
            });
            c.i32Eqz();
            c.ifVoid();
            if (iv.kind === "dyn") {
              c.localGet(r);
              c.structGet(info.struct, info.fieldIndex.size);
              c.localGet(oE);
              c.structGet(entryT, ENTRY_KEY);
              c.localGet(oE);
              c.structGet(entryT, ENTRY_VALUE); this.dyn.guardCell(c);
              c.call(this.maps.set(info.overflow));
            } else {
              const inner = this.dynCheckHelper(iv, loc);
              if (inner === null) return false;
              c.localGet(r);
              c.structGet(info.struct, info.fieldIndex.size);
              c.localGet(oE);
              c.structGet(entryT, ENTRY_KEY);
              c.localGet(oE);
              c.structGet(entryT, ENTRY_VALUE); this.dyn.guardCell(c);
              dyn.pushPathKey(c, (x) => x.localGet(1), (x) => {
                x.localGet(oE);
                x.structGet(entryT, ENTRY_KEY);
              });
              c.call(inner);
              c.call(this.maps.set(info.overflow));
              this.emitWalkerPending(c, val);
            }
            c.end();
            c.localGet(oI);
            c.i32Const(1);
            c.i32Add();
            c.localSet(oI);
            c.br(0);
            c.end();
            c.end();
            if (info.order !== null) {
              // GH #227: the captured record's own keys take the source's
              // order when it is not the fast path's (an added key before a
              // declared one, or declared keys out of declared order): a
              // presence flag and a field number per declared key, a marker
              // per non-index added key, in the source's entry order.
              const ordVec = this.vecInfoFor({ kind: "array", elem: { kind: "f64" } }, loc);
              if (ordVec === null) return false;
              const ofields = recordOrderFields(shape);
              const nf = ofields.length;
              const A = this.wlocal(w, this.vecs.vecRef(ordVec));
              const saw = this.wlocal(w, I32);
              const re = this.wlocal(w, I32);
              const last = this.wlocal(w, I32);
              c.f64Const(nf);
              c.call(this.vecs.newLen(ordVec));
              c.localSet(A);
              c.i32Const(0);
              c.localSet(saw);
              c.i32Const(0);
              c.localSet(re);
              c.i32Const(-1);
              c.localSet(last);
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
              c.block(); // $next
              ofields.forEach((f, j) => {
                c.localGet(oE);
                c.structGet(entryT, ENTRY_KEY);
                this.pushStrLitInto(c, f.name);
                c.call(this.strEqHelper());
                c.ifVoid();
                // first sighting: flag, append, note a reorder
                c.localGet(A);
                c.structGet(ordVec.struct, 1);
                c.i32Const(j);
                this.vecs.emitElemRead(c, ordVec);
                c.f64Const(0);
                c.f64Eq();
                c.ifVoid();
                c.localGet(A);
                c.structGet(ordVec.struct, 1);
                c.i32Const(j);
                c.f64Const(1);
                c.arraySet(ordVec.bufType);
                c.localGet(A);
                c.f64Const(j);
                c.call(this.vecs.pushOne(ordVec));
                c.localGet(saw);
                c.localGet(last);
                c.i32Const(j);
                c.i32GtS();
                c.i32Or();
                c.ifVoid();
                c.i32Const(1);
                c.localSet(re);
                c.end();
                c.i32Const(j);
                c.localSet(last);
                c.end();
                c.br(1); // $next
                c.end();
              });
              // an added key: a marker unless it is an index key
              c.localGet(oE);
              c.structGet(entryT, ENTRY_KEY);
              c.call(this.dyn.idxKey());
              c.f64Const(0);
              c.f64Lt();
              c.ifVoid();
              c.localGet(A);
              c.f64Const(-1);
              c.call(this.vecs.pushOne(ordVec));
              c.i32Const(1);
              c.localSet(saw);
              c.else_();
              // an index added key: the fast path holds none
              c.i32Const(1);
              c.localSet(re);
              c.end();
              c.end(); // $next
              c.localGet(oI);
              c.i32Const(1);
              c.i32Add();
              c.localSet(oI);
              c.br(0);
              c.end();
              c.end();
              c.localGet(re);
              c.ifVoid();
              c.localGet(r);
              c.localGet(A);
              c.structSet(info.struct, info.order);
              c.end();
            }
          }
          c.localGet(r);
        }
        return true;
      }
      case "bytes": {
        // A Uint32Array / Int32Array / Float32Array exits BY REFERENCE:
        // the `$bytes` the dynamic typed array holds (dyn-typed.ts,
        // SEMANTICS.md S014's bytes amendment).
        if (t.elem !== "u8") {
          if (!this.typedDynLive) {
            this.refuse(`dynCheck:bytes:${t.elem}`, loc);
            return false;
          }
          emitTypedExit(c, dyn, t.elem, () =>
            this.emitWalkerFail(w, want, val, (x) => x.localGet(1), (x) => x.localGet(0)));
          return true;
        }
        kindGuard(DK.BYTES);
        // ALIASES (SEMANTICS.md S014's bytes exception): the SAME
        // `$bytes` ref `dynFrom` boxed comes back out here, never a
        // fresh copy — both directions of the boundary alias, matching
        // Node's erased cast exactly.
        dyn.bytesPayloadBytes(c, (x) => x.localGet(0));
        return true;
      }
      case "array": {
        if (t.elem.kind === "jsval") {
          // Unit P (review B2): an `any[]` slot (an `any[] | undefined`
          // parameter's array arm) takes the island array's vector BY
          // REFERENCE — jsExit's own array<jsval> arm (S044), never a copy:
          // a `push` through the parameter is the caller's array in Node.
          // array<jsval>'s vector type IS the dyn ARR payload's (vecKeyFor).
          if (this.vecInfoFor(t, loc) === null) return false;
          kindGuard(DK.ARR);
          dyn.arrPayload(c, (x) => x.localGet(0));
          return true;
        }
        const inner = this.dynCheckHelper(t.elem, loc);
        const out = this.vecInfoFor(t, loc);
        if (inner === null || out === null) return false;
        kindGuard(DK.ARR);
        const a = this.wlocal(w, dyn.arrRef());
        const r = this.wlocal(w, val);
        const i = this.wlocal(w, I32);
        const n = this.wlocal(w, I32);
        dyn.arrPayload(c, (x) => x.localGet(0));
        c.localSet(a);
        dyn.arrLen(c, (x) => x.localGet(a));
        c.localSet(n);
        c.f64Const(0);
        c.call(this.vecs.newLen(out));
        c.localSet(r);
        c.i32Const(0);
        c.localSet(i);
        c.block();
        c.loop();
        c.localGet(i);
        c.localGet(n);
        c.i32GeU();
        c.brIf(1);
        c.localGet(r);
        dyn.arrGet(c, (x) => x.localGet(a), (x) => x.localGet(i));
        dyn.pushPathIndex(c, (x) => x.localGet(1), (x) => x.localGet(i));
        c.call(inner);
        c.call(this.vecs.pushOne(out));
        this.emitWalkerPending(c, val);
        c.localGet(i);
        c.i32Const(1);
        c.i32Add();
        c.localSet(i);
        c.br(0);
        c.end();
        c.end();
        c.localGet(r);
        return true;
      }
      case "union": {
        const def = this.unionDef(t.unionId);
        // Arms in CANONICAL order, first FULL match wins — which is how
        // discriminated unions disambiguate: the arm whose declared
        // fields all fit. Matching is what makes that decidable BEFORE
        // any construction, so the chosen arm's builder cannot fail.
        //
        // THAT is why no pending check follows the inner check call
        // below, unlike every other nested call in these walkers: the
        // matcher and the checker agree arm by arm (`match(d)` true ⇒
        // `check(d)` reaches its return without touching the cell), so
        // the only way a check could throw here is a matcher that
        // accepted something its checker rejects — an emitter bug, not a
        // runtime condition. Add one if the two ever stop being generated
        // from the same type.
        for (let i = 0; i < def.arms.length; i++) {
          const arm = def.arms[i]!;
          const match = this.dynMatchHelper(arm, loc);
          if (match === null) return false;
          c.localGet(0);
          c.call(match);
          c.ifVoid();
          if (arm.kind === "undefinedT" || arm.kind === "nullT") {
            // A matched unit arm builds nothing: the answer is THE
            // interned immortal instance for the tag.
            c.globalGet(this.unions.unitGlobal(def.arms, i));
          } else {
            const struct = this.unionArmStruct(t.unionId, i, loc);
            const inner = this.dynCheckHelper(arm, loc);
            if (struct === null || inner === null) return false;
            c.i32Const(i);
            c.localGet(0);
            c.localGet(1);
            c.call(inner);
            c.structNew(struct);
          }
          c.return_();
          c.end();
        }
        this.emitWalkerFail(w, want, val, (x) => x.localGet(1), (x) => x.localGet(0));
        c.unreachable();
        return true;
      }
      case "func": {
        // The function boundary, OUT direction. A non-function kind fails
        // like any dynCheck; an IDENTICAL boxed signature hands back the
        // VERY SAME closure, which is what preserves identity across the
        // round trip (`u as typeof add` is `add`, so `=== add` is true);
        // anything else wraps in the per-target adapter, whose env owns
        // the box. C's arm one for one, with the i32 SIG compare standing
        // in for its `strcmp`.
        const pair = this.closSigFor(t, loc);
        const adapter = this.dynFnAdapter(t, loc);
        if (pair === null || adapter === null) return false;
        kindGuard(DK.FUNC);
        dyn.fnPayload(c, (x) => x.localGet(0));
        c.structGet(dyn.fnT(), FN_SIG);
        c.i32Const(this.dynFnSigId(typeKey(t)));
        c.i32Eq();
        c.ifVoid();
        dyn.fnPayload(c, (x) => x.localGet(0));
        c.structGet(dyn.fnT(), FN_CLOS);
        c.refCast(pair.clos);
        c.return_();
        c.end();
        this.emitPrimitiveCtorUnbox(c, t);
        c.refFunc(adapter.fn);
        c.localGet(0);
        c.structNew(adapter.env);
        return true;
      }
      case "object": {
        // The %Error extraction (INC-27 U5), C's dynCheck arm for the
        // class: the value must be an OBJ carrying the `%error` marker
        // (the encoding fromError builds — the same test `instanceof
        // Error` on a dyn value makes), and the error it stands for comes
        // back through the identity cache (errFromDynHelper). A failure
        // is the ordinary catchable "expected Error at $, got <kind>"
        // (SEMANTICS.md S009's checked-cast family) — unreachable from
        // the narrowing that emits this check, which tests the marker
        // first. Every other class keeps refusing by name.
        if (t.className !== "%Error") {
          this.refuse(`dynCheck:${t.kind}`, loc);
          return false;
        }
        kindGuard(DK.OBJ);
        dyn.objPayload(c, (x) => x.localGet(0));
        this.pushStrLitInto(c, "%error");
        c.call(dyn.objGet());
        c.refIsNull();
        c.ifVoid();
        this.emitWalkerFail(w, want, val, (x) => x.localGet(1), (x) => x.localGet(0));
        c.end();
        c.localGet(0);
        c.call(this.errFromDynHelper());
        return true;
      }
      default:
        this.refuse(`dynCheck:${t.kind}`, loc);
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitDynCheckBody: (typeof dynCheckPart)["emitDynCheckBody"];
  }
}
