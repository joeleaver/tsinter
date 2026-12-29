/* Assembler part: Map, Set, WeakMap and WeakSet method and property
 * dispatch, and the weak-key check behind WeakMap.set / WeakSet.add.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { WEAK_MAP_KEY_MSG, WEAK_SET_MSG, type IrExpr } from "../../../../ir/nodes.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import type { MapInfo } from "../../maps.js";
import { I32 } from "../../module.js";
import { readMissing } from "../undef/present.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const opsMapSetPart = {
  /** Map method/property dispatch. Receiver first, then arguments in
   * source order (arrIntrinsic's convention). Only a weak collection's
   * `set` and `add` throw, by the test emitWeakSet writes itself, so
   * nothing here ever needs a pending-exception check. */
  emitMapIntrinsic(e: Extract<IrExpr, { kind: "mapIntrinsic" }>): void {
    const code = this.fn.code;
    const rt = e.receiver.type;
    if (rt.kind !== "map") throw new Error("mapIntrinsic on a non-map receiver");
    const info = this.mapInfoFor(rt, e.loc, false);
    if (info === null) {
      code.unreachable();
      return;
    }
    switch (e.method) {
      case "size":
        this.walkExpr(e.receiver);
        code.call(this.maps.size(info));
        return;
      case "clear":
        this.walkExpr(e.receiver);
        code.call(this.maps.clear(info));
        return;
      case "has":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.has(info));
        return;
      case "delete":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.deleteM(info));
        return;
      case "set":
        if (e.checked !== undefined || (rt.weak === true && (rt.key.kind === "dyn" || rt.key.kind === "jsval"))) {
          this.emitWeakSet(info, e.receiver, e.args[0]!, e.args[1]!, WEAK_MAP_KEY_MSG);
          return;
        }
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.maps.set(info));
        return;
      case "iterCount":
        this.walkExpr(e.receiver);
        code.call(this.maps.iterCount(info));
        return;
      case "iterLive":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.iterLive(info));
        return;
      case "iterKey":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.iterKey(info));
        return;
      case "iterValue":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.iterValue(info));
        return;
      case "iterEnter":
        this.walkExpr(e.receiver);
        code.call(this.maps.iterEnter(info));
        return;
      case "iterExit":
        this.walkExpr(e.receiver);
        code.call(this.maps.iterExit(info));
        return;
      case "get": {
        // Type-directed union construction: get's result is `V |
        // undefined`. WasmGC's multi-value `get` (found, val) plus real
        // GC (no retain to skip on a miss) simplify the C reference's
        // three-way representation split (union-reuse / scalar-out-param
        // / ref-null-sentinel) down to TWO cases here, not one — an
        // earlier draft dropped the union-reuse case as an unneeded
        // optimization, which was WRONG: when V is ITSELF union-typed,
        // `unionArmTag(e.type.unionId, rt.value)` can never succeed —
        // rt.value is a WHOLE UNION, never one arm of itself — so this
        // case is REQUIRED for correctness, not merely an optimization
        // (increment-17 stage-A finding, corpus program
        // 523-map-ref-values.ts: `Map<string, string | undefined>`).
        //
        // The stored box moves into the result union as it is, undefined
        // included: undefined has one box in every union (unions.ts's
        // header), so a stored `ms[9]!` reads as this result's undefined.
        //
        // e.type.unionId does NOT generally equal rt.value.unionId (an
        // earlier version of this comment claimed it did — measured
        // FALSE via --emit-ir on `Map<string, A | B>` with A|B carrying
        // no undefined arm of their own: two DISTINCT IrUnionDefs exist,
        // u0 = A|B and u1 = A|B|undefined). Reusing the stored box is
        // sound anyway, for two INDEPENDENT reasons that both have to
        // hold:
        //   1. Canonical arm order guarantees u0's arms are a PREFIX of
        //      u1's arms in the SAME relative order (undefined sorts
        //      LAST, nodes.ts's IrUnionDef contract) — so a given tag
        //      number means the same logical arm in both unions. Without
        //      this, reusing the box would misread the tag regardless of
        //      wasm-level type safety.
        //   2. WasmGC struct types canonicalize STRUCTURALLY at the
        //      engine level (isorecursive equivalence, GC MVP) — but ONLY
        //      PER RECURSION GROUP, so this needs one more fact to be
        //      airtight: every `armStruct`/`unionArmStruct` call is a
        //      SINGLETON group (it is only ever reached from `unionWrap`
        //      during body-walking, never from inside the one
        //      `beginRecGroup`/`endRecGroup` span this codebase opens —
        //      `resolveRecGroup`'s record/class SCC resolution, which
        //      only calls `mapTypeSoft` for field types — see unions.ts's
        //      `armStruct` doc for the full argument). Two SINGLETON
        //      entries with identical field layout and supertype are ONE
        //      runtime type no matter which type-section index or
        //      author-side key (`union:<unionId>:<tag>`) declared them.
        //      u0's tag-N arm struct and u1's tag-N arm struct are both
        //      exactly `{ tag: i32, payload: <same payload type> }`
        //      subtyping the one shared union base — so a `ref.cast`
        //      against EITHER declaration succeeds on a value built under
        //      the OTHER. Confirmed by inspecting the emitted module (a
        //      struct declared at one type-section index reads back
        //      through a `ref.cast` naming a DIFFERENT index) and by
        //      running the `A | B` case above end-to-end against Node.
        //      Were an arm struct ever interned INSIDE an open span, it
        //      would compare as a member of that whole multi-entry group
        //      instead, and this reuse would very likely break.
        //   unions.ts's own "two unions' arms never intern one type"
        //   comment predates this finding and is corrected alongside it.
        // A dyn-valued map (a value shared with dynamic code): the miss is
        // the dyn undefined itself.
        if (rt.value.kind === "dyn" && e.type.kind === "dyn") {
          this.walkExpr(e.receiver);
          this.walkExpr(e.args[0]!);
          code.call(this.maps.get(info));
          const val = this.acquireScratch(info.valVal);
          code.localSet(val);
          this.openIfResult(info.valVal);
          code.localGet(val);
          code.else_();
          code.globalGet(this.dyn.undefinedGlobal());
          this.close();
          this.releaseScratch(info.valVal, val);
          return;
        }
        if (e.type.kind !== "union") throw new Error("map get result is not a union");
        const undefTag = this.undefinedArmTag(e.type.unionId);
        if (undefTag < 0) throw new Error("map get union lacks its undefined arm");
        if (rt.value.kind === "union") {
          this.walkExpr(e.receiver);
          this.walkExpr(e.args[0]!);
          code.call(this.maps.get(info));
          const val = this.acquireScratch(info.valVal);
          code.localSet(val);
          const found = this.acquireScratch(I32);
          code.localSet(found);
          code.localGet(found);
          this.openIfResult(this.unions.baseRef());
          code.localGet(val);
          code.else_();
          code.globalGet(this.unions.undefGlobal());
          this.close();
          this.releaseScratch(I32, found);
          this.releaseScratch(info.valVal, val);
          return;
        }
        // V is not itself a union: e.type is V's arms plus a freshly
        // appended undefined arm — wrap the retrieved value into e.type's
        // OWN arm struct on a hit.
        const valueTag = this.unionArmTag(e.type.unionId, rt.value);
        if (valueTag < 0) throw new Error("map get union lacks its value arm");
        const armSt = this.unionArmStruct(e.type.unionId, valueTag, e.loc);
        if (armSt === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.get(info));
        const val = this.acquireScratch(info.valVal);
        code.localSet(val);
        const found = this.acquireScratch(I32);
        code.localSet(found);
        code.localGet(found);
        // Unit U (SEMANTICS.md S119): a value slot holding its kind's
        // undefined (`map.set(k, xs[9])`) answers the get's undefined arm
        // — Node's undefined either way — never a value arm wrapping it.
        if (this.undefSlots) {
          this.openIfResult(I32);
          code.localGet(val);
          this.emitIsUndefOnStack(rt.value);
          code.i32Eqz();
          code.else_();
          code.i32Const(0);
          this.close();
        }
        this.openIfResult(this.unions.baseRef());
        code.i32Const(valueTag);
        code.localGet(val);
        code.structNew(armSt);
        code.else_();
        code.globalGet(this.unions.undefGlobal());
        this.close();
        this.releaseScratch(I32, found);
        this.releaseScratch(info.valVal, val);
        return;
      }
      default: {
        const rest: never = e.method;
        this.refuse(`mapIntrinsic:${rest as string}`, e.loc);
        code.unreachable();
      }
    }
  },

  /** Set method/property dispatch — mirrors emitMapIntrinsic's shape over
   * the OVERLAPPING method-name set (has/delete/size/clear/iterCount/
   * iterLive/iterKey/iterEnter/iterExit share MapBuilder helpers
   * directly, since a Set's underlying MapInfo IS a Map's whenever their
   * keys agree — the "ONE representation" thesis, maps.ts's header).
   * `add` is `set` with the value pinned to the constant f64 0; `toArray`
   * has no Map counterpart (Map has no bulk-drain method). */
  /** WeakMap.set / WeakSet.add over a dynamic key (docs/design/
   * object-keys.md) or a symbol that may be missing (its slot's undefined,
   * SEMANTICS.md S119): a key that is not an object throws Node's TypeError
   * (after every operand evaluated, Node's order); get/has/delete simply
   * miss. `value` null: a WeakSet (the set's constant value). */
  emitWeakSet(info: MapInfo, recv: IrExpr, key: IrExpr, value: IrExpr | null, message: string): void {
    const code = this.fn.code;
    const mr = this.maps.mapRef(info);
    const R = this.acquireScratch(mr);
    const K = this.acquireScratch(info.keyVal);
    const V = value === null ? -1 : this.acquireScratch(info.valVal);
    this.walkExpr(recv);
    code.localSet(R);
    this.walkExpr(key);
    code.localSet(K);
    if (value !== null) {
      this.walkExpr(value);
      code.localSet(V);
    }
    code.localGet(K);
    if (key.type.kind === "symbol") code.refIsNull();
    else {
      code.call(this.keyWeakOkFn());
      code.i32Eqz();
    }
    this.openIf();
    if (key.type.kind === "symbol") this.emitMissingGate(message);
    this.emitSetCellError(code, "%TypeError", "TypeError", (c) => this.pushStrLitInto(c, message), null);
    this.emitUnwind();
    this.close();
    if (!this.checksCalls) {
      // (`early` receivers, backend/shared/missing/late-stops.ts)
      code.localGet(R);
      code.refIsNull();
      this.openIf();
      code.call(this.missingStop(readMissing(value === null ? "add" : "set")));
      code.unreachable();
      this.close();
    }
    code.localGet(R);
    code.localGet(K);
    if (value !== null) code.localGet(V);
    else code.f64Const(0);
    code.call(this.maps.set(info));
    if (value !== null) this.releaseScratch(info.valVal, V);
    this.releaseScratch(info.keyVal, K);
    this.releaseScratch(mr, R);
  },

  /** `%w.key.weakOk(d)` — can this dynamic value be a weak key (an object
   * or function; never a primitive, null or undefined)? */
  keyWeakOkFn(): number {
    return this.keyFn("weakOk", [this.dyn.dynRef()], [I32], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(this.dyn.dynT(), DYN_KIND);
      c.localTee(1);
      c.i32Const(DK.NULL);
      c.i32Ne();
      for (const k of [DK.BOOL, DK.NUM, DK.STR, DK.UNDEF]) {
        c.localGet(1);
        c.i32Const(k);
        c.i32Ne();
        c.i32And();
      }
    });
  },

  emitSetIntrinsic(e: Extract<IrExpr, { kind: "setIntrinsic" }>): void {
    const code = this.fn.code;
    const rt = e.receiver.type;
    if (rt.kind !== "set") throw new Error("setIntrinsic on a non-set receiver");
    const info = this.mapInfoFor(rt, e.loc, false);
    if (info === null) {
      code.unreachable();
      return;
    }
    switch (e.method) {
      case "size":
        this.walkExpr(e.receiver);
        code.call(this.maps.size(info));
        return;
      case "clear":
        this.walkExpr(e.receiver);
        code.call(this.maps.clear(info));
        return;
      case "has":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.has(info));
        return;
      case "delete":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.deleteM(info));
        return;
      case "add":
        if (e.checked !== undefined || (rt.weak === true && (rt.elem.kind === "dyn" || rt.elem.kind === "jsval"))) {
          this.emitWeakSet(info, e.receiver, e.args[0]!, null, WEAK_SET_MSG);
          return;
        }
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.f64Const(0);
        code.call(this.maps.set(info));
        return;
      case "iterCount":
        this.walkExpr(e.receiver);
        code.call(this.maps.iterCount(info));
        return;
      case "iterLive":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.iterLive(info));
        return;
      case "iterKey":
        this.walkExpr(e.receiver);
        this.walkExpr(e.args[0]!);
        code.call(this.maps.iterKey(info));
        return;
      case "iterEnter":
        this.walkExpr(e.receiver);
        code.call(this.maps.iterEnter(info));
        return;
      case "iterExit":
        this.walkExpr(e.receiver);
        code.call(this.maps.iterExit(info));
        return;
      case "toArray": {
        if (e.type.kind !== "array") throw new Error("set toArray result is not an array");
        const vecInfo = this.vecInfoFor(e.type, e.loc);
        if (vecInfo === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.receiver);
        code.call(this.maps.toArray(info, vecInfo.struct, vecInfo.bufType));
        return;
      }
      default: {
        const rest: never = e.method;
        this.refuse(`setIntrinsic:${rest as string}`, e.loc);
        code.unreachable();
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitMapIntrinsic: (typeof opsMapSetPart)["emitMapIntrinsic"];
    emitWeakSet: (typeof opsMapSetPart)["emitWeakSet"];
    keyWeakOkFn: (typeof opsMapSetPart)["keyWeakOkFn"];
    emitSetIntrinsic: (typeof opsMapSetPart)["emitSetIntrinsic"];
  }
}
