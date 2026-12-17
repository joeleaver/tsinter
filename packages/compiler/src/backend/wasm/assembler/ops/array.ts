/* Assembler part: Array method and property dispatch, and sort: the
 * sort instances, the element classifier, the typed-array numeric
 * comparator, and the slot a pop or shift vacates.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr, IrType, SrcLoc } from "../../../../ir/nodes.js";
import type { VecInfo } from "../../arrays.js";
import { dynElemHooks } from "../../dyn-array.js";
import { emitNumberCompareDefault, type SortInstance } from "../../sort.js";
import { emitSortClassify } from "../../sort-classify.js";
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const opsArrayPart = {
  /** Array method/property dispatch. Receiver first, then arguments in
   * source order; push evaluates every argument BEFORE appending (an
   * argument reading .length must not see earlier appends). */
  emitArrIntrinsic(e: Extract<IrExpr, { kind: "arrIntrinsic" }>): void {
    const code = this.fn.code;
    const rt = e.receiver.type;
    if (rt.kind !== "array") throw new Error("arrIntrinsic on a non-array receiver");
    const info = this.vecInfoFor(rt, e.loc);
    if (info === null) {
      code.unreachable();
      return;
    }
    const vecLen = (): void => {
      code.structGet(info.struct, 0);
      code.f64ConvertI32S();
    };
    switch (e.method) {
      case "length":
        this.walkExpr(e.receiver);
        vecLen();
        return;
      case "push": {
        const vec = this.acquireScratch(this.vecs.vecRef(info));
        this.walkExpr(e.receiver);
        code.localSet(vec);
        const staged = e.args.map((a) => {
          // A string element only MOVES into the array: with slice views
          // live (strings unit S3) it stays a value (a view is pushed as
          // a view, V8's policy), like an arraySet's.
          if (this.strViewsLive && a.type.kind === "string") this.walkValue(a);
          else this.walkExpr(a);
          const s = this.acquireScratch(info.elemVal);
          code.localSet(s);
          return s;
        });
        for (const s of staged) {
          code.localGet(vec);
          code.localGet(s);
          code.call(this.vecs.pushOne(info));
          this.releaseScratch(info.elemVal, s);
        }
        code.localGet(vec);
        vecLen();
        this.releaseScratch(this.vecs.vecRef(info), vec);
        return;
      }
      case "pushSpread": {
        const vec = this.acquireScratch(this.vecs.vecRef(info));
        this.walkExpr(e.receiver);
        code.localSet(vec);
        code.localGet(vec);
        this.walkExpr(e.args[0]!);
        code.call(this.vecs.pushSpread(info));
        code.localGet(vec);
        vecLen();
        this.releaseScratch(this.vecs.vecRef(info), vec);
        return;
      }
      case "indexOf":
      case "includes":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
        else code.f64Const(0);
        code.call(this.vecs.search(info, e.method === "includes"));
        return;
      case "join": {
        // A "ref" elemKind element (INC-27 U2) is a union of
        // {number,string,boolean}∪{null,undefined} arms — the front
        // end's own join element fence: it refuses every other element kind
        // (record/class/nested-array/function/bigint/Date) before it
        // ever reaches this site, so the ONLY "ref" shape join ever sees
        // here is a union whose arm list unionArmReps("toStr") already
        // knows how to resolve (the same resolver toString's union arm
        // and String()/template-literal ToString already share).
        let refJoinToStr: (() => number) | null = null;
        if (info.elemKind === "ref" && rt.elem.kind === "bigint") {
          refJoinToStr = () => this.big.toStr10();
        } else if (info.elemKind === "ref") {
          if (rt.elem.kind !== "union") {
            this.refuse("arrIntrinsic:join:ref-elem", e.loc);
            code.unreachable();
            return;
          }
          const unionId = rt.elem.unionId;
          const reps = this.unionArmReps(unionId, "toStr", e.loc);
          if (reps === null) {
            code.unreachable();
            return;
          }
          refJoinToStr = () => this.unions.toStrForJoin(unionId, reps);
        }
        this.walkExpr(e.receiver);
        if (e.args[0] !== undefined) this.walkExpr(e.args[0]);
        else this.pushStrLit(",");
        code.call(this.vecs.join(info, this.strRef, refJoinToStr));
        return;
      }
      case "slice":
        this.walkExpr(e.receiver);
        if (e.args[0] !== undefined) this.walkExpr(e.args[0]);
        else code.f64Const(0);
        if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
        else code.f64Const(Infinity);
        code.call(this.vecs.slice(info));
        return;
      case "splice":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
        else code.f64Const(Infinity);
        code.call(this.vecs.splice(info));
        return;
      case "pop": {
        // The ELEMENT itself — the frontend types pop as elem, and the
        // empty pop throws RangeError instead of answering undefined
        // (SEMANTICS.md S006; the trap is S003's exit-1 bridge until the
        // exception protocol lands).
        const vec = this.acquireScratch(this.vecs.vecRef(info));
        this.walkExpr(e.receiver);
        code.localSet(vec);
        const len = this.acquireScratch(I32);
        code.localGet(vec);
        code.structGet(info.struct, 0);
        code.localSet(len);
        if (this.undefSlots) {
          // Unit U (SEMANTICS.md S119): an empty pop answers undefined and
          // leaves the array as it was.
          code.localGet(len);
          code.i32Eqz();
          this.openIfResult(info.elemVal);
          if (dynElemHooks(() => this.dyn).owns(info)) this.vecs.emitUndef(code, info); // the box: null is a hole
          else this.emitSlotUndef(rt.elem, e.loc);
          code.else_();
          const es = this.acquireScratch(info.elemVal);
          code.localGet(vec);
          code.structGet(info.struct, 1);
          code.localGet(len);
          code.i32Const(1);
          code.i32Sub();
          this.vecs.emitElemRead(code, info);
          code.localSet(es);
          code.localGet(vec);
          code.localGet(len);
          code.i32Const(1);
          code.i32Sub();
          code.structSet(info.struct, 0);
          this.clearVacatedSlot(info, vec, len);
          code.localGet(es);
          this.releaseScratch(info.elemVal, es);
          this.close();
          this.releaseScratch(I32, len);
          this.releaseScratch(this.vecs.vecRef(info), vec);
          return;
        }
        code.localGet(len);
        code.i32Eqz();
        this.openIf();
        code.unreachable();
        this.close();
        const es = this.acquireScratch(info.elemVal);
        code.localGet(vec);
        code.structGet(info.struct, 1);
        code.localGet(len);
        code.i32Const(1);
        code.i32Sub();
        this.vecs.emitElemRead(code, info);
        code.localSet(es);
        code.localGet(vec);
        code.localGet(len);
        code.i32Const(1);
        code.i32Sub();
        code.structSet(info.struct, 0);
        this.clearVacatedSlot(info, vec, len);
        code.localGet(es);
        this.releaseScratch(info.elemVal, es);
        this.releaseScratch(I32, len);
        this.releaseScratch(this.vecs.vecRef(info), vec);
        return;
      }
      case "shift": {
        // `elem | undefined` — undefined on an empty array (JS-exact),
        // else the first element with the tail sliding down. Union
        // elements are frontend-fenced (their shift result would collapse
        // arms), so the wrap below is always a plain arm.
        if (e.type.kind !== "union") throw new Error("shift result is not a union");
        const undefTag = this.undefinedArmTag(e.type.unionId);
        const elemTag = this.unionArmTag(e.type.unionId, rt.elem);
        if (undefTag < 0 || elemTag < 0) throw new Error("shift result union shape");
        const st = this.unionArmStruct(e.type.unionId, elemTag, e.loc);
        if (st === null) {
          code.unreachable();
          return;
        }
        const vec = this.acquireScratch(this.vecs.vecRef(info));
        this.walkExpr(e.receiver);
        code.localSet(vec);
        const len = this.acquireScratch(I32);
        code.localGet(vec);
        code.structGet(info.struct, 0);
        code.localSet(len);
        code.localGet(len);
        code.i32Eqz();
        this.openIfResult(this.unions.baseRef());
        // Empty: undefined, and NO length write (JS-exact).
        code.globalGet(this.unions.unitGlobal(undefTag));
        code.else_();
        const es = this.acquireScratch(info.elemVal);
        code.localGet(vec);
        code.structGet(info.struct, 1);
        code.i32Const(0);
        this.vecs.emitElemRead(code, info);
        code.localSet(es);
        // Slide [1, len) down one.
        code.localGet(vec);
        code.structGet(info.struct, 1);
        code.i32Const(0);
        code.localGet(vec);
        code.structGet(info.struct, 1);
        code.i32Const(1);
        code.localGet(len);
        code.i32Const(1);
        code.i32Sub();
        code.arrayCopy(info.bufType, info.bufType);
        code.localGet(vec);
        code.localGet(len);
        code.i32Const(1);
        code.i32Sub();
        code.structSet(info.struct, 0);
        this.clearVacatedSlot(info, vec, len);
        code.i32Const(elemTag);
        code.localGet(es);
        code.structNew(st);
        this.releaseScratch(info.elemVal, es);
        this.close();
        this.releaseScratch(I32, len);
        this.releaseScratch(this.vecs.vecRef(info), vec);
        return;
      }
      /* The ES2023 copiers (INC-27 U2) — built generically over every
       * VecInfo ElemKind. `with` throws a catchable RangeError
       * through the SAME deps.throwError route typed/array-methods.ts's bytes
       * `with` already uses — the call site here mirrors that
       * one exactly: walk the args, call the helper, emitPendingCheck. */
      case "toReversed":
        this.walkExpr(e.receiver);
        code.call(this.vecs.toReversedHelper(info));
        return;
      case "toSpliced":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.call(this.vecs.toSplicedHelper(info));
        return;
      case "with":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.vecs.withHelper(info));
        this.emitPendingCheck();
        return;
      case "sort":
      case "toSorted":
      case "typedSort":
        this.emitArrSort(e, rt, info);
        return;
      default: {
        const rest: never = e.method;
        this.refuse(`arrIntrinsic:${rest as string}`, e.loc);
        code.unreachable();
      }
    }
  },

  /** `arr.sort` / `arr.toSorted` / the typed-array element sort: the comparator (or
   * the default order's nothing) picks the instance; a comparator's exception
   * surfaces at the pending check below. */
  emitArrSort(e: Extract<IrExpr, { kind: "arrIntrinsic" }>, rt: IrType & { kind: "array" }, info: VecInfo): void {
    const code = this.fn.code;
    const f = e.args[0];
    const inst = this.sortInstanceFor(e.method === "typedSort", rt, info, f, e.loc);
    if (inst === null) {
      code.unreachable();
      return;
    }
    const pushCtx = (): void => {
      if (f !== undefined) this.walkExpr(f);
      else code.i32Const(0);
    };
    // A union's own undefined where it has one: its observers read that, and the
    // vector's reserved-tag hole only through arrayGet.
    const unionUndef = rt.elem.kind === "union" ? this.undefinedArmTag(rt.elem.unionId) : -1;
    const undef = (c: Code): void => {
      if (unionUndef >= 0) c.globalGet(this.unions.unitGlobal(unionUndef));
      else this.vecs.emitUndef(c, info);
    };
    if (e.method === "toSorted") {
      this.walkExpr(e.receiver);
      pushCtx();
      code.call(this.arraySort.vecToSorted(inst, info, undef));
      this.emitPendingCheck();
      return;
    }
    const vec = this.acquireScratch(this.vecs.vecRef(info));
    this.walkExpr(e.receiver);
    code.localSet(vec);
    code.localGet(vec);
    pushCtx();
    if (e.method === "typedSort") {
      code.call(this.arraySort.vecTypedSort(inst, info, f !== undefined));
    } else {
      // A dyn slot's hole is null, apart from its undefined (GH #214 H1).
      const hole = dynElemHooks(() => this.dyn).owns(info) ? (c: Code): void => c.refNull(this.dyn.dynT()) : undef;
      code.call(this.arraySort.vecSort(inst, info, undef, hole));
    }
    code.drop();
    this.emitPendingCheck();
    code.localGet(vec);
    this.releaseScratch(this.vecs.vecRef(info), vec);
  },

  /** The sort instance over `info`'s elements. With a comparator, compare calls that
   * closure; without, the default order: strings by UTF-16 code unit, numbers by their
   * decimal spellings (SortCompareDefault, with its two-small-integers shortcut), and
   * a typed array's numbers numerically. */
  sortInstanceFor(
    typed: boolean,
    rt: IrType & { kind: "array" },
    info: VecInfo,
    f: IrExpr | undefined,
    loc: SrcLoc,
  ): SortInstance | null {
    const elem: ValType = info.elemVal.kind === "ref" ? { ...info.elemVal, nullable: true } : info.elemVal;
    const base = {
      elem,
      arrayType: info.bufType,
      packed: info.storage === "i8" || info.storage === "i16",
    };
    const classify = this.sortClassify(rt, info);
    if (f === undefined) {
      const key = `${info.key}:${typed ? "num" : "default"}`;
      const hit = this.sortInstances.get(key);
      if (hit !== undefined) return hit;
      const compare = this.mb.declareFunc(this.mb.funcType([I32, elem, elem], [F64]), `%w.sort.${key}.compare`);
      const inst: SortInstance = { ...base, key, ctx: I32, compare, classify };
      this.sortInstances.set(key, inst);
      const c = new Code();
      if (typed) {
        this.emitNumericCompare(c);
        this.mb.setBody(compare, [], c.bytes());
      } else if (rt.elem.kind === "f64") {
        emitNumberCompareDefault(c, 1, 2, 3, 4, this.arraySort.smiCompare(), () => this.f64ToStrHelper(), () => this.strCmpHelper(true));
        this.mb.setBody(compare, [I32, I32], c.bytes());
      } else if (rt.elem.kind === "string") {
        c.localGet(1);
        this.emitFlat(c);
        c.localGet(2);
        this.emitFlat(c);
        c.call(this.strCmpHelper(true));
        c.f64ConvertI32S();
        this.mb.setBody(compare, [], c.bytes());
      } else {
        throw new Error("emitter bug: a default-order sort over an element the lowering gives a comparator");
      }
      return inst;
    }
    const ct = f.type;
    if (ct.kind !== "func") throw new Error("sort comparator is not a function");
    // The comparator is called with two positional arguments: a typed
    // rest (restAbi "array") would bind the second to its rest array, so
    // it keeps closSigFor's refusal (the lowering adapts one first).
    const pair = this.closSigFor(ct, loc, false, ct.restAbi !== "array");
    if (pair === null) return null;
    // Every union shares one vector and closure representation; their undefined arms
    // differ, so the classifier is part of what an instance is.
    const key = `${info.key}:clos${pair.clos}:class${classify}`;
    const hit = this.sortInstances.get(key);
    if (hit !== undefined) return hit;
    const ctx: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    const compare = this.mb.declareFunc(this.mb.funcType([ctx, elem, elem], [F64]), `%w.sort.${key}.compare`);
    const inst: SortInstance = { ...base, key, ctx, compare, classify };
    this.sortInstances.set(key, inst);
    const c = new Code();
    const nonNull = info.elemVal.kind === "ref" && !info.elemVal.nullable;
    c.localGet(0);
    for (let i = 0; i < ct.params.length; i++) {
      c.localGet(1 + i);
      if (nonNull) c.refAsNonNull();
    }
    c.localGet(0);
    c.structGet(pair.clos, 0);
    // Node calls a comparator with `this` undefined, whatever call encloses
    // the sort (thisReaders' doc: the plain-call bracket).
    const bracket = this.thisReaders.size > 0;
    if (bracket) {
      c.globalGet(this.dyn.undefinedGlobal());
      c.call(this.dyn.thisPush());
    }
    c.callRef(pair.fn);
    if (bracket) c.call(this.dyn.thisPop());
    // ToNumber of the answer. An undefined f64 is a NaN, and NaN is 0 to the sort.
    switch (ct.ret.kind) {
      case "f64":
        break;
      case "bool":
        c.i32Const(1);
        c.i32Eq();
        c.f64ConvertI32U();
        break;
      case "void":
        c.f64Const(0);
        break;
      case "string":
        this.emitFlat(c);
        c.call(this.strToNumHelper());
        break;
      default:
        throw new Error(`emitter bug: a sort comparator answering ${ct.ret.kind}`);
    }
    this.mb.setBody(compare, [], c.bytes());
    return inst;
  },

  /** %w.sort.classify:<elem>(x) → 0 an element, 1 its kind's undefined, 2 a hole
   * (sort-classify.ts): typed slots sort a hole where undefined sorts (S119),
   * `any[]`'s dyn slots past the undefineds, as Node does (GH #214). */
  sortClassify(rt: IrType & { kind: "array" }, info: VecInfo): number {
    const unionUndefTag = rt.elem.kind === "union" ? this.undefinedArmTag(rt.elem.unionId) : -1;
    const key = `${info.key}:${unionUndefTag}`;
    const hit = this.sortClassifiers.get(key);
    if (hit !== undefined) return hit;
    const elem: ValType = info.elemVal.kind === "ref" ? { ...info.elemVal, nullable: true } : info.elemVal;
    const idx = this.mb.declareFunc(this.mb.funcType([elem], [I32]), `%w.sort.classify:${key}`);
    this.sortClassifiers.set(key, idx);
    const c = new Code();
    const dynT = dynElemHooks(() => this.dyn).owns(info) ? this.dyn.dynT() : null;
    emitSortClassify(c, { info, union: rt.elem.kind === "union", unionUndefTag, dynT });
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** (ctx, x, y) → f64: %TypedArray%.prototype.sort's default order, numeric with -0
   * below +0 and NaN last. */
  emitNumericCompare(c: Code): void {
    const X = 1;
    const Y = 2;
    const ret = (v: number): void => {
      c.f64Const(v);
      c.return_();
    };
    // x != x: NaN sorts last, NaNs tie
    c.localGet(X);
    c.localGet(X);
    c.f64Ne();
    c.ifVoid();
    c.localGet(Y);
    c.localGet(Y);
    c.f64Ne();
    c.ifResult(F64);
    c.f64Const(0);
    c.else_();
    c.f64Const(1);
    c.end();
    c.return_();
    c.end();
    c.localGet(Y);
    c.localGet(Y);
    c.f64Ne();
    c.ifVoid();
    ret(-1);
    c.end();
    c.localGet(X);
    c.localGet(Y);
    c.f64Lt();
    c.ifVoid();
    ret(-1);
    c.end();
    c.localGet(X);
    c.localGet(Y);
    c.f64Gt();
    c.ifVoid();
    ret(1);
    c.end();
    // equal: only the zeros' signs can tell them apart
    c.f64Const(1);
    c.localGet(X);
    c.f64Copysign();
    c.f64Const(1);
    c.localGet(Y);
    c.f64Copysign();
    c.f64Sub();
  },

  /** Clears buf[len - 1] after a pop/shift (ref elements only): the
   * vacated slot would otherwise keep the removed element alive until a
   * push overwrites it. `vec` holds the vector, `len` the OLD length. */
  clearVacatedSlot(info: VecInfo, vec: number, len: number): void {
    if (!info.refElem || info.elemVal.kind !== "ref") return;
    const code = this.fn.code;
    code.localGet(vec);
    code.structGet(info.struct, 1);
    code.localGet(len);
    code.i32Const(1);
    code.i32Sub();
    code.refNull(info.elemVal.typeIndex);
    code.arraySet(info.bufType);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitArrIntrinsic: (typeof opsArrayPart)["emitArrIntrinsic"];
    emitArrSort: (typeof opsArrayPart)["emitArrSort"];
    sortInstanceFor: (typeof opsArrayPart)["sortInstanceFor"];
    sortClassify: (typeof opsArrayPart)["sortClassify"];
    emitNumericCompare: (typeof opsArrayPart)["emitNumericCompare"];
    clearVacatedSlot: (typeof opsArrayPart)["clearVacatedSlot"];
  }
}
