/* A typed array, Uint8Array or Buffer held in a dynamic value whose
 * prototype `Object.setPrototypeOf` replaced (GH #914), where Node treats it
 * as the plain object it then looks like: its elements are index keys and
 * the new prototype's names follow. `for…in` and util.inspect ask here;
 * JSON's part is jsonb/put-bytes-proto.ts.
 *
 * bytes-proto.ts explains the array's link. Everything here is emitted only
 * where bytesProtoLive answers true. */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { pushLength } from "./bytes-has.js";
import { bytesInheritsBuiltin, bytesLink, bytesLinkInstance, pushKindIn } from "./bytes-proto.js";
import { DK, ENTRY_KEY, ENTRY_VALUE, FN_SIG, OBJ_ENTRIES, OBJ_LEN } from "./layout.js";
import type { DynBuilder } from "../dyn.js";

/** Runs `body(key)` for each element index of the byte array in local `at`,
 * its key pushed by `key`; `i` and `n` are f64 locals. */
export function emitEachIndex(d: DynBuilder, c: Code, at: number, i: number, n: number, body: (key: (x: Code) => void) => void): void {
  pushLength(d, c, at);
  c.localSet(n);
  c.f64Const(0);
  c.localSet(i);
  c.block();
  c.loop();
  c.localGet(i);
  c.localGet(n);
  c.f64Ge();
  c.brIf(1);
  body((x) => {
    x.localGet(i);
    x.call(d.deps.f64ToStr());
  });
  c.localGet(i);
  c.f64Const(1);
  c.f64Add();
  c.localSet(i);
  c.br(0);
  c.end();
  c.end();
}

/** `%w.dyn.bytesOwnKeys(u, out, seen)`: appends the index keys of `u` to the
 * array `out` and to the object `seen`. */
export function bytesOwnKeys(d: DynBuilder): number {
  return d.cached("bytesOwnKeys", [d.dynRef(), d.arrRef(), d.objRef()], [], (idx) => {
    const c = new Code();
    const KEY = 5;
    emitEachIndex(d, c, 0, 3, 4, (key) => {
      key(c);
      c.localSet(KEY);
      c.localGet(1);
      d.boxStr(c, (x) => x.localGet(KEY));
      c.call(d.arrPush());
      c.localGet(2);
      c.localGet(KEY);
      c.globalGet(d.undefinedGlobal());
      c.call(d.objAppend());
    });
    d.mb.setBody(idx, [F64, F64, d.deps.strRef()], c.bytes());
  });
}

/** Stops by name where the object in local `at` has a symbol key of its own,
 * enumerable or not; `i` is an i32 local. */
function emitSymbolStop(d: DynBuilder, c: Code, at: number, i: number): void {
  const obj = (): void => d.objPayload(c, (x) => x.localGet(at));
  const linked = d.objLinkedT();
  const scan = (pushTable: () => void, pushLen: () => void): void => {
    c.i32Const(0);
    c.localSet(i);
    c.block();
    c.loop();
    c.localGet(i);
    pushLen();
    c.i32GeU();
    c.brIf(1);
    pushTable();
    c.localGet(i);
    c.arrayGet(d.entriesArrayType());
    c.structGet(d.entryT(), ENTRY_KEY);
    c.call(d.reservedKey());
    c.ifVoid();
    printStop(d, c, "one with a symbol key");
    c.end();
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
  };
  const field = (type: number, index: number) => (): void => {
    obj();
    if (type === linked) c.refCast(linked);
    c.structGet(type, index);
  };
  scan(field(d.objT(), OBJ_ENTRIES), field(d.objT(), OBJ_LEN));
  obj();
  c.refTest(linked);
  c.ifVoid();
  scan(field(linked, d.olProto() + 1), field(linked, d.olProto() + 2));
  c.end();
}

function printStop(d: DynBuilder, c: Code, what: string): void {
  d.deps.fence(c, (x) => d.deps.lit(x, `inspecting a typed array or Buffer held in a dynamic value whose prototype Object.setPrototypeOf replaced by ${what} is not supported yet`));
}

/** `%w.dyn.bytesPrintedCtor(link) → dyn`: the constructor util.inspect names
 * an array with that link after, or null where it finds Object: the first
 * `constructor` function on the chain that the chain is an instance of. With
 * `symbolStops`, a symbol key on the chain (util.inspect.custom is one) stops
 * by name. */
