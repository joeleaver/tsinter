/* Assembler part: the type-directed JSON serializers. `JSON.stringify(v)`
 * compiles to a walker chosen by v's STATIC type (C's sc_jw_* family):
 * the interned per-type helper, its body, and the queries for whether a
 * type or shape can take part in a reference cycle.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, isUnitType, typeKey } from "../../../../ir/nodes.js";
import { jsonQuote } from "../../json.js";
import { UNDEF_BOOL, UNDEF_UNION_TAG } from "../../undef.js";
import { I32 } from "../../module.js";
import { boxTag } from "../../unions.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const jsonWritePart = {
  /** Can a VALUE of this type take part in a reference cycle the
   * stringify walk would traverse?
   *
   * THIS IS NOT THE REC-GROUP SCC, and the difference is load-bearing. A
   * rec group asks which structs embed each other, so a union field ends
   * the walk — every union value is a ref to one shared base. A CYCLE
   * asks which values can point back, and a union arm carries a payload
   * like any other reference: `interface L { next: L | null }` needs no
   * rec group at all and still builds cycles (`a.next = b; b.next = a`),
   * which Node reports as a circular structure. C draws the same line —
   * its `traceAdapterC` answers non-null for a traced UNION — and the
   * corpus program's chain-with-ellipsis case is exactly this shape. */
  jsonCyclic(t: IrType): boolean {
    switch (t.kind) {
      case "record":
        return this.jsonCyclicShape(t.shapeId);
      case "array":
        return this.jsonCyclic(t.elem);
      case "union":
        return this.unionDef(t.unionId).arms.some((a) => this.jsonCyclic(a));
      default:
        return false;
    }
  },

  /** Is this shape reachable from itself through fields, array elements
   * and union arms? Memoized; the walk carries its own visited set, so a
   * shape that merely CONTAINS a recursive one answers honestly. */
  jsonCyclicShape(shapeId: string): boolean {
    const hit = this.jsonCyclicShapes.get(shapeId);
    if (hit !== undefined) return hit;
    // Provisional false: a shape re-entered during its own walk is not
    // itself the answer, the shape that closed the loop is.
    this.jsonCyclicShapes.set(shapeId, false);
    const seen = new Set<string>();
    const reaches = (t: IrType): boolean => {
      switch (t.kind) {
        case "record": {
          if (t.shapeId === shapeId) return true;
          if (seen.has(t.shapeId)) return false;
          seen.add(t.shapeId);
          const s = this.recordShapes.get(t.shapeId);
          if (s === undefined) return false;
          return s.fields.some((f) => reaches(f.type)) || (s.indexValue !== undefined && reaches(s.indexValue));
        }
        case "array":
          return reaches(t.elem);
        case "union":
          return this.unionDef(t.unionId).arms.some((a) => reaches(a));
        default:
          return false;
      }
    };
    const shape = this.recordShapes.get(shapeId);
    const answer =
      shape !== undefined &&
      (shape.fields.some((f) => reaches(f.type)) ||
        (shape.indexValue !== undefined && reaches(shape.indexValue)));
    this.jsonCyclicShapes.set(shapeId, answer);
    return answer;
  },

  /** Can serializing a value of this type run user code (a toJSON or a
   * getter)? Only where the walk reaches a dynamic value (putDyn). Such a
   * walk may find the record changed under it: keys gone, moved or added. */
  jsonRunsUser(t: IrType, seen = new Set<string>()): boolean {
    switch (t.kind) {
      case "dyn":
        return true;
      case "record": {
        if (seen.has(t.shapeId)) return false;
        seen.add(t.shapeId);
        const s = this.recordShapes.get(t.shapeId);
        if (s === undefined) return false;
        if (s.carries === true) return true;
        return s.fields.some((f) => this.jsonRunsUser(f.type, seen)) || (s.indexValue !== undefined && this.jsonRunsUser(s.indexValue, seen));
      }
      case "array":
        return this.jsonRunsUser(t.elem, seen);
      case "union":
        return this.unionDef(t.unionId).arms.some((a) => this.jsonRunsUser(a, seen));
      default:
        return false;
    }
  },

  /** %w.json.write:<typeKey> — the serializer for one static type. Null
   * (refusal recorded by whichever part failed) when a constituent is out
   * of tier: a recursive record shape names itself `record:recursive`
   * through recordInfo, which is the census signal for the stage that
   * lands it. */
  jsonWriteHelper(t: IrType, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.jsonWriteFns.get(key);
    if (hit !== undefined) return hit;
    const val = this.mapType(t, loc);
    if (val === null) return null;
    const idx = this.mb.declareFunc(this.mb.funcType([val], []), `%w.json.write:${key}`);
    this.jsonWriteFns.set(key, idx);
    const w = this.newWalker(1);
    if (!this.emitJsonWriteBody(w, t, loc)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  },

  emitJsonWriteBody(w: WalkerCtx, t: IrType, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const json = this.json;
    if (this.undefSlots && t.kind !== "f64" && t.kind !== "bool" && t.kind !== "string" && t.kind !== "dyn" && t.kind !== "jsval" && !isUnitType(t)) {
      // Unit U (SEMANTICS.md S119): a composite holding its slot's
      // undefined serializes as null here (an array element; a record
      // field holding it was dropped by its caller).
      c.localGet(0);
      this.emitIsUndefOnStack(t, c);
      c.ifVoid();
      this.pushStrLitInto(c, "null");
      c.call(json.jbPuts());
      c.return_();
      c.end();
    }
    switch (t.kind) {
      case "f64":
        c.localGet(0);
        c.call(json.jbPutF64());
        return true;
      case "bigint":
        // Node's TypeError; the root's pending check unwinds (the walk
        // runs no user code, so finishing it is unobservable)
        this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Do not know how to serialize a BigInt"), null);
        return true;
      case "bool":
        if (this.undefSlots) {
          // Unit U: the bool undefined (2) serializes as null.
          c.localGet(0);
          c.i32Const(UNDEF_BOOL);
          c.i32Eq();
          c.ifVoid();
          this.pushStrLitInto(c, "null");
          c.call(json.jbPuts());
          c.return_();
          c.end();
        }
        c.localGet(0);
        c.ifResult(this.strRef);
        this.pushStrLitInto(c, "true");
        c.else_();
        this.pushStrLitInto(c, "false");
        c.end();
        c.call(json.jbPuts());
        return true;
      case "string":
        if (this.undefSlots) {
          // Unit U: an undefined string element serializes as null (a
          // record field holding it was dropped by its caller).
          c.localGet(0);
          c.refIsNull();
          c.ifVoid();
          this.pushStrLitInto(c, "null");
          c.call(json.jbPuts());
          c.return_();
          c.end();
        }
        c.localGet(0);
        this.emitFlat(c);
        c.call(json.jbPutStr());
        return true;
      case "record": {
        const shape = this.recordShapes.get(t.shapeId);
        const info = this.recordInfo(t.shapeId, loc, false);
        if (shape === undefined || info === null) return false;
        // The keys a checked conversion kept (GH #1428).
        if (shape.carries === true) this.emitCarriedJson(c, shape, loc);
        // A cycle-capable container brackets its body with the detection
        // stack, and stamps the edge before every member whose own walk
        // could re-enter. Acyclic shapes emit none of this.
        const cyclic = this.jsonCyclic(t);
        const edgeable = (ft: IrType): boolean => cyclic && this.jsonCyclic(ft);
        if (cyclic) {
          c.localGet(0);
          c.i32Const(shape.tuple === true ? 1 : 0);
          c.call(json.jbEnter());
          c.i32Eqz();
          c.ifVoid();
          c.return_(); // circular: the TypeError is pending
          c.end();
        }
        // A TUPLE serializes as the JSON array it is, in index order —
        // JS-exact (`JSON.stringify(["a", 1])` is `["a",1]`). Every
        // position is required (an undefined-armed position takes the
        // ARRAY rule, so the frontend fences it), which keeps the commas
        // static.
        if (info.tuple) {
          this.pushStrLitInto(c, "[");
          c.call(json.jbPuts());
          const byIndex = this.tupleFieldOrder(shape);
          for (let i = 0; i < byIndex.length; i++) {
            const f = byIndex[i]!;
            const inner = this.jsonWriteHelper(f.type, loc);
            if (inner === null || !info.elems.has(f.name)) return false;
            if (i > 0) {
              c.i32Const(0x2c);
              c.call(json.jbPutc());
            }
            if (edgeable(f.type)) {
              c.i32Const(i);
              c.call(json.jbEdgeIdx());
            }
            c.localGet(0);
            info.elems.get(c, f.name);
            c.call(inner);
          }
          this.pushStrLitInto(c, "]");
          c.call(json.jbPuts());
          if (cyclic) c.call(json.jbLeave());
          return true;
        }
        // Fields serialize in DECLARED order — JS insertion order, which
        // is what a reader observes — never the canonical (sorted) struct
        // order.
        //
        // WHAT HIDES A COMPILER-SYNTHESIZED FIELD IS declaredOrder
        // OMISSION, NOT ITS NAME. Internals like Dirent's `%dtype` are
        // absent from declaredOrder, so mapping over `order` already
        // leaves them out — while a key a PROGRAM spelled `"%x"` is
        // present in declaredOrder and must serialize, because Node
        // prints it and so do the native lanes. Filtering on the '%'
        // prefix here instead would drop that key silently, which is a
        // miscompile rather than a refusal; the unit tests pin it.
        // A declaredOrder omitting a VISIBLE field is an emitter bug.
        const byName = new Map(shape.fields.map((f) => [f.name, f]));
        const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
        const inOrder = new Set(order);
        if (shape.fields.some((f) => !inOrder.has(f.name) && !f.name.startsWith("%"))) {
          throw new Error(`wasm emitter bug: declaredOrder of shape ${t.shapeId} omits a non-internal field`);
        }
        const fields = order
          .map((n) => byName.get(n))
          .filter((f): f is (typeof shape.fields)[number] => f !== undefined);
        // An optional-flavored field (an undefined-armed union — the
        // `a?: T` spelling) DROPS from the output while it holds the
        // undefined arm, exactly like Node. One such field anywhere makes
        // comma placement runtime state (a `first` flag); an all-required
        // shape keeps its separators baked into the label literals. An
        // index-signature shape ALSO forces the runtime flag (increment
        // 17 stage B) — overflow entries have an unpredictable count, so
        // static comma placement can never cover them.
        // Unit U (SEMANTICS.md S119): every plain field can hold its slot's
        // undefined, which drops like the undefined arm does.
        const slotDrop = (ft: IrType): boolean =>
          this.undefSlots && ft.kind !== "dyn" && ft.kind !== "jsval" && !isUnitType(ft) && ft.kind !== "void";
        const droppable = fields.some((f) => this.undefinedArmTag2(f.type) >= 0 || slotDrop(f.type)) || info.overflow !== null;
        if (!droppable) {
          for (let i = 0; i < fields.length; i++) {
            const f = fields[i]!;
            const inner = this.jsonWriteHelper(f.type, loc);
            const slot = info.fieldIndex.get(f.name);
            if (inner === null || slot === undefined) return false;
            this.pushStrLitInto(c, `${i === 0 ? "{" : ","}${jsonQuote(f.name)}:`);
            c.call(json.jbPuts());
            if (edgeable(f.type)) {
              this.pushStrLitInto(c, f.name);
              c.call(json.jbEdgeProp());
            }
            c.localGet(0);
            c.structGet(info.struct, slot);
            c.call(inner);
          }
          this.pushStrLitInto(c, fields.length === 0 ? "{}" : "}");
          c.call(json.jbPuts());
          if (cyclic) c.call(json.jbLeave());
          return true;
        }
        const first = this.wlocal(w, I32);
        this.pushStrLitInto(c, "{");
        c.call(json.jbPuts());
        c.i32Const(1);
        c.localSet(first);
        // GH #132: a record off the fast path writes its fields in its own
        // key order (IR recordOrder) — the same per-field emission, picked
        // by field number for each stored key.
        const jsonOne = (f: (typeof fields)[number]): boolean => {
          const inner = this.jsonWriteHelper(f.type, loc);
          const slot = info.fieldIndex.get(f.name);
          if (inner === null || slot === undefined) return false;
          const utag = this.undefinedArmTag2(f.type);
          const udrop = slotDrop(f.type);
          if (udrop) {
            c.localGet(0);
            c.structGet(info.struct, slot);
            this.emitIsUndefOnStack(f.type, c);
            c.i32Eqz();
            c.ifVoid();
          } else if (utag >= 0) {
            c.localGet(0);
            c.structGet(info.struct, slot);
            c.structGet(this.unions.base(), 0);
            c.i32Const(UNDEF_UNION_TAG);
            c.i32Ne();
            c.ifVoid();
          }
          c.localGet(first);
          c.i32Eqz();
          c.ifVoid();
          c.i32Const(0x2c);
          c.call(json.jbPutc());
          c.end();
          c.i32Const(0);
          c.localSet(first);
          this.pushStrLitInto(c, `${jsonQuote(f.name)}:`);
          c.call(json.jbPuts());
          if (edgeable(f.type)) {
            this.pushStrLitInto(c, f.name);
            c.call(json.jbEdgeProp());
          }
          c.localGet(0);
          c.structGet(info.struct, slot);
          c.call(inner);
          if (udrop || utag >= 0) c.end();
                  return true;
        };
        const jsonFast = (): boolean => fields.every((f) => jsonOne(f));
        // GH #227: the added keys join the walk (index keys first, then as
        // created among the declared fields).
        const runsUser = this.jsonRunsUser(t);
        let jsonOvf: { okey: number; one: () => boolean } | undefined;
        if (info.overflow !== null) {
          // OVERFLOW entries in JS own-key order, after every declared
          // field (nodes.ts's IrRecordShape.indexValue doc: "JSON
          // serialization appends overflow entries after the declared
          // fields in insertion order" — "insertion order" there means
          // keysJsOrder's own contract, not raw dense order). An overflow
          // value holding undefined drops from the output entirely,
          // exactly like `JSON.stringify({a: undefined})` omits `a` — the
          // same rule the declared-field loop above applies via `utag`.
          // THREE disjoint cases (a `dyn`-valued signature, one with its
          // own undefined arm e.g. `[k: string]: number | undefined`, and
          // a plain required concrete type never need the drop):
          //  - `dyn` ('unknown'): no static arm to test, so THIS site
          //    runs the entry's toJSON and tests the result's runtime
          //    KIND (jsonb/to-json.ts emitToJsonMember, as putDyn's OBJ
          //    arm does for its own members: decide BEFORE writing
          //    anything) instead of going through jsonWriteHelper (which refuses a bare
          //    "dyn" arm — a fully general dyn-tree writer with its own
          //    cycle detection already exists as jsonb/put-dyn.ts's putDyn, so the
          //    VALUE itself routes there directly rather than duplicating
          //    it). A record↔dyn aliasing cycle cannot be CONSTRUCTED in
          //    the first place (S014: crossing the dyn boundary always
          //    deep-copies), so putDyn's own seen-stack — scoped to
          //    cycles purely WITHIN dyn-space — is already complete here;
          //    every call still checks the pending cell regardless of the
          //    top-level kind, since a NESTED dyn cycle can still throw.
          //  - a union-typed slot tests its tag exactly like `utag` does
          //    above, off the shared union base struct.
          const ovfType = shape.indexValue!;
          const ovfIsDyn = ovfType.kind === "dyn";
          const ovfWriter = ovfIsDyn ? null : this.jsonWriteHelper(ovfType, loc);
          if (!ovfIsDyn && ovfWriter === null) return false;
          const okey = this.wlocal(w, this.strRef);
          const oval = this.wlocal(w, info.overflow.valVal);
          const ovfInfo = info.overflow;
          jsonOvf = { okey, one: (): boolean => {
          // Get(record, okey) at the key's turn. okey was listed when the
          // walk began, so a toJSON or getter that ran since may have
          // deleted it: Node then reads undefined and the member drops.
          // Where the walk runs no user code the key is always found.
          c.localGet(0);
          c.structGet(info.struct, info.fieldIndex.size);
          c.localGet(okey);
          c.call(this.maps.get(ovfInfo));
          c.localSet(oval);
          if (runsUser) c.ifVoid();
          else c.drop();
          const ovfUtag = this.undefinedArmTag2(ovfType);
          const ovfSlotDrop = !ovfIsDyn && slotDrop(ovfType);
          if (ovfIsDyn) {
            // putDyn's own absence rule, decided BEFORE writing the comma
            // and key: toJSON runs first and its result decides (GH #943).
            json.emitToJsonMember(c, oval, () => c.localGet(okey), () => c.localGet(oval), () => this.emitWalkerPending(c, null));
          } else if (ovfSlotDrop) {
            // Unit U (SEMANTICS.md S119): an overflow value holding its
            // slot's undefined drops, as `{a: undefined}` does in Node.
            c.localGet(oval);
            this.emitIsUndefOnStack(ovfType, c);
            c.i32Eqz();
            c.ifVoid();
          } else if (ovfUtag >= 0) {
            c.localGet(oval);
            c.structGet(this.unions.base(), 0);
            c.i32Const(UNDEF_UNION_TAG);
            c.i32Ne();
            c.ifVoid();
          }
          c.localGet(first);
          c.i32Eqz();
          c.ifVoid();
          c.i32Const(0x2c);
          c.call(json.jbPutc());
          c.end();
          c.i32Const(0);
          c.localSet(first);
          c.localGet(okey);
          c.call(json.jbPutStr());
          c.i32Const(0x3a);
          c.call(json.jbPutc());
          if (edgeable(ovfType)) {
            c.localGet(okey);
            c.call(json.jbEdgeProp());
          }
          if (ovfIsDyn) {
            c.localGet(oval); // emitToJsonMember left its result here
            c.call(json.putDyn());
            c.drop();
            this.emitWalkerPending(c, null);
          } else {
            c.localGet(oval);
            if (ovfWriter === null) throw new Error("wasm emitter bug: overflow JSON writer missing for a concrete index value");
            c.call(ovfWriter);
          }
          if (ovfIsDyn || ovfSlotDrop || ovfUtag >= 0) c.end();
          if (runsUser) c.end();
          return true;
          } };
        }
        if (!this.emitOrderedRecordWalk(c, w, info, shape, loc, jsonFast, jsonOne, jsonOvf, runsUser)) return false;
        this.pushStrLitInto(c, "}");
        c.call(json.jbPuts());
        if (cyclic) c.call(json.jbLeave());
        return true;
      }
      case "array": {
        const src = this.vecInfoFor(t, loc);
        const inner = this.jsonWriteHelper(t.elem, loc);
        if (src === null || inner === null) return false;
        const i = this.wlocal(w, I32);
        const n = this.wlocal(w, I32);
        // An array whose ELEMENTS can point back at it joins the stack
        // exactly like a cycle-capable record.
        const cyclic = this.jsonCyclic(t);
        if (cyclic) {
          c.localGet(0);
          c.i32Const(1);
          c.call(json.jbEnter());
          c.i32Eqz();
          c.ifVoid();
          c.return_();
          c.end();
        }
        this.pushStrLitInto(c, "[");
        c.call(json.jbPuts());
        c.localGet(0);
        c.structGet(src.struct, 0);
        c.localSet(n);
        c.i32Const(0);
        c.localSet(i);
        c.block();
        c.loop();
        c.localGet(i);
        c.localGet(n);
        c.i32GeU();
        c.brIf(1);
        c.localGet(i);
        c.ifVoid();
        c.i32Const(0x2c);
        c.call(json.jbPutc());
        c.end();
        if (cyclic) {
          c.localGet(i);
          c.call(json.jbEdgeIdx());
        }
        c.localGet(0);
        c.structGet(src.struct, 1);
        c.localGet(i);
        this.vecs.emitElemRead(c, src);
        c.call(inner);
        c.localGet(i);
        c.i32Const(1);
        c.i32Add();
        c.localSet(i);
        c.br(0);
        c.end();
        c.end();
        this.pushStrLitInto(c, "]");
        c.call(json.jbPuts());
        if (cyclic) c.call(json.jbLeave());
        return true;
      }
      case "union": {
        const def = this.unionDef(t.unionId);
        const tag = this.wlocal(w, I32);
        c.localGet(0);
        c.structGet(this.unions.base(), 0);
        c.localSet(tag);
        for (let i = 0; i < def.arms.length; i++) {
          const arm = def.arms[i]!;
          c.localGet(tag);
          c.i32Const(boxTag(def.arms, i));
          c.i32Eq();
          c.ifVoid();
          if (arm.kind === "nullT") {
            this.pushStrLitInto(c, "null");
            c.call(json.jbPuts());
          } else if (arm.kind === "undefinedT") {
            // Reachable only as a record FIELD's serializer (a bare
            // undefined-armed union is frontend-fenced), and the record
            // walker drops the field while it holds this tag before ever
            // calling — so arriving here is an emitter bug, and loud.
            c.unreachable();
          } else {
            const struct = this.unionArmStruct(t.unionId, i, loc);
            const inner = this.jsonWriteHelper(arm, loc);
            if (struct === null || inner === null) return false;
            c.localGet(0);
            c.refCast(struct);
            c.structGet(struct, 1);
            c.call(inner);
          }
          c.return_();
          c.end();
        }
        // A corrupted tag is loud, never silent (the union helpers' rule).
        c.unreachable();
        return true;
      }
      default:
        // Reachable only for a nested `dyn` (an index-signature shape's
        // overflow values), which recordInfo refuses one level up today.
        this.refuse(`jsonWrite:${t.kind}`, loc);
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    jsonCyclic: (typeof jsonWritePart)["jsonCyclic"];
    jsonCyclicShape: (typeof jsonWritePart)["jsonCyclicShape"];
    jsonRunsUser: (typeof jsonWritePart)["jsonRunsUser"];
    jsonWriteHelper: (typeof jsonWritePart)["jsonWriteHelper"];
    emitJsonWriteBody: (typeof jsonWritePart)["emitJsonWriteBody"];
  }
}
