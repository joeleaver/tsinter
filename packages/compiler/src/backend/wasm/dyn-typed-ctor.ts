/* The typed-array constructors as values (census item 10, PR 2).
 *
 * Unit I gave a typed array held in a dynamic value a `constructor`: one
 * interned FUNC box per name (dyn.ts bytesCtorFn), which compares `===`
 * with itself and answers `name`, `length` and `BYTES_PER_ELEMENT`, but
 * refused to be called or constructed. This module makes that box the
 * constructor itself, as Node's is:
 *
 *   - `Float32Array` read as a VALUE lowers to the same box (the
 *     `typed.ctor` libCall), so `Float32Array === new
 *     Float32Array(1).constructor` holds and a constructor passed around
 *     (`numbers(parts, key, 3, Float32Array)`, Playweft's stdlib) is a
 *     real function value;
 *   - `new Kind(x)` through the box builds Node's typed array
 *     (`construct`, reached from om.construct), and so does the static
 *     `new Float32Array(x)` over a dynamic `x` (`newFromDyn`, the
 *     `typed.newFromDyn` libCall): x absent, undefined or any other
 *     primitive is a length (ToIndex after ToNumber, Node's RangeError
 *     for a bad one); an Array copies its elements through ToNumber and
 *     the element conversion (fround, ToUint32, ToInt32, ToUint8); a typed
 *     array of any kind is a converted copy; a DataView is an array-like
 *     with no `length`, so the result is empty. Every other source (an
 *     ArrayBuffer, a Set or other iterable, an array-like object, an
 *     Array holding an object or a symbol) stops by name: Node would
 *     walk its iterator or run its `valueOf` (SEMANTICS.md S043);
 *   - calling the box without `new` throws Node's catchable
 *     `TypeError: Constructor Float32Array requires 'new'` (`thunk`);
 *   - `v instanceof Kind` answers from the value's own kind
 *     (`isInstance`, reached from om.instanceOf), since the box has no
 *     modeled `prototype` to walk to.
 *
 * Buffer's box (a Buffer's `constructor`) builds a Buffer, with `new` or
 * without (dyn-buffer-ctor.ts).
 *
 * The box is marked by its signature code, TYPED_CTOR_SIG; dyn.ts and
 * om/construct.ts keep only the dispatch hooks. */
import type { IrBytesElem } from "../../ir/nodes.js";
import { Code } from "./code.js";
import { bufferCtor, bufferCtorLive } from "./dyn-buffer-ctor.js";
import type { DynBuilder } from "./dyn.js";
import { TYPED_ELEMS } from "./dynb/names.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK, DYN_KIND, DYN_NUM, DYN_REF, FN_NAME, FN_SIG } from "./dynb/layout.js";
import { F64, I32, type ValType } from "./module.js";
import { emitFlatCast } from "./stringsb/flat.js";

/** The abstract `eq` heap type (a thunk's closure parameter). */
const EQ_HEAP = -0x13;

/** The FN_SIG of a typed-array (or Buffer) constructor box. Negative, as
 * every builtin's box is; no other box uses it. */
export const TYPED_CTOR_SIG = -9;

export type CtorElem = IrBytesElem;

/** The constructors this module builds, by element kind. */
export const TYPED_CTORS: readonly (readonly [CtorElem, string])[] = [
  ["u8", "Uint8Array"],
  ["u32", "Uint32Array"],
  ["i32", "Int32Array"],
  ["f32", "Float32Array"],
  ["f64", "Float64Array"],
];

/** The element kind of a constructor name, or undefined. */
export function typedCtorElem(name: string): CtorElem | undefined {
  return TYPED_CTORS.find(([, n]) => n === name)?.[0];
}

/** What the module needs from typedarrays.ts (the emitter injects it as
 * DynDeps.bytesCtor). */
