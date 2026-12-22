/* U8e: method calls on dynamic objects (docs/design/u8-dynamic-speed.md §4,
 * "Method calls (sub-unit e)").
 *
 * A method call arrives in one of three forms, and each gets the direct call:
 * - `jsOp callMethod` and `dynInvoke` whose name is a literal,
 *   `recv.m(a0, .., aN-1)` with N <= DIRECT_MAX (emitCall): the site finds
 *   the member through the read cache's ways (ic-read.ts emitProbe: own,
 *   polymorphic and prototype ways, U8b-U8d) and, when the member is a
 *   function box built with a **direct entry** for exactly N arguments,
 *   calls that entry with the boxed arguments and the receiver bound as
 *   `this`. Everything else is today's call, `dyn.invoke(name)` over an
 *   argument vector, unchanged.
 * - `dynCall` (a dynamic callee: the member read `recv.m` or `recv[k]`
 *   with its receiver as `this`, or any dynamic function value) with no
 *   spread and N <= DIRECT_MAX (emitDirect): the member read is already a
 *   read site (with U8b-U8d's cache for a literal key), so the call only
 *   tests the callee it answered for a direct entry, and otherwise takes
 *   today's vector and callFn.
 * A direct call builds no argument vector and runs no vector-walking
 * validation.
 *
 * Direct entries. A function box is a `$dynFn` payload (dyn.ts fnT). A box
 * the emitter builds per signature (assembler/dyn/fn-boundary.ts dynFnBox) whose function
 * takes no rest list and no `arguments` (the front end gives those a rest
 * list), with at most DIRECT_MAX declared parameters, is instead a
 * `$dynFnDirect<N>`: the same fields, then its signature's direct thunk,
 * typed `(clos: eq, a0..aN-1: dyn) -> dyn` (directSig). The direct thunk
 * is the per-signature thunk (dynFnThunk) with its arguments in locals
 * instead of a vector: the same per-parameter checks in the same order,
 * the same path-annotated errors, the same call and return conversion. So
 * a direct call answers what `callFn` over a vector of exactly those N
 * arguments answers. The arity match is the type test itself: a site of N
 * arguments tests for `$dynFnDirect<N>`, and a box of another arity, a box
 * with no direct entry (a builtin, a bound function, a placeholder, a
 * constructor stand-in, a class view's member), or a non-function fails
 * the test and takes the uncached call.
 *
 * Why a hit is today's call. A hit names the member a shaped receiver's
 * own entry or a proved prototype entry holds (ic-read.ts), a plain data
 * value. For a shaped receiver (a plain `$dynObj`: never a view, URL,
 * RegExp, container stand-in or error encoding) every arm of invoke before
 * its OBJ arm passes it by, and the OBJ arm finds that very member
 * (memberLookup), and, the member being a function, pushes the receiver as
 * `this`, calls it through callFn, and pops. The site does the same, with
 * the direct thunk in place of callFn's vector thunk. Excluded by name, so
 * invoke keeps them: `constructor` (its own fence), canonical index names
 * (invoke's keyed form), `__proto__`, and reserved names (`%`, U+D800).
 *
 * Order. JS reads the member before it evaluates any argument, so the
 * site does too: the lookup (emitLookup: the cache, else calleeFn) comes
 * first and its answer is held in a local; then the arguments; then the
 * call of exactly what was found. An argument that replaces, deletes or
 * adds the method is too late. (An argument that suspends parts the two:
 * the lookup is then `%dyn.method`, ahead of it; smb/hoist.ts.) `invoke` (which looks up after the
 * arguments) answers only where the lookup left it the call: a receiver
 * that is not a plain object or a function, or a member only invoke knows
 * (calleeFn). `dynCall` reads its callee before the arguments already.
 *
 * A probe runs no code of the program: probeFn is a pure scan of the
 * receiver's own entries and, where links exist, the chain walk
 * (proto-ic.ts protoWalk). The cache never calls a getter; calleeFn does,
 * once, before the arguments.
 *
 * SCRIPTC_WASM_SHAPE_CHECK=1: every hit re-proves its member against
 * keyGet (ic-check.ts answer, as a read hit does). SCRIPTC_WASM_IC_STATS=1:
 * hits and misses count as ic-hits / ic-misses; the uncached call's vector
 * counts as arg-vecs (ic-stats.ts). */
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_REF, ENTRY_KEY, FN_CLOS, OBJ_ENTRIES, OBJ_LEN } from "./dynb/layout.js";
import { Code } from "./code.js";
import { emitBytesCallee } from "./dynb/bytes-proto.js";
import type { IcLocals, ReadIc } from "./ic-read.js";
import { I32, type FieldType, type ValType } from "./module.js";
import { WALK_FOUND } from "./proto-ic.js";

