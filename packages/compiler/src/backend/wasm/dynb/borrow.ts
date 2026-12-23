/* `[].slice.call(x, …)` and `[].join.call(x, …)` over any value (GH #961):
 * %w.dyn.borrow:<method>, the helper of the dynInvoke methods `%borrow.*`
 * (frontend calls/borrowed-array-method.ts recognises the spelling).
 *
 * ECMA-262's generic steps: ToObject, `length` once, the arguments'
 * conversions, then each element by HasProperty / Get.
 *
 * Before this existed every such call threw a TypeError a program can
 * catch, and programs do: `try { return slice.call(x) } catch { loop }`.
 * So where an answer is out of reach here, that TypeError is thrown again
 * (`refuse`), never the uncatchable stop of the read or conversion that is
 * missing. `readable` and `textless` ask for those before they are reached. */
import { A, F64, Fn, I32, type X } from "../asm.js";
import type { Code } from "../code.js";
import { emitArrGetLive, emitArrMove } from "../dyn-array.js";
import { dataViewPayloadT } from "../dyn-typed-ctor.js";
import type { DynBuilder } from "../dyn.js";
import { EQ_REF } from "../ropesb/layout.js";
import type { BorrowedMethod } from "../../../ir/borrowed-call.js";
import { FN_PROTO_SRC_TS, FN_PROTO_STUB } from "../../../ir/nodes.js";
import { pushIsByteArray } from "./bytes-has.js";
import { bytesLink, bytesProtoLive } from "./bytes-proto.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, FN_ARITY, FN_CLOS, FN_PROTO, FN_SIG, FN_SRC, VIEW_TOKEN } from "./layout.js";

/** The longest result a call builds (SEMANTICS.md S015): past it, today's
 * TypeError stands. */
const MAX_COUNT = 2 ** 24;
const MAX_SAFE = 2 ** 53 - 1;

/** The kinds that have no `length` and no elements. */
const EMPTY_KINDS = [DK.BIGINT, DK.SYMBOL, DK.NUM, DK.BOOL];

/** readable's answers. */
const REFUSED = 0;
const READABLE = 1;
const EMPTY = 2;

const kindOf = (b: DynBuilder, a: A, d: number): X => a.get(b.dynT(), DYN_KIND, a.l(d));

const isKind = (b: DynBuilder, a: A, d: number, kind: number): X => a.eq(kindOf(b, a, d), a.i(kind));

/** A string literal. */
const text = (b: DynBuilder, a: A, s: string): X => a.raw((c) => b.deps.lit(c, s));

const fnField = (b: DynBuilder, a: A, d: number, field: number): X =>
  a.raw((c) => {
    b.fnPayload(c, a.l(d));
    c.structGet(b.fnT(), field);
  });

const isDataView = (b: DynBuilder, a: A, d: number): X =>
  a.andThen(isKind(b, a, d, DK.BYTES), a.test(dataViewPayloadT(b), a.get(b.dynT(), DYN_REF, a.l(d))));

const isErrorProto = (b: DynBuilder, a: A, d: number): X =>
  b.errProtoLive ? a.ne(a.call(b.isErrProto(), a.l(d)), a.i(0)) : a.i(0);

const isObjectProto = (b: DynBuilder, a: A, d: number): X =>
  b.objModelLive ? a.refEq(a.get(b.dynT(), DYN_REF, a.l(d)), a.get(b.dynT(), DYN_REF, a.call(b.om.objectProto()))) : a.i(0);

const isViewOf = (b: DynBuilder, a: A, d: number, kind: number): X =>
  b.viewsLive ? a.andThen(isKind(b, a, d, kind), a.raw((c) => b.isView(c, a.l(d)))) : a.i(0);

/** `%w.dyn.borrowReadable(d) → i32`: can `length` and the elements of `d`,
 * neither undefined nor null, be read here? */