export interface TypedCtorDeps {
  /** `(f64 n) -> bytes`: ToIndex(n) zeroed elements, or null with Node's
   * "Invalid typed array length" RangeError pending. */
  newLen: (elem: CtorElem) => number;
  /** `(bytes, f64 index) -> f64`: an in-range element read. */
  get: (elem: CtorElem) => number;
  /** `(bytes, f64 index, f64 value) -> ()`: an in-range converting write. */
  set: (elem: CtorElem) => number;
}

/** A DataView entering a dynamic value is a BYTES payload of this subtype
 * (its `$bytes` is the u8 view over the buffer): only the noun a failed
 * check reports, and a typed-array construction from it, tell it from a
 * Uint8Array (dyn.ts kindName). */
export function dataViewPayloadT(b: DynBuilder): number {
  const kit = b.omKit();
  return kit.mb.subStructType(
    "dyn:bytesDataView",
    [
      { storage: kit.deps.bytesRefU8(), mutable: false },
      { storage: I32, mutable: false },
      ...(b.bytesProvenLive() ? [{ storage: I32, mutable: false }] : []),
    ],
    b.bytesPayloadT(),
  );
}

/** Box a DataView's `$bytes` (pushed by `pushBytes`) as a dynamic value. */
export function boxDataView(b: DynBuilder, c: Code, pushBytes: (c: Code) => void): void {
  b.boxBytes(c, (x) => {
    pushBytes(x);
    x.i32Const(0);
    if (b.bytesProvenLive()) x.i32Const(0);
    x.structNew(dataViewPayloadT(b));
  });
}

export class TypedCtor {
  constructor(
    private readonly b: DynBuilder,
    private readonly deps: TypedCtorDeps,
  ) {}

  private get k() {
    return this.b.omKit();
  }

  private bytesRef(): ValType {
    return this.k.deps.bytesRefU8();
  }

  private lit(c: Code, s: string): void {
    this.k.deps.lit(c, s);
  }

  /** Pushes i32: does the str ref in local `name` equal `s`. */
  private nameIs(c: Code, name: number, s: string): void {
    c.localGet(name);
    this.lit(c, s);
    c.call(this.k.deps.strEq());
  }

