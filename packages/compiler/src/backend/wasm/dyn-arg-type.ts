/* What Node's ERR_INVALID_ARG_TYPE says it received, for any dynamic value:
 * internal/errors.js determineSpecificType. DynBuilder's specificType
 * (dynb/type-check.ts) answers for every kind but an object, which it calls
 * "an instance of Object" whatever its class, and a 32-bit typed array,
 * where it traps; this adds both. No user code runs: a member is looked up,
 * never read through a getter. */
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_REF, OBJ_LEN, OBJ_PROTO, OBJ_PROTO_NULL, VIEW_F3, VIEW_LABEL } from "./dynb/layout.js";
import { TYPED_ELEMS } from "./dynb/names.js";
import { I32 } from "./module.js";

/** `%w.dyn.argTypeText(d) → str`. */
export function argTypeText(b: DynBuilder): number {
  return b.cached("argTypeText", [b.dynRef()], [b.deps.strRef()], (idx) => {
    const c = new Code();
    const K = 1;
    c.localGet(0);
    c.structGet(b.dynT(), DYN_KIND);
    c.localSet(K);
    b.typedArm(c, 0, K, () => {
      c.localGet(0);
      c.structGet(b.dynT(), DYN_REF);
      c.refCast(b.typedT());
      c.structGet(b.typedT(), 1);
      c.localSet(K);
      for (const [, code, name] of TYPED_ELEMS) {
        c.localGet(K);
        c.i32Const(code);
        c.i32Eq();
        c.ifVoid();
        b.deps.lit(c, `an instance of ${name}`);
        c.return_();
        c.end();
      }
      c.unreachable();
    });
    b.arm(c, K, [DK.OBJ], () => {
      c.localGet(0);
      c.call(objTypeText(b));
    });
    c.localGet(0);
    c.call(b.specificType());
    b.mb.setBody(idx, [I32], c.bytes());
  });
}

/** `%w.dyn.objTypeText(d) → str`: an object's, after the `constructor` it
 * finds. A constructor that is a getter or a primitive reads as Object. */
function objTypeText(b: DynBuilder): number {
  return b.cached("objTypeText", [b.dynRef()], [b.deps.strRef()], (idx) => {
    const c = new Code();
    const dynT = b.dynT();
    const O = 1;
    const M = 2;
    const N = 3;
    const PROTO = 4;
    const answer = (text: string): void => {
      b.deps.lit(c, text);
      c.return_();
    };
    /** Answers with the name `pushName` leaves. */
    const named = (pushName: () => void): void => {
      b.deps.lit(c, "an instance of ");
      pushName();
      c.call(b.deps.concat());
      c.return_();
    };
    const mIs = (kind: number): void => {
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(kind);
      c.i32Eq();
    };
    /** Answers after the constructor in M. */
    const byConstructor = (): void => {
      mIs(DK.FUNC);
      c.ifVoid();
      named(() => {
        c.localGet(M);
        c.call(b.fnNameProp());
      });
      c.end();
      mIs(DK.UNDEF);
      mIs(DK.NULL);
      c.i32Or();
      c.ifVoid();
      answer("[Object]");
      c.end();
      mIs(DK.OBJ);
      c.ifVoid();
      if (b.viewsLive) {
        b.isView(c, (x) => x.localGet(M));
        c.ifVoid();
        answer("an instance of Object");
        c.end();
      }
      b.objPayload(c, (x) => x.localGet(M));
      b.deps.lit(c, "name");
      c.call(b.objGet());
      c.localTee(M);
      c.refIsNull();
      c.ifVoid();
      answer("[Object]");
      c.end();
      named(() => {
        c.localGet(M);
        c.call(b.toStr());
      });
      c.end();
      answer("an instance of Object");
    };

    if (b.viewsLive) {
      b.isView(c, (x) => x.localGet(0));
      c.ifVoid();
      // A class instance's label is its class's name.
      b.viewField(c, (x) => x.localGet(0), VIEW_F3);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      named(() => b.viewField(c, (x) => x.localGet(0), VIEW_LABEL));
      c.end();
      b.deps.lit(c, "constructor");
      c.localSet(N);
      b.viewHasMember(c, 0, N);
      c.ifVoid();
      c.localGet(0);
      c.localGet(N);
      c.call(b.viewGetK());
      c.localSet(M);
      byConstructor();
      c.end();
      answer("an instance of Object");
      c.end();
    }
    b.objPayload(c, (x) => x.localGet(0));
    c.localSet(O);
    const errName = b.deps.errClassName;
    if (errName !== undefined) {
      c.localGet(O);
      c.call(b.errLinkOf());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(O);
      c.call(b.errLinkOf());
      c.call(errName());
      c.localTee(N);
      c.refIsNull();
      c.ifVoid();
      answer(b.deps.errIsDomex !== undefined ? "an instance of DOMException" : "an instance of Error");
      c.end();
      named(() => c.localGet(N));
      c.end();
    }
    if (b.regexLive) {
      b.isRegexPayload(c, O);
      c.ifVoid();
      answer("an instance of RegExp");
      c.end();
    }
    if (b.urlLive) {
      c.localGet(O);
      c.refTest(b.objUrlT());
      c.ifVoid();
      answer("an instance of URL");
      c.end();
    }
    c.localGet(O);
    b.deps.lit(c, "constructor");
    c.call(b.protoLinkLive || b.accessorsLive ? b.memberLookup() : b.objGet());
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    byConstructor();
    c.end();
    c.localGet(O);
    if (b.objModelLive) {
      c.call(b.om.protoEnd());
    } else {
      c.structGet(b.objT(), OBJ_PROTO);
      c.i32Const(OBJ_PROTO_NULL);
      c.i32Eq();
    }
    c.ifVoid();
    c.localGet(O);
    c.structGet(b.objT(), OBJ_LEN);
    c.ifVoid();
    answer("[Object: null prototype]");
    c.end();
    answer("[Object: null prototype] {}");
    c.end();
    if (b.builtinObjsLive) {
      c.localGet(O);
      c.structGet(b.objT(), OBJ_PROTO);
      c.localSet(PROTO);
      b.pushByBuiltinProto(c, PROTO, (name) => `an instance of ${name}`, (x) => b.deps.lit(x, "an instance of Object"));
    } else {
      b.deps.lit(c, "an instance of Object");
    }
    b.mb.setBody(idx, [b.objRef(), b.dynRef(), b.deps.strRef(), I32], c.bytes());
  });
}
