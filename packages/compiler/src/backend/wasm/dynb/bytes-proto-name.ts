/* What util.inspect names a typed array, Uint8Array or Buffer held in a
 * dynamic value whose prototype `Object.setPrototypeOf` replaced (GH #914):
 * the constructor its new chain leads to, or, on a chain that ends in null
 * with none, Node's `Uint8Array <[Object: null prototype] {}>`. Also what a
 * symbol key on the chain changes.
 *
 * bytes-proto.ts explains the array's link. Everything here is emitted only
 * where bytesProtoLive answers true. */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { SYM_KEY_PREFIX } from "../om/layout.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { bytesLink, pushKindIn } from "./bytes-proto.js";
import { BUILTIN_OBJ_NAMES, BYTES_PAYLOAD_IS_BUFFER, DK, DYN_REF, ENTRY_KEY, ENTRY_VALUE, FN_NAME, FN_SIG, OBJ_ENTRIES, OBJ_LEN } from "./layout.js";
import { TYPED_ELEMS } from "./names.js";
import type { DynBuilder } from "../dyn.js";

/** Runs `body` for each prototype on the chain of the value in local `p`,
 * which then holds that prototype. */
function eachProto(d: DynBuilder, c: Code, p: number, body: () => void): void {
  c.block();
  c.loop();
  c.localGet(p);
  c.call(d.om.protoBox());
  c.localTee(p);
  c.refIsNull();
  c.brIf(1);
  body();
  c.br(0);
  c.end();
  c.end();
}

/** Returns the string `text` from the function `c` builds. */
function answer(d: DynBuilder, c: Code, text: string): void {
  d.deps.lit(c, text);
  c.return_();
}

/** Pushes i32: the string in local `at` is `text`. */
function pushIs(d: DynBuilder, c: Code, at: number, text: string): void {
  c.localGet(at);
  d.deps.lit(c, text);
  c.call(d.deps.strEq());
}

/** `%w.dyn.bytesTag(link) → str`: the Symbol.toStringTag the chain of `link`
 * has from a Map, WeakMap or WeakSet, or null. */