function readable(b: DynBuilder): number {
  return b.cached("borrowReadable", [b.dynRef()], [I32], (idx) => {
    const a = new A(new Fn(1));
    const answer = (when: X, value: number): void => a.if(when, () => a.ret(a.i(value)));
    for (const kind of EMPTY_KINDS) answer(isKind(b, a, 0, kind), EMPTY);
    answer(isDataView(b, a, 0), EMPTY);
    answer(isErrorProto(b, a, 0), EMPTY);
    answer(isObjectProto(b, a, 0), EMPTY);
    answer(isKind(b, a, 0, DK.HANDLE), REFUSED);
    a.if(isKind(b, a, 0, DK.JSVAL), () => {
      if (b.typedLive) a.ret(a.test(b.typedT(), a.get(b.dynT(), DYN_REF, a.l(0))));
      else a.ret(a.i(REFUSED));
    });
    a.if(isKind(b, a, 0, DK.FUNC), () => {
      // A `length` keyGet stops on (key-getb/func-arm.ts), unless the program set one.
      const unknown = a.either(
        a.bit(b.fnT(), FN_PROTO, a.raw((c) => b.fnPayload(c, a.l(0))), FN_PROTO_STUB),
        a.eq(fnField(b, a, 0, FN_ARITY), a.i(-1)),
      );
      a.ret(a.orElse(a.not(unknown), a.notNull(a.call(b.fnOwnGet(), a.l(0), text(b, a, "length")))));
    });
    a.do(a.not(a.call(b.isError(), a.l(0))));
    b.mb.setBody(idx, a.f.locals, a.c.bytes());
  });
}

/** `%w.dyn.borrowTextless(d) → i32`: would converting `d` stop the program
 * by name (to-string.ts), or print what Node does not? A list is asked
 * through its elements, a list met again inside itself holding nothing new
 * (its conversion renders ""). What a user's own `toString` does is not
 * asked. */
function textless(b: DynBuilder): number {
  return b.cached("borrowTextless", [b.dynRef()], [I32], (idx) => {
    const a = new A(new Fn(1));
    a.if(isKind(b, a, 0, DK.ARR), () => {
      a.if(a.not(a.call(b.joinEnter(), a.l(0))), () => a.ret(a.i(0)));
      const vec = a.local(b.arrRef());
      const i = a.local(I32);
      const found = a.local(I32);
      a.put(vec, a.raw((c) => b.arrPayload(c, a.l(0))));
      a.while(a.andThen(a.not(a.l(found)), a.lt(a.l(i), a.raw((c) => b.arrLen(c, a.l(vec))))), () => {
        a.put(found, a.call(idx, a.raw((c) => emitArrGetLive(b, c, a.l(vec), a.l(i)))));
        a.put(i, a.add(a.l(i), a.i(1)));
      });
      a.run(b.joinLeave());
      a.ret(a.l(found));
    });
    a.if(a.orElse(isErrorProto(b, a, 0), a.orElse(isDataView(b, a, 0), isKind(b, a, 0, DK.JSVAL))), () => a.ret(a.i(1)));
    if (b.bytesDynLive && bytesProtoLive(b)) {
      a.if(a.raw((c) => pushIsByteArray(b, c, 0)), () => a.ret(a.notNull(a.call(bytesLink(b), a.l(0)))));
    }
    // (Its conversion finds no toString here, and throws where Node answers.)
    a.if(isObjectProto(b, a, 0), () => a.ret(a.i(1)));
    a.if(isKind(b, a, 0, DK.FUNC), () => {
      a.if(a.notNull(a.call(b.fnOwnGet(), a.l(0), text(b, a, "toString"))), () => a.ret(a.i(0)));
      const sig = fnField(b, a, 0, FN_SIG);
      a.if(a.lt(sig, a.i(0)), () => a.ret(a.either(a.eq(sig, a.i(-3)), a.eq(sig, a.i(-8)))));
      a.ret(a.orElse(
        a.isNull(fnField(b, a, 0, FN_SRC)),
        a.bit(b.fnT(), FN_PROTO, a.raw((c) => b.fnPayload(c, a.l(0))), FN_PROTO_SRC_TS),
      ));
    });
    a.do(a.i(0));
    b.mb.setBody(idx, a.f.locals, a.c.bytes());
  });
}

