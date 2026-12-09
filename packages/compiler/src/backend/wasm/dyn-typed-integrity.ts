/* Integrity levels of typed arrays and DataViews held in dynamic values
 * (GH #382).
 *
 * A Uint8Array or Buffer (a DK.BYTES box), a DataView (the same box with
 * dyn-typed-ctor.ts's payload subtype) and a Uint32Array, Int32Array, Float32Array or
 * Float64Array (dyn.ts's `$dynTyped`) all hold the program's `$bytes` by
 * reference, so `$bytes` is the object's identity and is where its level
 * lives: typedarrays.ts's withIntegrityLevel field, 0 extensible, 1 not.
 * The field exists where `om.integrity` is reachable, or where typed code
 * makes a typed array non-extensible and something asks
 * (assembler/integrity/typed-containers.ts bytesLevelLive); elsewhere
 * nothing can, so every typed array is extensible.
 *
 * Node v24 (V8), measured:
 *   - `Object.isExtensible` is true until any of freeze, seal or
 *     preventExtensions runs on the value, false after;
 *   - `Object.isSealed` is the same as not extensible (V8 answers true
 *     for a non-empty one after preventExtensions);
 *   - `Object.isFrozen` is not extensible and without elements (length 0,
 *     or a DataView, which has none);
 *   - `Object.preventExtensions` always succeeds;
 *   - `Object.freeze` / `Object.seal` of a view with elements throw a
 *     TypeError, "Cannot freeze array buffer views with elements" /
 *     "Cannot seal array buffer views with elements", AFTER making it
 *     non-extensible (V8's SetIntegrityLevel prevents extensions first);
 *     an object already at the asked level is returned unchanged, so a
 *     seal of a non-empty one that is already non-extensible (hence
 *     sealed) succeeds, while its freeze still throws;
 *   - without elements, freeze and seal succeed.
 *
 * Nothing else here observes the level: a dynamic-side write of a
 * non-index key (where Node would make, or refuse, an expando) already
 * stops by name (SEMANTICS.md S043). Typed code reads and raises the same
 * 0/1 field (SEMANTICS.md S156, frontend integrity-containers.ts and
 * assembler/integrity/typed-containers.ts), which is why it also exists
 * where typed code freezes a typed array and something asks.
 *
 * om/integrity.ts's `om.integrity` and `om.isIntegrity` keep only the hook
 * (`emitTypedIntegrityHook`). */
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_REF } from "./dynb/layout.js";
import { dataViewPayloadT } from "./dyn-typed-ctor.js";
import { I32 } from "./module.js";

/** Params of both helpers: the value and the level (0 extensible / pe,
 * 1 sealed / seal, 2 frozen / freeze). Locals: the `$bytes`, has-elements. */
const V = 0;
const LEVEL = 1;
const B = 2;
const E = 3;

/** In a helper's body: if the value is not a typed array or DataView,
 * return -1. Otherwise (where `withData`) leave its `$bytes` in local B
 * and whether it has elements in local E. */
function classify(b: DynBuilder, c: Code, withData: boolean): void {
  const dynT = b.dynT();
  const { deps } = b.omKit();
  const hasElems = (): void => {
    c.localGet(B);
    c.call(deps.bytesLen());
    c.f64Const(0);
    c.f64Gt();
    c.localSet(E);
  };
  c.localGet(V);
  c.structGet(dynT, DYN_KIND);
  c.i32Const(DK.BYTES);
  c.i32Eq();
  c.ifVoid();
  if (withData) {
    b.bytesPayloadBytes(c, (x) => x.localGet(V));
    c.localSet(B);
    hasElems();
    // A DataView has no elements, whatever its byte length.
    c.localGet(V);
    c.structGet(dynT, DYN_REF);
    c.refTest(dataViewPayloadT(b));
    c.ifVoid();
    c.i32Const(0);
    c.localSet(E);
    c.end();
  }
  c.else_();
  if (b.typedLive) {
    const typedT = b.typedT();
    c.localGet(V);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.JSVAL);
    c.i32Eq();
    c.ifResult(I32);
    c.localGet(V);
    c.structGet(dynT, DYN_REF);
    c.refTest(typedT);
    c.else_();
    c.i32Const(0);
    c.end();
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(-1);
    c.return_();
    c.end();
    if (withData) {
      c.localGet(V);
      c.structGet(dynT, DYN_REF);
      c.refCast(typedT);
      c.structGet(typedT, 0);
      c.localSet(B);
      hasElems();
    }
  } else {
    c.i32Const(-1);
    c.return_();
  }
  c.end();
}