export function bytesTag(d: DynBuilder): number {
  return d.cached("bytesTag", [d.dynRef()], [d.deps.strRef()], (idx) => {
    const c = new Code();
    if (d.builtinObjsLive) {
      eachProto(d, c, 0, () => {
        for (const [code, name] of BUILTIN_OBJ_NAMES) {
          c.localGet(0);
          c.call(d.builtinOf());
          c.i32Const(code);
          c.i32Eq();
          c.ifVoid();
          answer(d, c, name);
          c.end();
        }
      });
    }
    c.refNull(d.deps.strType());
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesInheritsUrl(link) → i32`: is a URL on the chain of `link`? */
export function bytesInheritsUrl(d: DynBuilder): number {
  return d.cached("bytesInheritsUrl", [d.dynRef()], [I32], (idx) => {
    const c = new Code();
    if (d.urlLive) {
      eachProto(d, c, 0, () => {
        d.objPayload(c, (x) => x.localGet(0));
        c.refTest(d.objUrlT());
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      });
    }
    c.i32Const(0);
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** What bytesSymbols answers. */
export const SYMBOLS_CUSTOM = 1;
export const SYMBOLS_ITERATOR = 2;

/** `%w.dyn.bytesSymbols(link) → i32`: which symbol key on the chain of
 * `link` changes how util.inspect prints: SYMBOLS_CUSTOM where the first
 * `util.inspect.custom` is a function or an accessor, else SYMBOLS_ITERATOR
 * where there is a `Symbol.iterator`, else 0. Every other symbol key prints
 * nothing (Symbol.toStringTag is no value a program of this tier can use). */
export function bytesSymbols(d: DynBuilder): number {
  return d.cached("bytesSymbols", [d.dynRef()], [I32], (idx) => {
    const c = new Code();
    const [P, I, ITER, PLAIN, E, KEY] = [0, 1, 2, 3, 4, 5];
    const strT = d.deps.strType();
    const linked = d.objLinkedT();
    const sym = d.deps.sym;
    const scan = (type: number, entries: number, len: number): void => {
      const field = (index: number): void => {
        d.objPayload(c, (x) => x.localGet(P));
        if (type === linked) c.refCast(linked);
        c.structGet(type, index);
      };
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      field(len);
      c.i32GeU();
      c.brIf(1);
      field(entries);
      c.localGet(I);
      c.arrayGet(d.entriesArrayType());
      c.localTee(E);
      c.structGet(d.entryT(), ENTRY_KEY);
      emitFlatCast(c, strT);
      c.localTee(KEY);
      c.call(d.reservedKey());
      c.ifVoid();
      pushIs(d, c, KEY, `${SYM_KEY_PREFIX}iterator`);
      c.ifVoid();
      c.i32Const(1);
      c.localSet(ITER);
      c.end();
      if (sym !== undefined) {
        c.localGet(KEY);
        c.call(sym.fromKey());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(KEY);
        c.call(sym.fromKey());
        c.structGet(sym.symType(), sym.keyField());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(KEY);
        c.call(sym.fromKey());
        c.structGet(sym.symType(), sym.keyField());
        d.deps.lit(c, "nodejs.util.inspect.custom");
        c.call(d.deps.strEq());
        c.localGet(PLAIN);
        c.i32Eqz();
        c.i32And();
        c.ifVoid();
        c.i32Const(1);
        c.localSet(PLAIN);
        c.localGet(E);
        c.structGet(d.entryT(), ENTRY_VALUE);
        c.call(isPlain(d));
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(SYMBOLS_CUSTOM);
        c.return_();
        c.end();
        c.end();
        c.end();
        c.end();
      }
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
    };
    eachProto(d, c, P, () => {
      if (d.viewsLive) {
        d.isView(c, (x) => x.localGet(P));
        c.ifVoid();
        c.br(1); // a class's symbol members are no entries: bytesPrinted asks
        c.end();
      }
      scan(d.objT(), OBJ_ENTRIES, OBJ_LEN);
      d.objPayload(c, (x) => x.localGet(P));
      c.refTest(linked);
      c.ifVoid();
      scan(linked, d.olProto() + 1, d.olProto() + 2); // the hidden entries
      c.end();
    });
    c.localGet(ITER);
    c.ifResult(I32);
    c.i32Const(SYMBOLS_ITERATOR);
    c.else_();
    c.i32Const(0);
    c.end();
    d.mb.setBody(idx, [I32, I32, I32, d.entryRef(), d.deps.strRef()], c.bytes());
  });
}

/** `%w.dyn.bytesPlainMember(v) → i32`: is the entry value `v` neither a
 * function nor an accessor, so that inspect calls nothing? */
function isPlain(d: DynBuilder): number {
  return d.cached("bytesPlainMember", [d.dynRef()], [I32], (idx) => {
    const c = new Code();
    c.localGet(0);
    c.refIsNull();
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    pushKindIn(d, c, 0, [DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.STR, DK.OBJ, DK.ARR]);
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesInChain(link, p) → i32`: is the object `p` on the chain of
 * `link`? */
function inChain(d: DynBuilder): number {
  return d.cached("bytesInChain", [d.dynRef(), d.dynRef()], [I32], (idx) => {
    const c = new Code();
    eachProto(d, c, 0, () => {
      c.localGet(0);
      c.localGet(1);
      c.call(d.strictEq());
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
    });
    c.i32Const(0);
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesCtorName(link) → str`: the name of the constructor inspect
 * finds on the chain of `link`, "Object" for Object.prototype's; null where
 * the chain ends in null without one. A constructor counts where the chain
 * is an instance of it and its name is not empty. */
export function bytesCtorName(d: DynBuilder): number {
  return d.cached("bytesCtorName", [d.dynRef()], [d.deps.strRef()], (idx) => {
    const c = new Code();
    const [L, P, E, F, N] = [0, 1, 2, 3, 4];
    c.localGet(L);
    c.localSet(P);
    eachProto(d, c, P, () => {
      if (d.viewsLive) {
        d.isView(c, (x) => x.localGet(P));
        c.ifVoid();
        c.localGet(P);
        c.call(d.deps.instanceCtor!());
        c.call(d.fnNameProp());
        c.return_();
        c.end();
      }
      d.objPayload(c, (x) => x.localGet(P));
      d.deps.lit(c, "constructor");
      c.call(d.om.ownEntry());
      c.localTee(E);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(E);
      c.structGet(d.entryT(), ENTRY_VALUE);
      c.localTee(F);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      pushKindIn(d, c, F, [DK.FUNC]);
      c.ifVoid();
      // No built-in constructor's prototype is on the chain (-2: one read as
      // a value, whose prototype cannot be asked for).
      d.fnPayload(c, (x) => x.localGet(F));
      c.structGet(d.fnT(), FN_SIG);
      c.i32Const(-2);
      c.i32Ne();
      c.ifVoid();
      c.localGet(L);
      c.localGet(F);
      c.call(d.om.fnPrototype());
      c.call(inChain(d));
      c.ifVoid();
      c.localGet(F);
      c.call(d.fnNameProp());
      c.localTee(N);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      pushIs(d, c, N, "");
      c.i32Eqz();
      c.ifVoid();
      c.localGet(N);
      c.return_();
      c.end();
      c.end();
      c.end();
      c.end();
      c.end();
      c.end();
      c.end();
      if (d.regexLive) {
        d.objPayload(c, (x) => x.localGet(P));
        c.refTest(d.objRegexT());
        c.ifVoid();
        answer(d, c, "RegExp");
        c.end();
      }
      if (d.urlLive) {
        d.objPayload(c, (x) => x.localGet(P));
        c.refTest(d.objUrlT());
        c.ifVoid();
        answer(d, c, "URL");
        c.end();
      }
      if (d.builtinObjsLive) {
        for (const [code, name] of BUILTIN_OBJ_NAMES) {
          c.localGet(P);
          c.call(d.builtinOf());
          c.i32Const(code);
          c.i32Eq();
          c.ifVoid();
          answer(d, c, name);
          c.end();
        }
      }
    });
    d.objPayload(c, (x) => x.localGet(L));
    c.call(d.om.protoEnd());
    c.ifResult(d.deps.strRef());
    c.refNull(d.deps.strType());
    c.else_();
    d.deps.lit(c, "Object");
    c.end();
    d.mb.setBody(idx, [d.dynRef(), d.entryRef(), d.dynRef(), d.deps.strRef()], c.bytes());
  });
}

/** `%w.dyn.bytesV8Name(p, absent) → str`: V8's GetConstructorName of an
 * object no constructor was found for: the first named `constructor`
 * function above it, whatever its prototype, or `absent`. */
function v8Name(d: DynBuilder): number {
  const str = d.deps.strRef();
  return d.cached("bytesV8Name", [d.dynRef(), str], [str], (idx) => {
    const c = new Code();
    const [P, ABSENT, E, F, N] = [0, 1, 2, 3, 4];
    eachProto(d, c, P, () => {
      d.objPayload(c, (x) => x.localGet(P));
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
      d.fnPayload(c, (x) => x.localGet(F));
      c.structGet(d.fnT(), FN_NAME);
      c.localTee(N);
      c.refIsNull();
      c.brIf(0);
      pushIs(d, c, N, "");
      pushIs(d, c, N, "Object");
      c.i32Or();
      c.brIf(0);
      c.localGet(N);
      c.return_();
    });
    c.localGet(ABSENT);
    d.mb.setBody(idx, [d.entryRef(), d.dynRef(), str], c.bytes());
  });
}

/** `%w.dyn.bytesClass(u) → str`: the class of the typed array itself, a
 * Buffer being a Uint8Array. */
export function bytesClass(d: DynBuilder): number {
  return d.cached("bytesClass", [d.dynRef()], [d.deps.strRef()], (idx) => {
    const c = new Code();
    if (d.typedLive) {
      pushKindIn(d, c, 0, [DK.BYTES]);
      c.i32Eqz();
      c.ifVoid();
      for (const [, code, name] of TYPED_ELEMS) {
        c.localGet(0);
        c.structGet(d.dynT(), DYN_REF);
        c.refCast(d.typedT());
        c.structGet(d.typedT(), 1);
        c.i32Const(code);
        c.i32Eq();
        c.ifVoid();
        answer(d, c, name);
        c.end();
      }
      c.end();
    }
    d.deps.lit(c, "Uint8Array");
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesNullEnded(u, link, recurse, depth) → str`: inspect's
 * getConstructorName where the chain of `link` ends in null and names no
 * constructor: `Uint8Array <Object <[Object: null prototype] {}>>`, cut to
 * `<Complex prototype>` below `depth`. */
function nullEnded(d: DynBuilder): number {
  const str = d.deps.strRef();
  return d.cached("bytesNullEnded", [d.dynRef(), d.dynRef(), F64, F64], [str], (idx) => {
    const c = new Code();
    const [U, P, R, DEPTH, OUT, CLOSE] = [0, 1, 2, 3, 4, 5];
    const append = (push: () => void): void => {
      c.localGet(OUT);
      push();
      c.call(d.deps.concat());
      c.localSet(OUT);
    };
    const text = (s: string) => (): void => d.deps.lit(c, s);
    // Node makes a Buffer through a subclass, so V8 asks its chain first.
    pushKindIn(d, c, U, [DK.BYTES]);
    c.ifResult(I32);
    d.bytesPayload(c, (x) => x.localGet(U));
    c.structGet(d.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifResult(str);
    c.localGet(P);
    d.deps.lit(c, "Uint8Array");
    c.call(v8Name(d));
    c.else_();
    c.localGet(U);
    c.call(bytesClass(d));
    c.end();
    c.localSet(OUT);
    c.block();
    c.loop();
    c.localGet(R);
    c.localGet(DEPTH);
    c.f64Gt();
    c.ifVoid();
    append(text(" <Complex prototype>"));
    c.br(2);
    c.end();
    append(text(" <"));
    c.localGet(CLOSE);
    c.i32Const(1);
    c.i32Add();
    c.localSet(CLOSE);
    c.localGet(P);
    c.call(d.om.protoBox());
    c.localTee(P);
    c.refIsNull();
    c.brIf(1);
    d.objPayload(c, (x) => x.localGet(P));
    c.call(d.om.protoEnd());
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    append(() => {
      d.objPayload(c, (x) => x.localGet(P));
      c.structGet(d.objT(), OBJ_LEN);
      c.ifResult(str);
      d.deps.lit(c, "[Object: null prototype]");
      c.else_();
      d.deps.lit(c, "[Object: null prototype] {}");
      c.end();
    });
    c.br(2);
    c.end();
    append(() => {
      c.localGet(P);
      d.deps.lit(c, "Object");
      c.call(v8Name(d));
    });
    c.localGet(R);
    c.f64Const(1);
    c.f64Add();
    c.localSet(R);
    c.br(0);
    c.end();
    c.end();
    c.block();
    c.loop();
    c.localGet(CLOSE);
    c.i32Eqz();
    c.brIf(1);
    append(text(">"));
    c.localGet(CLOSE);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(CLOSE);
    c.br(0);
    c.end();
    c.end();
    c.localGet(OUT);
    d.mb.setBody(idx, [str, I32], c.bytes());
  });
}

/** `%w.dyn.bytesName(u, recurse, depth) → str`: the text util.inspect puts
 * before the braces of `u`, printed as an object at `recurse` of `depth`;
 * null where it puts none (a plain object's), and for an array whose
 * prototype was not replaced or is null. */
export function bytesName(d: DynBuilder): number {
  return d.cached("bytesName", [d.dynRef(), F64, F64], [d.deps.strRef()], (idx) => {
    const c = new Code();
    const [U, R, DEPTH, L, N, T] = [0, 1, 2, 3, 4, 5];
    const none = (): void => {
      c.refNull(d.deps.strType());
      c.return_();
      c.end();
    };
    c.localGet(U);
    c.call(bytesLink(d));
    c.localTee(L);
    c.refIsNull();
    c.ifVoid();
    none();
    d.objPayload(c, (x) => x.localGet(L));
    c.call(d.om.protoEnd());
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    none();
    c.localGet(L);
    c.call(bytesCtorName(d));
    c.localTee(N);
    c.refIsNull();
    c.ifVoid();
    c.localGet(U);
    c.localGet(L);
    c.localGet(R);
    c.localGet(DEPTH);
    c.call(nullEnded(d));
    c.return_();
    c.end();
    c.localGet(L);
    c.call(bytesTag(d));
    c.localTee(T);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(T);
    c.localGet(N);
    c.call(d.deps.strEq());
    c.i32Eqz();
    c.ifVoid();
    c.localGet(N);
    d.deps.lit(c, " [");
    c.call(d.deps.concat());
    c.localGet(T);
    c.call(d.deps.concat());
    d.deps.lit(c, "]");
    c.call(d.deps.concat());
    c.return_();
    c.end();
    c.end();
    pushIs(d, c, N, "Object");
    c.ifVoid();
    none();
    c.localGet(N);
    d.mb.setBody(idx, [d.dynRef(), d.deps.strRef(), d.deps.strRef()], c.bytes());
  });
}
