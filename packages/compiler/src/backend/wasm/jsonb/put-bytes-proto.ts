/* JSON.stringify of a typed array, Uint8Array or Buffer held in a dynamic
 * value whose prototype `Object.setPrototypeOf` replaced (GH #914): the
 * `toJSON` it inherits, or an object of its elements by index.
 *
 * dynb/bytes-proto.ts explains the array's link. Emitted only where
 * bytesProtoLive answers true. */
import { Code } from "../code.js";
import { emitEachIndex } from "../dynb/bytes-proto-object.js";
import { bytesLink, bytesMember, bytesProtoLive, pushHasBytesLink, pushKindIn } from "../dynb/bytes-proto.js";
import { DK, DYN_NUM } from "../dynb/layout.js";
import { F64, I32, type ValType } from "../module.js";
import type { JsonBuilder } from "../json.js";

/** `%w.json.bytesToJson(u) → dyn`: `u`'s inherited `toJSON` called with its
 * key, `u` where it is no function, or null with an error pending. The
 * getter and the call are user code, which may stringify too: the walk in
 * progress is put aside while they run. */
function bytesToJson(jb: JsonBuilder): number {
  const dyn = jb.deps.dyn();
  return jb.cached("bytesToJson", [dyn.dynRef()], [dyn.dynRef()], (idx) => {
    const c = new Code();
    const [U, M, ARGS, SAVED] = [0, 1, 2, 3];
    const [BUF, LEN] = [SAVED + 4, SAVED + 5];
    const seenRef: ValType = { kind: "ref", nullable: true, typeIndex: jb.seenArr() };
    const state = [jb.seen(), jb.seenLen(), jb.jbDepth(), jb.circHit()];
    const KEY = SAVED + 6;
    c.globalGet(jb.jbToJsonKey());
    c.localSet(KEY);
    jb.emitJbSwapOut(c, BUF, LEN);
    state.forEach((g, i) => {
      c.globalGet(g);
      c.localSet(SAVED + i);
    });
    c.refNull(jb.seenArr());
    c.globalSet(jb.seen());
    c.localGet(U);
    c.localGet(U);
    c.call(bytesLink(dyn));
    jb.deps.lit(c, "toJSON");
    c.i32Const(0);
    c.call(bytesMember(dyn));
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    pushKindIn(dyn, c, M, [DK.FUNC]);
    c.ifResult(dyn.dynRef());
    c.localGet(U);
    c.call(dyn.thisPush());
    dyn.pushNewArr(c);
    c.localSet(ARGS);
    c.localGet(ARGS);
    dyn.boxStr(c, (x) => x.localGet(KEY));
    c.call(dyn.arrPush());
    c.localGet(M);
    c.localGet(ARGS);
    jb.deps.lit(c, "value");
    c.call(dyn.callFn());
    c.call(dyn.thisPop());
    c.else_();
    c.localGet(U);
    c.end();
    c.localSet(M);
    c.end();
    jb.emitJbSwapIn(c, BUF, LEN);
    state.forEach((g, i) => {
      c.localGet(SAVED + i);
      c.globalSet(g);
    });
    c.localGet(M);
    jb.mb.setBody(idx, [dyn.dynRef(), dyn.arrRef(), seenRef, I32, I32, I32, jb.deps.strRef(), I32, jb.deps.strRef()], c.bytes());
  });
}

/** `%w.json.putBytesObj(u)`: writes the elements as an object by index. */
function putBytesObj(jb: JsonBuilder): number {
  const dyn = jb.deps.dyn();
  return jb.cached("putBytesObj", [dyn.dynRef()], [], (idx) => {
    const c = new Code();
    const [U, I, N, KEY, E] = [0, 1, 2, 3, 4];
    c.i32Const(0x7b); // '{'
    c.call(jb.jbPutc());
    emitEachIndex(dyn, c, U, I, N, (key) => {
      c.localGet(I);
      c.f64Const(0);
      c.f64Ne();
      c.ifVoid();
      c.i32Const(0x2c); // ','
      c.call(jb.jbPutc());
      c.end();
      key(c);
      c.localTee(KEY);
      c.call(jb.jbPutStr());
      c.i32Const(0x3a); // ':'
      c.call(jb.jbPutc());
      c.localGet(U);
      c.localGet(KEY);
      c.i32Const(0);
      c.call(dyn.keyGetUnreplaced());
      c.localTee(E);
      c.structGet(dyn.dynT(), DYN_NUM);
      c.call(jb.jbPutF64());
    });
    c.i32Const(0x7d); // '}'
    c.call(jb.jbPutc());
    jb.mb.setBody(idx, [F64, F64, jb.deps.strRef(), dyn.dynRef()], c.bytes());
  });
}

/** In putDyn (`self`), the value in local 0 and `m` a free `$dyn` local:
 * answers for a byte array with a replaced prototype. */
export function emitPutLinkedBytes(jb: JsonBuilder, c: Code, self: number, m: number): void {
  const dyn = jb.deps.dyn();
  if (!bytesProtoLive(dyn)) return;
  pushHasBytesLink(dyn, c, 0);
  c.ifVoid();
  c.globalGet(jb.jbSkipToJson());
  c.i32Eqz();
  c.ifVoid();
  c.localGet(0);
  c.call(bytesToJson(jb));
  c.localTee(m);
  c.refIsNull();
  c.ifVoid();
  c.i32Const(0);
  c.return_();
  c.end();
  // toJSON is asked once: its answer is written as it is.
  c.i32Const(1);
  c.globalSet(jb.jbSkipToJson());
  c.localGet(m);
  c.call(self);
  c.return_();
  c.end();
  c.localGet(0);
  c.call(putBytesObj(jb));
  c.i32Const(1);
  c.return_();
  c.end();
}

/** Before putDyn writes a member's key. The function returned takes the i32
 * the member's own putDyn answers: where that is 0, a `toJSON` answered
 * undefined, and the key goes again. `len` and `was` are free i32 locals. */
export function memberDrop(jb: JsonBuilder, c: Code, first: number, len: number, was: number): () => void {
  // Elsewhere the kind of the member has already said it is there.
  if (!bytesProtoLive(jb.deps.dyn())) return () => c.drop();
  c.globalGet(jb.jbLen());
  c.localSet(len);
  c.localGet(first);
  c.localSet(was);
  return () => {
    c.i32Eqz();
    c.ifVoid();
    c.localGet(len);
    c.globalSet(jb.jbLen());
    c.localGet(was);
    c.localSet(first);
    c.end();
  };
}