/** Pushes i32: is the value in local B not extensible. */
function nonExtensible(b: DynBuilder, c: Code, field: number): void {
  c.localGet(B);
  c.structGet(b.omKit().deps.bytesTypeU8(), field);
}

/** `%w.om.typedIsIntegrity(v, level) → i32`: -1 when `v` is no typed array
 * or DataView, else the answer of isExtensible (0), isSealed (1) or
 * isFrozen (2). */
function typedIsIntegrity(b: DynBuilder): number {
  const kit = b.omKit();
  const field = kit.deps.bytesLevel;
  return kit.cached("om.typedIsIntegrity", [b.dynRef(), I32], [I32], (idx) => {
    const c = new Code();
    classify(b, c, field !== undefined);
    if (field === undefined) {
      // Nothing can make one non-extensible here: extensible, so neither
      // sealed nor frozen.
      c.localGet(LEVEL);
      c.i32Eqz();
      kit.mb.setBody(idx, [], c.bytes());
      return;
    }
    c.localGet(LEVEL);
    c.i32Eqz();
    c.ifResult(I32);
    nonExtensible(b, c, field);
    c.i32Eqz();
    c.else_();
    nonExtensible(b, c, field);
    c.localGet(LEVEL);
    c.i32Const(2);
    c.i32Eq();
    c.ifResult(I32);
    c.localGet(E);
    c.i32Eqz();
    c.else_();
    c.i32Const(1);
    c.end();
    c.i32And();
    c.end();
    kit.mb.setBody(idx, [kit.deps.bytesRefU8(), I32], c.bytes());
  });
}

/** `%w.om.typedIntegrity(v, op) → i32`: -1 when `v` is no typed array or
 * DataView; else 1, the operation done (preventExtensions 0, seal 1,
 * freeze 2), with its TypeError pending when Node throws one. */
function typedIntegrity(b: DynBuilder): number {
  const kit = b.omKit();
  const field = kit.deps.bytesLevel;
  if (field === undefined) throw new Error("emitter bug: om.integrity built without $bytes's integrity level (typedarrays.ts withIntegrityLevel)");
  const bytesT = kit.deps.bytesTypeU8();
  return kit.cached("om.typedIntegrity", [b.dynRef(), I32], [I32], (idx) => {
    const c = new Code();
    classify(b, c, true);
    // Node throws for a seal or freeze of a view with elements, unless it
    // is already at that level: a seal of a non-extensible one (sealed).
    c.localGet(LEVEL);
    c.i32Const(0);
    c.i32Ne();
    c.localGet(E);
    c.i32And();
    c.localGet(LEVEL);
    c.i32Const(1);
    c.i32Eq();
    nonExtensible(b, c, field);
    c.i32And();
    c.i32Eqz();
    c.i32And();
    // Either way it is non-extensible after (V8 prevents extensions first).
    c.localGet(B);
    c.i32Const(1);
    c.structSet(bytesT, field);
    c.ifVoid();
    kit.deps.throwTypeError(c, (x) => {
      x.localGet(LEVEL);
      x.i32Const(2);
      x.i32Eq();
      x.ifResult(kit.deps.strRef());
      kit.deps.lit(x, "Cannot freeze array buffer views with elements");
      x.else_();
      kit.deps.lit(x, "Cannot seal array buffer views with elements");
      x.end();
    });
    c.end();
    c.i32Const(1);
    kit.mb.setBody(idx, [kit.deps.bytesRefU8(), I32], c.bytes());
  });
}

/** om/integrity.ts's hook, first in `om.integrity` (`set`) and
 * `om.isIntegrity`, whose params are (value, level): a typed array or
 * DataView is answered here and the function returns (`om.integrity` the
 * value itself, `om.isIntegrity` the answer). `scratch` is an i32 local of
 * the enclosing function, free at this point. */
export function emitTypedIntegrityHook(b: DynBuilder, c: Code, set: boolean, scratch: number): void {
  c.localGet(V);
  c.localGet(LEVEL);
  c.call(set ? typedIntegrity(b) : typedIsIntegrity(b));
  c.localTee(scratch);
  c.i32Const(0);
  c.i32GeS();
  c.ifVoid();
  if (set) c.localGet(V);
  else c.localGet(scratch);
  c.return_();
  c.end();
}