  /** `%w.dyn.typedNewFrom:<elem>(x) -> bytes`: `new <Kind>(x)` for a
   * dynamic `x` (null for a missing argument), or null with the RangeError
   * pending. */
  newFromDyn(elem: CtorElem): number {
    const name = TYPED_CTORS.find(([e]) => e === elem)![1];
    return this.k.cached(`typedNewFrom:${elem}`, [this.b.dynRef()], [this.bytesRef()], (idx) => {
      const b = this.b;
      const dynT = b.dynT();
      const c = new Code();
      const X = 0, K = 1, OUT = 2, N = 3, I = 4, V = 5, S = 6, VEC = 7, F = 8;
      const newLen = (push: () => void): void => {
        push();
        c.call(this.deps.newLen(elem));
        c.return_();
      };
      // A missing argument is undefined: ToIndex(undefined) is 0.
      c.localGet(X);
      c.refIsNull();
      c.ifVoid();
      newLen(() => c.f64Const(0));
      c.end();
      c.localGet(X);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      // Not an object: a length, ToIndex(ToNumber(x)) (ToNumber of a
      // primitive runs no user code).
      this.k.arm(c, K, [DK.NUM], () =>
        newLen(() => {
          c.localGet(X);
          c.structGet(dynT, DYN_NUM);
        }));
      this.k.arm(c, K, [DK.UNDEF, DK.NULL, DK.BOOL, DK.STR], () =>
        newLen(() => {
          c.localGet(X);
          c.call(this.k.deps.jsToNumber());
        }));
      // An Array: its elements, each through ToNumber.
      this.k.arm(c, K, [DK.ARR], () => {
        b.arrPayload(c, (x) => x.localGet(X));
        c.localSet(VEC);
        b.arrLen(c, (x) => x.localGet(VEC));
        c.localTee(N);
        c.f64ConvertI32S();
        c.call(this.deps.newLen(elem));
        c.localSet(OUT);
        this.forEach(c, I, N, () => {
          b.arrGet(c, (x) => x.localGet(VEC), (x) => x.localGet(I));
          c.localTee(V);
          c.structGet(dynT, DYN_KIND);
          c.localSet(K);
          this.k.arm(c, K, [DK.NUM], () => {
            c.localGet(V);
            c.structGet(dynT, DYN_NUM);
            c.localSet(F);
            c.br(1);
          });
          this.k.arm(c, K, [DK.UNDEF, DK.NULL, DK.BOOL, DK.STR], () => {
            c.localGet(V);
            c.call(this.k.deps.jsToNumber());
            c.localSet(F);
            c.br(1);
          });
          this.k.deps.fence(c, (x) =>
            this.lit(x, `new ${name}(array) over an Array element that is not a number, string, boolean, null or undefined (Node converts it with its valueOf, or throws for a symbol) is not supported yet`));
          c.unreachable();
        }, () => {
          c.localGet(OUT);
          c.localGet(I);
          c.f64ConvertI32S();
          c.localGet(F);
          c.call(this.deps.set(elem));
        });
        c.localGet(OUT);
        c.return_();
      });
      // A Uint8Array or Buffer: a converted copy. A DataView is an
      // array-like without a `length`: no elements.
      this.k.arm(c, K, [DK.BYTES], () => {
        c.localGet(X);
        c.structGet(dynT, DYN_REF);
        c.refTest(dataViewPayloadT(b));
        c.ifVoid();
        newLen(() => c.f64Const(0));
        c.end();
        b.bytesPayloadBytes(c, (x) => x.localGet(X));
        c.localSet(S);
        this.copy(c, elem, "u8", S, OUT, N, I);
      });
      // A Uint32Array, Int32Array, Float32Array or Float64Array: a converted copy.
      if (b.typedLive) {
        b.typedArm(c, X, K, () => {
          c.localGet(X);
          c.structGet(dynT, DYN_REF);
          c.refCast(b.typedT());
          c.structGet(b.typedT(), 0);
          c.localSet(S);
          for (const [src, code] of TYPED_ELEMS) {
            c.localGet(X);
            c.structGet(dynT, DYN_REF);
            c.refCast(b.typedT());
            c.structGet(b.typedT(), 1);
            c.i32Const(code);
            c.i32Eq();
            c.ifVoid();
            this.copy(c, elem, src, S, OUT, N, I);
            c.end();
          }
          c.unreachable();
        });
      }
      this.k.deps.fence(c, (x) => {
        this.lit(x, `new ${name}(x) over a dynamic value of kind '`);
        x.localGet(X);
        x.call(b.kindName());
        x.call(this.k.deps.concat());
        this.lit(x, "' (an ArrayBuffer, an iterable or an array-like object in Node) is not supported yet");
        x.call(this.k.deps.concat());
      });
      c.refNull(this.k.deps.bytesTypeU8());
      this.k.mb.setBody(idx, [I32, this.bytesRef(), I32, I32, b.dynRef(), this.bytesRef(), b.arrRef(), F64], c.bytes());
    });
  }

  /** `for (I = 0; I < N; I++) { compute F (a block `pick` may leave with
   * `br 1` to the store); store }`: the element loop of an Array source. */
  private forEach(c: Code, I: number, N: number, pick: () => void, store: () => void): void {
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeS();
    c.brIf(1);
    c.block();
    // `pick`'s arms are `if` blocks: `br 1` inside one leaves this block.
    pick();
    c.end();
    store();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  }