/** `%w.dyn.borrowGet:<method>(d, i) → dyn`: element `i` of `d`; for slice
 * null where `d` has no such property, for join undefined there. Null with
 * the exception pending when a getter threw. */
function element(b: DynBuilder, method: BorrowedMethod): number {
  const holes = method === "slice";
  return b.cached(`borrowGet:${method}`, [b.dynRef(), F64], [b.dynRef()], (idx) => {
    const a = new A(new Fn(2));
    const absent: X = holes ? a.nul(b.dynT()) : a.g(b.undefinedGlobal());
    const at: X = a.d2i(a.l(1));
    if (b.viewsLive) {
      a.if(isViewOf(b, a, 0, DK.ARR), () => {
        a.ret(a.sel(b.dynRef(), a.dlt(a.l(1), a.i2d(a.call(b.viewLen(), a.l(0)))), a.call(b.viewGetI(), a.l(0), at), absent));
      });
    }
    a.if(isKind(b, a, 0, DK.ARR), () => {
      const vec = a.local(b.arrRef());
      a.put(vec, a.raw((c) => b.arrPayload(c, a.l(0))));
      a.if(a.dge(a.l(1), a.i2d(a.raw((c) => b.arrLen(c, a.l(vec))))), () => a.ret(absent));
      a.ret(a.raw((c) => (holes ? emitArrMove : emitArrGetLive)(b, c, a.l(vec), at)));
    });
    const key = a.local(b.deps.strRef());
    a.put(key, a.call(b.deps.f64ToStr(), a.l(1)));
    const ask = (when: X, has: X): void =>
      a.if(when, () => {
        a.if(a.not(has), () => a.ret(absent));
      });
    if (holes) {
      // A record view answers from its names: hasKey reads every field.
      const byName = isViewOf(b, a, 0, DK.OBJ);
      const asks = a.not(a.orElse(byName, isKind(b, a, 0, DK.STR)));
      if (b.viewsLive) ask(byName, a.raw((c) => b.viewHasMember(c, 0, key)));
      ask(asks, a.call(b.hasKey(), a.l(0), a.l(key)));
    } else {
      // A built-in constructor stops on a name it does not have.
      ask(isKind(b, a, 0, DK.FUNC), a.call(b.hasKey(), a.l(0), a.l(key)));
    }
    a.do(a.call(b.keyGet(), a.l(0), a.l(key), a.i(0)));
    b.mb.setBody(idx, a.f.locals, a.c.bytes());
  });
}

/** The frame both methods share: parameters (self, args, via), where `via`
 * is the word the call was made through. */
class Frame {
  readonly a = new A(new Fn(3));
  /** f64 local: LengthOfArrayLike(self). */
  readonly len = this.a.local(F64);
  /** dyn local: the value being converted to a number. */
  private readonly value: number;

  constructor(readonly b: DynBuilder, private readonly toNumber: number) {
    this.value = this.a.local(b.dynRef());
  }

  /** Leave with the exception already pending. */
  bail(): void {
    this.a.ret(this.a.nul(this.b.dynT()));
  }

  bailIfPending(): void {
    this.a.if(this.a.g(this.b.deps.excKind()), () => this.bail());
  }

  /** The TypeError this call threw before it was built (the header). */
  refuse(): void {
    const { a, b } = this;
    b.deps.throwTypeError(a.c, (c) => {
      b.deps.lit(c, "Cannot read properties of undefined (reading '");
      c.localGet(2);
      c.call(b.deps.concat());
      b.deps.lit(c, "')");
      c.call(b.deps.concat());
    });
    this.bail();
  }

