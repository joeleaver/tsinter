/* What Node's ERR_INVALID_ARG_TYPE says it received, for any dynamic value:
 * internal/errors.js determineSpecificType. DynBuilder's specificType
 * (dynb/type-check.ts) answers for every kind but an object, which it calls
 * "an instance of Object" whatever its class, and a 32-bit typed array,
 * where it traps; this adds both. No user code runs: a member is looked up,
 * never read through a getter, except off a byte array whose prototype was
 * replaced. */
import { Code } from "./code.js";
import { pushLength } from "./dynb/bytes-has.js";
import { bytesClass, bytesCtorName, bytesName } from "./dynb/bytes-proto-name.js";
import { bytesInstance, bytesLink, bytesLinkInstance, bytesProtoLive, pushHasBytesLink, pushKindIn } from "./dynb/bytes-proto.js";
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_REF, OBJ_LEN, OBJ_PROTO, OBJ_PROTO_NULL, VIEW_F3, VIEW_LABEL } from "./dynb/layout.js";
import { TYPED_ELEMS } from "./dynb/names.js";
import { I32 } from "./module.js";

/** `%w.dyn.argTypeText(d) → str`. */
export function argTypeText(b: DynBuilder): number {
  return b.cached("argTypeText", [b.dynRef()], [b.deps.strRef()], (idx) => {
    const c = new Code();
    const K = 1;
    emitLinkedBytesText(b, c);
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

/** Returns the text for a byte array in local 0 with a replaced prototype
 * (GH #914). */
export function emitLinkedBytesText(b: DynBuilder, c: Code): void {
  if (!bytesProtoLive(b)) return;
  pushHasBytesLink(b, c, 0);
  c.ifVoid();
  c.localGet(0);
  c.call(linkedBytesText(b));
  c.return_();
  c.end();
}

/** `%w.dyn.readConstructor(u, member) → dyn`: the value of the `constructor`
 * entry `member`. Node reads it three times to name a class, so a getter runs
 * as often. One that throws stops by name: the callers are building an error
 * of their own and have no place for another. */
function readConstructor(b: DynBuilder): number {
  return b.cached("readConstructor", [b.dynRef(), b.dynRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    const [U, MEMBER, V] = [0, 1, 2];
    for (let read = 0; read < 3; read++) {
      c.localGet(MEMBER);
      c.localSet(V);
      b.resolveCellInto(c, U, V, (x) => {
        b.deps.fence(x, (y) => b.deps.lit(y, "naming the class of a typed array or Buffer held in a dynamic value whose prototype Object.setPrototypeOf replaced by an object with a constructor getter that throws is not supported yet"));
        x.refNull(b.dynT());
      });
    }
    c.localGet(V);
    b.mb.setBody(idx, [b.dynRef()], c.bytes());
  });
}

/** `%w.dyn.linkedBytesText(u) → str`: after the `constructor` read off `u`,
 * a getter run, where it has a name; else as util.inspect prints `u` at a
 * depth of -1. */
function linkedBytesText(b: DynBuilder): number {
  const str = b.deps.strRef();
  return b.cached("linkedBytesText", [b.dynRef()], [str], (idx) => {
    const c = new Code();
    const [U, L, M, N] = [0, 1, 2, 3];
    const named = (pushName: () => void): void => {
      b.deps.lit(c, "an instance of ");
      pushName();
      c.call(b.deps.concat());
      c.return_();
    };
    c.localGet(U);
    c.call(bytesLink(b));
    c.localSet(L);
    b.objPayload(c, (x) => x.localGet(L));
    b.deps.lit(c, "constructor");
    c.call(b.memberLookup());
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    // No entry: an error or a class instance knows its class.
    c.localGet(L);
    c.call(bytesLinkInstance(b));
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(U);
    c.call(bytesInstance(b));
    c.call(objTypeText(b));
    c.return_();
    c.end();
    c.localGet(L);
    c.call(bytesCtorName(b));
    c.localTee(N);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    named(() => c.localGet(N));
    c.end();
    c.else_();
    c.localGet(U);
    c.localGet(M);
    c.call(readConstructor(b));
    c.localSet(M);
    pushKindIn(b, c, M, [DK.FUNC]);
    c.ifVoid();
    named(() => {
      c.localGet(M);
      c.call(b.fnNameProp());
    });
    c.end();
    pushKindIn(b, c, M, [DK.OBJ]);
    c.ifVoid();
    c.localGet(M);
    b.deps.lit(c, "name");
    c.i32Const(0);
    c.call(b.keyGet());
    c.localTee(M);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    pushKindIn(b, c, M, [DK.UNDEF, DK.NULL]);
    c.i32Eqz();
    c.end();
    c.ifVoid();
    named(() => {
      c.localGet(M);
      c.call(b.toStr());
    });
    c.end();
    c.end();
    c.end();
    b.objPayload(c, (x) => x.localGet(L));
    c.call(b.om.protoEnd());
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    b.deps.lit(c, "[");
    c.localGet(U);
    c.call(bytesClass(b));
    c.call(b.deps.concat());
    b.deps.lit(c, ": null prototype]");
    c.call(b.deps.concat());
    c.return_();
    c.end();
    c.localGet(U);
    c.f64Const(0);
    c.f64Const(-1);
    c.call(bytesName(b));
    c.localSet(N);
    pushLength(b, c, U);
    c.f64Const(0);
    c.f64Eq();
    c.ifResult(str);
    c.localGet(N);
    c.refIsNull();
    c.ifResult(str);
    b.deps.lit(c, "{}");
    c.else_();
    c.localGet(N);
    b.deps.lit(c, " {}");
    c.call(b.deps.concat());
    c.end();
    c.else_();
    b.deps.lit(c, "[");
    c.localGet(N);
    c.refIsNull();
    c.ifResult(str);
    b.deps.lit(c, "Object");
    c.else_();
    c.localGet(N);
    c.end();
    c.call(b.deps.concat());
    b.deps.lit(c, "]");
    c.call(b.deps.concat());
    c.end();
    b.mb.setBody(idx, [b.dynRef(), b.dynRef(), str], c.bytes());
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
