/* What a borrowed `join` or `slice` (borrow.ts) asks before it reads or
 * converts a value: would that run code of the program, stop it by name, or
 * answer what Node does not?
 *
 * None of these questions runs code of the program itself: members are
 * looked up as they are stored, a getter as its cell, and a view answers
 * from its names. So a call that gives up on an answer has done nothing a
 * program could see, whichever element it had come to. */
import { A, Fn, I32, type X } from "../asm.js";
import { emitArrGetLive } from "../dyn-array.js";
import { dataViewPayloadT } from "../dyn-typed-ctor.js";
import type { DynBuilder } from "../dyn.js";
import { FN_PROTO_STUB } from "../../../ir/nodes.js";
import { bytesLink, bytesProtoLive } from "./bytes-proto.js";
import { DK, DYN_KIND, DYN_REF, FN_ARITY, FN_CLOS, FN_PROTO, OBJ_LEN } from "./layout.js";

/** Lists nested deeper than this are not converted: the conversion recurs,
 * and the stack's end cannot be caught. */
const MAX_DEPTH = 1000;

/** The kinds that have no `length` and no elements. */
const EMPTY_KINDS = [DK.BIGINT, DK.SYMBOL, DK.NUM, DK.BOOL];

/** readable's answers. */
export const REFUSED = 0;
export const READABLE = 1;
export const EMPTY = 2;

export const kindOf = (b: DynBuilder, a: A, d: number): X => a.get(b.dynT(), DYN_KIND, a.l(d));

export const isKind = (b: DynBuilder, a: A, d: number, kind: number): X => a.eq(kindOf(b, a, d), a.i(kind));

/** A string literal. */
export const text = (b: DynBuilder, a: A, s: string): X => a.raw((c) => b.deps.lit(c, s));

const fnField = (b: DynBuilder, a: A, d: number, field: number): X =>
  a.raw((c) => {
    b.fnPayload(c, a.l(d));
    c.structGet(b.fnT(), field);
  });

/** Is `d`, a function, one whose box was made where nothing said which it is:
 * from a typed list or field, say? Its name is unknown. */
export const unknownFunction = (b: DynBuilder, a: A, d: number): X =>
  a.either(a.not(a.bit(b.fnT(), FN_PROTO, a.raw((c) => b.fnPayload(c, a.l(d))), 3)), a.bit(b.fnT(), FN_PROTO, a.raw((c) => b.fnPayload(c, a.l(d))), FN_PROTO_STUB));

const isDataView = (b: DynBuilder, a: A, d: number): X =>
  a.andThen(isKind(b, a, d, DK.BYTES), a.test(dataViewPayloadT(b), a.get(b.dynT(), DYN_REF, a.l(d))));

const isErrorProto = (b: DynBuilder, a: A, d: number): X =>
  b.errProtoLive ? a.ne(a.call(b.isErrProto(), a.l(d)), a.i(0)) : a.i(0);

const isObjectProto = (b: DynBuilder, a: A, d: number): X =>
  b.objModelLive ? a.refEq(a.get(b.dynT(), DYN_REF, a.l(d)), a.get(b.dynT(), DYN_REF, a.call(b.om.objectProto()))) : a.i(0);

export const isViewOf = (b: DynBuilder, a: A, d: number, kind: number): X =>
  b.viewsLive ? a.andThen(isKind(b, a, d, kind), a.raw((c) => b.isView(c, a.l(d)))) : a.i(0);

/** `%w.dyn.borrowMember(d, key) → dyn`: the member an object that is no
 * view, or a function, has by that name, own or inherited, as it is stored
 * (a getter as its cell); null where there is none. */
function member(b: DynBuilder): number {
  return b.cached("borrowMember", [b.dynRef(), b.deps.strRef()], [b.dynRef()], (idx) => {
    const a = new A(new Fn(2));
    a.if(isKind(b, a, 0, DK.FUNC), () => {
      const props = a.local({ kind: "ref", nullable: true, typeIndex: b.fnPropsT() });
      const m = a.local(b.dynRef());
      a.put(props, a.call(b.fnPropsFind(), fnField(b, a, 0, FN_CLOS)));
      a.if(a.isNull(a.l(props)), () => a.ret(a.nul(b.dynT())));
      for (const table of [1, 2]) {
        a.put(m, a.call(b.objGetRaw(), a.raw((c) => b.objPayload(c, a.get(b.fnPropsT(), table, a.l(props)))), a.l(1)));
        a.if(a.notNull(a.l(m)), () => a.ret(a.l(m)));
      }
      a.ret(a.nul(b.dynT()));
    });
    a.do(a.call(b.memberLookup(), a.raw((c) => b.objPayload(c, a.l(0))), a.l(1)));
    b.mb.setBody(idx, a.f.locals, a.c.bytes());
  });
}

const isCell = (b: DynBuilder, a: A, m: number): X =>
  a.raw((c) => {
    c.localGet(m);
    b.isAccessorCell(c);
  });