  /** Returns a fresh `dst`-kind copy of the `src`-kind `$bytes` in local
   * S, each element read as a number and written with `dst`'s conversion
   * (Node's copy between typed arrays of the Number content type). */
  private copy(c: Code, dst: CtorElem, src: CtorElem, S: number, OUT: number, N: number, I: number): void {
    c.localGet(S);
    c.call(this.k.deps.bytesLen());
    c.i32TruncF64S();
    c.localTee(N);
    c.f64ConvertI32S();
    c.call(this.deps.newLen(dst));
    c.localSet(OUT);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeS();
    c.brIf(1);
    c.localGet(OUT);
    c.localGet(I);
    c.f64ConvertI32S();
    c.localGet(S);
    c.localGet(I);
    c.f64ConvertI32S();
    c.call(this.deps.get(src));
    c.call(this.deps.set(dst));
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(OUT);
    c.return_();
  }

  /** `%w.dyn.typedConstruct(F, args) -> dyn`: `new F(...args)` for a
   * constructor box F (FN_SIG TYPED_CTOR_SIG), or null with an error
   * pending. Arguments past the first are evaluated and ignored, as in
   * Node for every source this builds from. */
  construct(): number {
    const b = this.b;
    return this.k.cached("typedConstruct", [b.dynRef(), b.arrRef()], [b.dynRef()], (idx) => {
      const c = new Code();
      const F = 0, ARGS = 1, A = 2, NAME = 3, B = 4;
      b.arrLen(c, (x) => x.localGet(ARGS));
      c.i32Eqz();
      c.ifResult(b.dynRef());
      c.refNull(b.dynT());
      c.else_();
      b.arrGet(c, (x) => x.localGet(ARGS), (x) => x.i32Const(0));
      c.end();
      c.localSet(A);
      b.fnPayload(c, (x) => x.localGet(F));
      c.structGet(b.fnT(), FN_NAME);
      c.localSet(NAME);
      for (const [elem, name] of TYPED_CTORS) {
        // A non-u8 kind's box exists only where dynamic typed arrays do.
        if (elem !== "u8" && !b.typedLive) continue;
        this.nameIs(c, NAME, name);
        c.ifVoid();
        c.localGet(A);
        c.call(this.newFromDyn(elem));
        c.localTee(B);
        c.refIsNull();
        c.ifVoid();
        c.refNull(b.dynT());
        c.return_();
        c.end();
        if (elem === "u8") {
          b.deps.boxU8(c, (x) => x.localGet(B));
        } else {
          b.boxTyped(c, (x) => x.localGet(B), elem);
        }
        c.return_();
        c.end();
      }
      // Buffer's: a module without its marks holds none in a dynamic value.
      if (bufferCtorLive(b)) {
        c.localGet(ARGS);
        c.call(bufferCtor(b, () => this.newFromDyn("u8")));
      } else {
        c.unreachable();
      }
      this.k.mb.setBody(idx, [b.dynRef(), this.k.deps.strRef(), this.bytesRef()], c.bytes());
    });
  }

