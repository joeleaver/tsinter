/* DynBuilder part: keyGetRaw: the keyed read %w.dyn.keyGet, one build
 * over shared locals.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { TYPED_CTOR_SIG } from "../dyn-typed-ctor.js";
import { FN_PROTO_GENERATOR } from "../../../ir/nodes.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import {
  DK,
  DYN_KIND,
  DYN_REF,
  FN_CLOS,
  FN_SIG,
  FN_NAME,
  FN_ARITY,
  FN_PROTO,
  FN_PROTO_MEMBERS,
  OBJ_PROTO_MAP,
  BYTES_PAYLOAD_IS_BUFFER,
} from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../assembler/install-part.js";

export const dynKeyGetPart = {
  /** %w.dyn.keyGet(d, k, opt) → `d[k]`, the type-independent keyed read
   * (`scr_dyn_key_get`). A missing member is THE undefined immortal, which
   * is JS's own-property answer — prototype members like `toString` read
   * undefined too. An undefined or null RECEIVER throws Node's catchable
   * TypeError naming the key, unless `opt` (a `?.` step) short-circuits to
   * undefined instead. */
  keyGetRaw(): number {
    return this.cached(
      "keyGet",
      [this.dynRef(), this.deps.strRef(), I32],
      [this.dynRef()],
      (idx) => {
        const dynT = this.dynT();
        const c = new Code();
        const K = 3;
        const IDX = 4;
        const M = 5;
        const MSG = 6;
        const FP = 7;
        const RESULT = 8;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        this.bigFence(c, K, "reading a member of");
        // A symbol's own surface: `description`; Symbol.prototype's other
        // members stop by name; any other key reads undefined (Node).
        this.symArm(c, K, () => {
          c.localGet(1);
          this.deps.lit(c, "description");
          c.call(this.deps.strEq());
          c.ifVoid();
          this.symPayload(c, 0);
          c.structGet(this.deps.sym!.symType(), this.deps.sym!.descField());
          c.localTee(MSG);
          c.refIsNull();
          c.ifResult(this.dynRef());
          c.globalGet(this.undefinedGlobal());
          c.else_();
          this.boxStr(c, (x) => x.localGet(MSG));
          c.end();
          c.return_();
          c.end();
          for (const m of ["toString", "valueOf", "constructor"]) {
            c.localGet(1);
            this.deps.lit(c, m);
            c.call(this.deps.strEq());
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, `reading '${m}' of a Symbol held in a dynamic value as a value is not supported yet`));
            c.unreachable();
            c.end();
          }
          c.globalGet(this.undefinedGlobal());
        });
        // Unit I: a dynamic typed array's own surface (dyn.ts typedKey).
        this.typedArm(c, 0, K, () => {
          c.localGet(0);
          c.localGet(1);
          c.call(this.typedKey());
        });
        // Nullish receiver: short-circuit, or Node's message.
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.localGet(2);
        c.ifVoid();
        c.globalGet(this.undefinedGlobal());
        c.return_();
        c.end();
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "Cannot read properties of undefined (reading '");
        c.else_();
        this.deps.lit(c, "Cannot read properties of null (reading '");
        c.end();
        c.localGet(1);
        c.call(this.deps.concat());
        this.deps.lit(c, "')");
        c.call(this.deps.concat());
        c.localSet(MSG);
        this.deps.throwTypeError(c, (x) => x.localGet(MSG));
        c.refNull(dynT);
        c.return_();
        c.end();
        // A promise's then/catch/finally read as a value (S015's promise
        // amendment): Promise.prototype's interned method boxes.
        c.localGet(K);
        c.i32Const(DK.PROMISE);
        c.i32Eq();
        c.ifVoid();
        for (const m of ["then", "catch", "finally"] as const) {
          c.localGet(1);
          this.deps.lit(c, m);
          c.call(this.deps.strEq());
          c.ifVoid();
          c.call(this.promiseMethodFn(m));
          c.return_();
          c.end();
        }
        c.end();
        // Function.prototype's call/apply/bind read off one of those boxes:
        // not modeled on them (S015's promise amendment) — stops by name.
        c.localGet(K);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifVoid();
        for (const m of ["then", "catch", "finally"] as const) {
          const g = this.promiseMethodGlobals.get(m);
          if (g === undefined) continue;
          c.localGet(0);
          c.globalGet(g);
          c.refEq();
          c.ifVoid();
          for (const fk of ["call", "apply", "bind"] as const) {
            c.localGet(1);
            this.deps.lit(c, fk);
            c.call(this.deps.strEq());
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, `reading '${fk}' of Promise.prototype.${m} read as a value from a dynamic promise`));
            c.refNull(dynT);
            c.return_();
            c.end();
          }
          c.end();
        }
        c.end();
        // Objects answer their own members — and, unit A2, their
        // prototypes' where a link exists, with an accessor member read
        // through its getter (`this` = the receiver, wherever on the
        // chain the getter lives).
        this.arm(c, K, [DK.OBJ], () => {
          // GH #238: so do the error prototype objects.
          this.errProtoGuard(c, (x) => x.localGet(0), "reading a member of");
          if (this.objModelLive) {
            // Units U3 + U4: the Object.prototype stand-in models only its
            // identity; a member read through it stops by name.
            c.localGet(0);
            c.structGet(dynT, DYN_REF);
            c.call(this.om.objectProto());
            c.structGet(dynT, DYN_REF);
            c.refEq();
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, "reading a member of Object.prototype held as a dynamic value is not supported yet"));
            c.refNull(dynT);
            c.return_();
            c.end();
          }
          // GH #137: an encoding's marker reads as the plain `true` (its
          // link stays inside the encoding).
          c.localGet(1);
          c.arrayLen();
          c.i32Const(6);
          c.i32Eq();
          c.ifVoid();
          c.localGet(1);
          this.deps.lit(c, "%error");
          c.call(this.deps.strEq());
          c.ifVoid();
          this.objPayload(c, (x) => x.localGet(0));
          c.call(this.errLinkOf());
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.globalGet(this.boolGlobal(true));
          c.return_();
          c.end();
          c.end();
          c.end();
          // GH #137: an error's encoding reads `name` / `message` off the
          // error itself (errWriteThrough keeps the two in step): a typed
          // write lands there without touching the encoding. GH #191: a
          // mirrored error's every own member reads live too.
          if (this.deps.errView !== undefined) {
            c.i32Const(1);
          } else {
            c.localGet(1);
            c.arrayLen();
            c.i32Const(4);
            c.i32Eq();
            c.localGet(1);
            c.arrayLen();
            c.i32Const(7);
            c.i32Eq();
            c.i32Or();
          }
          c.ifVoid();
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errLiveMember());
          c.localTee(M);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(M);
          c.return_();
          c.end();
          c.end();
          if (this.regexLive) {
            // Unit F1: an island RegExp's own accessors and fenced
            // prototype functions come first.
            this.objPayload(c, (x) => x.localGet(0));
            c.refTest(this.objRegexT());
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            c.localGet(1);
            c.call(this.regexKey());
            c.localTee(M);
            c.refIsNull();
            c.i32Eqz();
            c.globalGet(this.deps.excKind());
            c.i32Or();
            c.ifVoid();
            c.localGet(M);
            c.return_();
            c.end();
            c.end();
          }
          if (this.builtinTablesLive) {
            // GH #183/#185: an untyped Map's `size` getter reads its table.
            c.localGet(0);
            c.call(this.builtinOf());
            c.i32Const(OBJ_PROTO_MAP);
            c.i32Eq();
            c.ifVoid();
            c.localGet(1);
            this.deps.lit(c, "size");
            c.call(this.deps.strEq());
            c.ifVoid();
            c.localGet(0);
            c.call(this.builtinTableFn());
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            this.boxNum(c, (x) => {
              x.localGet(0);
              x.call(this.builtinTableFn());
              x.refCastNull(this.deps.builtinTables!.mapT());
              x.call(this.deps.builtinTables!.mapFn("size"));
            });
            c.return_();
            c.end();
            c.end();
            c.end();
            // ...and its prototype methods read as their function values.
            c.localGet(0);
            c.localGet(1);
            c.call(this.builtinMember());
            c.localTee(M);
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            c.localGet(M);
            c.return_();
            c.end();
          }
          if (this.urlLive) {
            // Unit I: a URL's modeled getters, and its fenced members.
            this.objPayload(c, (x) => x.localGet(0));
            c.refTest(this.objUrlT());
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            c.localGet(1);
            c.call(this.urlKey());
            c.localTee(M);
            c.refIsNull();
            c.i32Eqz();
            c.globalGet(this.deps.excKind());
            c.i32Or();
            c.ifVoid();
            c.localGet(M);
            c.return_();
            c.end();
            c.end();
          }
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.accessorsLive || this.protoLinkLive ? this.memberLookup() : this.objGet());
          c.localTee(M);
          c.refIsNull();
          c.ifResult(this.dynRef());
          // S138: a prototype member an Error subclass's encoding lacks.
          if (this.deps.errProtoDeclares !== undefined) {
            this.objPayload(c, (x) => x.localGet(0));
            c.localGet(1);
            c.call(this.errProtoFence());
          }
          c.globalGet(this.undefinedGlobal());
          c.else_();
          this.resolveCellInto(c, 0, M, (x) => x.refNull(dynT));
          c.localGet(M);
          c.end();
        });
        this.arm(c, K, [DK.ARR], () => {
          if (this.tplLive) {
            // Unit A2: a tag call's strings array answers `raw`.
            c.localGet(1);
            this.deps.lit(c, "raw");
            c.call(this.deps.strEq());
            c.ifVoid();
            c.localGet(0);
            c.refTest(this.tplT());
            c.ifVoid();
            c.localGet(0);
            c.refCast(this.tplT());
            c.structGet(this.tplT(), 3);
            c.return_();
            c.end();
            c.end();
          }
          this.pushIsLength(c, (x) => x.localGet(1));
          c.ifVoid();
          this.boxNum(c, (x) => {
            this.arrLen(x, (y) => this.arrPayload(y, (z) => z.localGet(0)));
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          c.localGet(1);
          c.call(this.canonIdx());
          c.localTee(IDX);
          c.i32Const(0);
          c.i32GeS();
          c.ifVoid();
          c.localGet(IDX);
          this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(0)));
          c.i32LtU();
          c.ifVoid();
          this.arrGet(
            c,
            (x) => this.arrPayload(x, (y) => y.localGet(0)),
            (x) => x.localGet(IDX),
          );
          c.return_();
          c.end();
          c.end();
          c.globalGet(this.undefinedGlobal());
        });
        // BYTES: the ARR arm with the element source swapped. "length"
        // still READS correctly here (this is keyGet, not hasOwn/objWalk
        // — being own-key-absent doesn't make it unreadable, exactly
        // like `"abc".length` reading fine despite string length also
        // being non-own on primitives' boxed form). "byteLength" reads
        // the SAME count: this tier's bytes<u8> representation is
        // ALWAYS single-byte elements (canExitIslandToType admits only
        // `elem === "u8"`), so a typed array's `.length` and
        // `.byteLength` are the identical number by construction —
        // measured against Node (both non-own, Object.hasOwn/keys agree
        // unaffected; only the READ gains the second spelling, increment
        // 21 gate 4's own jsExit-composite work newly reaching this
        // shape through an unchecked-overload `Uint8Array`-declared
        // island result).
        this.arm(c, K, [DK.BYTES], () => {
          if (this.deps.bytesCtor !== undefined) {
            // Unit I: `constructor` reads Uint8Array's (or Buffer's)
            // interned constructor FUNC (dyn.ts bytesCtorFn).
            c.localGet(1);
            this.deps.lit(c, "constructor");
            c.call(this.deps.strEq());
            c.ifVoid();
            this.bytesPayload(c, (x) => x.localGet(0));
            c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
            c.ifResult(this.dynRef());
            c.call(this.bytesCtorFn("Buffer", 3));
            c.else_();
            c.call(this.bytesCtorFn("Uint8Array", 3));
            c.end();
            c.return_();
            c.end();
          }
          this.pushIsLength(c, (x) => x.localGet(1));
          c.localGet(1);
          this.deps.lit(c, "byteLength");
          c.call(this.deps.strEq());
          c.i32Or();
          c.ifVoid();
          this.boxNum(c, (x) => {
            this.bytesLenI32(x, (y) => this.bytesPayloadBytes(y, (z) => z.localGet(0)));
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          c.localGet(1);
          c.call(this.canonIdx());
          c.localTee(IDX);
          c.i32Const(0);
          c.i32GeS();
          c.ifVoid();
          c.localGet(IDX);
          this.bytesLenI32(c, (x) => this.bytesPayloadBytes(x, (y) => y.localGet(0)));
          c.i32LtU();
          c.ifVoid();
          this.boxNum(c, (x) => {
            this.bytesPayloadBytes(x, (y) => y.localGet(0));
            x.localGet(IDX);
            x.f64ConvertI32U();
            x.call(this.deps.bytesGet());
          });
          c.return_();
          c.end();
          c.end();
          c.globalGet(this.undefinedGlobal());
        });
        this.arm(c, K, [DK.STR], () => {
          this.pushIsLength(c, (x) => x.localGet(1));
          c.ifVoid();
          this.boxNum(c, (x) => {
            x.localGet(0);
            x.structGet(dynT, DYN_REF);
            emitFlatCast(x, this.deps.strType());
            x.arrayLen();
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          c.localGet(1);
          c.call(this.canonIdx());
          c.localTee(IDX);
          c.i32Const(0);
          c.i32GeS();
          c.ifVoid();
          c.localGet(IDX);
          c.localGet(0);
          c.structGet(dynT, DYN_REF);
          emitFlatCast(c, this.deps.strType());
          c.arrayLen();
          c.i32LtU();
          c.ifVoid();
          // One code unit as its own string — JS's "abc"[1].
          this.boxStr(c, (x) => {
            x.i32Const(1);
            x.arrayNewDefault(this.deps.strType());
            x.localSet(MSG);
            x.localGet(MSG);
            x.i32Const(0);
            x.localGet(0);
            x.structGet(dynT, DYN_REF);
            emitFlatCast(x, this.deps.strType());
            x.localGet(IDX);
            x.arrayGetU(this.deps.strType());
            x.arraySet(this.deps.strType());
            x.localGet(MSG);
          });
          c.return_();
          c.end();
          c.end();
          c.globalGet(this.undefinedGlobal());
        });
        // A FUNC box answers its own-property table FIRST (P4: the
        // FN_CLOS-keyed side table above), then the two function-
        // instance members Node defines, `scr_dyn_fn_get` ported: `name`
        // (the empty string when the value is anonymous — C's
        // `d->v.fn.name ? : ""`) and `length` (the declared arity). BOTH
        // are compile-time approximations of Node's answers rather than
        // equal to them — SEMANTICS.md S020 has the cases. A `name`
        // entry IN THE TABLE wins over FN_NAME — the same precedence the
        // rendering side (inspect.ts) needs for a redefined name.
        // Everything else falls through to undefined, C's NULL answer
        // reaching the same place.
        this.arm(c, K, [DK.FUNC], () => {
          // A generator function's `prototype` is what its generator
          // objects inherit; they do not look up through it here, so a
          // read stops by name in every module (with or without the
          // object model).
          c.localGet(1);
          this.deps.lit(c, "prototype");
          c.call(this.deps.strEq());
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_PROTO);
          c.i32Const(FN_PROTO_GENERATOR);
          c.i32And();
          c.i32Const(0);
          c.i32Ne();
          c.i32And();
          c.ifVoid();
          if (this.deps.fence !== undefined) {
            this.deps.fence(c, (x) => this.deps.lit(x, "a generator function's 'prototype' (the prototype its generator objects inherit) is not supported yet"));
          }
          c.refNull(dynT);
          c.return_();
          c.end();
          if (this.objModelLive) {
            // Unit U4: an ordinary function's `prototype`, made on first use.
            // (Item 10: not a typed-array constructor box's, which refuses
            // by name below; Node's is the real TypedArray prototype.)
            c.localGet(1);
            this.deps.lit(c, "prototype");
            c.call(this.deps.strEq());
            if (this.deps.bytesCtor !== undefined) {
              this.fnPayload(c, (x) => x.localGet(0));
              c.structGet(this.fnT(), FN_SIG);
              c.i32Const(TYPED_CTOR_SIG);
              c.i32Ne();
              c.i32And();
            }
            c.ifVoid();
            c.localGet(0);
            c.call(this.om.fnPrototype());
            c.return_();
            c.end();
          }
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_CLOS);
          c.call(this.fnPropsFind());
          c.localTee(FP);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          // enumT first, then hidT — get-shaped surfaces ignore
          // enumerability (design §4's own measured split).
          this.objPayload(c, (x) => {
            x.localGet(FP);
            x.structGet(this.fnPropsT(), 1);
          });
          c.localGet(1);
          c.call(this.objModelLive ? this.objGetRaw() : this.objGet());
          c.localTee(RESULT);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          // Units U3 + U4: an accessor runs with the function as receiver.
          if (this.objModelLive) this.resolveCellInto(c, 0, RESULT, (x) => x.refNull(dynT));
          c.localGet(RESULT);
          c.return_();
          c.end();
          this.objPayload(c, (x) => {
            x.localGet(FP);
            x.structGet(this.fnPropsT(), 2);
          });
          c.localGet(1);
          c.call(this.objModelLive ? this.objGetRaw() : this.objGet());
          c.localTee(RESULT);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          // Units U3 + U4: an accessor runs with the function as receiver.
          if (this.objModelLive) this.resolveCellInto(c, 0, RESULT, (x) => x.refNull(dynT));
          c.localGet(RESULT);
          c.return_();
          c.end();
          c.end();
          c.localGet(1);
          this.deps.lit(c, "name");
          c.call(this.deps.strEq());
          c.ifVoid();
          this.stubFence(c, "name");
          this.boxStr(c, (x) => {
            this.fnPayload(x, (y) => y.localGet(0));
            x.structGet(this.fnT(), FN_NAME);
            x.localTee(MSG);
            x.refIsNull();
            x.ifResult(this.deps.strRef());
            this.deps.lit(x, "");
            x.else_();
            x.localGet(MSG);
            x.end();
          });
          c.return_();
          c.end();
          this.pushIsLength(c, (x) => x.localGet(1));
          c.ifVoid();
          this.stubFence(c, "length");
          // An arity of -1: a callback whose function the compiler could not
          // resolve (several, or none it can name) — its Node length is not
          // known, so the read stops by name.
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_ARITY);
          c.i32Const(-1);
          c.i32Eq();
          c.ifVoid();
          this.deps.fence(c, (x) => this.deps.lit(x, "reading the length of a callback parameter whose function this build cannot resolve (an optional or defaulted parameter makes it differ per function) is not supported yet"));
          c.unreachable();
          c.end();
          this.boxNum(c, (x) => {
            this.fnPayload(x, (y) => y.localGet(0));
            x.structGet(this.fnT(), FN_ARITY);
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          if (this.deps.bytesCtor !== undefined) {
            // Unit I: a typed-array / Buffer `constructor` box (FN_SIG
            // TYPED_CTOR_SIG, dyn.bytesCtorFn) answers name and length above and its
            // BYTES_PER_ELEMENT here (1 for Uint8Array and Buffer, 8 for
            // Float64Array, 4 for the 32-bit kinds); every other static member (from, of,
            // prototype, isBuffer, …) refuses by name — the box carries
            // none of them, so undefined would be silently wrong.
            this.fnPayload(c, (x) => x.localGet(0));
            c.structGet(this.fnT(), FN_SIG);
            c.i32Const(TYPED_CTOR_SIG);
            c.i32Eq();
            c.ifVoid();
            c.localGet(1);
            this.deps.lit(c, "BYTES_PER_ELEMENT");
            c.call(this.deps.strEq());
            c.ifVoid();
            this.boxNum(c, (x) => {
              this.fnPayload(x, (y) => y.localGet(0));
              x.structGet(this.fnT(), FN_NAME);
              this.deps.lit(x, "Uint8Array");
              x.call(this.deps.strEq());
              this.fnPayload(x, (y) => y.localGet(0));
              x.structGet(this.fnT(), FN_NAME);
              this.deps.lit(x, "Buffer");
              x.call(this.deps.strEq());
              x.i32Or();
              x.ifResult(F64);
              x.f64Const(1);
              x.else_();
              this.fnPayload(x, (y) => y.localGet(0));
              x.structGet(this.fnT(), FN_NAME);
              this.deps.lit(x, "Float64Array");
              x.call(this.deps.strEq());
              x.ifResult(F64);
              x.f64Const(8);
              x.else_();
              x.f64Const(4);
              x.end();
              x.end();
            });
            c.return_();
            c.end();
            this.deps.lit(c, "reading '");
            c.localGet(1);
            c.call(this.deps.concat());
            this.deps.lit(c, "' of a typed-array constructor read from a dynamic value is not supported yet");
            c.call(this.deps.concat());
            c.localSet(MSG);
            this.deps.fence(c, (x) => x.localGet(MSG));
            c.refNull(this.dynT());
            c.return_();
            c.end();
          }
          // GH #135: a constructor read from a dynamic value (SIG -2/-3,
          // the emitter's ctorGetHelper) carries name and length only;
          // its other members (prototype, statics) refuse by name.
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_SIG);
          c.i32Const(-2);
          c.i32Eq();
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_SIG);
          c.i32Const(-3);
          c.i32Eq();
          c.i32Or();
          c.ifVoid();
          this.deps.lit(c, "reading '");
          c.localGet(1);
          c.call(this.deps.concat());
          this.deps.lit(c, "' of a constructor read from a dynamic value (`x.constructor`) is not supported yet");
          c.call(this.deps.concat());
          c.localSet(MSG);
          this.deps.fence(c, (x) => x.localGet(MSG));
          c.refNull(this.dynT());
          c.return_();
          c.end();
          if (this.objModelLive) {
            // Units U3 + U4: a key the function does not own is read from
            // Function.prototype (then Object.prototype) in Node; neither
            // is modeled as an object here, so their members stop by name
            // rather than reading undefined. (Calls of call/apply/bind
            // keep their own lowering.)
            FN_PROTO_MEMBERS.forEach((m, i) => {
              c.localGet(1);
              this.deps.lit(c, m);
              c.call(this.deps.strEq());
              if (i > 0) c.i32Or();
            });
            c.ifVoid();
            this.deps.lit(c, "reading '");
            c.localGet(1);
            c.call(this.deps.concat());
            this.deps.lit(c, "' of a function held as a dynamic value (a Function.prototype member) is not supported yet");
            c.call(this.deps.concat());
            c.localSet(MSG);
            this.deps.fence(c, (x) => x.localGet(MSG));
            c.refNull(this.dynT());
            c.return_();
            c.end();
          }
          c.globalGet(this.undefinedGlobal());
        });
        // BYTES has its OWN arm above now; HANDLE and JSVAL are still
        // unconstructible on this tier.
        const handle = this.deps.handle;
        if (handle !== undefined) {
          // INC-29 U1: the handle's own properties (net.ts).
          this.arm(c, K, [DK.HANDLE], () => {
            c.localGet(0);
            c.localGet(1);
            c.call(handle.keyGet());
          });
          this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
        } else {
          this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
        }
        // NUM and BOOL have no own properties: JS reads undefined.
        c.globalGet(this.undefinedGlobal());
        this.mb.setBody(
          idx,
          [
            I32 /* K=3 */,
            I32 /* IDX=4 */,
            this.dynRef() /* M=5 */,
            this.deps.strRef() /* MSG=6 */,
            { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=7 */,
            this.dynRef() /* RESULT=8 */,
          ],
          c.bytes(),
        );
      },
    );
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    keyGetRaw: (typeof dynKeyGetPart)["keyGetRaw"];
  }
}