  /** `out` := ToIntegerOrInfinity(`v`), NaN as 0. */
  private integer(v: number, out: number): void {
    const { a, b } = this;
    a.if(isKind(b, a, v, DK.NUM), () => a.put(out, a.get(b.dynT(), DYN_NUM, a.l(v))), () => {
      a.if(a.call(textless(b), a.l(v)), () => this.refuse());
      a.put(out, a.call(this.toNumber, a.l(v)));
      this.bailIfPending();
    });
    a.if(a.dne(a.l(out), a.l(out)), () => a.put(out, a.d(0)));
    a.put(out, a.raw((c) => {
      c.localGet(out);
      c.f64Trunc();
    }));
  }

  /** ToObject and LengthOfArrayLike. */
  open(): void {
    const { a, b } = this;
    a.if(a.either(isKind(b, a, 0, DK.UNDEF), isKind(b, a, 0, DK.NULL)), () => {
      b.pushToObjectFail(a.c);
      this.bail();
    });
    const state = a.local(I32);
    a.put(state, a.call(readable(b), a.l(0)));
    a.if(a.eq(a.l(state), a.i(REFUSED)), () => this.refuse());
    a.if(a.eq(a.l(state), a.i(READABLE)), () => {
      a.put(this.value, a.call(b.keyGet(), a.l(0), text(b, a, "length"), a.i(0)));
      this.bailIfPending();
      this.integer(this.value, this.len);
      a.put(this.len, a.raw((c) => {
        c.localGet(this.len);
        c.f64Const(0);
        c.f64Max();
        c.f64Const(MAX_SAFE);
        c.f64Min();
      }));
    });
  }

  /** `out` := argument `i`; runs `body` when it is there and not undefined. */
  arg(i: number, out: number, body: () => void): void {
    const { a, b } = this;
    a.if(a.gtU(a.raw((c) => b.arrLen(c, a.l(1))), a.i(i)), () => {
      a.put(out, a.raw((c) => b.arrOwn(c, a.l(1), a.i(i), "arg")));
      a.if(a.not(isKind(b, a, out, DK.UNDEF)), body);
    });
  }

  /** A local holding slice's argument `i` as a position, `absent` without one. */
  position(i: number, absent: X): number {
    const { a } = this;
    const at = a.local(F64);
    a.put(at, absent);
    this.arg(i, this.value, () => {
      this.integer(this.value, at);
      a.put(at, a.sel(
        F64,
        a.dlt(a.l(at), a.d(0)),
        a.raw((c) => {
          a.dadd(a.l(this.len), a.l(at))();
          c.f64Const(0);
          c.f64Max();
        }),
        a.raw((c) => {
          c.localGet(at);
          c.localGet(this.len);
          c.f64Min();
        }),
      ));
    });
    return at;
  }

  /** Runs `body` for each index from the one in `i` up to `to`. */
  each(i: number, to: X, body: () => void): void {
    const { a } = this;
    a.while(a.dlt(a.l(i), to), () => {
      body();
      a.put(i, a.dadd(a.l(i), a.d(1)));
    });
  }

  finish(idx: number): void {
    this.b.mb.setBody(idx, this.a.f.locals, this.a.c.bytes());
  }
}

function emitBorrowedSlice(f: Frame): void {
  const { a, b, len } = f;
  const from = f.position(0, a.d(0));
  const to = f.position(1, a.l(len));
  a.if(a.dgt(a.dsub(a.l(to), a.l(from)), a.d(MAX_COUNT)), () => f.refuse());
  const out = a.local(b.arrRef());
  const slot = a.local(b.dynRef());
  const { holesMade } = b.arrKit().deps;
  a.put(out, a.raw((c) => b.pushNewArr(c)));
  f.each(from, a.l(to), () => {
    a.put(slot, a.call(element(b, "slice"), a.l(0), a.l(from)));
    f.bailIfPending();
    if (holesMade !== undefined) {
      // Perhaps a hole of a typed array, which reads as undefined: the list
      // would stop at its first print or forEach (dyn-array.ts, "the typed
      // gap"), where the TypeError can be caught.
      const unsure = a.andThen(a.g(holesMade()), a.andThen(a.notNull(a.l(slot)), isKind(b, a, slot, DK.UNDEF)));
      a.if(unsure, () => f.refuse());
    }
    a.run(b.arrPush(), a.l(out), a.l(slot));
  });
  a.do(a.raw((c) => b.boxArr(c, a.l(out))));
}