  /** `%w.dyn.typedInstanceOf(v, F) -> i32`: `v instanceof F` for a
   * constructor box F. A Uint8Array is one, and so is a Buffer (Node's
   * Buffer is a Uint8Array subclass); `instanceof Buffer` holds for a
   * value that entered as a Buffer (S037's GH #138 flag); a dynamic
   * typed array is an instance of its own kind's constructor only. */
  isInstance(): number {
    const b = this.b;
    return this.k.cached("typedInstanceOf", [b.dynRef(), b.dynRef()], [I32], (idx) => {
      const dynT = b.dynT();
      const c = new Code();
      const V = 0, F = 1, K = 2, NAME = 3;
      c.localGet(V);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      b.fnPayload(c, (x) => x.localGet(F));
      c.structGet(b.fnT(), FN_NAME);
      c.localSet(NAME);
      c.localGet(V);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.k.arm(c, K, [DK.BYTES], () => {
        c.localGet(V);
        c.structGet(dynT, DYN_REF);
        c.refTest(dataViewPayloadT(b));
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        this.nameIs(c, NAME, "Uint8Array");
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        this.nameIs(c, NAME, "Buffer");
        c.ifResult(I32);
        b.bytesPayload(c, (x) => x.localGet(V));
        c.structGet(b.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.else_();
        c.i32Const(0);
        c.end();
        c.return_();
      });
      if (b.typedLive) {
        b.typedArm(c, V, K, () => {
          for (const [, code, name] of TYPED_ELEMS) {
            c.localGet(V);
            c.structGet(dynT, DYN_REF);
            c.refCast(b.typedT());
            c.structGet(b.typedT(), 1);
            c.i32Const(code);
            c.i32Eq();
            c.ifVoid();
            this.nameIs(c, NAME, name);
            c.return_();
            c.end();
          }
          c.unreachable();
        });
      }
      c.i32Const(0);
      this.k.mb.setBody(idx, [I32, this.k.deps.strRef()], c.bytes());
    });
  }

  /** Inline, inside a method call's FUNC arm (the receiver in local
   * `recv`): when the receiver is a constructor box, a call of its static
   * `method` (`Float32Array.from(…)`, `of`) stops by name, the box
   * carrying none of them; any other function falls through. */
  emitStaticCallFence(c: Code, recv: number, method: string): void {
    const b = this.b;
    b.fnPayload(c, (x) => x.localGet(recv));
    c.structGet(b.fnT(), FN_SIG);
    c.i32Const(TYPED_CTOR_SIG);
    c.i32Eq();
    c.ifVoid();
    this.k.deps.fence(c, (x) =>
      this.lit(x, `calling '${method}' on a typed-array constructor read from a dynamic value is not supported yet`));
    c.refNull(b.dynT());
    c.return_();
    c.end();
  }

  /** `%w.dyn.typedCtorThunk`: the thunk a constructor box carries (its
   * name rides the closure slot), reached by a call without `new`: Node's
   * catchable "Constructor Float32Array requires 'new'" TypeError, or a
   * Buffer from Buffer's box. Null with the error pending, the thunk
   * contract. */
  thunk(): number {
    const b = this.b;
    const kit = this.k;
    // The params and result of dyn.thunkSig() (an eqref closure).
    return kit.cached("typedCtorThunk", [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }, b.arrRef()], [b.dynRef()], (idx) => {
      const c = new Code();
      const NAME = 2;
      c.localGet(0);
      emitFlatCast(c, kit.deps.strType());
      c.localSet(NAME);
      if (bufferCtorLive(b)) {
        this.nameIs(c, NAME, "Buffer");
        c.ifVoid();
        c.localGet(1);
        c.call(bufferCtor(b, () => this.newFromDyn("u8")));
        c.return_();
        c.end();
      }
      kit.deps.throwTypeError(c, (x) => {
        this.lit(x, "Constructor ");
        x.localGet(NAME);
        x.call(kit.deps.concat());
        this.lit(x, " requires 'new'");
        x.call(kit.deps.concat());
      });
      c.refNull(b.dynT());
      kit.mb.setBody(idx, [kit.deps.strRef()], c.bytes());
    });
  }
}

/** Is the IR node `rec` a typed-array constructor read as a value (the
 * `typed.ctor` libCall), of a non-u8 kind when `wide` (whose `new` makes a
 * dynamic typed array, so `$dynTyped` is live)? */
export function isTypedCtorValue(rec: Record<string, unknown>, wide: boolean): boolean {
  if (rec["kind"] !== "libCall" || rec["fn"] !== "typed.ctor") return false;
  if (!wide) return true;
  const name = (rec["args"] as { value?: unknown }[] | undefined)?.[0]?.value;
  return name !== "Uint8Array";
}

/** Is the IR node `rec` a typed array built from a dynamic value (the
 * `typed.newFromDyn` libCall)? */
export function isTypedNewFromDyn(rec: Record<string, unknown>): boolean {
  return rec["kind"] === "libCall" && rec["fn"] === "typed.newFromDyn";
}