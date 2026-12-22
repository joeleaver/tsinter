/* DynBuilder part: truthiness, typeof, and toStr, the total ToString of
 * a dynamic value.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { FN_PROTO_SRC_TS } from "../../../ir/nodes.js";
import { emitBytesToStr } from "./bytes-proto-text.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import {
  DK,
  OWN_TOSTRING_REFUSAL,
  DYN_KIND,
  DYN_NUM,
  DYN_REF,
  FN_SIG,
  FN_NAME,
  FN_SRC,
  FN_PROTO,
  OBJ_PROTO,
  BYTES_PAYLOAD_REF,
  BYTES_PAYLOAD_IS_BUFFER,
} from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynToStringPart = {
  /** %w.dyn.truthy(d) → i32 — ToBoolean over a dyn value, `scr_dyn_truthy`
   * ported: bools by value, numbers falsy exactly for 0/-0/NaN, strings
   * falsy exactly when empty, every object-shaped kind true, the units
   * false. */
  truthy(): number {
    return this.cached("truthy", [this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const X = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => { this.bigPayload(c, 0); c.call(this.deps.big!.truthy()); });
      this.symArm(c, K, () => c.i32Const(1));
      this.typedArm(c, 0, K, () => c.i32Const(1)); // Unit I
      this.arm(c, K, [DK.BOOL], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
      });
      this.arm(c, K, [DK.NUM], () => {
        // (x == x) & (x != 0) — false for NaN, 0 and -0.
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.localTee(X);
        c.localGet(X);
        c.f64Eq();
        c.localGet(X);
        c.f64Const(0);
        c.f64Ne();
        c.i32And();
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.arrayLen();
        c.i32Const(0);
        c.i32Ne();
      });
      this.arm(c, K, [DK.UNDEF, DK.NULL], () => c.i32Const(0));
      // An island value's ToBoolean is the ENGINE's answer (the bigint 0n
      // edge); nothing constructs one on this tier.
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      c.i32Const(1); // OBJ, ARR, BYTES, FUNC, HANDLE, PROMISE
      this.mb.setBody(idx, [I32, F64], c.bytes());
    });
  },

  /** %w.dyn.typeof(d) → the JS `typeof` answer, `scr_dyn_typeof` ported.
   * `null` answers "object" — JS's oldest wart, preserved. The trailing
   * "undefined" is C's own default arm, which its exhaustive switch makes
   * dead; it is transcribed rather than dropped so the port reads against
   * the original. */
  typeOf(): number {
    return this.cached("typeof", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => this.deps.lit(c, "bigint"));
      this.symArm(c, K, () => this.deps.lit(c, "symbol"));
      this.typedArm(c, 0, K, () => this.deps.lit(c, "object")); // Unit I
      // The C runtime tested the island kind BEFORE the switch and
      // early-returned into the engine's own typeof — so JSVAL has no answer
      // this tier can spell, and it must not fall through to the default's
      // "undefined". Unconstructible here, so it traps instead of guessing
      // (truthy's JSVAL arm, same stance, same reason).
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      this.arm(c, K, [DK.BOOL], () => this.deps.lit(c, "boolean"));
      this.arm(c, K, [DK.NUM], () => this.deps.lit(c, "number"));
      this.arm(c, K, [DK.STR], () => this.deps.lit(c, "string"));
      this.arm(c, K, [DK.FUNC], () => this.deps.lit(c, "function"));
      this.arm(c, K, [DK.NULL, DK.OBJ, DK.ARR, DK.BYTES, DK.HANDLE, DK.PROMISE], () =>
        this.deps.lit(c, "object"),
      );
      this.deps.lit(c, "undefined");
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** %w.dyn.toStr(d) → `String(u)` over a dyn value — the C emitter's
   * `sc_ds` walker. Note how it differs from `typeof`'s table and from
   * the METHOD spelling `u.toString()`: numbers spell NaN and Infinity
   * out (JSON's `null` is a serializer-ism, not a ToString one), arrays
   * run Array.prototype.toString (join with "," where null and undefined
   * ELEMENTS render EMPTY and nested arrays flatten through the
   * recursion), and plain objects are "[object Object]".
   *
   * C accumulates into a byte buffer; this concatenates, which is
   * quadratic on a long array but is the only string-building primitive
   * the tier has (%w.concat is the one place string storage is written).
   * The union ToString helper made the same trade. */
  toStr(): number {
    return this.cached("toStr", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const OUT = 2;
      const I = 3;
      const N = 4;
      const A = 5;
      const E = 6;
      const O = 7;
      const BP = 8;
      const BR = 9;
      const concat = this.deps.concat();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => { this.bigPayload(c, 0); c.call(this.deps.big!.toStr10()); });
      this.symFence(c, K, "converting to a string");
      this.errProtoGuard(c, (x) => x.localGet(0), "converting to a string"); // GH #238 (review)
      emitBytesToStr(this, c, E); // GH #914
      this.typedArm(c, 0, K, () => {
        // Unit I: Array.prototype.join over the elements is not built; the
        // conversion sites are not catchable, so this refuses uncaught.
        this.deps.typed!.refuse(c, "converting a typed array held in a dynamic value to a string is not supported yet");
        c.unreachable();
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
      });
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      this.arm(c, K, [DK.NULL], () => this.deps.lit(c, "null"));
      this.arm(c, K, [DK.BOOL], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "true");
        c.else_();
        this.deps.lit(c, "false");
        c.end();
      });
      this.arm(c, K, [DK.NUM], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.call(this.deps.f64ToStr());
      });
      this.arm(c, K, [DK.ARR], () => {
        this.deps.lit(c, "");
        c.localSet(OUT);
        // V8's join-stack cycle guard (GH #134 review): an array already
        // being converted renders "". Nothing below returns early (its
        // fences trap), so the one joinLeave at the end balances it.
        c.localGet(0);
        c.call(this.joinEnter());
        c.i32Eqz();
        c.ifVoid();
        c.localGet(OUT);
        c.return_();
        c.end();
        this.arrPayload(c, (x) => x.localGet(0));
        c.localSet(A);
        this.arrLen(c, (x) => x.localGet(A));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        c.localGet(OUT);
        this.deps.lit(c, ",");
        c.call(concat);
        c.localSet(OUT);
        c.end();
        this.arrGet(c, (x) => x.localGet(A), (x) => x.localGet(I));
        c.localTee(E);
        c.structGet(dynT, DYN_KIND);
        // K is the OUTER dispatch's local, reused for the element kind.
        // Safe only because every arm above returns, so nothing after
        // this point reads the receiver's kind again — if an arm ever
        // falls through instead of returning, this needs its own local.
        c.localSet(K);
        // A null or undefined ELEMENT renders EMPTY — unlike the same
        // value at the top level, which spells itself out.
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(OUT);
        c.localGet(E);
        c.call(idx);
        c.call(concat);
        c.localSet(OUT);
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.call(this.joinLeave());
        c.localGet(OUT);
      });
      this.arm(c, K, [DK.OBJ], () => {
        // The dyn tree's ERROR encoding — an object carrying the reserved
        // "%error" key — renders as Error.prototype.toString ("Name:
        // message"), not "[object Object]". Every other object takes the
        // default text.
        if (this.viewsLive) {
          // A record or class-instance view converts from its member
          // names, never a snapshot: a snapshot reads every field, and one
          // with no dynamic form (a class's Map) would stop a conversion
          // that never reads it (GH #683). A view is never an error, a
          // RegExp, a URL, a container stand-in or a null-prototype
          // object, so the default text answers — unless a `toString` is
          // there to find (own, or its class's), the refusal below.
          this.isView(c, (x) => x.localGet(0));
          c.ifVoid();
          this.deps.lit(c, "toString");
          c.localSet(OUT);
          this.viewHasMember(c, 0, OUT);
          c.ifVoid();
          this.deps.fence(c, (x) => this.deps.lit(x, OWN_TOSTRING_REFUSAL));
          c.unreachable();
          c.end();
          this.deps.lit(c, "[object Object]");
          c.return_();
          c.end();
        }
        this.objPayload(c, (x) => x.localGet(0));
        c.localSet(O);
        // GH #134: an object with a `toString` member of its own (or on
        // its prototype chain) converts through it, which runs user code
        // and may throw: toStrUser's job. A site that converts through
        // this total helper instead refuses by name rather than answer
        // the inherited "[object Object]".
        c.localGet(O);
        this.deps.lit(c, "toString");
        c.call(this.protoLinkLive || this.accessorsLive ? this.memberLookup() : this.objGet());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, OWN_TOSTRING_REFUSAL));
        c.unreachable();
        c.end();
        c.localGet(O);
        this.deps.lit(c, "%error");
        c.call(this.objGet());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(O);
        c.call(this.errStr());
        c.return_();
        c.end();
        if (this.regexLive) {
          // Unit F1: an island RegExp converts as RegExp.prototype.toString.
          this.isRegexPayload(c, O);
          c.ifVoid();
          c.localGet(O);
          c.call(this.regexStr());
          c.return_();
          c.end();
        }
        if (this.urlLive) {
          // Unit I: a URL converts to its href.
          c.localGet(O);
          c.refTest(this.objUrlT());
          c.ifVoid();
          c.localGet(O);
          c.call(this.urlHref());
          c.return_();
          c.end();
        }
        const npRefuse = this.deps.nullProtoToStr;
        if (npRefuse !== undefined) {
          // A null-prototype object has no toString / valueOf to convert
          // through: Node throws a TypeError here. The tier refuses by
          // name instead of answering "[object Object]".
          c.localGet(O);
          c.structGet(this.objT(), OBJ_PROTO);
          this.protoIsNull(c);
          c.ifVoid();
          npRefuse(c);
          c.unreachable();
          c.end();
        }
        if (this.builtinObjsLive) {
          // An opaque container stand-in answers Object.prototype.toString
          // with its class's @@toStringTag (board #218).
          c.localGet(O);
          c.structGet(this.objT(), OBJ_PROTO);
          c.localSet(I);
          this.pushByBuiltinProto(c, I, (name) => `[object ${name}]`, (x) => this.deps.lit(x, "[object Object]"));
        } else {
          this.deps.lit(c, "[object Object]");
        }
      });
      // Object.prototype.toString with the Promise @@toStringTag.
      this.arm(c, K, [DK.PROMISE], () => this.deps.lit(c, "[object Promise]"));
      // The runtime handles inherit Object.prototype.toString.
      this.arm(c, K, [DK.HANDLE], () => {
        // (The process streams, tags 11 and 12, have no toStringTag.)
        const tags = this.deps.handle?.toStringTags === true ? (this.deps.handle.classNames ?? []).filter(([t]) => t < 11) : [];
        // #227: a fetch value's toStringTag, by tag.
        for (const [tag, name] of tags) {
          c.localGet(0);
          c.structGet(this.dynT(), DYN_NUM);
          c.f64Const(tag);
          c.f64Eq();
          c.ifResult(this.deps.strRef());
          this.deps.lit(c, `[object ${name}]`);
          c.else_();
        }
        this.deps.lit(c, "[object Object]");
        for (let i = 0; i < tags.length; i++) c.end();
      });
      // Function.prototype.toString, C's arm exactly: the SOURCE a JS
      // engine would echo is gone in a compiled program, so this renders
      // the native-code form engines print for their own non-JS
      // functions — "function <name>() { [native code] }", with the name
      // simply absent (and its space kept) when the value is anonymous.
      // SEMANTICS.md S019.
      this.arm(c, K, [DK.FUNC], () => {
        // GH #134: a function's own `toString` property (the OBJ arm's
        // refusal, for the same reason).
        c.localGet(0);
        this.deps.lit(c, "toString");
        c.call(this.fnOwnGet());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, OWN_TOSTRING_REFUSAL));
        c.unreachable();
        c.end();
        // GH #135: a class Node defines in JavaScript, read as a dynamic
        // value's constructor (SIG -3): Node echoes the class's source.
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(-3);
        c.i32Eq();
        // (units U3 + U4: a member-less class over a dynamic base, SIG -8,
        // is a class too — Node prints its source)
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(-8);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "converting a class read as a dynamic value's constructor to a string (Node prints its source) is not supported yet"));
        c.end();
        // A builtin's box (a negative signature: a constructor or method
        // the runtime provides, the Function and Error values, a bound
        // function): Node's native-code form, a bound function's nameless.
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        this.deps.lit(c, "function ");
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(-5);
        c.i32Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "");
        c.else_();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_NAME);
        c.localTee(OUT);
        c.refIsNull();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "");
        c.else_();
        c.localGet(OUT);
        c.end();
        c.end();
        c.call(concat);
        this.deps.lit(c, "() { [native code] }");
        c.call(concat);
        c.return_();
        c.end();
        // SEMANTICS.md S019 (amended): Node echoes the function's source
        // text. A box built from a known JavaScript definition carries it
        // (FN_SRC) and answers it; any other compiled function, a cloning
        // module's TypeScript text included (FN_PROTO_SRC_TS), stops by
        // name, never an invented or TypeScript text.
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SRC);
        c.refIsNull();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_PROTO);
        c.i32Const(FN_PROTO_SRC_TS);
        c.i32And();
        c.i32Or();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "converting a compiled function to a string (Node prints its source text, which this build does not keep for this function — SEMANTICS.md S019) is not supported yet"));
        c.unreachable();
        c.end();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SRC);
        emitFlatCast(c, this.deps.strType());
      });
      // BYTES' text depends on the Buffer flag: a plain Uint8Array joins
      // ELEMENT VALUES with commas (Array.prototype.toString's own rule,
      // typed arrays inherit it — measured: `String(new Uint8Array([1,2,
      // 3]))` is "1,2,3"); a Buffer instead runs its own `toString()`
      // override, a UTF-8 decode (stage B's `toStrHelper("utf8")`,
      // already Node-exact WHATWG replacement behavior) — measured:
      // `String(Buffer.from([1,2,3]))` is three control characters, NOT
      // "1,2,3". The isBuffer flag is currently always false at the one
      // generic crossing site (SEMANTICS.md S037), so only the comma-join
      // half is reachable TODAY — the branch is built anyway so the day
      // the flag can be true, nothing here needs revisiting.
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayload(c, (x) => x.localGet(0));
        c.localTee(BP);
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.ifResult(this.deps.strRef());
        c.localGet(BP);
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_REF);
        c.call(this.deps.bytesToStrUtf8());
        c.else_();
        this.deps.lit(c, "");
        c.localSet(OUT);
        c.localGet(BP);
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_REF);
        c.localSet(BR);
        this.bytesLenI32(c, (x) => x.localGet(BR));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        c.localGet(OUT);
        this.deps.lit(c, ",");
        c.call(concat);
        c.localSet(OUT);
        c.end();
        c.localGet(OUT);
        c.localGet(BR);
        c.localGet(I);
        c.f64ConvertI32U();
        c.call(this.deps.bytesGet());
        c.call(this.deps.f64ToStr());
        c.call(concat);
        c.localSet(OUT);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        c.end();
      });
      // HANDLE and JSVAL remain unconstructible on this tier.
      this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
      c.unreachable();
      this.mb.setBody(
        idx,
        [
          I32,
          this.deps.strRef(),
          I32,
          I32,
          this.arrRef(),
          this.dynRef(),
          this.objRef(),
          this.bytesPayloadRef(),
          this.deps.bytesRefU8(),
        ],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    truthy: (typeof dynToStringPart)["truthy"];
    typeOf: (typeof dynToStringPart)["typeOf"];
    toStr: (typeof dynToStringPart)["toStr"];
  }
}
