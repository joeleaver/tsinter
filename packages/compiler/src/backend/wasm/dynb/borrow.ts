/* `[].slice.call(x, …)` and `[].join.call(x, …)` over any value (GH #961):
 * %w.dyn.borrow:<method>, the helper of the dynInvoke methods `%borrow.*`
 * (frontend calls/borrowed-array-method.ts recognises the spelling).
 *
 * ECMA-262's generic steps: ToObject, `length` once, the arguments'
 * conversions, then each element by HasProperty / Get.
 *
 * Before this existed every such call failed: one on `[]` threw a TypeError
 * a program can catch, and programs do (`try { return slice.call(x) } catch
 * { loop }`); one on `Array.prototype` stopped the program by name. So
 * where an answer is out of reach here, the call fails in that same way
 * (`refuse`), and never by the stop of the read or conversion that is
 * missing. Out of reach is every answer that would run code of the program:
 * a getter, a `toString`, a `valueOf` (SEMANTICS.md S015, GH #979). Nothing
 * the program can see has happened when a call fails, as borrow-asks.ts
 * asks before each read and conversion. */
import { A, F64, Fn, I32, type X } from "../asm.js";
import { emitArrGetLive, emitArrMove } from "../dyn-array.js";
import type { DynBuilder } from "../dyn.js";
import { EQ_REF } from "../ropesb/layout.js";
import type { BorrowedMethod } from "../../../ir/borrowed-call.js";
import { guarded, isKind, isViewOf, mayHaveLost, objectProtoWritten, READABLE, readable, REFUSED, text, unconverted, unknownFunction } from "./borrow-asks.js";
import { DK, DYN_NUM } from "./layout.js";
import { trustKnownUndefined } from "./typed-gap.js";

/** The longest result a call builds (SEMANTICS.md S015): past it, today's
 * TypeError stands. */
const MAX_COUNT = 2 ** 24;
const MAX_SAFE = 2 ** 53 - 1;

/** `%w.dyn.borrowRefuse:<method>(via)`: leaves pending the TypeError the call
 * threw before it was built, `via` the word it was made through; where
 * `via` is null, a call of `Array.prototype`'s, stops the program by name
 * (the header). */
function refusal(b: DynBuilder, method: BorrowedMethod): number {
  return b.cached(`borrowRefuse:${method}`, [b.deps.strRef()], [], (idx) => {
    const a = new A(new Fn(1));
    a.if(a.isNull(a.l(0)), () => {
      b.deps.fence(a.c, (c) => b.deps.lit(c, `calling Array.prototype.${method} on a value it cannot read or convert here (one with a getter, a toString or a valueOf of its own, an error, ...) is not supported yet (SEMANTICS.md S015)`));
      a.ret();
    });
    b.deps.throwTypeError(a.c, (c) => {
      b.deps.lit(c, "Cannot read properties of undefined (reading '");
      c.localGet(0);
      c.call(b.deps.concat());
      b.deps.lit(c, "')");
      c.call(b.deps.concat());
    });
    b.mb.setBody(idx, a.f.locals, a.c.bytes());
  });
}

/** `%w.dyn.borrowGet:<method>(d, i, via) → dyn`: element `i` of `d`; for
 * slice null where `d` has no such property, for join undefined there. Null
 * with the call's failure pending where a getter answers it. */