/** `%w.dyn.borrowGuarded(d, key) → i32`: does reading `d`'s member run a
 * getter, or answer a method of its class? */
export function guarded(b: DynBuilder): number {
  return b.cached("borrowGuarded", [b.dynRef(), b.deps.strRef()], [I32], (idx) => {
    const a = new A(new Fn(2));
    if (b.viewsLive) {
      // (A class instance's own fields are data; the rest is its class's.)
      a.if(isViewOf(b, a, 0, DK.OBJ), () => {
        a.ret(a.andThen(a.raw((c) => b.viewHasMember(c, 0, 1)), a.not(a.call(b.viewOwnHas(), a.l(0), a.l(1)))));
      });
    }
    if (b.accessorsLive) {
      const from = a.local(b.dynRef());
      const m = a.local(b.dynRef());
      a.put(from, a.l(0));
      if (b.bytesDynLive && bytesProtoLive(b)) {
        // (A byte array whose prototype was replaced inherits from the new one.)
        a.put(m, a.call(bytesLink(b), a.l(0)));
        a.if(a.notNull(a.l(m)), () => {
          a.put(from, a.l(m));
          a.if(isViewOf(b, a, from, DK.OBJ), () => a.ret(a.i(1)));
        });
      }
      a.if(a.either(isKind(b, a, from, DK.OBJ), isKind(b, a, from, DK.FUNC)), () => {
        a.put(m, a.call(member(b), a.l(from), a.l(1)));
        a.if(a.notNull(a.l(m)), () => a.ret(isCell(b, a, m)));
      });
    }
    a.do(a.i(0));
    b.mb.setBody(idx, a.f.locals, a.c.bytes());
  });
}

/** Has the program given Object.prototype members? Then any member may be
 * one of them. */
export const objectProtoWritten = (b: DynBuilder, a: A): X =>
  b.objModelLive ? a.ne(a.get(b.objT(), OBJ_LEN, a.raw((c) => b.objPayload(c, a.call(b.om.objectProto())))), a.i(0)) : a.i(0);

/** `%w.dyn.borrowReadable(d) → i32`: can `length` and the elements of `d`,
 * neither undefined nor null, be read here? */
export function readable(b: DynBuilder): number {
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

/** The kinds whose conversion to a string or a number reads nothing. */
const PRIMITIVE_KINDS = [DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.STR, DK.SYMBOL, DK.BIGINT];

export const isPrimitive = (b: DynBuilder, a: A, d: number): X =>
  PRIMITIVE_KINDS.map((k) => isKind(b, a, d, k)).reduce((x, y) => a.either(x, y));

/** May `d` be what is left of a value that lost something in a typed copy?
 * `loses` is the constant that says the module can make one
 * (assembler/dyn/module-facts.ts). An object or list that is no view was in
 * no typed storage: it holds what was put in it, also where that was read out
 * of such a copy (`{ ...v }`: S015, GH #744). */
export const mayHaveLost = (b: DynBuilder, a: A, d: number, loses: number): X =>
  a.andThen(a.g(loses), a.either(isKind(b, a, d, DK.FUNC), a.either(isViewOf(b, a, d, DK.OBJ), isViewOf(b, a, d, DK.ARR))));

/** `%w.dyn.borrowUnconverted(d, depth) → i32`: is `d`'s conversion to a
 * string or a number out of reach? Only primitive values and lists of them
 * convert. An object's or a function's conversion runs code of the program
 * (a `toString`, a `valueOf`: S015, GH #979), or has to know that there is
 * none, which a value that was in typed storage cannot tell. A list met
 * again inside itself holds nothing new (its conversion renders ""); `depth`
 * is how many lists `d` is in. */
export function unconverted(b: DynBuilder, loses: number): number {
  return b.cached("borrowUnconverted", [b.dynRef(), I32], [I32], (idx) => {
    const a = new A(new Fn(2));
    a.if(isPrimitive(b, a, 0), () => a.ret(a.i(0)));
    a.if(a.not(isKind(b, a, 0, DK.ARR)), () => a.ret(a.i(1)));
    a.if(a.either(mayHaveLost(b, a, 0, loses), a.ge(a.l(1), a.i(MAX_DEPTH))), () => a.ret(a.i(1)));
    a.if(a.not(a.call(b.joinEnter(), a.l(0))), () => a.ret(a.i(0)));
    const vec = a.local(b.arrRef());
    const i = a.local(I32);
    const found = a.local(I32);
    a.put(vec, a.raw((c) => b.arrPayload(c, a.l(0))));
    a.while(a.andThen(a.not(a.l(found)), a.lt(a.l(i), a.raw((c) => b.arrLen(c, a.l(vec))))), () => {
      a.put(found, a.call(idx, a.raw((c) => emitArrGetLive(b, c, a.l(vec), a.l(i))), a.add(a.l(1), a.i(1))));
      a.put(i, a.add(a.l(i), a.i(1)));
    });
    a.run(b.joinLeave());
    a.do(a.l(found));
    b.mb.setBody(idx, a.f.locals, a.c.bytes());
  });
}
