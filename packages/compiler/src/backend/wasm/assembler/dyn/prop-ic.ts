/* Assembler part: property reads and method calls on dyn values. The
 * getProp dispatch and its prototype-member fence tables, the read,
 * call and write caches (U8c, U8e), shaped object literals and the
 * stored-value walk.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr, SrcLoc } from "../../../../ir/nodes.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { countArgVec } from "../../ic-stats.js";
import { CallIc, DIRECT_MAX } from "../../ic-call.js";
import { icCacheableKey, ReadIc, type IcLocals } from "../../ic-read.js";
import { WriteIc } from "../../ic-write.js";
import { LitShape, litShapeable } from "../../lit-shape.js";
import { BoxIntern } from "../../box-intern.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import {
  NUM_PROTO_METHOD_ARITY,
  OBJECT_PROTO_MEMBERS,
  FUNCTION_PROTO_MEMBERS,
  ARRAY_PROTO_MEMBERS,
  STRING_PROTO_MEMBERS,
  BOOLEAN_PROTO_MEMBERS,
} from "../consts/proto-members.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const dynPropIcPart = {
  /** Is a read of this name the plain own-property read, covered neither by
   * a prototype-member fence table nor by a special member's helper? */
  plainPropName(name: string): boolean {
    return !(
      name === "constructor" ||
      NUM_PROTO_METHOD_ARITY.has(name) ||
      OBJECT_PROTO_MEMBERS.has(name) ||
      ARRAY_PROTO_MEMBERS.has(name) ||
      STRING_PROTO_MEMBERS.has(name) ||
      BOOLEAN_PROTO_MEMBERS.has(name) ||
      FUNCTION_PROTO_MEMBERS.has(name) ||
      name === "__proto__" ||
      name === "caller" ||
      name === "arguments"
    );
  },

  /** The receiver is ALREADY on the stack — dispatches to the closed
   * prototype-member fence tables (protoFenceGetPropHelper) for a name
   * they cover, else the plain keyGet own-property read. Extracted from
   * jsOp:getProp's own case (increment 21 stage B, gate 3) so the
   * Function-eval recognizer's synthesized property reads (e.g. `const
   * {toString} = 1` — the SAME property name resolution the engine
   * would do) share EXACTLY this dispatch rather than a second,
   * possibly-drifting copy of the fence-table list. May throw
   * (a nullish receiver, or the fence itself) — the caller owns the
   * pending check. */
  emitDynGetProp(code: Code, name: string, keepUndefined = false, loc?: SrcLoc, locals?: IcLocals): void {
    if (name === "constructor") {
      code.call(this.ctorGetHelper(keepUndefined, false, loc));
      return;
    }
    if (!this.plainPropName(name)) {
      code.call(this.protoFenceGetPropHelper(name));
      return;
    }
    // U8b: an own-data read through the site's shape cache, where the
    // read has locals to work in (the function being walked, or the
    // caller's walker).
    const ls = locals ?? (code === this.fn?.code ? this.scratchLocals() : undefined);
    if (ls !== undefined && icCacheableKey(name)) {
      this.emitIcGet(code, name, false, ls);
      return;
    }
    this.pushStrLitInto(code, name);
    code.i32Const(0);
    code.call(this.dyn.keyGet());
  },

  /** A dynamic call site's fresh, empty argument vector, left on the stack
   * (counted as arg-vecs in the stats mode, ic-stats.ts). It will hold all
   * that JavaScript passes, unless an adapter makes the call: that one may
   * have been given more (promise/void-resolve.ts). No program is known
   * that needs this: the one adapter with a dynamic call wraps a function
   * with a rest parameter, which never asks, and no `any` gets that type. */
  newArgVec(code: Code): void {
    code.f64Const(0);
    code.call(this.vecs.newLen(this.dynVecInfo()));
    if (this.fn.fn.adapterOf === undefined) this.emitVouchArgs(code);
    countArgVec(code);
  },

  /** U8b: the cached read `recv.key` (ic-read.ts), the receiver box on the
   * stack; leaves keyGet's answer (the caller owns the pending check). */
  emitIcGet(code: Code, key: string, optional: boolean, locals: IcLocals): void {
    this.theReadIc().emitGet(code, key, optional, locals);
  },

  theReadIc(): ReadIc {
    this.readIc ??= new ReadIc(this.dyn, { pushStrLit: (c, v) => this.pushStrLitInto(c, v) });
    return this.readIc;
  },

  /** U8e: the method-call cache and the direct entries (ic-call.ts). */
  callIc(): CallIc {
    this.callIcInst ??= new CallIc(this.dyn, this.theReadIc());
    return this.callIcInst;
  },

  /** U8e: the member lookup of a method call by a literal name, before
   * its arguments (ic-call.ts emitLookup), into a scratch local the caller
   * releases. `found`: the answer of a lookup a suspension in the
   * arguments took out of the call (`%dyn.method`), used as it is. */
  emitMethodLookup(name: string, recv: number, cached: boolean, found?: IrExpr): number {
    const code = this.fn.code;
    const m = this.acquireScratch(this.dyn.dynRef());
    if (found !== undefined) {
      this.walkExpr(found);
      code.localSet(m);
      return m;
    }
    this.callIc().emitLookup(code, name, recv, cached ? this.scratchLocals() : null);
    code.localSet(m);
    this.emitPendingCheck();
    return m;
  },

  /** `%dyn.method`: that lookup as an expression of its own, leaving its
   * answer (null where the call is invoke's to answer). */
  emitSplitMethodLookup(e: Extract<WExpr, { kind: "%dyn.method" }>): void {
    const code = this.fn.code;
    const dynRef = this.dyn.dynRef();
    const recv = this.acquireScratch(dynRef);
    this.walkExpr(e.recv);
    code.localSet(recv);
    const m = this.emitMethodLookup(e.name, recv, true);
    code.localGet(m);
    this.releaseScratch(dynRef, m);
    this.releaseScratch(dynRef, recv);
  },

  /** U8e: `recv.name(...args)` through the call cache (`jsOp callMethod`,
   * `dynInvoke`), the receiver box in local `recv`: the lookup, then the
   * arguments into locals, then the member's direct entry, or an argument
   * vector and invokeFound (asking for a view of the result when
   * `viewResult`). `onString`, when given, emits the answer for a string
   * receiver instead, from the argument locals; `found` is
   * emitMethodLookup's. Leaves the call's answer
   * (the caller owns the pending check). */
  emitCachedCall(args: IrExpr[], name: string, what: string, recv: number, viewResult?: true | "orNew", onString?: (args: readonly number[]) => void, found?: IrExpr): void {
    const code = this.fn.code;
    const dynRef = this.dyn.dynRef();
    const member = this.emitMethodLookup(name, recv, args.length <= DIRECT_MAX, found);
    const locals: number[] = [];
    for (const arg of args) {
      this.walkExpr(arg);
      const a = this.acquireScratch(dynRef);
      code.localSet(a);
      locals.push(a);
    }
    if (onString !== undefined) {
      code.localGet(recv);
      code.structGet(this.dyn.dynT(), DYN_KIND);
      code.i32Const(DK.STR);
      code.i32Eq();
      code.ifResult(dynRef);
      onString(locals);
      code.else_();
    }
    this.emitAskingView(code, viewResult, member, () => this.callIc().emitCall(code, {
      recv,
      member,
      args: locals,
      ls: this.scratchLocals(),
      slow: (c) => {
        const vec = this.acquireScratch(this.dyn.arrRef());
        this.newArgVec(c);
        c.localSet(vec);
        for (const a of locals) {
          c.localGet(vec);
          c.localGet(a);
          c.call(this.dyn.arrPush());
        }
        c.localGet(recv);
        c.localGet(vec);
        this.pushStrLitInto(c, what);
        c.localGet(member);
        c.call(this.callIc().invokeFound(name));
        this.releaseScratch(this.dyn.arrRef(), vec);
      },
    }));
    if (onString !== undefined) code.end();
    for (let i = locals.length - 1; i >= 0; i--) this.releaseScratch(dynRef, locals[i]!);
    this.releaseScratch(dynRef, member);
  },

  /** U8c: a value headed for a dynamic object's entry. A typed number
   * (`jsMarshal` of an f64 that cannot be a slot's undefined) boxes
   * through the small-integer table, a number literal to its constant box
   * (box-intern.ts); anything else walks as usual. */
  walkStoredValue(e: IrExpr): void {
    if (e.kind === "jsMarshal" && e.value.type.kind === "f64") {
      this.boxIntern ??= new BoxIntern(this.dyn);
      if (e.value.kind === "numLit") {
        this.boxIntern.boxConst(this.fn.code, e.value.value);
        return;
      }
      // a slot's undefined (Unit U) crosses through dynFrom's helper
      let fallback: number | null = null;
      const sure = this.isSureValue(e.value as WExpr);
      if (this.undefSlots && !sure && mayBeSlotUndef(e.value as WExpr)) {
        fallback = this.dynFromHelper(e.value.type, e.loc);
        if (fallback === null) {
          this.fn.code.unreachable();
          return;
        }
      }
      this.boxIntern.boxNum(this.fn.code, () => this.walkExpr(e.value), fallback, sure);
      return;
    }
    this.walkExpr(e);
  },

  /** U8c: the write `recv.key = value` (sloppy-mode code's when `sloppy`)
   * through the site's store cache (ic-write.ts): walks the receiver, then
   * the value, then writes; the caller owns the pending check. */
  emitIcSet(key: string, sloppy: boolean, recv: IrExpr, value: IrExpr): void {
    const code = this.fn.code;
    this.writeIc ??= new WriteIc(this.dyn, { pushStrLit: (c, v) => this.pushStrLitInto(c, v) });
    const dynRef = this.dyn.dynRef();
    const objRef = this.dyn.objRef();
    const shRef = this.dyn.shapes.shapeRef();
    const r = this.acquireScratch(dynRef);
    const v = this.acquireScratch(dynRef);
    this.walkExpr(recv);
    code.localSet(r);
    this.walkStoredValue(value);
    code.localSet(v);
    const p = this.acquireScratch(objRef);
    const sh = this.acquireScratch(shRef);
    const i = this.acquireScratch(I32);
    this.writeIc.emitSet(code, key, sloppy, { r, v, p, sh, i });
    this.releaseScratch(I32, i);
    this.releaseScratch(shRef, sh);
    this.releaseScratch(objRef, p);
    this.releaseScratch(dynRef, v);
    this.releaseScratch(dynRef, r);
  },

  /** U8c: a plain dynamic object literal whose keys are all string
   * literals, built through its site's final shape (lit-shape.ts); leaves
   * the payload in local `o`. False (nothing emitted) for any other. */
  emitLitShaped(fields: { key: IrExpr; value: IrExpr }[], o: number): boolean {
    const keys: string[] = [];
    for (const f of fields) {
      // dynObjLit's keys are strings; jsOp objLit's are marshaled strings
      const k = f.key.kind === "jsMarshal" ? f.key.value : f.key;
      if (k.kind !== "strLit") return false;
      keys.push(k.value);
    }
    if (!litShapeable(keys)) return false;
    this.litShape ??= new LitShape(this.dyn, { pushStrLit: (c, v) => this.pushStrLitInto(c, v) });
    this.litShape.emit(this.fn.code, keys, (_c, i) => this.walkStoredValue(fields[i]!.value), o, this.scratchLocals());
    return true;
  },

  /** The current function's scratch pool as cache-read locals. */
  scratchLocals(): IcLocals {
    return { get: (t) => this.acquireScratch(t), put: (t, i) => this.releaseScratch(t, i) };
  },

  /** F1 (increment 21 review): jsOp:getProp's unmodeled-prototype-member
   * fence, memoized PER NAME (like keyGet itself) — S023 is the
   * precedent (the dyn INVOKE surface fences unmodeled (kind, method)
   * pairs at RUNTIME with a plain, catchable Error, never a silent
   * wrong answer); this is the same discipline applied to a PROPERTY
   * READ instead of a method CALL. `name` is compile-time (nodes.ts's
   * jsOp doc), so the CALLER only reaches for this helper when `name`
   * matches at least one of the closed prototype tables (the gate lives
   * at the call site — see jsOp's "getProp" case) — every other getProp
   * call site keeps the plain keyGet() path untouched. 13 of stage A's
   * 14 claimed programs' getProp names never match any table; the 14th,
   * 2086-destructuring-island-globals.ts, DOES — its own "toString"/
   * "toFixed" ARE in NUM_PROTO_METHOD_ARITY, so this helper IS built for
   * both (measured: `%w.jsval.getProp:toString`/`:toFixed` appear in
   * that program's binary) and resolves through the NUM arm's
   * placeholder call below, never the fence — Node-exact output either
   * way, since that arm's whole point is answering the six real
   * placeholders instead of fencing them.
   *
   * Per-kind rule, Node-measured: OBJ checks its OWN entries FIRST
   * (`({toString: 5}).toString` is `5` — an own field shadows the
   * prototype exactly like a real object) via dyn.hasOwn(), which
   * already throws ToObject's fail for a nullish receiver (dead here,
   * OBJ is already confirmed) and answers false for anything genuinely
   * absent. FUNC checks FUNCTION_PROTO_MEMBERS before OBJECT_PROTO_
   * MEMBERS so an override (`toString`) attributes to Function.prototype,
   * not Object.prototype — the same override-ordering ARRAY_PROTO_
   * MEMBERS/STRING_PROTO_MEMBERS already use ahead of OBJECT_PROTO_
   * MEMBERS. The kind-specific table is ALWAYS checked before the
   * generic Object.prototype fallback-fence, for the SAME reason: a
   * name only OBJECT_PROTO_MEMBERS carries (not the kind's own table)
   * still fences as "Object.prototype.<name>", never the kind's own
   * constructor name — round 2's own D3 finding: the NUM arm used to
   * spell "Number.prototype.hasOwnProperty" for a name Number.prototype
   * does not itself carry, wrong; fixed to "Object.prototype.…" like
   * every sibling arm. `length`/canonical indices (ARR/STR) and `name`/
   * `length` (FUNC, S020) stay modeled by keyGet's own arms — the
   * CALLER's gate (jsOp's "getProp" case) already guarantees `name`
   * is never one of those when it reaches this helper, since none of
   * them are members of any table here; asserting it again per-kind
   * inside this per-NAME-specialized helper would be dead code (the
   * check's own name is a compile-time constant that can never equal
   * "length"/"name" for an instance built under a table name — round 2's
   * D8, the same unforced-code class the prologue-2 deletion already
   * caught). A table hit that survives all of the above throws the
   * S023-style fence; nothing left over reaches keyGet's own catch-all
   * "undefined" WRONG — that undefined is Node-exact for every name
   * this helper does not table. */
  protoFenceGetPropHelper(name: string): number {
    const hit = this.protoFenceGetPropFns.get(name);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef], [dynRef]), `%w.jsval.getProp:${name}`);
    this.protoFenceGetPropFns.set(name, idx);
    const w = this.newWalker(1);
    const c = w.c;
    const k = this.wlocal(w, I32);
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localSet(k);
    const fence = (ctor: string): void => {
      this.emitFenceFatal(c, (x) => {
        this.pushStrLitInto(x, `'${ctor}.prototype.${name}' on an island value is not supported yet`);
      }, null);
      c.refNull(dynT);
      c.return_();
    };
    const fallback = (): void => {
      c.localGet(0);
      this.pushStrLitInto(c, name);
      c.i32Const(0);
      c.call(this.dyn.keyGet());
      c.return_();
    };
    const numArity = NUM_PROTO_METHOD_ARITY.get(name);
    // "__proto__" (review round 3, R1): an ACCESSOR on Object.prototype,
    // never function-valued, so it cannot live in OBJECT_PROTO_MEMBERS
    // (which promises function-valued members only) without lying about
    // that table's own contract — it fences on EVERY kind, attributed
    // "Object.prototype.__proto__" exactly like a tabled Object.prototype
    // name would, via this OR rather than table membership.
    const isObjectFence = OBJECT_PROTO_MEMBERS.has(name) || name === "__proto__";
    // "caller"/"arguments" (R2): Function.prototype's own THROWING
    // accessors (strict mode) — real, Node-measured, reachable members
    // this tier does not model; excluded from FUNCTION_PROTO_MEMBERS for
    // the same function-valued-only reason __proto__ is excluded from
    // OBJECT_PROTO_MEMBERS, fenced the same way, FUNC-only (Number/
    // String/etc. genuinely have no "caller" anywhere on their chain, so
    // those kinds correctly fall to fallback() below, Node-exact).
    const isFunctionFence = FUNCTION_PROTO_MEMBERS.has(name) || name === "caller" || name === "arguments";

    c.localGet(k);
    c.i32Const(DK.NUM);
    c.i32Eq();
    c.ifVoid();
    if (numArity !== undefined) {
      c.call(this.nativeMethodPlaceholderHelper(name, numArity));
      c.return_();
    } else if (isObjectFence) {
      fence("Object");
    } else {
      fallback();
    }
    c.end();

    c.localGet(k);
    c.i32Const(DK.BOOL);
    c.i32Eq();
    c.ifVoid();
    if (BOOLEAN_PROTO_MEMBERS.has(name)) fence("Boolean");
    else if (isObjectFence) fence("Object");
    else fallback();
    c.end();

    c.localGet(k);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.ifVoid();
    if (STRING_PROTO_MEMBERS.has(name)) fence("String");
    else if (isObjectFence) fence("Object");
    else fallback();
    c.end();

    c.localGet(k);
    c.i32Const(DK.ARR);
    c.i32Eq();
    c.ifVoid();
    if (ARRAY_PROTO_MEMBERS.has(name)) fence("Array");
    else if (isObjectFence) fence("Object");
    else fallback();
    c.end();

    c.localGet(k);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    if (isObjectFence) {
      c.localGet(0);
      this.pushStrLitInto(c, name);
      c.call(this.dyn.hasOwn());
      c.ifVoid();
      fallback();
      c.end();
      fence("Object");
    } else {
      fallback();
    }
    c.end();

    c.localGet(k);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    if (isFunctionFence) fence("Function");
    else if (isObjectFence) fence("Object");
    else fallback();
    c.end();

    // Everything else (UNDEF/NULL/BYTES/PROMISE/HANDLE): plain keyGet,
    // which owns the nullish-receiver throw itself (unchanged).
    fallback();

    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    plainPropName: (typeof dynPropIcPart)["plainPropName"];
    emitDynGetProp: (typeof dynPropIcPart)["emitDynGetProp"];
    newArgVec: (typeof dynPropIcPart)["newArgVec"];
    emitIcGet: (typeof dynPropIcPart)["emitIcGet"];
    theReadIc: (typeof dynPropIcPart)["theReadIc"];
    callIc: (typeof dynPropIcPart)["callIc"];
    emitMethodLookup: (typeof dynPropIcPart)["emitMethodLookup"];
    emitSplitMethodLookup: (typeof dynPropIcPart)["emitSplitMethodLookup"];
    emitCachedCall: (typeof dynPropIcPart)["emitCachedCall"];
    walkStoredValue: (typeof dynPropIcPart)["walkStoredValue"];
    emitIcSet: (typeof dynPropIcPart)["emitIcSet"];
    emitLitShaped: (typeof dynPropIcPart)["emitLitShaped"];
    scratchLocals: (typeof dynPropIcPart)["scratchLocals"];
    protoFenceGetPropHelper: (typeof dynPropIcPart)["protoFenceGetPropHelper"];
  }
}
