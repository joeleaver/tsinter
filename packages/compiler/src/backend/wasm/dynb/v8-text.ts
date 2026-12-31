/* DynBuilder part: how V8 writes a value into an error message: its typed
 * form (v8Desc) and its short form (v8Str).
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { dataViewPayloadT } from "../dyn-typed-ctor.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, OBJ_PROTO, OBJ_PROTO_NULL, VIEW_F3, VIEW_LABEL } from "./layout.js";
import { TYPED_ELEMS } from "./names.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynV8TextPart = {
  /** %w.dyn.v8Desc(d) → V8's TYPED rendering of a value inside a message:
   * "undefined", "object null", "boolean true", "number 5",
   * `string "abc"`, "function", and bare "object" for every object —
   * arrays, plain objects and errors alike. Verified against Node.
   *
   * TWO messages share it, which is why it is a helper rather than
   * iterFail's inline nest: the not-iterable text above and the callable-
   * callback gate below ("<desc> is not a function" from `arr.map(5)`).
   * The C runtime renders the gate's operand with `scr_dyn_display_buf`
   * instead — ToString, so "5" where V8 says "number 5" and "abc" where
   * it says `string "abc"` — an inherited approximation this lane does
   * not need, having the renderer already. The STRING arm is reachable
   * only from the gate: iterFail never sees one, because strings iterate. */
  v8Desc(): number {
    return this.cached("v8Desc", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const concat = this.deps.concat();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      // V8 names the type alone for these two, whatever the value.
      this.bigArm(c, K, () => this.deps.lit(c, "bigint"));
      this.symArm(c, K, () => this.deps.lit(c, "symbol"));
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      this.arm(c, K, [DK.NULL], () => this.deps.lit(c, "object null"));
      this.arm(c, K, [DK.BOOL], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "boolean true");
        c.else_();
        this.deps.lit(c, "boolean false");
        c.end();
      });
      this.arm(c, K, [DK.NUM], () => {
        this.deps.lit(c, "number ");
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.call(this.deps.f64ToStr());
        c.call(concat);
      });
      this.arm(c, K, [DK.STR], () => {
        // V8 QUOTES the string and escapes nothing inside it — an
        // embedded quote lands raw ('a"b' renders `string "a"b"`).
        this.deps.lit(c, 'string "');
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.call(concat);
        this.deps.lit(c, '"');
        c.call(concat);
      });
      this.arm(c, K, [DK.FUNC], () => this.deps.lit(c, "function"));
      // ARR, OBJ, BYTES, PROMISE, HANDLE, JSVAL — V8's "object".
      this.deps.lit(c, "object");
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** %w.dyn.v8Str(d) → the text V8 folds a whole VALUE into an error
   * message with: `Object::NoSideEffectsToString`, which is deliberately
   * NOT `String(d)` — building a message must not run user code. A scalar
   * is its ordinary ToString image and a symbol `Symbol(desc)`. An object
   * that would convert through Object.prototype.toString is `#<Name>`,
   * after its constructor (v8ObjStr); any other is `[object Tag]` — an
   * array, a RegExp, a typed array — and nothing it defines is called.
   *
   * Two messages use it: `sort`'s comparator gate, and `map`'s callback
   * gate on a byte array (cbGateShort). */
  v8Str(): number {
    return this.cached("v8Str", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => { this.bigPayload(c, 0); c.call(this.deps.big!.toStr10()); });
      this.symArm(c, K, () => {
        this.symPayload(c, 0);
        c.call(this.deps.sym!.toStr());
      });
      this.typedArm(c, 0, K, () => {
        c.localGet(0);
        c.structGet(this.dynT(), DYN_REF);
        c.refCast(this.typedT());
        c.structGet(this.typedT(), 1);
        c.localSet(K);
        for (const [elem, code] of TYPED_ELEMS) {
          c.localGet(K);
          c.i32Const(code);
          c.i32Eq();
          c.ifVoid();
          this.deps.lit(c, `[object ${TYPED_TAGS[elem]}]`);
          c.return_();
          c.end();
        }
        c.unreachable();
      });
      this.arm(c, K, [DK.ARR], () => this.deps.lit(c, "[object Array]"));
      this.arm(c, K, [DK.PROMISE], () => this.deps.lit(c, "#<Promise>"));
      if (this.deps.bytesMethods !== undefined) {
        this.arm(c, K, [DK.BYTES], () => {
          c.localGet(0);
          c.structGet(this.dynT(), DYN_REF);
          c.refTest(dataViewPayloadT(this));
          c.ifResult(this.deps.strRef());
          this.deps.lit(c, "#<DataView>");
          c.else_();
          this.deps.lit(c, "[object Uint8Array]");
          c.end();
        });
      }
      this.arm(c, K, [DK.OBJ], () => {
        c.localGet(0);
        c.call(this.v8ObjStr());
      });
      c.localGet(0);
      c.call(this.toStr());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** %w.dyn.v8ObjStr(d) → v8Str of an OBJ: an error's `Name: message`;
   * `#<Name>` after the `constructor` it finds, where the `toString` it
   * finds is Object.prototype's; else `[object Tag]`. Members are looked
   * up and never called or read through a getter. */
  v8ObjStr(): number {
    return this.cached("v8ObjStr", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const O = 1;
      const M = 2;
      const N = 3;
      const lit = (text: string): void => {
        this.deps.lit(c, text);
        c.return_();
      };
      const lookup = this.protoLinkLive || this.accessorsLive ? this.memberLookup() : this.objGet();
      /** `#<Name>` after the constructor in M, `[object Object]` when it is
       * no function or has no name. */
      const byConstructor = (): void => {
        c.localGet(M);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifVoid();
        c.localGet(M);
        c.call(this.fnNameProp());
        c.localTee(N);
        c.arrayLen();
        c.ifVoid();
        this.deps.lit(c, "#<");
        c.localGet(N);
        c.call(this.deps.concat());
        this.deps.lit(c, ">");
        c.call(this.deps.concat());
        c.return_();
        c.end();
        c.end();
        lit("[object Object]");
      };
      if (this.viewsLive) {
        this.isView(c, (x) => x.localGet(0));
        c.ifVoid();
        // A class instance its view's label misnames: its run-time class tells.
        const classText = this.deps.classViewText?.() ?? null;
        if (classText !== null) {
          this.viewField(c, (x) => x.localGet(0), VIEW_F3);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(0);
          c.call(classText);
          c.localTee(N);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(N);
          c.return_();
          c.end();
          c.end();
        }
        this.deps.lit(c, "toString");
        c.localSet(N);
        this.viewHasMember(c, 0, N);
        c.ifVoid();
        lit("[object Object]");
        c.end();
        // A class instance's label is its class's name.
        this.viewField(c, (x) => x.localGet(0), VIEW_F3);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.deps.lit(c, "#<");
        this.viewField(c, (x) => x.localGet(0), VIEW_LABEL);
        c.call(this.deps.concat());
        this.deps.lit(c, ">");
        c.call(this.deps.concat());
        c.return_();
        c.end();
        this.deps.lit(c, "constructor");
        c.localSet(N);
        this.viewHasMember(c, 0, N);
        c.ifVoid();
        c.localGet(0);
        c.localGet(N);
        c.call(this.viewGetK());
        c.localSet(M);
        byConstructor();
        c.end();
        lit("#<Object>");
        c.end();
      }
      this.objPayload(c, (x) => x.localGet(0));
      c.localTee(O);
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
        this.isRegexPayload(c, O);
        c.ifVoid();
        lit("[object RegExp]");
        c.end();
      }
      if (this.urlLive) {
        c.localGet(O);
        c.refTest(this.objUrlT());
        c.ifVoid();
        lit("[object URL]");
        c.end();
      }
      c.localGet(O);
      this.deps.lit(c, "toString");
      c.call(lookup);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      lit("[object Object]");
      c.end();
      // No Object.prototype behind it: no `toString` to find.
      c.localGet(O);
      if (this.objModelLive) {
        c.call(this.om.protoEnd());
      } else {
        c.structGet(this.objT(), OBJ_PROTO);
        c.i32Const(OBJ_PROTO_NULL);
        c.i32Eq();
      }
      c.ifVoid();
      lit("[object Object]");
      c.end();
      c.localGet(O);
      this.deps.lit(c, "constructor");
      c.call(lookup);
      c.localTee(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      byConstructor();
      c.end();
      if (this.builtinObjsLive) {
        // An opaque container stand-in names its class (board #218).
        const CODE = 4;
        c.localGet(O);
        c.structGet(this.objT(), OBJ_PROTO);
        c.localSet(CODE);
        this.pushByBuiltinProto(c, CODE, (name) => `#<${name}>`, (x) => this.deps.lit(x, "#<Object>"));
      } else {
        this.deps.lit(c, "#<Object>");
      }
      this.mb.setBody(idx, [this.objRef(), this.dynRef(), this.deps.strRef(), I32], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

/** A typed array's @@toStringTag, by element kind. */
const TYPED_TAGS: Readonly<Record<(typeof TYPED_ELEMS)[number][0], string>> = {
  u32: "Uint32Array",
  i32: "Int32Array",
  f32: "Float32Array",
  f64: "Float64Array",
};

declare module "../dyn.js" {
  interface DynBuilder {
    v8Desc: (typeof dynV8TextPart)["v8Desc"];
    v8Str: (typeof dynV8TextPart)["v8Str"];
    v8ObjStr: (typeof dynV8TextPart)["v8ObjStr"];
  }
}
