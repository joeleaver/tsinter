/* Assembler part: the checked-dynamic FUNCTION boundary. The interned
 * signature ids and the per-signature call thunk, direct entry, box and
 * adapter (C's sc_dfk_ / sc_dfb_ / sc_dfa_ families).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, spellsRest, typeKey } from "../../../../ir/nodes.js";
import { CONV_FNS, type ConvFn } from "../../dynb/conv-fn-members.js";
import { DK, DYN_KIND, DYN_NUM } from "../../dynb/layout.js";
import { DIRECT_MAX } from "../../ic-call.js";
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** A conversion function with its interned typed closure: the closure's
 * function, struct type and global. */
interface PrimitiveCtor {
  name: ConvFn;
  fnName: string;
  ret: IrType;
  clos: number;
  global: number;
}

/** SEMANTICS.md S172's stop. */
const VOID_GIVEN = "a dynamic function called where nothing is expected back ('=> void') returned a value, which tsinter would lose [SC1090]";

export const dynFnBoundaryPart = {
  /** The signature's interned id — dense, assigned on first sight. */
  dynFnSigId(key: string): number {
    const hit = this.dynFnSigIds.get(key);
    if (hit !== undefined) return hit;
    const id = this.dynFnSigIds.size;
    this.dynFnSigIds.set(key, id);
    return id;
  },

  /** The per-signature call thunk (C's sc_dfk_N). */
  dynFnThunk(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.dynFnThunks.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc, true, true);
    if (pair === null) return null;
    const idx = this.mb.declareFunc(this.dyn.thunkSig(), `%w.dyn.fnThunk:${key}`);
    this.dynFnThunks.set(key, idx);
    const w = this.newWalker(2);
    if (!this.emitDynFnThunkBody(w, t, pair, loc)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  },

  /** U8e: the per-signature DIRECT thunk (ic-call.ts): the call thunk
   * above with its arguments in locals 1..N instead of a vector, for a
   * signature with no rest list and at most DIRECT_MAX parameters; null
   * for any other. */
  dynFnDirect(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): { type: number; thunk: number } | null {
    if (t.rest === true || t.params.length > DIRECT_MAX || this.resolvesWithArg(t) !== undefined || this.vouchesByCount(t)) return null;
    const key = typeKey(t);
    const hit = this.dynFnDirects.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc, true, true);
    if (pair === null) return null;
    const n = t.params.length;
    const made = { type: this.callIc().directT(n), thunk: this.mb.declareFunc(this.callIc().directSig(n), `%w.dyn.fnDirect:${key}`) };
    this.dynFnDirects.set(key, made);
    const w = this.newWalker(1 + n);
    if (!this.emitDynFnThunkBody(w, t, pair, loc, true)) {
      this.dynFnDirects.set(key, null);
      return this.walkerDead(made.thunk);
    }
    this.mb.setBody(made.thunk, w.locals, w.c.bytes());
    return made;
  },

  /** A call thunk's body. `direct` (U8e): argument i is local 1 + i, all
   * of them present (dynFnDirect), instead of the vector in local 1. */
  emitDynFnThunkBody(
    w: WalkerCtx,
    t: IrType & { kind: "func" },
    pair: { clos: number; fn: number },
    loc: SrcLoc | undefined,
    direct = false,
  ): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    const wantView = this.emitTakeViewRequest(w);
    const n = direct ? -1 : this.wlocal(w, I32);
    const ad = this.wlocal(w, dynRef);
    const cl = this.wlocal(w, { kind: "ref", nullable: true, typeIndex: pair.clos });
    // JS ARITY lives in this loop: an argument the caller did not supply
    // IS the undefined immortal, and the parameter's own check decides
    // whether that flies (a dyn parameter takes it; a number parameter
    // throws the path-annotated TypeError). `argc` is the vector's
    // length, exactly C's (args, argc) pair; arguments past the declared
    // list are read below, when t.rest === true, into the trailing rest
    // vector — never simply dropped.
    if (!direct) {
      dyn.arrLen(c, (x) => x.localGet(1));
      c.localSet(n);
    }
    const slots: number[] = [];
    // The ISLAND-REST form (restAbi "jsval", unit A1) spells its rest
    // array as the LAST declared parameter: the leading list is one
    // shorter, and that last slot is the packed surplus below — exactly
    // the hidden trailing slot the dyn-rest form appends.
    const lead = spellsRest(t) ? t.params.length - 1 : t.params.length;
    for (let i = 0; i < lead; i++) {
      const p = t.params[i]!;
      const val = this.mapType(p, loc);
      if (val === null) return false;
      const slot = this.wlocal(w, val);
      slots.push(slot);
      if (direct) {
        c.localGet(1 + i);
      } else {
        c.i32Const(i);
        c.localGet(n);
        c.i32LtU();
        c.ifResult(dynRef);
        dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(i), "arg");
        c.else_();
        c.globalGet(dyn.undefinedGlobal());
        c.end();
      }
      c.localSet(ad);
      if (p.kind === "dyn" || p.kind === "jsval") {
        // An `unknown`/`any` parameter takes the argument as it stands —
        // jsval ≡ dyn (increment 21), and `isIslandCallbackParamType`
        // explicitly admits a jsval-typed island callback PARAMETER
        // (nodes.ts), reachable through THIS thunk when jsMarshal's
        // func arm (gate 4) boxes such a closure — `dynCheckHelper` has
        // no "jsval" case of its own (dyn's IS the identity conversion
        // for both labels), so this arm must catch jsval here rather
        // than falling through to a refusal.
        c.localGet(ad);
        c.localSet(slot);
        continue;
      }
      const check = this.dynCheckHelper(p, loc);
      if (check === null) return false;
      if (direct && p.kind === "f64") {
        // U8e: a number argument unboxes here; only another kind needs the
        // check, and the path it reports with (a box per argument).
        c.localGet(ad);
        c.structGet(dyn.dynT(), DYN_KIND);
        c.i32Const(DK.NUM);
        c.i32Eq();
        c.ifResult(F64);
        c.localGet(ad);
        c.structGet(dyn.dynT(), DYN_NUM);
        c.else_();
        c.localGet(ad);
        dyn.pushPathIndex(c, (x) => x.refNull(dyn.pathT()), (x) => x.i32Const(i));
        c.call(check);
        c.localSet(slot);
        this.emitWalkerPending(c, dynRef);
        c.localGet(slot);
        c.end();
        c.localSet(slot);
        continue;
      }
      c.localGet(ad);
      // C's `ScrDynPath pp = { NULL, NULL, i }` — a root ARRAY step, so
      // a failing argument reports at `$[i]`.
      dyn.pushPathIndex(c, (x) => x.refNull(dyn.pathT()), (x) => x.i32Const(i));
      c.call(check);
      c.localSet(slot);
      this.emitWalkerPending(c, dynRef);
    }
    // Every argument at or past the declared list — `argc` in `n`, the
    // declared count in `t.params.length` — is collected into a FRESH dyn
    // array (never the incoming args vector itself, which some callers
    // keep a live reference to) and boxed as the ONE trailing slot
    // closSigFor's opt-in arm appended to the padded signature.
    if (t.rest === true) {
      if (direct) throw new Error("emitter bug: a direct thunk for a rest signature");
      const restVec = this.wlocal(w, dyn.arrRef());
      dyn.pushNewArr(c);
      c.localSet(restVec);
      const i = this.wlocal(w, I32);
      c.i32Const(lead);
      c.localSet(i);
      c.block();
      c.loop();
      c.localGet(i);
      c.localGet(n);
      c.i32GeU();
      c.brIf(1);
      c.localGet(restVec);
      dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(i), "arg");
      c.call(dyn.arrPush());
      c.localGet(i);
      c.i32Const(1);
      c.i32Add();
      c.localSet(i);
      c.br(0);
      c.end();
      c.end();
      if (t.restAbi === "array") {
        // GH #725: a TYPED rest's last declared parameter is its own array
        // (or tuple): the surplus checks into it as one dyn array would —
        // each element validated, a failing one reporting at `$[lead+k]`'s
        // array path — exactly what binding a dyn array to that parameter
        // does elsewhere.
        const restT = t.params[t.params.length - 1]!;
        const restVal = this.mapType(restT, loc);
        if (restVal === null) return false;
        const restSlot = this.wlocal(w, restVal);
        const check = this.dynCheckHelper(restT, loc);
        if (check === null) return false;
        dyn.boxArr(c, (x) => x.localGet(restVec));
        dyn.pushPathIndex(c, (x) => x.refNull(dyn.pathT()), (x) => x.i32Const(lead));
        c.call(check);
        c.localSet(restSlot);
        this.emitWalkerPending(c, dynRef);
        slots.push(restSlot);
      } else {
        const restSlot = this.wlocal(w, dynRef);
        dyn.boxArr(c, (x) => x.localGet(restVec));
        c.localSet(restSlot);
        slots.push(restSlot);
      }
    }
    // The closure the box carries, cast back to this signature's own
    // struct. Sound because a thunk is only ever reached through the box
    // its own builder filled — see the section header on SIG.
    c.localGet(0);
    c.refCast(pair.clos);
    c.localSet(cl);
    const resolver = this.resolvesWithArg(t);
    if (resolver !== undefined) {
      // SEMANTICS.md S083: a promise's `resolve` takes the argument this
      // signature has no parameter for.
      c.localGet(n);
      c.ifVoid();
      c.refNull(this.fnClosPair(this.funcByName.get(resolver)!).clos);
      c.localGet(cl);
      dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
      c.call(this.funcIndexByName.get(resolver)!);
      this.emitWalkerPending(c, dynRef);
      c.globalGet(dyn.undefinedGlobal());
      c.return_();
      c.end();
    }
    // SEMANTICS.md S172: a call with no argument vouches for a `resolve`
    // where its list has the name (promise/void-resolve.ts).
    const vouches = this.vouchesByCount(t);
    if (vouches) {
      c.localGet(n);
      c.i32Eqz();
      c.localGet(1);
      c.globalGet(this.vouchedGlobal());
      c.refEq();
      c.i32And();
      c.ifVoid();
      c.localGet(cl);
      c.globalSet(this.vouchedGlobal());
      c.end();
    }
    c.localGet(cl); // arg0: the closure itself (selfRef, env)
    for (const slot of slots) c.localGet(slot);
    c.localGet(cl);
    c.structGet(pair.clos, 0);
    c.callRef(pair.fn);
    if (vouches) this.emitUnvouch(c);
    if (t.ret.kind === "void") {
      this.emitWalkerPending(c, dynRef);
      c.globalGet(dyn.undefinedGlobal());
      return true;
    }
    const retVal = this.mapType(t.ret, loc);
    if (retVal === null) return false;
    const r = this.wlocal(w, retVal);
    c.localSet(r);
    this.emitWalkerPending(c, dynRef);
    if (t.ret.kind === "dyn" || t.ret.kind === "jsval") {
      // jsval ≡ dyn: `islandCallbackRet` admits a jsval-typed RETURN
      // (the "jsval" tag) the same way as a `dyn` one — already the
      // right wasm representation, nothing to convert. Without this arm
      // a jsval return would fall to `dynFromHelper`, which has no
      // "jsval" case either and would refuse.
      c.localGet(r);
      return true;
    }
    const from = this.dynFromHelper(t.ret, loc);
    if (from === null) return false;
    const lift = wantView < 0 ? undefined : this.mod.viewResults?.[typeKey(t.ret)];
    if (lift === undefined) {
      c.localGet(r);
      c.call(from);
      return true;
    }
    c.localGet(wantView);
    c.ifResult(dynRef);
    this.callLiftedHelper(c, lift, (x) => x.localGet(r));
    c.else_();
    c.localGet(r);
    c.call(from);
    c.end();
    return true;
  },

  /** The helper for a `() => void` called with an argument (IrModule.
   * dynamicResolve), where `t` is that. */
  resolvesWithArg(t: IrType & { kind: "func" }): string | undefined {
    return t.params.length === 0 && t.rest !== true && t.ret.kind === "void" ? this.mod.dynamicResolve : undefined;
  },

  /** Whether a dynamic call through `t` may be one of a `resolve`, which it
   * vouches for where it has no argument (promise/void-resolve.ts). */
  vouchesByCount(t: IrType & { kind: "func" }): boolean {
    return this.mod.checksVoid === true && t.params.length === 0 && t.rest !== true && this.makesVoidResolve();
  },

  /** S020's approximation of `f.length` for a box with no known
   * definition: the declared parameter count (the island-rest form's last
   * declared parameter IS its rest array, so it is excluded). */
  declaredArity(t: IrType & { kind: "func" }): number {
    return spellsRest(t) ? t.params.length - 1 : t.params.length;
  },

  /** The global that interns the zero-capture closure over `fnName` (null
   * until the first closure expression over it runs): one closure per
   * top-level function, so `f === f` holds for a function value. */
  closInternGlobal(fnName: string, clos: number): number {
    let g = this.closInternGlobals.get(fnName);
    if (g === undefined) {
      g = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: clos }, true, (w) => {
        w.u8(0xd0);
        w.sleb(clos);
      });
      this.closInternGlobals.set(fnName, g);
    }
    return g;
  },

  /** GH #623: the conversion functions String, Number and Boolean, taken
   * as values in a TypeScript source, are the interned typed closures
   * `%builtin.<name>` (frontend exprs/dispatch.ts primitiveCtorClosure),
   * whose one signature is `(value: string) => primitive`. Boxed into the
   * dynamic world, each is the conversion function itself: the SAME value
   * `("").constructor` answers (primitiveCtorHelper), called with JS
   * argument count and the full conversion (`S(sym)` is "Symbol(desc)"),
   * so identity holds across both worlds. The ones this module takes as
   * values, with the global of each typed closure. */
  primitiveCtorClosures(): PrimitiveCtor[] {
    const out: PrimitiveCtor[] = [];
    for (const name of CONV_FNS) {
      const fnName = `%builtin.${name}`;
      const fn = this.funcByName.get(fnName);
      if (fn === undefined) continue;
      const clos = this.fnClosPair(fn).clos;
      out.push({ name, fnName, ret: fn.returnType, clos, global: this.closInternGlobal(fnName, clos) });
    }
    return out;
  },

  /** The way back (dynCheck to `t`, the dyn in local 0): the conversion
   * function itself returns its typed closure, so `f === String` holds
   * after a round trip through `any`. Falls through for any other value. */
  emitPrimitiveCtorUnbox(c: Code, t: IrType & { kind: "func" }): void {
    if (t.params.length !== 1 || t.params[0]!.kind !== "string" || t.rest === true) return;
    for (const ctor of this.primitiveCtorClosures()) {
      if (typeKey(ctor.ret) !== typeKey(t.ret)) continue;
      const index = this.funcIndexByName.get(ctor.fnName);
      if (index === undefined) throw new Error(`no function index for "${ctor.fnName}"`);
      this.mb.declareFuncRef(index);
      c.localGet(0);
      c.call(this.primitiveCtorHelper(ctor.name));
      c.refEq();
      c.ifVoid();
      c.globalGet(ctor.global);
      c.refIsNull();
      c.ifVoid();
      c.refFunc(index);
      c.structNew(ctor.clos);
      c.globalSet(ctor.global);
      c.end();
      c.globalGet(ctor.global);
      c.return_();
      c.end();
    }
  },

  /** The per-signature box builder (C's sc_dfb_N): `(closure, name) →
   * the FUNC box`. The NAME parameter is null for an anonymous value —
   * never the empty string, which keyGet substitutes at read time. */
  dynFnBox(t: IrType & { kind: "func" }, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.dynFnBoxes.get(key);
    if (hit !== undefined) return hit;
    if (this.universalUnwrapFinalized) throw new Error("emitter bug: a function box after the box functions were finished");
    const pair = this.closSigFor(t, loc, true, true);
    if (pair === null) return null;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    const idx = this.mb.declareFunc(
      this.mb.funcType([closRef, this.strRef, this.strRef, I32, I32], [this.dyn.dynRef()]),
      `%w.dyn.fnBox:${key}`,
    );
    this.dynFnBoxes.set(key, idx);
    const thunk = this.dynFnThunk(t, loc);
    if (thunk === null) return this.walkerDead(idx);
    this.mb.declareFuncRef(thunk);
    const direct = this.dynFnDirect(t, loc);
    if (direct !== null) this.mb.declareFuncRef(direct.thunk);
    const head = new Code();
    // A function slot holding undefined (SEMANTICS.md S119) crosses as the
    // dynamic undefined: there is no function to box.
    head.localGet(0);
    this.emitIsUndefOnStack(t, head);
    head.ifVoid();
    head.globalGet(this.dyn.undefinedGlobal());
    head.return_();
    head.end();
    // GH #647: a dynamic function converted to a typed signature is that
    // function under an adapter (dynFnAdapter), whatever other adapters it
    // went through since. Back in a dynamic value it is its own box again:
    // its identity, name and members, called without the adapter's checks.
    // Which adapters to ask for is known when every body is built, so that
    // step is put between `head` and the rest at the end (finishDynFnBoxes).
    const ORIG = 5;
    const c = new Code();
    // GH #623: a conversion function's typed closure boxes as the conversion
    // function, whatever signature it reached: `[String, Number]` widens
    // both to one union return, `(s: string) => any = Number` to another,
    // each through an adapter closure, so the comparison is of the function
    // under the adapters.
    const ctors = this.primitiveCtorClosures();
    if (ctors.length > 0) {
      c.localGet(ORIG);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      for (const ctor of ctors) {
        c.localGet(ORIG);
        c.globalGet(ctor.global);
        c.refEq();
        c.ifVoid();
        c.call(this.primitiveCtorHelper(ctor.name));
        c.return_();
        c.end();
      }
      c.end();
    }
    if (!this.emitBuiltinFnBox(c, key, ORIG, loc)) return this.walkerDead(idx);
    this.dyn.boxFn(
      c,
      (x) => x.localGet(0),
      (x) => x.refFunc(thunk),
      this.dynFnSigId(key),
      (x) => x.localGet(1),
      // ARITY, Node's `f.length`, is the caller's: a box built from a
      // known definition passes the parameters before its first default
      // or rest (SEMANTICS.md S020's amendment); one that crossed without
      // it passes declaredArity (S020's approximation).
      (x) => x.localGet(4),
      (x) => x.localGet(2),
      (x) => x.localGet(3),
      direct === null ? undefined : { type: direct.type, push: (x) => x.refFunc(direct.thunk) },
    );
    this.dynFnBoxBodies.push({
      idx,
      clos: pair.clos,
      orig: ORIG,
      readsOrig: ctors.length > 0 || this.mod.functions.some((fn) => fn.builtin !== undefined),
      head: head.bytes(),
      tail: c.bytes(),
    });
    return idx;
  },

  /** GH #1105: in the box builder of signature `key`, a built-in's function
   * (IrFunction.builtin; local `orig`, under the adapters) boxes at its OWN
   * signature, so a call converts and counts arguments as Node's function
   * does, and reports its own name, length and text. False when a box has
   * no lowering. */
  emitBuiltinFnBox(c: Code, key: string, orig: number, loc: SrcLoc | undefined): boolean {
    for (const fn of this.mod.functions) {
      if (fn.builtin === undefined) continue;
      const t: IrType & { kind: "func" } = { kind: "func", params: fn.params.map((p) => p.type), ret: fn.returnType };
      const clos = this.fnClosPair(fn).clos;
      const own = typeKey(t) === key ? null : this.dynFnBox(t, loc);
      if (own === null && typeKey(t) !== key) return false;
      c.localGet(orig);
      c.globalGet(this.closInternGlobal(fn.name, clos));
      c.refEq();
      c.ifVoid();
      c.localGet(orig);
      c.refCast(clos);
      if (own === null) c.localSet(0);
      this.pushStrLitInto(c, fn.builtin.name);
      if (own === null) c.localSet(1);
      this.pushStrLitInto(c, `function ${fn.builtin.name}() { [native code] }`);
      if (own === null) c.localSet(2);
      c.i32Const(2); // FN_PROTO: no prototype property
      if (own === null) c.localSet(3);
      c.i32Const(fn.builtin.length);
      if (own === null) c.localSet(4);
      else {
        c.call(own);
        c.return_();
      }
      c.end();
    }
    return true;
  },

  /** The per-TARGET adapter (C's sc_dfa_N) plus the env struct that owns
   * the captured box: a closure of the target signature whose body calls
   * through a box of some OTHER signature. */
  dynFnAdapter(
    t: IrType & { kind: "func" },
    loc: SrcLoc | undefined,
  ): { fn: number; env: number } | null {
    const key = typeKey(t);
    const hit = this.dynFnAdapters.get(key);
    if (hit !== undefined) return hit;
    const pair = this.closSigFor(t, loc);
    if (pair === null) return null;
    // An adapter (fnAdapterBase) around the dynamic function's box.
    const env = this.fnAdapterBase(pair.clos, pair.fn);
    const idx = this.mb.declareFunc(pair.fn, `%w.dyn.fnAdapter:${key}`);
    const made = { fn: idx, env };
    this.dynFnAdapters.set(key, made);
    const w = this.newWalker(1 + t.params.length);
    if (!this.emitDynFnAdapterBody(w, t, env, loc)) {
      this.walkerDead(idx);
      return null;
    }
    this.mb.setBody(idx, w.locals, w.c.bytes());
    this.mb.declareFuncRef(idx);
    return made;
  },

  /** %w.dyn.voidGiven(value) — SEMANTICS.md S172: ends the program by name
   * where a dynamic value about to be dropped as a void result is anything
   * but undefined. Only a module with IrModule.checksVoid has it. */
  voidGivenCheck(): number {
    if (this.voidGivenFn !== null) return this.voidGivenFn;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], []), "%w.dyn.voidGiven");
    this.voidGivenFn = idx;
    const c = new Code();
    this.emitKindIs(c, DK.UNDEF);
    c.i32Eqz();
    c.ifVoid();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, VOID_GIVEN), "SC1090");
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  emitDynFnAdapterBody(
    w: WalkerCtx,
    t: IrType & { kind: "func" },
    env: number,
    loc: SrcLoc | undefined,
  ): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const retVal = t.ret.kind === "void" ? null : this.mapType(t.ret, loc);
    if (t.ret.kind !== "void" && retVal === null) return false;
    const d = this.wlocal(w, dyn.dynRef());
    const a = this.wlocal(w, dyn.arrRef());
    const r = this.wlocal(w, dyn.dynRef());
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.refCast(dyn.dynT());
    c.localSet(d);
    c.f64Const(0);
    c.call(this.vecs.newLen(this.dynVecInfo()));
    c.localSet(a);
    for (let i = 0; i < t.params.length; i++) {
      const from = this.dynFromHelper(t.params[i]!, loc);
      if (from === null) return false;
      c.localGet(a);
      c.localGet(1 + i);
      c.call(from);
      c.call(dyn.arrPush());
    }
    // (Where it is vouched for itself, its list is all JavaScript passes.)
    this.emitHandsOn(c, () => c.localGet(a));
    // The box's kind is FUNC by construction (the dynCheck that minted
    // this adapter tested it), so the not-a-function arm below is
    // unreachable — C spells its `what` "value" for the same reason.
    c.localGet(d);
    c.localGet(a);
    this.pushStrLitInto(c, "value");
    c.call(dyn.callFn());
    c.localSet(r);
    this.emitWalkerPending(c, retVal);
    if (t.ret.kind === "void") {
      if (this.mod.checksVoid === true) {
        c.localGet(r);
        c.call(this.voidGivenCheck());
      }
      const given = this.mod.dynamicGiven;
      if (given !== undefined) {
        c.refNull(this.fnClosPair(this.funcByName.get(given)!).clos);
        c.localGet(r);
        c.call(this.funcIndexByName.get(given)!);
        this.emitWalkerPending(c, null);
      }
      return true;
    }
    // jsval ≡ dyn: an island-typed result is the raw result (U1b).
    if (t.ret.kind === "dyn" || t.ret.kind === "jsval") {
      c.localGet(r);
      return true;
    }
    // A lying wrapper is caught HERE: the dyn result validates into the
    // target's return type at the ROOT path, exactly the dynCheck stance.
    const check = this.dynCheckHelper(t.ret, loc);
    if (check === null) return false;
    c.localGet(r);
    c.refNull(dyn.pathT());
    c.call(check);
    const out = this.wlocal(w, retVal!);
    c.localSet(out);
    this.emitWalkerPending(c, retVal);
    c.localGet(out);
    return true;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dynFnSigId: (typeof dynFnBoundaryPart)["dynFnSigId"];
    dynFnThunk: (typeof dynFnBoundaryPart)["dynFnThunk"];
    resolvesWithArg: (typeof dynFnBoundaryPart)["resolvesWithArg"];
    vouchesByCount: (typeof dynFnBoundaryPart)["vouchesByCount"];
    dynFnDirect: (typeof dynFnBoundaryPart)["dynFnDirect"];
    emitDynFnThunkBody: (typeof dynFnBoundaryPart)["emitDynFnThunkBody"];
    declaredArity: (typeof dynFnBoundaryPart)["declaredArity"];
    closInternGlobal: (typeof dynFnBoundaryPart)["closInternGlobal"];
    primitiveCtorClosures: (typeof dynFnBoundaryPart)["primitiveCtorClosures"];
    emitPrimitiveCtorUnbox: (typeof dynFnBoundaryPart)["emitPrimitiveCtorUnbox"];
    dynFnBox: (typeof dynFnBoundaryPart)["dynFnBox"];
    emitBuiltinFnBox: (typeof dynFnBoundaryPart)["emitBuiltinFnBox"];
    dynFnAdapter: (typeof dynFnBoundaryPart)["dynFnAdapter"];
    voidGivenCheck: (typeof dynFnBoundaryPart)["voidGivenCheck"];
    emitDynFnAdapterBody: (typeof dynFnBoundaryPart)["emitDynFnAdapterBody"];
  }
}
