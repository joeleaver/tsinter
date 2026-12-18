/* DynBuilder part: a function's own members (P4's side table), and
 * defineProps.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32, type ValType } from "../module.js";
import { DK, DYN_KIND, DYN_REF, FN_CLOS, EQ_HEAP } from "./layout.js";
import { OBJPROTO_METHODS } from "./names.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynFnPropsPart = {
  /** `$fnProps` — one cache entry: the function's closure identity, its
   * two property tables, the next link and, with the object model, the
   * built-in keys deleted from it. */
  fnPropsT(): number {
    if (this.fnPropsType !== null) return this.fnPropsType;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };
    const dynRef = this.dynRef();
    // the built-in own keys the program deleted (builtin-ctor-keys.ts)
    const gone = this.objModelLive ? [{ storage: this.objRef(), mutable: true }] : [];
    this.fnPropsType = this.mb.selfStructType("dyn:fnProps", (self) => [
      { storage: closRef, mutable: false },
      { storage: dynRef, mutable: false },
      { storage: dynRef, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: false },
      ...gone,
    ]);
    return this.fnPropsType;
  },

  /** Builds the bodies that wait for the module's constructor boxes
   * (`boxes`: each built-in's name with its box's helper). */
  finishCtorFns(boxes: ReadonlyMap<string, number>): void {
    for (let i = 0; i < this.lateCtorFns.length; i++) this.lateCtorFns[i]!(boxes);
    this.lateCtorFns.length = 0;
  },

  fnPropsHead(): number {
    if (this.fnPropsHeadGlobal !== null) return this.fnPropsHeadGlobal;
    const t = this.fnPropsT();
    this.fnPropsHeadGlobal = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: t }, true, (w) => {
      w.u8(0xd0); // ref.null $fnProps
      w.sleb(t);
    });
    return this.fnPropsHeadGlobal;
  },

  /** Does Object.prototype answer a call by this name (invoke's
   * objProtoCall)? */
  inheritsFromObjectProto(name: string): boolean {
    return OBJPROTO_METHODS.has(name);
  },

  /** `%w.dyn.fnOwnGet(fn, name)` → a FUNC dyn's own property (enumerable
   * table first, then the hidden one — keyGet's order), or null when it
   * has none: unlike keyGet, an own property holding undefined answers
   * that undefined, not null (OrdinaryToPrimitive's "present but not
   * callable", board #251). */
  fnOwnGet(): number {
    return this.cached("fnOwnGet", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const FP = 2;
      const R = 3;
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_CLOS);
      c.call(this.fnPropsFind());
      c.localTee(FP);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      for (const field of [1, 2]) {
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), field);
        });
        c.localGet(1);
        c.call(this.objGet());
        c.localTee(R);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(R);
        c.return_();
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }, this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.fnPropsFind(clos) -> $fnProps? — the scan alone, no build:
   * `fnPropsEnsure` is the ONLY writer, so every ordinary READ site
   * (keyGet/hasOwn/objWalk) calls THIS, never `fnPropsEnsure`, and pays
   * nothing beyond the scan on the fast (no-defineProps-ever-called)
   * path. */
  fnPropsFind(): number {
    return this.cached(
      "fnPropsFind",
      [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }],
      [{ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }],
      (idx) => {
        const entryT = this.fnPropsT();
        const head = this.fnPropsHead();
        const c = new Code();
        const N = 1;
        if (this.fnIdentOf !== null) {
          c.localGet(0);
          this.pushFnIdent(c);
          c.localSet(0);
        }
        c.globalGet(head);
        c.localSet(N);
        c.block();
        c.loop();
        c.localGet(N);
        c.refIsNull();
        c.brIf(1);
        c.localGet(N);
        c.structGet(entryT, 0); // clos
        c.localGet(0);
        c.refEq();
        c.ifVoid();
        c.localGet(N);
        c.return_();
        c.end();
        c.localGet(N);
        c.structGet(entryT, 3); // next
        c.localSet(N);
        c.br(0);
        c.end();
        c.end();
        c.refNull(entryT);
        this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: entryT }], c.bytes());
      },
    );
  },

  /** %w.dyn.fnPropsEnsure(clos) -> $fnProps — find, else cons a fresh
   * entry with two EMPTY OBJ tables and publish it as the new head
   * before returning (the SAME "publish before answering, so the next
   * crossing finds it" discipline `fromError` uses). The only call
   * site is `defineProps` itself. */
  fnPropsEnsure(): number {
    return this.cached(
      "fnPropsEnsure",
      [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }],
      [{ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }],
      (idx) => {
        const entryT = this.fnPropsT();
        const head = this.fnPropsHead();
        const c = new Code();
        const HIT = 1;
        const ENUM_T = 2;
        const HID_T = 3;
        c.localGet(0);
        c.call(this.fnPropsFind());
        c.localTee(HIT);
        c.refIsNull();
        c.i32Eqz();
        c.ifResult({ kind: "ref", nullable: true, typeIndex: entryT });
        c.localGet(HIT);
        c.else_();
        this.pushNewObj(c, false);
        c.localSet(ENUM_T);
        this.pushNewObj(c, false);
        c.localSet(HID_T);
        c.localGet(0);
        this.pushFnIdent(c);
        this.boxObj(c, (x) => x.localGet(ENUM_T));
        this.boxObj(c, (x) => x.localGet(HID_T));
        c.globalGet(head);
        if (this.objModelLive) c.refNull(this.objT());
        c.structNew(entryT);
        c.globalSet(head);
        c.globalGet(head);
        c.end();
        this.mb.setBody(
          idx,
          [
            { kind: "ref", nullable: true, typeIndex: entryT },
            this.objRef(),
            this.objRef(),
          ],
          c.bytes(),
        );
      },
    );
  },

  /** %w.dyn.defineProps(target, descs) -> target — `Object.
   * defineProperties(target, descs)`, `scr_dyn_define_props` ported —
   * WHAT C GETS RIGHT kept verbatim (the target-check text, the
   * ToString-not-inspect descriptor message, a missing `value` ->
   * undefined, the return-target identity, the loud non-Type accessor
   * Error's exact wording); FOUR places this rewrites C's OWN shape to
   * match NODE instead (measured, not ported):
   *   - C-3: C throws on a non-OBJECT `descs`; Node no-ops (ToObject on
   *     a primitive has no own keys to iterate). A NULLISH descs is
   *     DIFFERENT again — Node's own ToObject(null/undefined) throws
   *     BEFORE defineProperties' own body ever runs, own measurement —
   *     so nullish still throws (ToObject's own text), non-nullish
   *     non-object no-ops.
   *   - C-4: C requires `kind == OBJ` for EVERY descriptor value; Node's
   *     own ToPropertyDescriptor just does ordinary property GETS on
   *     it, which works on anything Type()===Object — `isObject()`
   *     (P2's own predicate) OR'd with FUNC, exactly the design's own
   *     phrasing. The four field reads (value/get/set/enumerable) go
   *     through the GENERIC `keyGet` dispatch, not `objGet` directly, so
   *     an ARR or FUNC descriptor value reads its fields the same way
   *     Node's own property gets would (answering undefined for all
   *     four on an ordinary array/function, which is what makes C-4's
   *     "defines undefined" observable behavior fall out for free
   *     rather than needing its own special case).
   *   - H-1: an OBJ target's NON-enumerable case REFUSES BY NAME (a
   *     new, loud, REGISTERED divergence where Node succeeds — S-entry
   *     cites this exact reach) rather than silently storing it
   *     visibly, C's own behavior.
   *   - H-4: `enumerable` IS HONOURED for a FUNC target (C-2's own gap)
   *     — the SITE A table split, not a single visible-only table.
   * NOT PORTED: the two `scr_dyn_isl_fence` calls C opens with, and any
   * pending-check between them — DK.JSVAL is permanently unreachable on
   * this tier (dyn.ts:93-108's own deletion), so an island fence here
   * would be dead code, the same omission P2 already made elsewhere. */
  definePropsRaw(): number {
    return this.cached("defineProps", [this.dynRef(), this.dynRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const TK = 2;
      const DSK = 3;
      const DENTS = 4;
      const DVEC = 5;
      const N = 6;
      const I = 7;
      const PAIR = 8;
      const PP = 9;
      const KEY = 10;
      const DV = 11;
      const DVK = 12;
      const GETV = 13;
      const SETV = 14;
      const VALUE = 15;
      const ENUMD = 16;
      const ENUMB = 17;
      const FP = 18;

      // Target: OBJ or FUNC, else Node's own TypeError (verbatim from C).
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(TK);
      this.regexWriteFence(c, 0, TK, (x) => x.refNull(dynT)); // Unit F1
      c.localGet(TK);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.localGet(TK);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Object.defineProperties called on non-object"));
      c.refNull(dynT);
      c.return_();
      c.end();

      // Descs: nullish throws ToObject's own text (measured — this is a
      // DIFFERENT throw than the non-object one above, reached before
      // defineProperties' own body ever inspects descs). EVERY OTHER
      // shape is handed to objWalk's own per-kind dispatch (mode 2,
      // entries) — Node's own defineProperties does ToObject(descs)
      // then walks ITS OWN ENUMERABLE KEYS, and objWalk already answers
      // exactly that for every kind on this tier, so there is no
      // separate OBJ-only gate to write:
      //   - OBJ/ARR/BYTES walk their real own-enumerable entries — an
      //     ARR entry `[{value:1,enumerable:true}]` defines key "0"
      //     (MEASURED); a BYTES entry's own elements are raw numbers,
      //     so C-4's own object-like check below throws on the FIRST
      //     one for any non-empty typed array (MEASURED: `new
      //     Uint8Array([9,8])` throws "...: 9").
      //   - FUNC walks its OWN `$fnProps` enumT (P4's own table) — a
      //     bare function has none and no-ops (objWalk's own empty
      //     fallback); a function WITH an enumerable own property
      //     process it as a real descriptor (MEASURED).
      //   - STRING walks its OWN characters, each one immediately
      //     failing the object-like check below — reproducing Node's
      //     real "Property description must be an object: <char>"
      //     BYTE-FOR-BYTE, including WHICH character: the loop below
      //     processes entries IN ORDER and throws on the first bad
      //     one, so `"ab"` names `"a"` (MEASURED) and `""` walks zero
      //     entries, i.e. no-ops (MEASURED — the length-0 boundary a
      //     naive `typeof` check cannot see).
      //   - NUM/BOOL/PROMISE/HANDLE (no own enumerable keys, no
      //     producer, or both) answer objWalk's own EMPTY-array
      //     fallback, so the loop below does nothing — Node's own
      //     no-op for exactly these kinds (MEASURED: 5, true, 0, -0,
      //     Symbol(), a boxed Number all no-op).
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.localSet(DSK);
      c.localGet(DSK);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(DSK);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert undefined or null to object"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(1);
      c.i32Const(2); // Object.entries mode
      c.call(this.objWalk());
      c.localSet(DENTS);
      this.arrPayload(c, (x) => x.localGet(DENTS));
      c.localSet(DVEC);
      this.arrLen(c, (x) => x.localGet(DVEC));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrOwn(c, (x) => x.localGet(DVEC), (x) => x.localGet(I), "pair");
      c.localSet(PAIR);
      this.arrPayload(c, (x) => x.localGet(PAIR));
      c.localSet(PP);
      this.arrOwn(c, (x) => x.localGet(PP), (x) => x.i32Const(0), "pair");
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localSet(KEY);
      this.arrOwn(c, (x) => x.localGet(PP), (x) => x.i32Const(1), "pair");
      c.localTee(DV);
      c.structGet(dynT, DYN_KIND);
      c.localSet(DVK);
      // C-4: object-LIKE, not kind==OBJ — isObject() (ARR/OBJ/BYTES/
      // PROMISE/HANDLE) OR FUNC (isObject() excludes FUNC by design,
      // typeof "function" not "object" — the SAME reason keyGet's own
      // FUNC arm is separate from its OBJ arm).
      c.localGet(DV);
      c.call(this.isObject());
      c.localGet(DVK);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => {
        this.deps.lit(x, "Property description must be an object: ");
        x.localGet(DV);
        x.call(this.toStr());
        x.call(this.deps.concat());
      });
      c.refNull(dynT);
      c.return_();
      c.end();
      // A FUNCTION as the descriptor: legal in Node (its own get/set/
      // value members are read), but on this tier it is also how the
      // front end's deferred fence arrives for a descriptor it could not
      // hold as a dyn value (an accessor `{ get() {...} }`, a record with
      // function fields) — read as a descriptor that would define
      // `undefined` silently, so it refuses by name (unit A1 review).
      c.localGet(DVK);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "a function as a property descriptor on a dynamic value is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      // Accessors: the loud, non-Type Error, C's own wording verbatim
      // (H-3 — Node accepts get/set, this tier does not model them).
      // "Present" is a KIND check against DK.UNDEF, not identity against
      // the canonical undefined global — keyGet's missing-key answer is
      // not guaranteed to be that exact singleton on every path, but
      // every undefined value carries DK.UNDEF (truthy()'s own arm, and
      // every DSK/TK gate above, all key off the tag the same way).
      c.localGet(DV);
      this.deps.lit(c, "get");
      c.i32Const(1);
      c.call(this.keyGet());
      c.localSet(GETV);
      c.localGet(DV);
      this.deps.lit(c, "set");
      c.i32Const(1);
      c.call(this.keyGet());
      c.localSet(SETV);
      c.localGet(GETV);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.localGet(SETV);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.i32Or();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "accessor (get/set) property descriptors on a dynamic value are not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      // value: a missing key already reads undefined through keyGet.
      c.localGet(DV);
      this.deps.lit(c, "value");
      c.i32Const(1);
      c.call(this.keyGet());
      c.localSet(VALUE);
      // enumerable: H-4 — which table this entry lands in (FUNC target
      // only; the OBJ target's own H-1 gate runs below). `truthy()`
      // already answers a plain i32 0/1 — no ladder needed.
      c.localGet(DV);
      this.deps.lit(c, "enumerable");
      c.i32Const(1);
      c.call(this.keyGet());
      c.localSet(ENUMD);
      c.localGet(ENUMD);
      c.call(this.truthy());
      c.localSet(ENUMB);
      // Target dispatch.
      c.localGet(TK);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      // H-1: a non-enumerable OBJ-target property REFUSES BY NAME — a
      // new, loud, REGISTERED divergence (Node succeeds silently; the
      // S-entry names this exact reach). enumerable:true works normally
      // through the ordinary OBJ path (measured: OBJ has no hidden
      // plane, and unlike FUNC there is no closure to hang one off).
      c.localGet(ENUMB);
      c.i32Eqz();
      c.ifVoid();
      this.deps.fence(c, (x) =>
          this.deps.lit(
            x,
            "Object.defineProperties: a non-enumerable property descriptor on a plain-object dynamic value is not supported yet",
          ));
      c.refNull(dynT);
      c.return_();
      c.else_();
      this.objPayload(c, (x) => x.localGet(0));
      c.localGet(KEY);
      c.localGet(VALUE);
      c.call(this.objPut());
      c.end();
      c.else_();
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_CLOS);
      c.call(this.fnPropsEnsure());
      c.localSet(FP);
      // H-4: enumerable selects which of fnProps' TWO tables (field 1 =
      // enumT, field 2 = hidT — fnPropsT's own layout) receives this
      // entry; both branches otherwise do the identical objPut.
      c.localGet(ENUMB);
      c.ifVoid();
      this.objPayload(c, (x) => {
        x.localGet(FP);
        x.structGet(this.fnPropsT(), 1);
      });
      c.localGet(KEY);
      c.localGet(VALUE);
      c.call(this.objPut());
      c.else_();
      this.objPayload(c, (x) => {
        x.localGet(FP);
        x.structGet(this.fnPropsT(), 2);
      });
      c.localGet(KEY);
      c.localGet(VALUE);
      c.call(this.objPut());
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(0);
      this.mb.setBody(
        idx,
        [
          I32 /* TK=2 */,
          I32 /* DSK=3 */,
          this.dynRef() /* DENTS=4 */,
          this.arrRef() /* DVEC=5 */,
          I32 /* N=6 */,
          I32 /* I=7 */,
          this.dynRef() /* PAIR=8 */,
          this.arrRef() /* PP=9 */,
          this.deps.strRef() /* KEY=10 */,
          this.dynRef() /* DV=11 */,
          I32 /* DVK=12 */,
          this.dynRef() /* GETV=13 */,
          this.dynRef() /* SETV=14 */,
          this.dynRef() /* VALUE=15 */,
          this.dynRef() /* ENUMD=16 */,
          I32 /* ENUMB=17 */,
          { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=18 */,
        ],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    fnPropsT: (typeof dynFnPropsPart)["fnPropsT"];
    finishCtorFns: (typeof dynFnPropsPart)["finishCtorFns"];
    fnPropsHead: (typeof dynFnPropsPart)["fnPropsHead"];
    inheritsFromObjectProto: (typeof dynFnPropsPart)["inheritsFromObjectProto"];
    fnOwnGet: (typeof dynFnPropsPart)["fnOwnGet"];
    fnPropsFind: (typeof dynFnPropsPart)["fnPropsFind"];
    fnPropsEnsure: (typeof dynFnPropsPart)["fnPropsEnsure"];
    definePropsRaw: (typeof dynFnPropsPart)["definePropsRaw"];
  }
}