/** Pushes the value V8's join stack knows `this` by: a function's and a
 * record view's box is made anew each time the value is boxed, so what
 * stays the same inside stands for it. */
function joinKey(f: Frame): X {
  const { a, b } = f;
  const boxOf = (ref: X): X => a.new_(b.dynT(), kindOf(b, a, 0), a.d(0), ref);
  const plain = a.sel(b.dynRef(), isKind(b, a, 0, DK.FUNC), boxOf(fnField(b, a, 0, FN_CLOS)), a.l(0));
  if (!b.viewsLive) return plain;
  const token = boxOf(a.raw((c: Code) => b.viewField(c, a.l(0), VIEW_TOKEN)));
  return a.sel(b.dynRef(), isViewOf(b, a, 0, DK.OBJ), token, plain);
}

function emitBorrowedJoin(f: Frame): void {
  const { a, b, len } = f;
  const str = b.deps.strRef();
  const item = a.local(b.dynRef());
  const sep = a.local(str);
  const out = a.local(EQ_REF);
  const part = a.local(str);
  const i = a.local(F64);
  // Whether `this` is on the join stack.
  const entered = a.local(I32);
  const leave = (): void => a.if(a.l(entered), () => a.run(b.joinLeave()));
  const answer: X = a.raw((c) => b.boxStr(c, a.call(b.deps.flat(), a.l(out))));
  a.put(sep, text(b, a, ","));
  a.put(out, text(b, a, ""));
  f.arg(0, item, () => {
    a.if(a.call(textless(b), a.l(item)), () => f.refuse());
    a.put(sep, a.call(b.toStrUser(), a.l(item)));
    f.bailIfPending();
  });
  a.if(a.deq(a.l(len), a.d(0)), () => a.ret(answer));
  a.if(a.dgt(a.l(len), a.d(MAX_COUNT)), () => f.refuse());
  // (Node wraps a string in a new object each time, so it never meets one again.)
  a.if(a.not(isKind(b, a, 0, DK.STR)), () => {
    a.put(entered, a.call(b.joinEnter(), joinKey(f)));
    a.if(a.not(a.l(entered)), () => a.ret(answer));
  });
  const leaveIfPending = (): void =>
    a.if(a.g(b.deps.excKind()), () => {
      leave();
      f.bail();
    });
  const append = (s: number): void => {
    a.put(out, a.call(b.deps.cat(), a.l(out), a.l(s)));
    leaveIfPending();
  };
  f.each(i, a.l(len), () => {
    a.if(a.dgt(a.l(i), a.d(0)), () => append(sep));
    a.put(item, a.call(element(b, "join"), a.l(0), a.l(i)));
    leaveIfPending();
    a.if(a.not(a.either(isKind(b, a, item, DK.UNDEF), isKind(b, a, item, DK.NULL))), () => {
      a.if(a.call(textless(b), a.l(item)), () => {
        leave();
        f.refuse();
      });
      a.put(part, a.call(b.toStrUser(), a.l(item)));
      leaveIfPending();
      append(part);
    });
  });
  leave();
  a.do(answer);
}

/** `%w.dyn.borrow:<method>(self, args, via) → dyn`: Array.prototype's
 * `method` called on `self`; null with the exception pending. `toNumber` is
 * the emitter's ToNumber (`dyn → f64`, pending on a throw). */
export function borrowedArrayCall(b: DynBuilder, method: BorrowedMethod, toNumber: number): number {
  return b.cached(`borrow:${method}`, [b.dynRef(), b.arrRef(), b.deps.strRef()], [b.dynRef()], (idx) => {
    const f = new Frame(b, toNumber);
    f.open();
    if (method === "slice") emitBorrowedSlice(f);
    else emitBorrowedJoin(f);
    f.finish(idx);
  });
}
