/* Assembler part: the static→dyn walker's body (dynFrom, C's sc_td_N),
 * which deep-copies a typed value into a dyn tree, and GH #138's
 * dynamic Buffer box.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrRecordShape, type IrType, type SrcLoc, isUnitType, isVoidValueShape } from "../../../../ir/nodes.js";
import { DK } from "../../dynb/layout.js";
import { PROM_CONV } from "../../promisesb/fields.js";
import { I32 } from "../../module.js";
import { UNDEF_UNION_TAG } from "../../undef.js";
import { boxTag } from "../../unions.js";
import type { WExpr } from "../../smb/wir.js";
import { PS_TAG_STDOUT, EQ_HEAP } from "../consts/layout.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const dynFromPart = {
  emitDynFromBody(w: WalkerCtx, t: IrType, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const dyn = this.dyn;
    if (this.undefSlots && t.kind !== "f64" && t.kind !== "dyn" && t.kind !== "jsval" && !isUnitType(t) && t.kind !== "void" && t.kind !== "caught") {
      // Unit U (SEMANTICS.md S119): a typed slot's undefined crosses as
      // the dynamic undefined (an f64's by boxNum).
      c.localGet(0);
      this.emitIsUndefOnStack(t, c);
      c.ifVoid();
      c.globalGet(dyn.undefinedGlobal());
      c.return_();
      c.end();
    }
    // an array-extending interface's value with named members
    this.emitExtrasCopyFence(c, t);
    switch (t.kind) {
      case "f64":
        dyn.boxNum(c, (x) => x.localGet(0));
        return true;
      case "bigint":
        dyn.boxBig(c, (x) => x.localGet(0));
        return true;
      case "symbol":
        dyn.boxSym(c, (x) => x.localGet(0));
        return true;
      case "bool":
        dyn.boxBool(c, (x) => x.localGet(0));
        return true;
      case "string":
        dyn.boxStr(c, (x) => x.localGet(0));
        return true;
      case "undefinedT":
        c.globalGet(dyn.undefinedGlobal());
        return true;
      case "nullT":
        c.globalGet(dyn.nullGlobal());
        return true;
      case "dyn":
        // Already dyn — C's retain, which the GC makes a no-op.
        c.localGet(0);
        return true;
      case "jsval":
        // jsval ≡ dyn (increment 21): a jsval-typed value this walker is
        // asked to convert is ALREADY a dyn box — same identity arm as
        // "dyn" above. The dynFrom NODE's own operand can never be bare
        // jsval (that is dynFromJsval's domain — validate.ts's
        // canConvertToDyn has no jsval arm), but THIS internal walker is
        // reached from a SECOND caller too: emitDynFnThunkBody's boxed-
        // callback return conversion (`t.ret.kind === "jsval"` calls
        // dynFromHelper(t.ret) directly, emitter.ts ~4024) — a dyn-
        // invoke callback (e.g. the `flatMap` receiver's own callback)
        // whose inferred/declared RETURN type is jsval hits this arm on
        // its bare return value, not on a nested array/record position.
        // Measured: 2583/2585-dyn-nullish-coalesce.js's flatMap callback
        // `(v) => (v === 1 ? [v, v] : v)` is what surfaced the gap.
        c.localGet(0);
        return true;
      case "bytes": {
        // Non-u8 never crosses (the LLVM lane's own stance, dyn.ts:365/
        // 582/1023 — there it's a compiler-internal crash; here it is a
        // real, named refusal instead of inheriting either the crash or
        // silently mishandling it).
        if (t.elem !== "u8") {
          // Unit I: a Uint32Array / Int32Array / Float32Array crosses BY
          // REFERENCE (the bytes alias, S014's bytes rule) as a dynamic
          // typed array (dyn.ts typedT — JSVAL-tagged, so a reader not
          // taught about it traps rather than answer an empty object).
          if (!this.typedDynLive) {
            this.refuse(`dynFrom:bytes:${t.elem}`, loc);
            return false;
          }
          dyn.boxTyped(c, (x) => x.localGet(0), t.elem);
          return true;
        }
        // SEMANTICS.md S014's bytes exception: ALIASES, never copies —
        // the SAME `$bytes` ref the caller pushed becomes the payload's
        // `bytes` field directly. The Buffer flag is `false` here
        // unconditionally: the IR has no surviving Buffer-vs-Uint8Array
        // marker by the time a value reaches this call (types.ts erases
        // both to the identical `bytes<u8>` IR type before dynFrom ever
        // sees them — measured, not assumed; SEMANTICS.md S037 has the
        // full trace, including that the LLVM lane's own generic
        // crossing site has the SAME gap today). Item 10: where the program
        // marks values (bytes-mark.ts), the mark the value carries decides
        // instead — a Buffer or DataView however it got here.
        if (this.bytesMarkLive) {
          c.localGet(0);
          c.call(this.bytesMarks.boxU8Fn());
          return true;
        }
        dyn.boxBytes(c, (x) => {
          dyn.pushNewBytesPayload(
            x,
            (y) => y.localGet(0),
            (y) => y.i32Const(0),
          );
        });
        return true;
      }
      case "url": {
        // Unit I: a URL crosses BY REFERENCE (Node's own object, any view
        // of it reads the same components) as a dynamic URL (dyn.ts objUrl).
        if (!this.urlDynLive) {
          this.refuse("dynFrom:url", loc);
          return false;
        }
        dyn.boxUrl(c, (x) => x.localGet(0));
        return true;
      }
      case "object": {
        // The only class the boundary admits is an ERROR (the frontend's
        // canConvertToDyn gate), and it converts to the reserved-key
        // encoding through the identity cache — a class rooted anywhere
        // else has no dyn shape at all and refuses by NAME.
        if (!this.isErrorRooted(t.className)) {
          this.refuse(`dynFrom:object:${t.className}`, loc);
          return false;
        }
        c.localGet(0);
        c.call(dyn.fromError());
        return true;
      }
      case "record": {
        const shape = this.recordShapes.get(t.shapeId);
        const info = this.recordInfo(t.shapeId, loc, false);
        if (shape === undefined || info === null) return false;
        if (isVoidValueShape(shape)) {
          // What a `() => void` function gave, already dynamic.
          const slot = info.tuple ? undefined : info.fieldIndex.get("%value");
          if (slot === undefined) return false;
          c.localGet(0);
          c.structGet(info.struct, slot);
          return true;
        }
        if (info.tuple) {
          // A tuple converts as the JSON ARRAY it is everywhere else.
          const a = this.wlocal(w, dyn.arrRef());
          c.f64Const(0);
          c.call(this.vecs.newLen(this.dynVecInfo()));
          c.localSet(a);
          for (const f of this.tupleFieldOrder(shape)) {
            const inner = this.dynFromHelper(f.type, loc);
            if (inner === null || !info.elems.has(f.name)) return false;
            c.localGet(a);
            c.localGet(0);
            info.elems.get(c, f.name);
            c.call(inner);
            c.call(dyn.arrPush());
          }
          dyn.boxArr(c, (x) => x.localGet(a));
          return true;
        }
        const o = this.wlocal(w, dyn.objRef());
        dyn.pushNewObj(c, false);
        c.localSet(o);
        // Keys insert in DECLARED order: a dyn object's insertion order is
        // observable (Object.keys, for-in, JSON), so it must be JS's.
        // GH #132: a record off the fast path inserts its own keys in its
        // own order (IR recordOrder), each present whatever it holds.
        const dynFast = (): boolean => {
        for (const f of this.dynFieldOrder(shape)) {
          const inner = this.dynFromHelper(f.type, loc);
          const slot = info.fieldIndex.get(f.name);
          if (inner === null || slot === undefined) return false;
          // Boards #178/#230: an OPTIONAL field whose type is only units
          // (TypeScript's phantom `b?: undefined` members of a widened
          // literal) is no own key while it holds undefined, so it does not
          // cross; any other optional field crosses whatever it holds
          // (SEMANTICS.md S091).
          const absentWhenUndef = this.optionalUndefArmed(f) && f.type.kind === "union" && this.unionDef(f.type.unionId).arms.every((a) => isUnitType(a));
          // S119 (i): a missing key is no own key on this side either.
          const plain = this.undefMarksLive && f.type.kind !== "union" && f.type.kind !== "dyn" && f.type.kind !== "jsval" && !isUnitType(f.type);
          if (absentWhenUndef) {
            c.localGet(0);
            c.structGet(info.struct, slot);
            c.structGet(this.unions.base(), 0);
            c.i32Const(UNDEF_UNION_TAG);
            c.i32Ne();
            c.ifVoid();
          } else if (plain) {
            c.localGet(0);
            c.structGet(info.struct, slot);
            this.emitIsUndefOnStack(f.type, c);
            c.call(this.fieldAbsentHelper());
            c.i32Eqz();
            c.ifVoid();
          }
          c.localGet(o);
          this.pushStrLitInto(c, f.name);
          c.localGet(0);
          c.structGet(info.struct, slot);
          if (f.type.kind === "func") {
            // GH #140: a function member boxes under its KEY — ES
            // SetFunctionName's answer for a method or an anonymous
            // function defined there (SEMANTICS.md S020's GH #140
            // amendment: one stored from elsewhere keeps the key too).
            const box = this.dynFnBox(f.type, loc);
            if (box === null) return false;
            this.pushStrLitInto(c, f.name);
            c.refNull(this.strType);
            c.i32Const(0);
            c.i32Const(this.declaredArity(f.type));
            c.call(box);
          } else c.call(inner);
          c.call(dyn.objPut());
          if (absentWhenUndef || plain) c.end();
        }
        return true;
        };
        const dynOne = (f: IrRecordShape["fields"][number]): boolean => {
          const inner = this.dynFromHelper(f.type, loc);
          const slot = info.fieldIndex.get(f.name);
          if (inner === null || slot === undefined) return false;
          c.localGet(o);
          this.pushStrLitInto(c, f.name);
          c.localGet(0);
          c.structGet(info.struct, slot);
          c.call(inner);
          c.call(dyn.objPut());
          return true;
        };
        // GH #227: the added keys join the walk (index keys first, then as
        // created among the declared fields).
        let dynOvf: { okey: number; one: () => boolean } | undefined;
        if (info.overflow !== null) {
          // The overflow TAIL: unlike dynCheck/dynMatch's width-CAPTURE
          // loops (which scan a SOURCE dyn object's raw storage order),
          // this walker is building a FRESH dyn object from a static
          // record — its own insertion order becomes what a later
          // Object.keys/JSON observes, so the entries must insert in JS
          // OWN-KEY order up front (keysJsOrder), exactly matching the
          // JSON writer's overflow-appending loop and the C reference's
          // `scr_map_keys_js_order` walk.
          const ovfType = shape.indexValue!;
          const ovfFromHelper = this.dynFromHelper(ovfType, loc);
          if (ovfFromHelper === null) return false;
          const okey = this.wlocal(w, this.strRef);
          const oval = this.wlocal(w, info.overflow.valVal);
          const ovfInfo = info.overflow;
          dynOvf = { okey, one: (): boolean => {
          // The found flag is always true here — okey came from this
          // exact map's own keysJsOrder scan moments ago, and nothing
          // else runs between that scan and this read to mutate it (same
          // reasoning as the JSON writer's overflow loop).
          c.localGet(0);
          c.structGet(info.struct, info.fieldIndex.size);
          c.localGet(okey);
          c.call(this.maps.get(ovfInfo));
          c.localSet(oval);
          c.drop();
          c.localGet(o);
          c.localGet(okey);
          c.localGet(oval);
          c.call(ovfFromHelper);
          c.call(dyn.objPut());
          return true;
          } };
        }
        if (!this.emitOrderedRecordWalk(c, w, info, shape, loc, dynFast, dynOne, dynOvf)) return false;
        dyn.boxObj(c, (x) => x.localGet(o));
        return true;
      }
      case "array": {
        if (t.elem.kind === "jsval") {
          // Unit P (review B2): an `any[]` value IS an island array's
          // vector (vecKeyFor: array<jsval> interns as the dyn ARR
          // payload's own vector), so it crosses back BY REFERENCE — the
          // same array, `===` and every later write shared, Node's answer
          // and the jsExit direction's (S044). Never a copy.
          if (this.vecInfoFor(t, loc) === null) return false;
          dyn.boxArr(c, (x) => x.localGet(0));
          return true;
        }
        const src = this.vecInfoFor(t, loc);
        const inner = this.dynFromHelper(t.elem, loc);
        if (src === null || inner === null) return false;
        const a = this.wlocal(w, dyn.arrRef());
        const i = this.wlocal(w, I32);
        const n = this.wlocal(w, I32);
        c.f64Const(0);
        c.call(this.vecs.newLen(this.dynVecInfo()));
        c.localSet(a);
        c.localGet(0);
        c.structGet(src.struct, 0);
        c.localSet(n);
        c.i32Const(0);
        c.localSet(i);
        c.block();
        c.loop();
        c.localGet(i);
        c.localGet(n);
        c.i32GeU();
        c.brIf(1);
        c.localGet(a);
        c.localGet(0);
        c.structGet(src.struct, 1);
        c.localGet(i);
        this.vecs.emitElemRead(c, src);
        c.call(inner);
        c.call(dyn.arrPush());
        c.localGet(i);
        c.i32Const(1);
        c.i32Add();
        c.localSet(i);
        c.br(0);
        c.end();
        c.end();
        dyn.boxArr(c, (x) => x.localGet(a));
        return true;
      }
      case "union": {
        const def = this.unionDef(t.unionId);
        const tag = this.wlocal(w, I32);
        c.localGet(0);
        c.structGet(this.unions.base(), 0);
        c.localSet(tag);
        for (let i = 0; i < def.arms.length; i++) {
          const arm = def.arms[i]!;
          c.localGet(tag);
          c.i32Const(boxTag(def.arms, i));
          c.i32Eq();
          c.ifVoid();
          if (arm.kind === "undefinedT") {
            c.globalGet(dyn.undefinedGlobal());
          } else if (arm.kind === "nullT") {
            c.globalGet(dyn.nullGlobal());
          } else {
            const struct = this.unionArmStruct(t.unionId, i, loc);
            const inner = this.dynFromHelper(arm, loc);
            if (struct === null || inner === null) return false;
            c.localGet(0);
            c.refCast(struct);
            c.structGet(struct, 1);
            c.call(inner);
          }
          c.return_();
          c.end();
        }
        // A corrupted tag is loud, never silent (the union helpers' rule).
        c.unreachable();
        return true;
      }
      case "promise": {
        // Promises box BY REFERENCE — identity is the promise, so one
        // promise crossing twice stays one JS value. C boxes the
        // ScrPromise directly when the inner type is ALREADY dyn, and
        // otherwise builds an adapter promise whose settle callback
        // converts the payload; this tier boxes the promise itself for
        // every inner type it builds and converts at the dyn reader
        // instead (INC-27 U4, below) — so identity is never an adapter's.
        //
        // jsval ≡ dyn (increment 21 stage C): a promise whose inner type
        // is jsval settles through the SAME (kind=EXC_REF, ref=<dyn
        // ref>) slot a promise<dyn> does — jsval's wasm representation
        // IS dyn's — so boxing the promise struct directly, with no
        // adapter, is representation-safe for this inner shape exactly
        // as it already is for literal "dyn". This is what the dynamic-
        // import bridge's own ASYNC builder closures need: their
        // declared return is ALWAYS `promise<jsval>` (lowering/island/
        // dynamic-import.ts lowerOwnModuleImport), boxed through THIS helper by their FUNC thunk's return
        // conversion — exercised by every async member of the ten
        // TLA/import claims below.
        //
        // array<jsval> (2633's `Promise<any[]>` shape, unit P) takes the
        // converter route below like any other composite: its payload is a
        // typed vector, read through PROM_CONV at the first dyn read (the
        // view is a fresh island array over the same elements). jsMarshal's
        // own promise arm and island Promise.all's result box land here.
        //
        // Any OTHER inner type (INC-27 U4) boxes the SAME promise too —
        // identity stays the promise, so a second crossing is `===` —
        // and its settled value is converted to dyn when a dyn reader
        // first asks for it, never at box time (a pending promise has no
        // value yet): numbers, booleans, strings and void by the payload's
        // own tag, composites (array, record, union) by a converter this
        // arm registers and records on the promise (PROM_CONV). Reaching
        // this arm is what makes the module carry the dyn promise fields
        // and the converting readers (the gate; see finalizeDynProm).
        // Every other inner type keeps refusing by name.
        if (t.inner.kind !== "dyn" && t.inner.kind !== "jsval") {
          const conv = this.dynPromConvFor(t.inner, loc);
          if (conv === null) {
            this.refuse("dynFrom:promise:adapt", loc);
            return false;
          }
          this.markDynPromGate();
          if (conv > 0) {
            // The first boxing site decides (the view is computed once
            // per promise, so a later box of another static type must
            // not change how it converts).
            const promT = this.proms.promT;
            c.localGet(0);
            c.structGet(promT, PROM_CONV);
            c.i32Eqz();
            c.ifVoid();
            c.localGet(0);
            c.i32Const(conv);
            c.structSet(promT, PROM_CONV);
            c.end();
          }
        }
        c.i32Const(DK.PROMISE);
        c.f64Const(0);
        c.localGet(0);
        c.structNew(dyn.dynT());
        return true;
      }
      case "func": {
        // A closure inside a converting composite (a union arm, a
        // thunk's result, an adapter's argument) boxes ANONYMOUSLY: by
        // the time a value reaches one of those positions its static
        // name is gone, so FN_NAME is null and `f.name` reads "".
        // C's `toDynExprC` func arm exactly. The NAMED spelling belongs
        // to the dynFrom EXPRESSION, which has `fnName` at hand.
        const box = this.dynFnBox(t, loc);
        if (box === null) return false;
        c.localGet(0);
        c.refNull(this.strType);
        c.refNull(this.strType);
        c.i32Const(0);
        c.i32Const(this.declaredArity(t));
        c.call(box);
        return true;
      }
      // INC-29 U1: a node:net Socket or Server boxes BY REFERENCE (the
      // checked-dynamic tree's HANDLE kind; DYN_NUM is the tag).
      case "netSocket":
      case "netServer":
        if (!this.netModule) {
          this.refuse(`dynFrom:${t.kind}`, loc);
          return false;
        }
        c.i32Const(DK.HANDLE);
        c.f64Const(t.kind === "netSocket" ? 1 : 2);
        c.localGet(0);
        c.structNew(dyn.dynT());
        return true;
      // A process output stream boxes as a HANDLE whose tag names it
      // (PS_TAG_STDOUT / PS_TAG_STDERR: fd + 10); no payload.
      case "procStream":
        if (!this.procStreamModule) {
          this.refuse(`dynFrom:${t.kind}`, loc);
          return false;
        }
        c.i32Const(DK.HANDLE);
        c.localGet(0);
        c.f64Const(PS_TAG_STDOUT - 1);
        c.f64Add();
        c.refNull(EQ_HEAP);
        c.structNew(dyn.dynT());
        return true;
      // INC-29 U2: IncomingMessage (3), ServerResponse (4), ClientRequest
      // (5) box by reference too (the Agent, 6, is born a handle).
      case "httpReq":
      case "httpRes":
      case "httpClientReq":
        if (!this.httpModule) {
          this.refuse(`dynFrom:${t.kind}`, loc);
          return false;
        }
        c.i32Const(DK.HANDLE);
        c.f64Const(t.kind === "httpReq" ? 3 : t.kind === "httpRes" ? 4 : 5);
        c.localGet(0);
        c.structNew(dyn.dynT());
        return true;
      default:
        this.refuse(`dynFrom:${t.kind}`, loc);
        return false;
    }
  },

  /** GH #138: box the bytes<u8> value `value` evaluates to as a dynamic
   * Buffer (the BYTES payload's Buffer flag set) — a crossing whose node
   * the checker types as a Buffer (SEMANTICS.md S037's GH #138 amendment).
   * The bytes are aliased, as every bytes crossing is (S014). */
  emitBufferDynBox(value: WExpr): void {
    const code = this.fn.code;
    const bref = this.acquireScratch(this.bytesB.bytesRef());
    this.walkExpr(value);
    code.localSet(bref);
    this.dyn.boxBytes(code, (x) =>
      this.dyn.pushNewBytesPayload(
        x,
        (y) => y.localGet(bref),
        (y) => y.i32Const(1),
      ),
    );
    this.releaseScratch(this.bytesB.bytesRef(), bref);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitDynFromBody: (typeof dynFromPart)["emitDynFromBody"];
    emitBufferDynBox: (typeof dynFromPart)["emitBufferDynBox"];
  }
}
