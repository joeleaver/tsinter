/* DynBuilder part: the URL box (Unit I), typed arrays held in a dynamic
 * value (their box, kind test, length and keyed reads; the constructor
 * values), and the BYTES payload.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { TYPED_CTOR_SIG } from "../dyn-typed-ctor.js";
import { F64, I32, type ValType } from "../module.js";
import { DK, DYN_REF, OBJ_PROTO_PLAIN, BYTES_PAYLOAD_REF } from "./layout.js";
import { URL_FENCED, TYPED_ELEMS, TYPED_PROTO_FNS } from "./names.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynTypedUrlPart = {
  /** Unit I: `$dynObjUrl <: $dynObj` — a URL held in a dynamic value: an
   * empty OBJ payload (a URL has no own enumerable keys, so keys, JSON's
   * walk and spread answer as Node's do) carrying the URL struct. */
  objUrlT(): number {
    if (this.objUrlType !== null) return this.objUrlType;
    const objT = this.objT();
    const held = this.deps.url!.urlType();
    this.objUrlType = this.mb.subStructType(
      "dyn:objUrl",
      [
        // A subtype repeats its supertype's fields first.
        ...this.objBaseFields(),
        // Typed by what it holds: each payload subtype is its own singleton
        // recursion group, so two subtypes of one shape would canonicalize
        // to ONE type and a ref.test could not tell a URL from a RegExp.
        { storage: { kind: "ref", nullable: true, typeIndex: held }, mutable: false },
      ],
      objT,
    );
    return this.objUrlType;
  },

  /** Box the URL struct ref the caller pushes as a dynamic URL. */
  boxUrl(c: Code, pushUrl: (c: Code) => void): void {
    this.boxObj(c, (x) => {
      this.pushObjBase(x, OBJ_PROTO_PLAIN, false);
      pushUrl(x);
      x.structNew(this.objUrlT());
    });
  },

  /** The URL struct of a dynamic-URL OBJ payload the caller pushes. */
  urlOf(c: Code): void {
    c.refCast(this.objUrlT());
    c.structGet(this.objUrlT(), this.objPayloadSlot());
    c.refCast(this.deps.url!.urlType());
  },

  /** %w.dyn.urlKey(o, key) -> dyn, or null when `key` is no URL member. */
  urlKey(): number {
    return this.cached("urlKey", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      for (const [name, fn] of this.deps.url!.getters) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.boxStr(c, (x) => {
          x.localGet(0);
          this.urlOf(x);
          x.call(fn());
        });
        c.return_();
        c.end();
      }
      for (const name of URL_FENCED) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `reading '${name}' of a URL held in a dynamic value is not supported yet`));
        c.refNull(this.dynT());
        c.return_();
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** Unit I: a non-u8 typed array held in a dynamic value is a `$dyn`
   * tagged DK.JSVAL whose ref is a `$dynTyped` payload { bytes, elem } —
   * the same trap-kind discipline as A2's accessor cell: every reader not
   * taught about it hits its unreachable JSVAL arm (a trap, never a
   * silent empty-object answer). The taught readers are keyGet (length,
   * index reads, BYTES_PER_ELEMENT, byteLength, constructor), typeof,
   * truthiness, strict equality and `in`/hasOwn (GH #904), plus (item 10) keySet's index writes
   * and the checked exits back into a typed slot (dyn-typed.ts); the
   * readers that would walk or convert it (keys, JSON, spread,
   * Object.assign, non-index or non-primitive writes,
   * method calls, inspect, deep equality, iteration) refuse by
   * name. Elem codes: 1 u32, 2 i32, 3 f32, 4 f64 (census item 11). */
  typedT(): number {
    this.typedType ??= this.mb.openStructType("dyn:typed", [
      { storage: this.deps.bytesRefU8(), mutable: false },
      { storage: I32, mutable: false },
    ]);
    return this.typedType;
  },

  /** Pushes f64: the element size (BYTES_PER_ELEMENT) of the elem code in
   * local `e` — 8 for Float64Array, 4 for the 32-bit kinds. */
  typedElemSize(c: Code, e: number): void {
    c.localGet(e);
    c.i32Const(TYPED_ELEMS.find(([el]) => el === "f64")![1]);
    c.i32Eq();
    c.ifResult(F64);
    c.f64Const(8);
    c.else_();
    c.f64Const(4);
    c.end();
  },

  /** Box a non-u8 typed array (its `$bytes` ref pushed by the caller). */
  boxTyped(c: Code, pushBytes: (c: Code) => void, elem: "u32" | "i32" | "f32" | "f64"): void {
    this.deps.bytesDyn.made = true;
    const code = TYPED_ELEMS.find(([e]) => e === elem)![1];
    c.i32Const(DK.JSVAL);
    c.f64Const(0);
    pushBytes(c);
    c.i32Const(code);
    c.structNew(this.typedT());
    c.structNew(this.dynT());
  },

  /** With a `$dyn` in local `d` and its kind in local `k`, leaves i32: is
   * it a dynamic typed array (only where they can exist). */
  isTyped(c: Code, d: number, k: number): void {
    c.localGet(k);
    c.i32Const(DK.JSVAL);
    c.i32Eq();
    c.ifResult(I32);
    c.localGet(d);
    c.structGet(this.dynT(), DYN_REF);
    c.refTest(this.typedT());
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** Where typed arrays are live: if the value in local `d` (kind in `k`)
   * is one, emit `body` and return from the enclosing function. */
  typedArm(c: Code, d: number, k: number, body: () => void): void {
    if (!this.typedLive) return;
    this.isTyped(c, d, k);
    c.ifVoid();
    body();
    c.return_();
    c.end();
  },

  /** Pushes f64: the element count of the dynamic typed array in local `d`. */
  typedLength(c: Code, d: number): void {
    c.localGet(d);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.typedT());
    c.structGet(this.typedT(), 0);
    c.call(this.deps.bytesLen());
  },

  /** %w.dyn.typedText(d) -> str: a dynamic typed array's text, its
   * elements' joined by commas (no element of one has code to run). */
  typedText(): number {
    return this.cached("typedText", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const typedT = this.typedT();
      const c = new Code();
      const B = 1, E = 2, I = 3, N = 4, OUT = 5;
      const typed = (field: number, to: number): void => {
        c.localGet(0);
        c.structGet(this.dynT(), DYN_REF);
        c.refCast(typedT);
        c.structGet(typedT, field);
        c.localSet(to);
      };
      typed(0, B);
      typed(1, E);
      c.localGet(B);
      c.call(this.deps.bytesLen());
      c.localSet(N);
      this.deps.lit(c, "");
      c.localSet(OUT);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.f64Lt();
      c.i32Eqz();
      c.brIf(1);
      c.localGet(I);
      c.f64Const(0);
      c.f64Ne();
      c.ifVoid();
      c.localGet(OUT);
      this.deps.lit(c, ",");
      c.call(this.deps.concat());
      c.localSet(OUT);
      c.end();
      for (const [elem, code] of TYPED_ELEMS) {
        c.localGet(E);
        c.i32Const(code);
        c.i32Eq();
        c.ifVoid();
        c.localGet(OUT);
        c.localGet(B);
        c.localGet(I);
        c.call(this.deps.typed!.get(elem));
        c.call(this.deps.f64ToStr());
        c.call(this.deps.concat());
        c.localSet(OUT);
        c.end();
      }
      c.localGet(I);
      c.f64Const(1);
      c.f64Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      this.mb.setBody(idx, [this.deps.bytesRefU8(), I32, F64, F64, this.deps.strRef()], c.bytes());
    });
  },

  /** The named runtime fence on `what` over a dynamic typed array
   * (DynDeps.fence: uncaught, it ends the program), then `pushNull`, the
   * enclosing function's answer for the dead path that follows. */
  typedFence(c: Code, what: string, pushNull: (c: Code) => void): void {
    this.deps.fence(c, (x) =>
      this.deps.lit(x, `${what} a typed array held in a dynamic value is not supported yet`));
    pushNull(c);
  },

  /** %w.dyn.typedKey(d, key) -> dyn: length, canonical index reads,
   * BYTES_PER_ELEMENT, byteLength, constructor; a TypedArray.prototype
   * method read as a value refuses by name; any other key is undefined
   * (a typed array has no other own properties). */
  typedKey(): number {
    return this.cached("typedKey", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const typedT = this.typedT();
      const c = new Code();
      const B = 2;
      const E = 3;
      const IX = 4;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(typedT);
      c.structGet(typedT, 0);
      c.localSet(B);
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(typedT);
      c.structGet(typedT, 1);
      c.localSet(E);
      this.pushIsLength(c, (x) => x.localGet(1));
      c.ifVoid();
      this.boxSureNum(c, (x) => {
        x.localGet(B);
        x.call(this.deps.bytesLen());
      });
      c.return_();
      c.end();
      for (const name of ["BYTES_PER_ELEMENT", "byteLength"] as const) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.boxSureNum(c, (x) => {
          if (name === "BYTES_PER_ELEMENT") {
            this.typedElemSize(x, E);
          } else {
            x.localGet(B);
            x.call(this.deps.bytesLen());
            this.typedElemSize(x, E);
            x.f64Mul();
          }
        });
        c.return_();
        c.end();
      }
      if (this.deps.bytesCtor !== undefined) {
        c.localGet(1);
        this.deps.lit(c, "constructor");
        c.call(this.deps.strEq());
        c.ifVoid();
        for (const [, code, name] of TYPED_ELEMS) {
          c.localGet(E);
          c.i32Const(code);
          c.i32Eq();
          c.ifVoid();
          c.call(this.bytesCtorFn(name, 3));
          c.return_();
          c.end();
        }
        c.unreachable();
        c.end();
      }
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(IX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(IX);
      c.f64ConvertI32U();
      c.localGet(B);
      c.call(this.deps.bytesLen());
      c.f64Lt();
      c.ifVoid();
      for (const [elem, code] of TYPED_ELEMS) {
        c.localGet(E);
        c.i32Const(code);
        c.i32Eq();
        c.ifVoid();
        this.boxSureNum(c, (x) => {
          x.localGet(B);
          x.localGet(IX);
          x.f64ConvertI32U();
          x.call(this.deps.typed!.get(elem));
        });
        c.return_();
        c.end();
      }
      c.end();
      c.globalGet(this.undefinedGlobal());
      c.return_();
      c.end();
      for (const name of TYPED_PROTO_FNS) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `'TypedArray.prototype.${name}' on a typed array held in a dynamic value is not supported yet`));
        c.refNull(this.dynT());
        c.return_();
        c.end();
      }
      c.globalGet(this.undefinedGlobal());
      this.mb.setBody(idx, [this.deps.bytesRefU8(), I32, I32], c.bytes());
    });
  },

  /** %w.dyn.ctor:<Name>() -> dyn — the interned FUNC box a typed array's
   * (or a Buffer's) `constructor` reads as, and (item 10) what the bare
   * `Float32Array` read as a value is: Node's name and length, the
   * native-code ToString (S019), signature TYPED_CTOR_SIG, so `new`
   * builds a typed array and a call throws Node's TypeError
   * (dyn-typed-ctor.ts). One box per name, so two reads compare `===`. */
  bytesCtorFn(name: string, arity: number): number {
    const hit = this.bytesCtorFns.get(name);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0); // ref.null $dyn
      w.sleb(this.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dynRef()]), `%w.dyn.ctor:${name}`);
    this.bytesCtorFns.set(name, idx);
    const thunk = this.typedCtor.thunk();
    this.mb.declareFuncRef(thunk);
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.boxFn(
      c,
      (x) => this.deps.lit(x, name),
      (x) => x.refFunc(thunk),
      TYPED_CTOR_SIG,
      (x) => this.deps.lit(x, name),
      arity,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.dyn.urlHref(o) -> str — the URL's href (its ToString). */
  urlHref(): number {
    return this.cached("urlHref", [this.objRef()], [this.deps.strRef()], (idx) => {
      const href = this.deps.url!.getters.find(([n]) => n === "href")![1];
      const c = new Code();
      c.localGet(0);
      this.urlOf(c);
      c.call(href());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** Unit I: the same fence for a URL held in a dynamic value — its
   * getters answer before the own table, so an own member (`u.href = …`
   * would land as one) would be shadowed silently. */
  urlWriteFence(c: Code, d: number, k: number, pushNull: (c: Code) => void): void {
    if (!this.urlLive) return;
    c.localGet(k);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    this.objPayload(c, (x) => x.localGet(d));
    c.refTest(this.objUrlT());
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, "assigning a member of a URL held in a dynamic value is not supported yet"));
    pushNull(c);
    c.return_();
    c.end();
  },

  /* ── the BYTES payload (increment 18 stage C) ──────────────────────────
   * `$dynBytes` — { bytes: bytes<u8> ref, isBuffer: i32 } — mirrors
   * `$dynObj`'s shape exactly (a payload struct wrapping the real value
   * plus a flag). Unlike every OTHER composite payload, this one ALIASES:
   * `bytes` holds the SAME `$bytes` struct reference the source value
   * already had, never a copy (SEMANTICS.md S014's registered bytes
   * exception — acyclic-by-construction, so the cycle-safety argument
   * that keeps every OTHER composite copying does not apply here). ───── */

  /** `$dynBytes`'s struct type — const fields (construction-complete like
   * `$dyn` itself; nothing here ever needs a write after `struct.new`,
   * since the flag is fixed at crossing time and the aliased ref never
   * changes identity). */
  bytesPayloadT(): number {
    this.bytesPayloadType ??= this.mb.openStructType("dyn:bytes", [
      { storage: this.deps.bytesRefU8(), mutable: false },
      { storage: I32, mutable: false },
    ]);
    return this.bytesPayloadType;
  },

  bytesPayloadRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bytesPayloadT() };
  },

  /** A fresh BYTES payload wrapping the ALIASED `$bytes` ref the caller
   * pushes — PUSH ORDER: (bytesRef, isBuffer already pushed by caller as
   * i32). No copy anywhere in this file; the copy-vs-alias decision was
   * already made by the caller choosing what to push. `derived`: the bytes
   * come from a byte array already held in a dynamic value (bytes-dyn.ts). */
  pushNewBytesPayload(c: Code, pushBytes: (c: Code) => void, pushIsBuffer: (c: Code) => void, derived?: "derived"): void {
    if (derived === undefined) this.deps.bytesDyn.made = true;
    pushBytes(c);
    pushIsBuffer(c);
    c.structNew(this.bytesPayloadT());
  },

  /** Wrap a BYTES payload the caller pushes into a DK.BYTES box. */
  boxBytes(c: Code, pushPayload: (c: Code) => void): void {
    c.i32Const(DK.BYTES);
    c.f64Const(0);
    pushPayload(c);
    c.structNew(this.dynT());
  },

  /** From a `$dyn` the caller pushes, its BYTES payload struct (the
   * `{bytes, isBuffer}` wrapper — NOT the `$bytes` ref itself; callers
   * needing the raw bytes value chain through `bytesPayloadBytes` too). */
  bytesPayload(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.bytesPayloadT());
  },

  /** From a `$dyn` the caller pushes, the ALIASED `$bytes` ref directly —
   * the extraction-direction helper (`dynMatch`/`dynCheck`'s bytes<u8>
   * arm): both directions of the boundary alias, so this returns the
   * SAME reference `dynFrom` originally boxed, not a fresh struct. */
  bytesPayloadBytes(c: Code, pushDyn: (c: Code) => void): void {
    this.bytesPayload(c, pushDyn);
    c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_REF);
  },

  /** The `$bytes` ref's element count as i32 — `deps.bytesLen` returns
   * f64 (typedarrays.ts's own convention), truncated back down for the
   * i32 index-bound comparisons every caller here needs. Public: jsonb/put-dyn.ts's
   * dyn-root stringify walk needs the same bound. */
  bytesLenI32(c: Code, pushBytes: (c: Code) => void): void {
    pushBytes(c);
    c.call(this.deps.bytesLen());
    c.i32TruncF64S();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    objUrlT: (typeof dynTypedUrlPart)["objUrlT"];
    boxUrl: (typeof dynTypedUrlPart)["boxUrl"];
    urlOf: (typeof dynTypedUrlPart)["urlOf"];
    urlKey: (typeof dynTypedUrlPart)["urlKey"];
    typedT: (typeof dynTypedUrlPart)["typedT"];
    typedElemSize: (typeof dynTypedUrlPart)["typedElemSize"];
    boxTyped: (typeof dynTypedUrlPart)["boxTyped"];
    isTyped: (typeof dynTypedUrlPart)["isTyped"];
    typedArm: (typeof dynTypedUrlPart)["typedArm"];
    typedLength: (typeof dynTypedUrlPart)["typedLength"];
    typedText: (typeof dynTypedUrlPart)["typedText"];
    typedFence: (typeof dynTypedUrlPart)["typedFence"];
    typedKey: (typeof dynTypedUrlPart)["typedKey"];
    bytesCtorFn: (typeof dynTypedUrlPart)["bytesCtorFn"];
    urlHref: (typeof dynTypedUrlPart)["urlHref"];
    urlWriteFence: (typeof dynTypedUrlPart)["urlWriteFence"];
    bytesPayloadT: (typeof dynTypedUrlPart)["bytesPayloadT"];
    bytesPayloadRef: (typeof dynTypedUrlPart)["bytesPayloadRef"];
    pushNewBytesPayload: (typeof dynTypedUrlPart)["pushNewBytesPayload"];
    boxBytes: (typeof dynTypedUrlPart)["boxBytes"];
    bytesPayload: (typeof dynTypedUrlPart)["bytesPayload"];
    bytesPayloadBytes: (typeof dynTypedUrlPart)["bytesPayloadBytes"];
    bytesLenI32: (typeof dynTypedUrlPart)["bytesLenI32"];
  }
}