function bytesPrintedCtor(d: DynBuilder, symbolStops: boolean): number {
  return d.cached(symbolStops ? "bytesPrintedCtor" : "bytesAssertedCtor", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const [L, P, E, F, I] = [0, 1, 2, 3, 4];
    c.localGet(L);
    c.localSet(P);
    c.block();
    c.loop();
    c.localGet(P);
    c.call(d.om.protoBox());
    c.localTee(P);
    c.refIsNull();
    c.brIf(1);
    if (d.viewsLive) {
      d.isView(c, (x) => x.localGet(P));
      c.ifVoid();
      c.localGet(P);
      c.call(d.deps.instanceCtor!());
      c.return_();
      c.end();
    }
    const obj = (x: Code): void => d.objPayload(x, (y) => y.localGet(P));
    if (symbolStops) emitSymbolStop(d, c, P, I);
    obj(c);
    d.deps.lit(c, "constructor");
    c.call(d.om.ownEntry());
    c.localTee(E);
    c.refIsNull();
    c.brIf(0);
    c.localGet(E);
    c.structGet(d.entryT(), ENTRY_VALUE);
    c.localTee(F);
    c.refIsNull();
    c.brIf(0);
    pushKindIn(d, c, F, [DK.FUNC]);
    c.i32Eqz();
    c.brIf(0);
    // No built-in constructor's prototype is on the chain (-2: one read as a
    // value, whose prototype cannot be asked for).
    d.fnPayload(c, (x) => x.localGet(F));
    c.structGet(d.fnT(), FN_SIG);
    c.i32Const(-2);
    c.i32Eq();
    c.brIf(0);
    c.localGet(L);
    c.localGet(F);
    c.call(d.om.fnPrototype());
    c.call(inChain(d));
    c.i32Eqz();
    c.brIf(0);
    c.localGet(F);
    c.return_();
    c.end();
    c.end();
    c.refNull(d.dynT());
    d.mb.setBody(idx, [d.dynRef(), d.entryRef(), d.dynRef(), I32], c.bytes());
  });
}

/** `%w.dyn.bytesInChain(link, p) → i32`: is the object `p` on the chain of
 * `link`? */
function inChain(d: DynBuilder): number {
  return d.cached("bytesInChain", [d.dynRef(), d.dynRef()], [I32], (idx) => {
    const c = new Code();
    c.block();
    c.loop();
    c.localGet(0);
    c.call(d.om.protoBox());
    c.localTee(0);
    c.refIsNull();
    c.brIf(1);
    c.localGet(0);
    c.localGet(1);
    c.call(d.strictEq());
    c.i32Eqz();
    c.brIf(0);
    c.i32Const(1);
    c.return_();
    c.end();
    c.end();
    c.i32Const(0);
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesPrinted(u) → dyn`: the value util.inspect and an assertion
 * message print for `u`: `u` itself, unless its prototype was replaced by an
 * object (a null one is the printers' own case). Then it is a plain object with the elements as its entries, whose
 * prototype holds only the `constructor` that is printed.
 *
 * Where Node prints from the prototype itself, util.inspect stops by name.
 * An assertion's message (`forAssert`) is made whether or not the program
 * reads it, so there `u` prints as an array still (SEMANTICS.md S043); it
 * calls no custom inspect function, so a symbol key changes nothing. */
export function bytesPrinted(d: DynBuilder, forAssert: boolean): number {
  return d.cached(forAssert ? "bytesAsserted" : "bytesPrinted", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const [U, L, O, F, END, N, P, KEY, I] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const stop = (what: string): void => {
      if (forAssert) {
        c.localGet(U);
        c.return_();
      } else printStop(d, c, what);
    };
    c.localGet(U);
    c.call(bytesLink(d));
    c.localTee(L);
    c.refIsNull();
    c.ifVoid();
    c.localGet(U);
    c.return_();
    c.end();
    d.pushNewObj(c, false);
    c.localSet(O);
    // An error is already on its way out: nothing printed here is seen.
    c.globalGet(d.deps.excKind());
    c.ifVoid();
    d.boxObj(c, (x) => x.localGet(O));
    c.return_();
    c.end();
    d.objPayload(c, (x) => x.localGet(L));
    c.call(d.om.protoEnd());
    c.localTee(END);
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    c.localGet(U);
    c.return_();
    c.end();
    c.localGet(END);
    c.ifVoid();
    stop("an object whose prototype chain ends in null");
    c.end();
    c.localGet(L);
    c.call(bytesInheritsBuiltin(d));
    c.ifVoid();
    stop("a built-in object");
    c.end();
    c.localGet(L);
    c.call(bytesLinkInstance(d));
    c.localTee(F);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(F);
    c.call(d.isError());
    c.ifVoid();
    stop("an error");
    c.end();
    c.end();
    c.localGet(L);
    c.call(bytesPrintedCtor(d, !forAssert));
    c.localTee(F);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    d.pushNewObj(c, false);
    c.localSet(P);
    c.localGet(P);
    d.deps.lit(c, "constructor");
    c.localGet(F);
    c.call(d.objAppend());
    c.localGet(O);
    c.refCast(d.objLinkedT());
    d.boxObj(c, (x) => x.localGet(P));
    c.structSet(d.objLinkedT(), d.olProto());
    c.end();
    emitEachIndex(d, c, U, I, N, (key) => {
      key(c);
      c.localSet(KEY);
      c.localGet(O);
      c.localGet(KEY);
      c.localGet(U);
      c.localGet(KEY);
      c.i32Const(0);
      c.call(d.keyGetUnreplaced());
      c.call(d.objAppend());
    });
    d.boxObj(c, (x) => x.localGet(O));
    d.mb.setBody(idx, [d.dynRef(), d.objRef(), d.dynRef(), I32, F64, d.objRef(), d.deps.strRef(), F64], c.bytes());
  });
}