function element(b: DynBuilder, method: BorrowedMethod): number {
  const holes = method === "slice";
  return b.cached(`borrowGet:${method}`, [b.dynRef(), F64, b.deps.strRef()], [b.dynRef()], (idx) => {
    const a = new A(new Fn(3));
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
    a.if(a.call(guarded(b), a.l(0), a.l(key)), () => {
      a.run(refusal(b, method), a.l(2));
      a.ret(a.nul(b.dynT()));
    });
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
 * is the word the call was made through, null for `Array.prototype`'s. */
class Frame {
  readonly a = new A(new Fn(3));
  /** f64 local: LengthOfArrayLike(self). */
  readonly len = this.a.local(F64);
  /** dyn local: the value being converted to a number. */
  private readonly value: number;

  constructor(
    readonly b: DynBuilder,
    private readonly method: BorrowedMethod,
    private readonly toNumber: number,
    /** The global of assembler/dyn/copy-loss.ts. */
    private readonly lost: number,
    private readonly copies: number,
  ) {
    this.value = this.a.local(b.dynRef());
  }

  /** Leave with the exception already pending. */
  bail(): void {
    this.a.ret(this.a.nul(this.b.dynT()));
  }

  bailIfPending(): void {
    this.a.if(this.a.g(this.b.deps.excKind()), () => this.bail());
  }

  /** Fail as the call did before it was built (the header). */
  refuse(): void {
    this.a.run(refusal(this.b, this.method), this.a.l(2));
    this.bail();
  }

  /** Fail unless `v` converts here. */
  convertible(v: number, otherwise = (): void => this.refuse()): void {
    const { a, b } = this;
    a.if(a.call(unconverted(b, this.lost), a.l(v), a.i(0)), otherwise);
  }

  /** Fail where `v` may miss something a typed copy dropped. */
  intact(v: number): void {
    this.a.if(mayHaveLost(this.b, this.a, v, this.lost), () => this.refuse());
  }

  /** Fail where `v`, an element handed out, may ever show less than Node's. */
  handedOut(v: number): void {
    const { a, b } = this;
    a.if(isKind(b, a, v, DK.FUNC), () => a.if(unknownFunction(b, a, v), () => this.refuse()));
    a.if(mayHaveLost(b, a, v, this.copies), () => this.refuse());
  }

  element(i: number): X {
    const { a, b } = this;
    return a.call(element(b, this.method), a.l(0), a.l(i), a.l(2));
  }

  /** `out` := ToIntegerOrInfinity(`v`), NaN as 0. */
  private integer(v: number, out: number): void {
    const { a, b } = this;
    a.if(isKind(b, a, v, DK.NUM), () => a.put(out, a.get(b.dynT(), DYN_NUM, a.l(v))), () => {
      this.convertible(v);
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
    a.if(objectProtoWritten(b, a), () => this.refuse());
    // (A list that is no view holds what was put in it.)
    a.if(a.orElse(a.not(isKind(b, a, 0, DK.ARR)), isViewOf(b, a, 0, DK.ARR)), () => this.intact(0));
    const state = a.local(I32);
    a.put(state, a.call(readable(b), a.l(0)));
    a.if(a.eq(a.l(state), a.i(REFUSED)), () => this.refuse());
    a.if(a.eq(a.l(state), a.i(READABLE)), () => {
      a.if(a.call(guarded(b), a.l(0), text(b, a, "length")), () => this.refuse());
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

function emitBorrowedSlice(f: Frame, whole: boolean): void {
  const { a, b, len } = f;
  const from = f.position(0, a.d(0));
  const to = f.position(1, a.l(len));
  a.if(a.dgt(a.dsub(a.l(to), a.l(from)), a.d(MAX_COUNT)), () => f.refuse());
  const out = a.local(b.arrRef());
  const slot = a.local(b.dynRef());
  const { holesMade } = b.arrKit().deps;
  a.put(out, a.raw((c) => b.pushNewArr(c)));
  f.each(from, a.l(to), () => {
    a.put(slot, f.element(from));
    f.bailIfPending();
    if (whole) a.if(a.not(a.notNull(a.l(slot))), () => f.refuse());
    a.if(a.notNull(a.l(slot)), () => f.handedOut(slot));
    if (holesMade !== undefined) {
      a.if(a.andThen(a.notNull(a.l(slot)), isKind(b, a, slot, DK.UNDEF)), () => {
        // Perhaps a hole of a typed array, which reads as undefined: the
        // list would stop at its first print or forEach (typed-gap.ts, "the
        // typed gap"), where the TypeError can be caught. Before the
        // program has made such a hole it is none, and says so.
        a.if(a.g(holesMade()), () => a.if(a.deq(a.get(b.dynT(), DYN_NUM, a.l(slot)), a.d(0)), () => f.refuse()));
        a.put(slot, trustKnownUndefined(b, a));
      });
    }
    a.run(b.arrPush(), a.l(out), a.l(slot));
  });
  a.do(a.raw((c) => b.boxArr(c, a.l(out))));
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
    f.convertible(item);
    a.put(sep, a.call(b.toStrUser(), a.l(item)));
    f.bailIfPending();
  });
  a.if(a.deq(a.l(len), a.d(0)), () => a.ret(answer));
  a.if(a.dgt(a.l(len), a.d(MAX_COUNT)), () => f.refuse());
  // V8's join stack: a list met again while its own join runs renders "".
  // (Any other `this` is met again only in the user's own toString.)
  a.if(isKind(b, a, 0, DK.ARR), () => {
    a.put(entered, a.call(b.joinEnter(), a.l(0)));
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
    a.put(item, f.element(i));
    leaveIfPending();
    a.if(a.not(a.either(isKind(b, a, item, DK.UNDEF), isKind(b, a, item, DK.NULL))), () => {
      f.convertible(item, () => {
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
 * `method` called on `self`; null with the exception pending. A `whole` slice
 * refuses a list with a hole. `toNumber` is
 * the emitter's ToNumber (`dyn → f64`, pending on a throw), `lost` the
 * global that says a typed copy dropped something (copy-loss.ts). */
export function borrowedArrayCall(b: DynBuilder, method: BorrowedMethod, whole: boolean, toNumber: number, lost: number, copies: number): number {
  return b.cached(`borrow:${method}${whole ? ":whole" : ""}`, [b.dynRef(), b.arrRef(), b.deps.strRef()], [b.dynRef()], (idx) => {
    const f = new Frame(b, method, toNumber, lost, copies);
    f.open();
    if (method === "slice") emitBorrowedSlice(f, whole);
    else emitBorrowedJoin(f);
    f.finish(idx);
  });
}
