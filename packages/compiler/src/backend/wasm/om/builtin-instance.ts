/* `x instanceof F` where F is the Function or the Object constructor held
 * as a dynamic value (FN_SIG -4 and -7): their prototypes are the roots
 * every function, array and ordinary object inherits from, which no chain
 * walk meets here. The answer comes from the value's kind and, for an
 * object, from where its prototype chain ends. */
import { DK, DYN_KIND, DYN_REF, FN_SIG, OBJ_PROTO, OBJ_PROTO_NULL } from "../dynb/layout.js";
import { I32 } from "../module.js";
import type { ObjModel } from "../objmodel.js";

/** `%w.om.builtinInstance(x, F) → i32`: 1 or 0, or -1 when F (a FUNC box)
 * is neither constructor. */
export function builtinInstance(om: ObjModel): number {
  const d = om.d;
  const dynT = d.dynT();
  return om.fn("builtinInstance", [d.dynRef(), d.dynRef()], [I32], [I32, d.dynRef(), d.dynRef()], (c) => {
    const K = 2;
    const W = 3;
    const NEXT = 4;
    const answer = (v: number): void => {
      c.i32Const(v);
      c.return_();
    };
    const kindIn = (kinds: readonly number[]): void => {
      kinds.forEach((k, i) => {
        c.localGet(K);
        c.i32Const(k);
        c.i32Eq();
        if (i > 0) c.i32Or();
      });
    };
    const sigIs = (sig: number): void => {
      d.fnPayload(c, (x) => x.localGet(1));
      c.structGet(d.fnT(), FN_SIG);
      c.i32Const(sig);
      c.i32Eq();
    };
    sigIs(-4);
    sigIs(-7);
    c.i32Or();
    c.i32Eqz();
    c.ifVoid();
    answer(-1);
    c.end();
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);
    kindIn([DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.STR, DK.BIGINT, DK.SYMBOL]);
    c.ifVoid();
    answer(0);
    c.end();
    kindIn([DK.FUNC]);
    c.ifVoid();
    answer(1);
    c.end();
    kindIn([DK.OBJ]);
    c.i32Eqz();
    c.ifVoid();
    sigIs(-7);
    c.return_();
    c.end();
    // An object: follow its chain to the last link. A function on it
    // (Object.create(f)) makes it an instance of both.
    c.localGet(0);
    c.localSet(W);
    c.block();
    c.loop();
    c.localGet(W);
    c.call(om.protoBox());
    c.localTee(NEXT);
    c.refIsNull();
    c.brIf(1);
    c.localGet(NEXT);
    c.localTee(W);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Ne();
    c.ifVoid();
    c.localGet(W);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    sigIs(-7);
    c.i32Or();
    c.return_();
    c.end();
    c.br(0);
    c.end();
    c.end();
    sigIs(-4);
    c.ifVoid();
    answer(0);
    c.end();
    // Object: every chain ends at Object.prototype, but a null-prototype
    // object's, and Object.prototype is no instance itself.
    d.objPayload(c, (x) => x.localGet(W));
    c.structGet(d.objT(), OBJ_PROTO);
    c.i32Const(OBJ_PROTO_NULL);
    c.i32Ne();
    c.localGet(0);
    c.structGet(dynT, DYN_REF);
    c.call(om.objectProto());
    c.structGet(dynT, DYN_REF);
    c.refEq();
    c.i32Eqz();
    c.i32And();
  });
}
