/* Assembler part: classes. Classes as values and their constructor
 * thunks, virtual dispatch slots, the class layout and checked
 * downcasts, field reads, allocation, and the fields' initial values.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType, SrcLoc } from "../../../../ir/nodes.js";
import type { ClassMeta, VtSlot } from "../../../shared/class-graph.js";
import { ERR_IR_FIELDS, type ClassInfo } from "../../classes.js";
import { emitInInterval } from "../../union-classes.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { WFunction } from "../../smb/wir.js";
import { valKey } from "../code-helpers.js";
import { EQ_HEAP } from "../consts/layout.js";
import type { CalleeCheck } from "../errors/unwound.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const classesLayoutPart = {
  /** A classval's wasm shape: the (closure, thunk) pair its construct
   * call goes through, the classobj struct, and the ABI key both are
   * interned under. Null (refusal recorded) when the class has no
   * representation. */
  classValInfo(
    className: string,
    loc: SrcLoc | undefined,
    soft: boolean,
  ): { info: ClassInfo; objT: number; thunk: { clos: number; fn: number } } | null {
    const info = this.classes.info(className, loc, soft);
    if (info === null) return null;
    const ctorName = `%${className}.constructor`;
    const ctorFn = this.funcByName.get(ctorName) ?? this.mod.functions.find((f) => f.name === ctorName);
    if (ctorFn === undefined) {
      if (!soft) this.refuse("classval:no-ctor", loc);
      return null;
    }
    // The thunk's RESULT is the hierarchy root's struct, not the class's:
    // the classobj type is shared by every class a classval can hold, so
    // its thunk field has one type, and the root is the type they all
    // agree on. newValue casts back down to its own static class.
    const rootInfo = this.classes.info(info.meta.root.def.name, loc, soft);
    if (rootInfo === null) return null;
    const params = ctorFn.params.slice(1).map((p) => this.mapTypeSoft(p.type));
    const thunk = this.closPairFor(params, [this.classes.ref(rootInfo)]);
    const abiKey = params.map(valKey).join(",");
    const objT = this.classes.classObjType(info.meta, abiKey, thunk.fn, this.strRef);
    return { info, objT, thunk };
  },

  /** The slot type of a class value whose class has no representation (one
   * named only as a type). No such value exists, but slots of the type do:
   * a union's payload, an array's element, a parameter. It is a reference
   * because every class value is: whatever compares, hashes or tests one for
   * undefined takes a reference, and an i32 there was no valid module. */
  noClassRef(): ValType {
    this.noClassType ??= this.mb.openStructType("%noClass", []);
    return { kind: "ref", nullable: true, typeIndex: this.noClassType };
  },

  /** `%w.ctor.<C>` — allocate, run the constructor, hand the instance
   * back. The construct half of `new` behind the thunk ABI, so a class
   * VALUE builds exactly what `new C(...)` builds. No pending check: the
   * newValue site owns that, and an unwinding constructor simply leaves
   * the instance for the caller's check to discard. */
  ctorThunk(className: string, info: ClassInfo, thunk: { clos: number; fn: number }): number {
    const cached = this.ctorThunks.get(className);
    if (cached !== undefined) return cached;
    const ctor = this.ctorOf(className);
    const idx = this.mb.declareFunc(thunk.fn, `%w.ctor.${className}`);
    this.ctorThunks.set(className, idx);
    const c = new Code();
    const argc = ctor.fn.params.length - 1; // params after `this`
    const self = 1 + argc; // one local past the declared parameters
    this.emitAlloc(c, className, info);
    c.localSet(self);
    c.refNull(this.fnClosPair(ctor.fn).clos);
    c.localGet(self);
    for (let i = 1; i <= argc; i++) c.localGet(i);
    c.call(ctor.index);
    c.localGet(self);
    this.mb.setBody(idx, [this.classes.ref(info)], c.bytes());
    this.mb.declareFuncRef(idx);
    return idx;
  },

  /** How is constructing through a class value checked? The dynamic class is
   * any descendant of the static one, so the answer covers the whole
   * subtree — may-throw.ts's newValue arm takes the same wide cover. */
  checkOfNewValue(className: string): CalleeCheck {
    // The STATIC class's meta, not meta.root: a classval holds that class
    // or a descendant, so its own subtree is exactly the cover needed.
    const staticMeta = this.classes.meta(className);
    if (staticMeta === undefined) return "pending";
    const found = new Set<CalleeCheck>();
    const walk = (m: typeof staticMeta): void => {
      found.add(this.checkOfFunction(`%${m.def.name}.constructor`));
      m.children.forEach(walk);
    };
    walk(staticMeta);
    return found.has("pending") ? "pending" : found.has("unwound") ? "unwound" : "none";
  },

  /** The class object global, filled on first evaluation. */
  emitClassObj(className: string, loc: SrcLoc | undefined): boolean {
    const cv = this.classValInfo(className, loc, false);
    if (cv === null) return false;
    const code = this.fn.code;
    const objRef: ValType = { kind: "ref", nullable: true, typeIndex: cv.objT };
    let g = this.classObjGlobals.get(className);
    if (g === undefined) {
      g = this.mb.addGlobal(objRef, true, (w) => {
        w.u8(0xd0);
        w.sleb(cv.objT);
      });
      this.classObjGlobals.set(className, g);
    }
    const thunkIdx = this.ctorThunk(className, cv.info, cv.thunk);
    const interval = this.classes.classObjInterval(cv.info.meta);
    const jsName = cv.info.meta.def.jsName ?? "";
    code.globalGet(g);
    code.refIsNull();
    this.openIf();
    code.i32Const(interval.pre);
    code.i32Const(interval.post);
    code.refFunc(thunkIdx);
    this.pushStrLit(jsName);
    code.structNew(cv.objT);
    code.globalSet(g);
    this.close();
    code.globalGet(g);
    return true;
  },

  /** A slot's (closure, func) type pair. The `this` parameter is the
   * DECLARER's — not `slot.fn`'s, which for an ABSTRACT declarer is some
   * concrete descendant's function and would spell a narrower receiver. */
  vtSlotPair(slot: VtSlot): { clos: number; fn: number } {
    const recv: IrType = { kind: "object", className: slot.declarer.def.name };
    const params = [
      this.mapTypeSoft(recv),
      ...slot.fn.params.slice(1).map((p) => this.mapTypeSoft(p.type)),
    ];
    const results = slot.fn.returnType.kind === "void" ? [] : [this.mapTypeSoft(slot.fn.returnType)];
    return this.closPairFor(params, results);
  },

  /** What `impl` stores in `slot`: the method function itself when its
   * own func type already IS the slot's (impl declares the slot), an
   * adapter otherwise. Null when the method has no reachable function —
   * see ClassBuilder.vtGlobal for why that slot is unreachable too. */
  vtSlotEntry(slot: VtSlot, impl: ClassMeta): number | null {
    const name = `%${impl.def.name}.${slot.method}`;
    const fn = this.funcByName.get(name);
    const index = this.funcIndexByName.get(name);
    if (fn === undefined || index === undefined) return null;
    const slotPair = this.vtSlotPair(slot);
    if (this.fnClosPair(fn).fn === slotPair.fn) {
      this.mb.declareFuncRef(index);
      return index;
    }
    const key = `${name}@${slot.declarer.def.name}`;
    const cached = this.vtAdapters.get(key);
    if (cached !== undefined) return cached;
    const implInfo = this.classInfo(impl.def.name, fn.loc);
    if (implInfo === null) return null;
    // The adapter wears the SLOT's type, narrows `this`, and calls the
    // implementation directly. The incoming closure is dead either way —
    // a method is never a closure value, so a direct call's null closure
    // is what the callee expects (the `call` arm passes the same).
    const adapter = this.mb.declareFunc(slotPair.fn, `%w.vadapt.${impl.def.name}.${slot.method}`);
    this.vtAdapters.set(key, adapter);
    const c = new Code();
    c.refNull(this.fnClosPair(fn).clos);
    c.localGet(1);
    c.refCast(implInfo.struct);
    for (let i = 2; i <= fn.params.length; i++) c.localGet(i);
    c.call(index);
    this.mb.setBody(adapter, [], c.bytes());
    this.mb.declareFuncRef(adapter);
    return adapter;
  },

  /** A class's emitted shape, or null with the refusal recorded. The
   * builtin error classes never arrive: mapType answers errT for them
   * before anything here runs (classes.ts's header). */
  classInfo(className: string, loc: SrcLoc | undefined): ClassInfo | null {
    return this.classes.info(className, loc, false);
  },

  /** The class instance on the stack as `to`: the run-time class decides,
   * never the layout (a sibling with the same fields would pass a cast),
   * and an instance of another class stops by name (SEMANTICS.md S122).
   * The slot's undefined passes through (S119). */
  emitCheckedDowncast(from: ClassInfo, to: ClassInfo, toName: string, loc: SrcLoc | undefined, stop?: { code: string; message: string } | null): void {
    const code = this.fn.code;
    const t: ValType = { kind: "ref", nullable: true, typeIndex: from.struct };
    const v = this.acquireScratch(t);
    const pre = this.acquireScratch(I32);
    code.localTee(v);
    code.refIsNull();
    code.i32Eqz();
    this.openIf();
    code.localGet(v);
    emitInInterval(code, this.classes.ci(), from, to, pre);
    code.i32Eqz();
    this.openIf();
    const at = this.fenceSiteTag(loc);
    if (stop) this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, stop.message), `${stop.code}${at}`);
    else {
      this.emitFenceFatal(
        code,
        (c) => this.pushStrLitInto(c, `a value narrowed or asserted to class '${toName}' is an instance of another class (a write the checker did not track, such as one inside a called function, replaced it, or the assertion was false — SEMANTICS.md S122)`),
        `SC1100${at}`,
      );
    }
    this.close();
    this.close();
    code.localGet(v);
    code.refCastNull(to.struct);
    this.releaseScratch(I32, pre);
    this.releaseScratch(t, v);
  },

  /** One field's struct slot, with the field's DECLARED type gated. That
   * gate is load-bearing: a field the tier cannot represent still OCCUPIES
   * a slot (the soft map's placeholder — classes.ts's header), and this
   * is the only thing between that placeholder and an emitted access. */
  classField(
    className: string,
    field: string,
    loc: SrcLoc | undefined,
  ): { info: ClassInfo; index: number; type: IrType } | null {
    const info = this.classInfo(className, loc);
    if (info === null) return null;
    const index = info.fieldIndex.get(field);
    const type = info.fieldType.get(field);
    if (index === undefined || type === undefined) {
      throw new Error(`wasm emitter bug: unknown field ${field} on class ${className}`);
    }
    if (this.mapType(type, loc) === null) return null;
    return { info, index, type };
  },

  /** The allocation half of `new C(...)`, onto an explicit buffer: the
   * class's vtable global into `vt` on a hierarchy member, then one seed
   * per flattened field, then struct.new. Shared with the construct
   * THUNK, which is built outside any IR function and so cannot reach
   * `this.fn.code` — the two must allocate identically or a class built
   * through a class value would differ from one built with `new`. */
  emitAlloc(c: Code, className: string, info: ClassInfo): void {
    if (info.meta.hierarchy) c.globalGet(this.classes.vtGlobal(className));
    if (info.idh !== undefined) c.i32Const(0); // the identity-hash slot (object keys)
    if (info.level !== undefined) c.i32Const(0); // S156: the integrity level (extensible)
    for (let n = info.spill ?? 0; n > 0; n--) c.i32Const(0); // S156: its spill words (nothing present)
    if (info.copyOrigin !== undefined) {
      c.i32Const(0); // S083: no copy yet
      c.refNull(EQ_HEAP);
    }
    if (this.classes.emitterRooted(className)) {
      // The ScrEmitter prefix past `vt` (nodes.ts:945-957): the registry
      // starts absent (lazily allocated on first .on()/setMaxListeners()
      // — events.ts's regEnsure), the display name is this CONCRETE
      // class's own JS-visible spelling, stamped once and immutable.
      c.refNull(this.eventsRegType());
      this.pushStrLitInto(c, className.startsWith("%") ? className.slice(1) : className);
    }
    if (this.classes.streamRooted(className)) {
      // The stream-state prefix's own field (nodes.ts:960-973): starts
      // absent, lazily allocated on first touch (streamb/tick.ts's stateEnsure)
      // exactly like the emitter registry just above.
      c.refNull(this.streamStateType());
    }
    // GH #146: an error-rooted class carries errT's encoding slot right
    // after %Error's IR fields (classes.ts plan), null until it crosses.
    const errRooted = this.classes.errorRooted(className);
    info.meta.def.fields.forEach((f, i) => {
      if (errRooted && i === ERR_IR_FIELDS) {
        c.refNull(EQ_HEAP);
        if (this.idKeys) c.i32Const(0); // ERR_IDH (object keys)
      }
      this.emitFieldSeed(c, f.type);
    });
    if (errRooted && info.meta.def.fields.length === ERR_IR_FIELDS) {
      c.refNull(EQ_HEAP);
      if (this.idKeys) c.i32Const(0); // ERR_IDH (object keys)
    }
    c.structNew(info.struct);
  },

  /** A class's constructor function. Every class reaches the IR with one
   * — the frontend desugars default constructors, field initializers and
   * parameter properties into it — so both ways of not finding it are
   * bugs, and they are DIFFERENT bugs: absent from the module means the
   * frontend stopped desugaring, present but undeclared means a
   * reachability edge went missing. Neither may fall through, which
   * would hand back an instance no initializer ever ran over. */
  ctorOf(className: string): { name: string; fn: WFunction; index: number } {
    const name = `%${className}.constructor`;
    const fn = this.funcByName.get(name);
    const index = this.funcIndexByName.get(name);
    if (fn === undefined || index === undefined) {
      throw new Error(
        this.mod.functions.some((f) => f.name === name)
          ? `wasm emitter bug: ${name} is in the module but was never declared reachable`
          : `wasm emitter bug: new ${className} with no ${name} in the module`,
      );
    }
    return { name, fn, index };
  },

  /** One field's value inside `struct.new`: the zero of its
   * representation, EXCEPT a field whose union admits undefined, which
   * starts at the interned undefined arm. `undefined` is what JS reads
   * back from a field no constructor has assigned yet — and a base
   * constructor's virtual call really can observe a derived field that
   * early — while a null there would trap the first union helper to
   * touch it. */
  emitFieldSeed(c: Code, t: IrType): void {
    const code = c;
    if (t.kind === "dyn" || t.kind === "jsval") {
      // Same reasoning as the undefined-armed union below, one layer down:
      // `undefined` is what JS reads from an unassigned field, and a null box
      // would trap the first kind read to touch it. jsval ≡ dyn (increment
      // 21): a declared-but-unassigned `any` class field reads as the
      // engine's own undefined on a fresh instance (Node's answer, and the
      // native island's — the C runtime's island seeded the SAME undefined
      // cell) — this arm was previously MISSING (jsval fell through to the
      // generic mapTypeSoft ref default, `ref.null`, a raw null the first
      // read through it would trap on). Unreachable until stage B's coercion
      // ops opened a real end-to-end path through a program with both an
      // unassigned `any` field AND a consuming jsOp
      // (1587-any-field-unassigned.ts: `String(h.x)` before `fill()` runs) —
      // caught by an actual compile+run+diff against Node, not by tsc or a
      // code read.
      code.globalGet(this.dyn.undefinedGlobal());
      return;
    }
    if (t.kind === "union") {
      code.globalGet(this.unions.undefGlobal());
      return;
    }
    if (t.kind === "string") {
      // A null FLAT string: valid in a string-value field and in the
      // builtin error prefix's flat name/message/%code slots alike.
      code.refNull(this.strType);
      return;
    }
    const soft = this.mapTypeSoft(t);
    switch (soft.kind) {
      case "f64":
        code.f64Const(0);
        return;
      case "i64":
        code.i64Const(0n);
        return;
      case "ref":
        code.refNull(soft.typeIndex);
        return;
      default:
        code.i32Const(0);
        return;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    classValInfo: (typeof classesLayoutPart)["classValInfo"];
    noClassRef: (typeof classesLayoutPart)["noClassRef"];
    ctorThunk: (typeof classesLayoutPart)["ctorThunk"];
    checkOfNewValue: (typeof classesLayoutPart)["checkOfNewValue"];
    emitClassObj: (typeof classesLayoutPart)["emitClassObj"];
    vtSlotPair: (typeof classesLayoutPart)["vtSlotPair"];
    vtSlotEntry: (typeof classesLayoutPart)["vtSlotEntry"];
    classInfo: (typeof classesLayoutPart)["classInfo"];
    emitCheckedDowncast: (typeof classesLayoutPart)["emitCheckedDowncast"];
    classField: (typeof classesLayoutPart)["classField"];
    emitAlloc: (typeof classesLayoutPart)["emitAlloc"];
    ctorOf: (typeof classesLayoutPart)["ctorOf"];
    emitFieldSeed: (typeof classesLayoutPart)["emitFieldSeed"];
  }
}