/** `eq`, the abstract heap type a closure travels as. */
const EQ_HEAP = -0x13;

/** The most arguments a direct entry takes. */
export const DIRECT_MAX = 4;

/** Does a method call by this literal name take the call cache? */
export function callCacheableName(name: string): boolean {
  return (
    name !== "constructor" &&
    name !== "__proto__" &&
    !name.startsWith("%") &&
    !name.startsWith("\uD800") &&
    !/^(0|[1-9][0-9]*)$/.test(name)
  );
}

export interface CallSite {
  /** The local holding the receiver box. */
  recv: number;
  /** The local holding what emitLookup answered. */
  member: number;
  /** The locals holding the argument boxes, in order. */
  args: number[];
  /** Scratch locals for the lookup and the call. */
  ls: IcLocals;
  /** Emits the uncached call (an argument vector over `args`, then
   * invokeFound), leaving its answer: null with an error pending. */
  slow: (c: Code) => void;
}

export class CallIc {
  private readonly directSigs = new Map<number, number>();
  private readonly directTypes = new Map<number, number>();

  constructor(
    private readonly d: DynBuilder,
    private readonly read: ReadIc,
  ) {}

  private get k() {
    return this.d.shapesKit();
  }

  /** The direct thunk type for `n` arguments:
   * `(clos: ref null eq, a0..an-1: dyn) -> dyn`. */
  directSig(n: number): number {
    let t = this.directSigs.get(n);
    if (t === undefined) {
      const params: ValType[] = [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }];
      for (let i = 0; i < n; i++) params.push(this.d.dynRef());
      t = this.k.mb.funcType(params, [this.d.dynRef()]);
      this.directSigs.set(n, t);
    }
    return t;
  }

  /** `$dynFnDirect<n>`: a `$dynFn` payload (its fields, in order) with
   * one more, the direct thunk for exactly `n` arguments. */
  directT(n: number): number {
    let t = this.directTypes.get(n);
    if (t === undefined) {
      const base = this.d.fnT();
      const fields: FieldType[] = [
        ...this.d.fnFields(),
        { storage: { kind: "ref", nullable: false, typeIndex: this.directSig(n) }, mutable: false },
      ];
      t = this.k.mb.subStructType(`dyn:fnDirect:${n}`, fields, base);
      this.directTypes.set(n, t);
    }
    return t;
  }

  /** The field index of a `$dynFnDirect<n>`'s direct thunk: after the
   * `$dynFn` fields. */
  private directField(): number {
    return this.d.fnFields().length;
  }

  /** The member lookup of `recv.name(..)`, before any argument is
   * evaluated, as JS orders them: leaves the member a call is to use, or
   * null when the call is invoke's to answer (calleeFn); null with an error
   * pending when the receiver is nullish or a getter threw (the caller owns
   * the pending check). `cached` sites read their ways first. */
  emitLookup(c: Code, name: string, recv: number, ls: IcLocals | null): void {
    if (ls !== null) {
      c.blockResult(this.d.dynRef()); // $found
      c.block(); // $uncached
      c.localGet(recv);
      // the member, or a branch to $uncached (one label out of the lookup's block)
      this.read.emitProbe(c, name, ls, this.probeFn(this.read.chainKey(name)), 1);
      c.br(1);
      c.end();
    }
    c.localGet(recv);
    this.k.deps.lit(c, name);
    c.i32Const(this.d.inheritsFromObjectProto(name) ? 0 : 1);
    c.call(this.calleeFn());
    if (ls !== null) c.end();
  }

  /** The call itself, the member (or null) in `site.member` and the
   * arguments in locals: leaves its answer, null with an error pending. A
   * count past DIRECT_MAX is always the uncached call. */
  emitCall(c: Code, site: CallSite): void {
    if (site.args.length > DIRECT_MAX) {
      site.slow(c);
      return;
    }
    c.blockResult(this.d.dynRef()); // $done
    c.block(); // $slow
    c.localGet(site.member);
    c.refIsNull();
    c.brIf(0);
    // invoke's OBJ arm: the receiver is `this` for the call
    this.emitDirect(c, site.member, site.args, (x) => x.localGet(site.recv), site.ls, 0);
    c.br(1);
    c.end(); // $slow
    site.slow(c);
    c.end(); // $done
  }

  /** %w.dyn.callee(recv, key, absent): the member invoke's OBJ arm (or a
   * function's own-member arm) finds, read before the call's arguments
   * run; a getter runs here, once. Null where invoke has more to say than
   * "the member": another kind of receiver, a view, and an absent member
   * (the builtin methods of a Map, a URL or a RegExp are absent: no entry
   * of theirs holds them), except that for a shaped
   * receiver (no error encoding, no exotic) and a name
   * Object.prototype does not answer (`absent`), absent is undefined: an
   * argument that adds the member comes too late, as in Node. */
  private calleeFn(): number {
    const d = this.d;
    const dynT = d.dynT();
    const objT = d.objT();
    return this.k.cached("callee", [d.dynRef(), this.k.deps.strRef(), I32], [d.dynRef()], (idx) => {
      const c = new Code();
      const P = 3;
      const M = 4;
      const K = 5;
      const toInvoke = (): void => {
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
      };
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.call(d.fnOwnGet());
      c.return_();
      c.end();
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      // the member get throws, before any argument is evaluated
      c.localGet(0);
      c.localGet(1);
      c.i32Const(0);
      c.call(d.keyGet());
      c.drop();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      emitBytesCallee(d, c, M);
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refTest(objT);
      c.i32Eqz();
      toInvoke();
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refCast(objT);
      c.localSet(P);
      c.localGet(P);
      c.localGet(1);
      c.call(d.memberLookup());
      c.localTee(M);
      c.refIsNull();
      c.ifVoid();
      c.localGet(2);
      c.localGet(P);
      c.structGet(objT, d.objShapeField());
      c.refIsNull();
      c.i32Eqz();
      c.i32And();
      c.ifResult(d.dynRef());
      c.globalGet(d.undefinedGlobal());
      c.else_();
      c.refNull(dynT);
      c.end();
      c.return_();
      c.end();
      d.resolveCellInto(c, 0, M, (x) => x.refNull(dynT));
      c.localGet(M);
      this.k.mb.setBody(idx, [d.objRef(), d.dynRef(), I32], c.bytes());
    });
  }

  /** %w.dyn.invokeFound:<name>(recv, args, what, member): the uncached
   * call after its lookup: the member called with `recv` as `this` (callFn
   * throws for a member that is no function), or invoke when the lookup
   * left the call to it (null). */
  invokeFound(name: string): number {
    const d = this.d;
    return this.k.cached(`invokeFound:${name}`, [d.dynRef(), d.arrRef(), this.k.deps.strRef(), d.dynRef()], [d.dynRef()], (idx) => {
      const c = new Code();
      const R = 4;
      c.localGet(3);
      c.refIsNull();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(d.invoke(name));
      c.return_();
      c.end();
      c.localGet(0);
      c.call(d.thisPush());
      c.localGet(3);
      c.localGet(1);
      c.localGet(2);
      c.call(d.callFn());
      c.localSet(R);
      c.call(d.thisPop());
      c.localGet(R);
      this.k.mb.setBody(idx, [d.dynRef()], c.bytes());
    });
  }

  /** A call of the function box in local `fn` with the boxes in `args`,
   * through its direct entry: leaves the answer (null with an error
   * pending), or, when `fn` is not a function box with a direct entry for
   * exactly `args.length` arguments, branches `failDepth` labels out
   * (counted from where it starts), leaving nothing and having run
   * nothing. `thisVal`, when given, pushes the call's `this` around the
   * call (thisPush, then thisPop however the call ends), as the uncached
   * call brackets callFn; null calls with the `this` stack untouched.
   * Used by the method-call site above and by `dynCall` (emitter.ts),
   * whose member read is already done: its answer is the callee. */
  emitDirect(c: Code, fn: number, args: number[], thisVal: ((c: Code) => void) | null, ls: IcLocals, failDepth: number): void {
    const n = args.length;
    if (n > DIRECT_MAX) throw new Error("ic-call: more arguments than a direct entry takes");
    const dynT = this.d.dynT();
    const dynRef = this.d.dynRef();
    const DT = this.directT(n);
    const dtRef: ValType = { kind: "ref", nullable: true, typeIndex: DT };
    const F = ls.get(dtRef);
    const R = ls.get(dynRef);
    // Only a FUNC box holds a $dynFn payload, so the payload's type is the
    // whole test (the kind needs none of its own).
    c.localGet(fn);
    c.structGet(dynT, DYN_REF);
    c.refTest(DT);
    c.i32Eqz();
    c.brIf(failDepth);
    c.localGet(fn);
    c.structGet(dynT, DYN_REF);
    c.refCast(DT);
    c.localSet(F);
    if (thisVal !== null) {
      thisVal(c);
      c.call(this.d.thisPush());
    }
    c.localGet(F);
    c.structGet(DT, FN_CLOS);
    for (const a of args) c.localGet(a);
    c.localGet(F);
    c.structGet(DT, this.directField());
    c.callRef(this.directSig(n));
    if (thisVal !== null) {
      c.localSet(R);
      c.call(this.d.thisPop());
      c.localGet(R);
    }
    ls.put?.(dynRef, R);
    ls.put?.(dtRef, F);
  }

  /** %w.dyn.icCallProbe(recv, key): offers the call site a way, or nothing
   * (fillS null), running no code of the program. A shaped receiver's own
   * entry for the key offers (shape, index), as the read miss helper does.
   * In the chain form (`proto`), a key absent from a shaped receiver that
   * the chain walk finds as a prototype's data entry offers a chain way,
   * when that entry is the very member invoke's lookup (memberLookup)
   * answers. */
  private probeFn(proto: boolean): number {
    const dynT = this.d.dynT();
    const objT = this.d.objT();
    const entryT = this.d.entryT();
    const read = this.read;
    const pi = this.d.protoIc;
    return this.k.cached(proto ? "icCallProbe:proto" : "icCallProbe", [this.d.dynRef(), this.k.deps.strRef()], [], (idx) => {
      const c = new Code();
      const P = 2;
      const S = 3;
      const N = 4;
      const J = 5;
      /** Return when the i32 on the stack is true: nothing to offer. */
      const none = (): void => {
        c.ifVoid();
        c.return_();
        c.end();
      };
      c.refNull(this.d.shapes.shapeT());
      c.globalSet(read.fillS());
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      none();
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refTest(objT);
      c.i32Eqz();
      none();
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refCast(objT);
      c.localTee(P);
      c.structGet(objT, this.d.objShapeField());
      c.localTee(S);
      c.refIsNull();
      none();
      // the receiver's own entries
      c.localGet(P);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(P);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(J);
      c.arrayGet(this.d.entriesArrayType());
      c.structGet(entryT, ENTRY_KEY);
      c.localGet(1);
      c.call(this.k.deps.strEq());
      c.ifVoid();
      c.localGet(S);
      c.globalSet(read.fillS());
      c.localGet(J);
      c.globalSet(read.fillI());
      c.return_();
      c.end();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      if (proto) {
        // up the chain: a data entry the walk proves, and the lookup agrees
        c.localGet(P);
        c.localGet(1);
        c.call(pi.walkFn());
        c.i32Const(WALK_FOUND);
        c.i32Ne();
        none();
        pi.emitWalkValue(c);
        c.localGet(P);
        c.localGet(1);
        c.call(this.d.memberLookup());
        c.refEq();
        c.i32Eqz();
        none();
        c.localGet(S);
        c.globalSet(read.fillS());
        c.i32Const(-1);
        c.globalSet(read.fillI());
        c.globalGet(pi.walkH());
        c.globalGet(pi.walkI());
        c.globalGet(pi.epochG());
        c.structNew(pi.wayT());
        c.globalSet(read.fillW());
      }
      this.k.mb.setBody(idx, [this.d.objRef(), this.d.shapes.shapeRef(), I32, I32], c.bytes());
    });
  }
}
