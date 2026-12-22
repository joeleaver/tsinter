/* A typed array, Uint8Array or Buffer held in a dynamic value whose
 * prototype `Object.setPrototypeOf` replaced (GH #914), where Node treats it
 * as the plain object it then looks like: its elements are index keys and
 * the new prototype's names follow. `for…in` and util.inspect ask here;
 * JSON's part is jsonb/put-bytes-proto.ts.
 *
 * bytes-proto.ts explains the array's link, and bytes-proto-name.ts gives the
 * name it prints after. Everything here is emitted only
 * where bytesProtoLive answers true. */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { pushLength } from "./bytes-has.js";
import { SYMBOLS_CUSTOM, SYMBOLS_ITERATOR, bytesInheritsUrl, bytesSymbols, bytesTag } from "./bytes-proto-name.js";
import { bytesLink, bytesLinkInstance } from "./bytes-proto.js";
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

/** `%w.dyn.bytesPrinted(u) → dyn`: the value util.inspect and an assertion
 * message print for `u`: `u` itself, unless its prototype was replaced by an
 * object (a null one is the printers' own case). Then it is a plain object
 * with the elements as its entries, which prints after bytesName.
 *
 * Where Node's text comes from something else on the chain, util.inspect
 * stops by name. An assertion's message (`forAssert`) is made whether or not
 * the program reads it, so there `u` prints as an array still (SEMANTICS.md
 * S043); it calls no custom inspect function. */
export function bytesPrinted(d: DynBuilder, forAssert: boolean): number {
  return d.cached(forAssert ? "bytesAsserted" : "bytesPrinted", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const [U, L, O, F, N, KEY, I] = [0, 1, 2, 3, 4, 5, 6];
    /** Stops where the i32 on the stack is not 0. */
    const stopIf = (what: string): void => {
      c.ifVoid();
      if (forAssert) {
        c.localGet(U);
        c.return_();
      } else d.deps.fence(c, (x) => d.deps.lit(x, `inspecting a typed array or Buffer held in a dynamic value whose prototype Object.setPrototypeOf replaced by ${what} is not supported yet`));
      c.end();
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
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    c.localGet(U);
    c.return_();
    c.end();
    if (!forAssert) {
      c.localGet(L);
      c.call(bytesSymbols(d));
      c.i32Const(SYMBOLS_CUSTOM);
      c.i32Eq();
      stopIf("an object with a custom inspect function");
    }
    c.localGet(L);
    c.call(bytesTag(d));
    c.localTee(KEY);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(KEY);
    d.deps.lit(c, "Map");
    c.call(d.deps.strEq());
    c.end();
    stopIf("a Map");
    c.localGet(L);
    c.call(bytesInheritsUrl(d));
    stopIf("a URL");
    c.localGet(L);
    c.call(bytesLinkInstance(d));
    c.localTee(F);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(F);
    c.call(d.isError());
    c.end();
    stopIf("an error");
    c.localGet(L);
    c.call(bytesSymbols(d));
    c.i32Const(SYMBOLS_ITERATOR);
    c.i32Eq();
    stopIf("an object with a Symbol.iterator member");
    if (!forAssert && d.iterCursorsLive) {
      // Asking a class instance opens its iterator, which may run the
      // program's code: only where the answer stops the program anyway.
      c.localGet(F);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(F);
      c.call(d.iterCursor());
      c.refIsNull();
      c.i32Eqz();
      c.globalGet(d.deps.excKind());
      c.i32Or();
      c.end();
      stopIf("an instance of a class with a Symbol.iterator member");
    }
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
    d.mb.setBody(idx, [d.dynRef(), d.objRef(), d.dynRef(), F64, d.deps.strRef(), F64], c.bytes());
  });
}
