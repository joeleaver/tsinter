/* DynBuilder part: key canonicalization (canonIdx), ordered own-key
 * walks, own symbols, and the reserved-key and store guards.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { bytesProtoLive } from "./bytes-proto.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { DYN_REF, ENTRY_KEY, ENTRY_VALUE, OBJ_LEN, OBJ_ENTRIES } from "./layout.js";
import { INTERNAL_RESERVED_KEYS } from "./names.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynKeysOrderPart = {
  /** %w.dyn.canonIdx(k) → the array index `k` names, or -1 when it is not
   * a CANONICAL index spelling. JS only treats a string key as an index
   * when it round-trips: digits only, and no leading zero unless the whole
   * key is "0" — so `a["01"]` and `a["1.0"]` are ordinary (absent) named
   * properties, not element 1. The overflow guard makes a key longer than
   * any possible length answer "not an index" rather than wrapping, which
   * reaches the same undefined by a safe route.
   *
   * NOT REUSABLE FOR KEY ORDERING, and the difference is measurable. The
   * ordering rule (`Object.keys` putting integer-like keys first) accepts
   * the full array-index range [0, 2^32-2], while the guard here bails
   * around 2^31. Verified against Node: with keys {z, 4294967295,
   * 4294967294, 0} the answer is ["0","4294967294","z","4294967295"] —
   * 2^32-2 sorts as an index and 2^32-1 does not. That is harmless for
   * READS (no array on this tier has 2^31 elements, so both rules answer
   * undefined) and WRONG for ordering, which needs its own wider
   * predicate. */
  canonIdx(): number {
    return this.cached("canonIdx", [this.deps.strRef()], [I32], (idx) => {
      const c = new Code();
      const N = 1;
      const I = 2;
      const V = 3;
      const U = 4;
      c.localGet(0);
      c.arrayLen();
      c.localTee(N);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      // A leading zero disqualifies everything except "0" itself.
      c.localGet(N);
      c.i32Const(1);
      c.i32GtU();
      c.ifVoid();
      c.localGet(0);
      c.i32Const(0);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x30);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      c.end();
      c.i32Const(0);
      c.localSet(V);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x30);
      c.i32Sub();
      c.localTee(U);
      c.i32Const(9);
      c.i32GtU();
      // (0x7fffffff - 9) / 10 — past this the next step would overflow.
      c.localGet(V);
      c.i32Const(214748363);
      c.i32GtU();
      c.i32Or();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      c.localGet(V);
      c.i32Const(10);
      c.i32Mul();
      c.localGet(U);
      c.i32Add();
      c.localSet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    });
  },

  /** S080: a strict-mode write `d[k] = v` (locals 0 and 1 of a void
   * helper) into a tag call's FROZEN strings array or its frozen raw
   * throws Node's TypeError and returns (tpl-frozen.ts). */
  tplWriteGuard(c: Code): void {
    if (this.tplLive) this.tpl.writeGuard(c);
  },

  /** Is `k` exactly "length"? */
  pushIsLength(c: Code, pushKey: (c: Code) => void): void {
    pushKey(c);
    this.deps.lit(c, "length");
    c.call(this.deps.strEq());
  },

  /** The SAME two-pass ordered walk `objWalk`'s OBJ arm runs (array-index
   * keys ascending first, then everything else in insertion order),
   * extracted so the P4 FUNC arm can point it at an `enumTable`'s own
   * payload without duplicating the algorithm. `O` must already hold the
   * OBJ payload to walk; every other parameter is a local INDEX in the
   * caller's own function (this method emits into the caller's `c`, it
   * has no locals of its own — the same convention `walkPush` already
   * uses for `mode`/`out`/`pair`). */
  walkOrderedEntries(
    c: Code,
    O: number,
    N: number,
    I: number,
    E: number,
    BEST: number,
    BESTV: number,
    LAST: number,
    IV: number,
    MODE: number,
    OUT: number,
    PAIR: number,
    resolve?: { recv: number; tmp: number },
    syms?: number,
  ): void {
    const objT = this.objT();
    const entries = this.entriesArrayType();
    const entryT = this.entryT();
    // Unit A2: an accessor member's VALUE is its getter's answer (`this`
    // = the walked object) in the values and entries modes; mode 3 is the
    // entries walk that keeps the cell (the inspect renderer's `[Getter]`).
    // A throwing getter returns null from the walk, its error pending.
    const pushValue = (x: Code): void => {
      x.localGet(E);
      x.structGet(entryT, ENTRY_VALUE);
      if (resolve === undefined || !this.accessorsLive) return;
      x.localTee(resolve.tmp);
      this.isAccessorCell(x);
      x.localGet(MODE);
      x.i32Const(3);
      x.i32Ne();
      x.i32And();
      x.ifVoid();
      x.localGet(resolve.recv);
      x.localGet(resolve.tmp);
      x.call(this.callGetter());
      x.localTee(resolve.tmp);
      x.refIsNull();
      x.ifVoid();
      x.refNull(this.dynT());
      x.return_();
      x.end();
      x.end();
      x.localGet(resolve.tmp);
    };
    c.localGet(O);
    c.structGet(objT, OBJ_LEN);
    c.localSet(N);
    // Pass 1: index keys, ascending. Each round picks the smallest
    // index strictly greater than the last one emitted.
    c.f64Const(-1);
    c.localSet(LAST);
    c.block();
    c.loop();
    c.i32Const(-1);
    c.localSet(BEST);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(O);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(I);
    c.arrayGet(entries);
    c.structGet(entryT, ENTRY_KEY);
    c.call(this.idxKey());
    c.localTee(IV);
    c.localGet(LAST);
    c.f64Gt();
    c.ifVoid();
    // `best < 0 || iv < bestv` — BESTV is only meaningful once BEST
    // is set, so the two tests nest rather than `or`.
    c.localGet(BEST);
    c.i32Const(0);
    c.i32LtS();
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    c.localGet(IV);
    c.localGet(BESTV);
    c.f64Lt();
    c.end();
    c.ifVoid();
    c.localGet(I);
    c.localSet(BEST);
    c.localGet(IV);
    c.localSet(BESTV);
    c.end();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(BEST);
    c.i32Const(0);
    c.i32LtS();
    c.brIf(1);
    c.localGet(BESTV);
    c.localSet(LAST);
    c.localGet(O);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(BEST);
    c.arrayGet(entries);
    c.localSet(E);
    this.walkPush(
      c,
      MODE,
      OUT,
      PAIR,
      (x) => {
        x.localGet(E);
        x.structGet(entryT, ENTRY_KEY);
      },
      pushValue,
    );
    c.br(0);
    c.end();
    c.end();
    // Pass 2: everything else, in insertion order (a symbol's reserved key
    // is no string key: pass 3, when asked).
    const pass = (symbols: boolean): void => {
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(O);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(I);
    c.arrayGet(entries);
    c.localTee(E);
    c.structGet(entryT, ENTRY_KEY);
    if (symbols) {
      c.call(this.reservedKey());
    } else {
      c.call(this.idxKey());
      c.f64Const(0);
      c.f64Lt();
      if (this.symLive) {
        c.localGet(E);
        c.structGet(entryT, ENTRY_KEY);
        c.call(this.reservedKey());
        c.i32Eqz();
        c.i32And();
      }
    }
    c.ifVoid();
    this.walkPush(
      c,
      MODE,
      OUT,
      PAIR,
      (x) => {
        x.localGet(E);
        x.structGet(entryT, ENTRY_KEY);
      },
      pushValue,
    );
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    };
    pass(false);
    if (syms !== undefined && this.symLive) {
      // Pass 3 (spread, Object.assign, inspect): the symbol-keyed entries,
      // after every string key (OrdinaryOwnPropertyKeys' order).
      c.localGet(syms);
      c.ifVoid();
      pass(true);
      c.end();
    }
  },

  /** %w.dyn.reservedKey(key) → i32: is `key` a symbol's reserved property
   * key (SYM_KEY_PREFIX: U+D800 '@' '@')? */
  reservedKey(): number {
    return this.cached("reservedKey", [this.deps.strRef()], [I32], (idx) => {
      const s = this.deps.strType();
      const c = new Code();
      const F = 1;
      c.localGet(0);
      emitFlatCast(c, s);
      c.localTee(F);
      c.arrayLen();
      c.i32Const(3);
      c.i32LtU();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(F);
      c.i32Const(0);
      c.arrayGetU(s);
      c.i32Const(0xd800);
      c.i32Eq();
      c.localGet(F);
      c.i32Const(1);
      c.arrayGetU(s);
      c.i32Const(0x40);
      c.i32Eq();
      c.i32And();
      c.localGet(F);
      c.i32Const(2);
      c.arrayGetU(s);
      c.i32Const(0x40);
      c.i32Eq();
      c.i32And();
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: s }], c.bytes());
    });
  },

  /** %w.dyn.ownSymbols(d) → an array of the symbols keying d's own
   * enumerable properties, in insertion order (Object.getOwnPropertySymbols
   * over a dynamic value). A well-known symbol's key (no symbol value to
   * hand back here) stops by name. */
  ownSymbols(): number {
    return this.cached("ownSymbols", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      // Node lists non-enumerable symbol keys too, which the enumerable
      // walk below does not see: an object holding one stops by name.
      if (this.objModelLive) {
        c.localGet(0);
        c.call(this.om.hiddenHasSymKey());
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "Object.getOwnPropertySymbols over an object with a non-enumerable symbol-keyed property is not supported yet"));
        c.end();
      }
      // The same for an array-extending interface's value seen through a
      // view: its non-enumerable named members live in its extras table
      // (view-extras.ts), which the walk below sees only the enumerable
      // members of (SEMANTICS.md S159).
      if (this.objModelLive && this.viewExtrasOn()) {
        this.viewExtras(c, (x) => x.localGet(0));
        c.localTee(8);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(8);
        c.call(this.om.hiddenHasSymKey());
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "Object.getOwnPropertySymbols over an array with a non-enumerable symbol-keyed named member is not supported yet (SEMANTICS.md S159)"));
        c.end();
        c.end();
      }
      const KS = 1;
      const A = 2;
      const N = 3;
      const I = 4;
      const K = 5;
      const S = 6;
      const OUT = 7;
      this.pushNewArr(c);
      c.localSet(OUT);
      c.localGet(0);
      c.i32Const(8); // keys, with the symbol keys
      c.call(this.objWalk());
      c.localTee(KS);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(KS));
      c.localSet(A);
      this.arrLen(c, (x) => x.localGet(A));
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrOwn(c, (x) => x.localGet(A), (x) => x.localGet(I), "keys");
      c.structGet(this.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localTee(K);
      c.call(this.reservedKey());
      c.ifVoid();
      c.localGet(K);
      c.call(this.deps.sym!.fromKey());
      c.localTee(S);
      c.refIsNull();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "Object.getOwnPropertySymbols over an object keyed by a well-known symbol (Symbol.hasInstance, Symbol.iterator, ...) held in a dynamic value is not supported yet"));
      c.end();
      c.localGet(OUT);
      this.boxSym(c, (x) => x.localGet(S));
      c.call(this.deps.arrPush());
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(idx, [this.dynRef(), this.arrRef(), I32, I32, this.deps.strRef(), { kind: "ref", nullable: true, typeIndex: this.deps.sym!.symType() }, this.arrRef(), this.dynRef()], c.bytes());
    });
  },

  /** The object store's own check, at its key append and lookup (objPut,
   * objAppend, the hidden table, the own-entry lookups): a key spelled
   * with the reserved U+D800 '@@' prefix must BE a reserved key this build
   * made — a symbol's key string itself (sym.isGenuineKey: identity, not
   * spelling) or one of the internal named keys (interned literals) — so
   * JSON.parse, defineProperty, getOwnPropertyDescriptor and every other
   * route that hands the store a program string stop by name rather than
   * alias a symbol's property. */
  storeKeyGuard(c: Code, pushKey: (c: Code) => void): void {
    if (!this.storeGuardLive) return;
    pushKey(c);
    c.call(this.storeKeyCheck());
  },

  /** Returns what `push` leaves where the flat string in local `flat`,
   * spelled as a reserved key, is a symbol's key: U+D800 '@' '@' '#' id-hi
   * id-lo, the very string. */
  emitSymbolKeyExit(c: Code, flat: number, push: () => void): void {
    const s = this.deps.strType();
    if (this.deps.sym !== undefined) {
      c.localGet(flat);
      c.arrayLen();
      c.i32Const(6);
      c.i32Eq();
      c.ifResult(I32);
      c.localGet(flat);
      c.i32Const(3);
      c.arrayGetU(s);
      c.i32Const(0x23);
      c.i32Eq();
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      c.localGet(flat);
      c.call(this.deps.sym.isGenuineKey());
      c.ifVoid();
      push();
      c.return_();
      c.end();
      c.end();
    }
  },

  storeKeyCheck(): number {
    return this.cached("storeKeyCheck", [this.deps.strRef()], [], (idx) => {
      const s = this.deps.strType();
      const c = new Code();
      const F = 1;
      c.localGet(0);
      c.call(this.reservedKey());
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(0);
      emitFlatCast(c, s);
      c.localSet(F);
      this.emitSymbolKeyExit(c, F, () => {});
      // an internal named key (a well-known symbol's, the error mirror's
      // own-name marker): the interned literal itself
      for (const name of INTERNAL_RESERVED_KEYS) {
        c.localGet(0);
        this.deps.lit(c, name);
        c.refEq();
        c.ifVoid();
        c.return_();
        c.end();
      }
      this.deps.fence(c, (x) => this.deps.lit(x, "a property key beginning with U+D800 '@@' (the form this build reserves for symbol keys) is not supported yet"));
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: s }], c.bytes());
    });
  },

  keyGuard(): number {
    return this.cached("keyGuard", [this.deps.strRef()], [this.deps.strRef()], (idx) => {
      // (the frontend emits the guard only in a program that names Symbol
      // in some module — lowering/objmodel/keys.ts guardDynKey — and well-known
      // keys such as U3's Symbol.hasInstance need no symbol value here,
      // so the check is unconditional)
      const c = new Code();
      c.localGet(0);
      c.call(this.reservedKey());
      c.ifVoid();
      // GH #914: a key converted from a byte array may be a symbol's own.
      const converted = bytesProtoLive(this) && this.deps.sym !== undefined;
      if (converted) {
        c.localGet(0);
        emitFlatCast(c, this.deps.strType());
        c.localSet(1);
        this.emitSymbolKeyExit(c, 1, () => c.localGet(0));
      }
      this.deps.fence(c, (x) => this.deps.lit(x, "a property key beginning with U+D800 '@@' (the form this build reserves for symbol keys) is not supported yet"));
      c.end();
      c.localGet(0);
      this.mb.setBody(idx, converted ? [{ kind: "ref", nullable: true, typeIndex: this.deps.strType() }] : [], c.bytes());
    });
  },

  /** One `objWalk` step, per mode: KEYS pushes the key, VALUES the value,
   * ENTRIES a fresh two-element pair. `pair` is the caller's scratch. */
  walkPush(
    c: Code,
    mode: number,
    out: number,
    pair: number,
    pushKey: (c: Code) => void,
    pushValue: (c: Code) => void,
  ): void {
    const push = this.deps.arrPush();
    c.localGet(mode);
    c.i32Eqz(); // KEYS
    c.ifVoid();
    c.localGet(out);
    this.boxStr(c, pushKey);
    c.call(push);
    c.else_();
    c.localGet(mode);
    c.i32Const(1); // VALUES
    c.i32Eq();
    c.ifVoid();
    c.localGet(out);
    pushValue(c);
    c.call(push);
    c.else_();
    this.pushNewArr(c);
    c.localSet(pair);
    c.localGet(pair);
    this.boxStr(c, pushKey);
    c.call(push);
    c.localGet(pair);
    pushValue(c);
    c.call(push);
    c.localGet(out);
    this.boxArr(c, (x) => x.localGet(pair));
    c.call(push);
    c.end();
    c.end();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    canonIdx: (typeof dynKeysOrderPart)["canonIdx"];
    tplWriteGuard: (typeof dynKeysOrderPart)["tplWriteGuard"];
    pushIsLength: (typeof dynKeysOrderPart)["pushIsLength"];
    walkOrderedEntries: (typeof dynKeysOrderPart)["walkOrderedEntries"];
    reservedKey: (typeof dynKeysOrderPart)["reservedKey"];
    ownSymbols: (typeof dynKeysOrderPart)["ownSymbols"];
    storeKeyGuard: (typeof dynKeysOrderPart)["storeKeyGuard"];
    storeKeyCheck: (typeof dynKeysOrderPart)["storeKeyCheck"];
    keyGuard: (typeof dynKeysOrderPart)["keyGuard"];
    emitSymbolKeyExit: (typeof dynKeysOrderPart)["emitSymbolKeyExit"];
    walkPush: (typeof dynKeysOrderPart)["walkPush"];
  }
}
