/* DynBuilder part: Object.assign (assignRaw) and spread's source.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { assignArr } from "../dyn-arr-assign.js";
import { emitObjMemberWalk, ownEnumWalkLocalTypes, ownEnumWalkLocalsAt } from "../dyn-assign-walk.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, DYN_REF, ENTRY_KEY, ENTRY_VALUE, FN_CLOS, OBJ_PROTO, OBJ_PROTO_PLAIN } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynAssignPart = {
  /** %w.dyn.assign(target, src) → the target — `Object.assign` over dyn
   * values, `scr_dyn_assign` plus its `assign_from` helper. A nullish
   * TARGET throws ToObject's TypeError; a non-OBJ target copies nothing
   * (a dyn array has no property table); nullish sources copy nothing
   * (Node skips them); an OBJ source copies its members directly, last
   * write winning; the index-keyed kinds ride the ENTRIES walk, so the
   * copied key set is exactly what Object.keys answers for them. A
   * DOMException target's getter-only members (name, message, code) are
   * not written: in a module that can mint one, such a put refuses by
   * name (board #198), as a direct member write does; every other key
   * copies. */
  /** With `except`, the object REST copy (`const { a, ...rest } = src`
   * over a dynamic source): `%w.dyn.assignExcept(target, src, keys)`
   * copies the source's own enumerable members onto the fresh target
   * EXCEPT the names in `keys` (an ARR of STR boxes — the pattern's other
   * property names), CopyDataProperties with its excluded list: an
   * excluded member is never read, so its getter does not run. Only a
   * plain-object (OBJ) source is modeled; any other kind stops by name
   * (copying an array's, a string's or a function's members would
   * otherwise need their own walks). */
  assignRaw(except = false): number {
    const params = except ? [this.dynRef(), this.dynRef(), this.dynRef()] : [this.dynRef(), this.dynRef()];
    return this.cached(except ? "assignExcept" : "assign", params, [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const B = except ? 1 : 0; // the excluded-keys parameter shifts every local
      const EX = 2; // (except only) the excluded-keys ARR
      const K = 2 + B;
      const O = 3 + B;
      const N = 4 + B;
      const I = 5 + B;
      const E = 6 + B;
      const PAIRS = 7 + B;
      const P = 8 + B;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.pushToObjectFail(c);
      c.refNull(dynT);
      c.return_();
      c.end();
      // An ENGINE target runs the copy engine-side in C; unconstructible.
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      this.regexWriteFence(c, 0, K, (x) => x.refNull(dynT)); // Unit F1
      // INC-29 U1: a net handle as the target or a source is fenced
      // (SEMANTICS.md S087 (f)) — copying nothing would be a silent wrong
      // answer either way.
      const handleSide = (side: number, what: string): void => {
        if (!this.handleLive()) return;
        c.localGet(side);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, `Object.assign ${what} a ${this.handleNoun()} is not supported yet`));
        c.refNull(dynT);
        c.return_();
        c.end();
      };
      handleSide(0, "onto");
      handleSide(1, "from");
      if (this.tplLive && !except) {
        // S080: onto a tag call's FROZEN strings array (or its raw): the
        // source's first own enumerable key, a symbol key included, fails
        // its [[Set]] (tpl-frozen.ts).
        c.localGet(0);
        c.refTest(this.tplT());
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.call(this.tpl.assignOnto());
        c.return_();
        c.end();
      }
      if (!except) {
        // GH #214 H2: onto an array, member by member through keySet
        // (index keys write through, past the end leaving holes; any other
        // key stops by name, S016). Onto a function the same way: its
        // read-only `name` throws, any other key lands (fn-set.ts).
        this.arm(c, K, [DK.ARR, DK.FUNC], () => {
          c.localGet(0);
          c.localGet(1);
          c.call(assignArr(this));
        });
      }
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(0));
      c.localSet(O);
      const dx = this.deps.domexPut;
      const DX = 9 + B;
      const KS = 10 + B;
      const ER = 11 + B;
      // Unit A2's two scratch members, after whichever frame is in use.
      const TV = (dx !== undefined ? 12 : 9) + B;
      const SV = TV + 1;
      // (except only) the scan index and the excluded list's length, after
      // every other local.
      const XJ = 2 + B + 7 + (dx !== undefined ? 3 : 0) + (this.accessorsLive ? 2 : 0);
      const XM = XJ + 1;
      // (accessors live) the member walk's locals, after every other local.
      const WALK = this.accessorsLive ? ownEnumWalkLocalsAt(XJ + (except ? 2 : 0)) : undefined;
      if (dx !== undefined) {
        dx.isDomex(c, 0, ER);
        c.localSet(DX);
      }
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      // Unit I: copying FROM a dynamic typed array (its index keys) is not
      // modeled — it would otherwise copy nothing, silently.
      this.typedArm(c, 1, K, () => this.typedFence(c, "copying the members of", (x) => x.refNull(dynT)));
      if (except) {
        c.localGet(K);
        c.i32Const(DK.OBJ);
        c.i32Ne();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "an object rest element over a dynamic value that is not a plain object is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(EX)));
        c.localSet(XM);
      }
      this.arm(c, K, [DK.OBJ], () => {
        const objT = this.objT();
        const entryT = this.entryT();
        // GH #193: an error's encoding copies as its user view (no marker,
        // no name/message/code entries — Node copies none of them).
        this.boxObj(c, (x) => {
          this.objPayload(x, (y) => y.localGet(1));
          x.call(this.errUserView());
        });
        c.localSet(1);
        // GH #214 H2 review: member by member, each read then written
        // before the next key is looked at (dyn-assign-walk.ts).
        emitObjMemberWalk(this, c, 1, { n: N, i: I, e: E }, WALK, (x) => x.refNull(dynT), () => {
          // (except) the entry's body; an excluded key branches past it.
          c.block();
          if (except && this.symLive) {
            // An own symbol-keyed member: Node's rest copies it after the
            // string keys; this copy does not model that order — a named
            // stop rather than a dropped member.
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            c.call(this.reservedKey());
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, "an object rest element over a dynamic value with symbol-keyed members is not supported yet"));
            c.refNull(dynT);
            c.return_();
            c.end();
          }
          if (except) {
            c.i32Const(0);
            c.localSet(XJ);
            c.block();
            c.loop();
            c.localGet(XJ);
            c.localGet(XM);
            c.i32GeU();
            c.brIf(1);
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            this.arrOwn(c, (x) => this.arrPayload(x, (y) => y.localGet(EX)), (x) => x.localGet(XJ), "keys");
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, this.deps.strType());
            c.call(this.deps.strEq());
            c.brIf(2);
            c.localGet(XJ);
            c.i32Const(1);
            c.i32Add();
            c.localSet(XJ);
            c.br(0);
            c.end();
            c.end();
          }
          if (dx !== undefined) {
            // Only an OBJ source can carry a non-index key; the index-keyed
            // sources below never spell a getter-only member.
            c.localGet(DX);
            c.ifVoid();
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            c.localSet(KS);
            dx.refuseKey(c, KS);
            c.end();
          }
          if (this.objModelLive) {
            // Units U3 + U4: the source's getter answers; the write is the
            // target's [[Set]] (a setter runs, a read-only or getter-only
            // property throws, as Object.assign does in Node).
            c.localGet(E);
            c.structGet(entryT, ENTRY_VALUE);
            c.localSet(SV);
            this.resolveCellInto(c, 1, SV, (x) => x.refNull(dynT));
            c.localGet(0);
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            c.localGet(SV);
            c.call(this.om.set());
            c.globalGet(this.deps.excKind());
            c.ifVoid();
            c.refNull(dynT);
            c.return_();
            c.end();
          } else if (this.accessorsLive) {
            // Unit A2: a getter on the TARGET is not overwritten (Node's
            // Object.assign throws over a getter-only member; a literal's
            // spread would redefine it) — refused by name; a getter on the
            // SOURCE copies its answer (`this` = the source).
            c.localGet(O);
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            c.call(this.objGetRaw());
            c.localTee(TV);
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            c.localGet(TV);
            this.isAccessorCell(c);
            c.ifVoid();
            // GH #86 review: Object.assign's Set throws over a getter-only
            // member in Node too — V8's TypeError, the receiver rendered
            // "#<Object>" for a plain-prototype target; any other target
            // (a null or linked prototype, which V8 renders otherwise) stays
            // the fence.
            c.localGet(O);
            c.structGet(objT, OBJ_PROTO);
            c.i32Const(OBJ_PROTO_PLAIN);
            c.i32Eq();
            c.ifVoid();
            this.deps.throwTypeError(c, (x) => {
              this.deps.lit(x, "Cannot set property ");
              x.localGet(E);
              x.structGet(entryT, ENTRY_KEY);
              x.call(this.deps.concat());
              this.deps.lit(x, " of #<Object> which has only a getter");
              x.call(this.deps.concat());
            });
            c.refNull(dynT);
            c.return_();
            c.end();
            this.deps.fence(c, (x) => {
              this.deps.lit(x, "copying onto the getter-only property '");
              x.localGet(E);
              x.structGet(entryT, ENTRY_KEY);
              x.call(this.deps.concat());
              this.deps.lit(x, "' of an island object is not supported yet");
              x.call(this.deps.concat());
            });
            c.refNull(dynT);
            c.return_();
            c.end();
            c.end();
            c.localGet(E);
            c.structGet(entryT, ENTRY_VALUE);
            c.localSet(SV);
            this.resolveCellInto(c, 1, SV, (x) => x.refNull(dynT));
            c.localGet(O);
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            c.localGet(SV);
            c.call(this.objPutW()); // GH #137: through to an error
          } else {
            c.localGet(O);
            c.localGet(E);
            c.structGet(entryT, ENTRY_KEY);
            c.localGet(E);
            c.structGet(entryT, ENTRY_VALUE);
            c.call(this.objPutW()); // GH #137: through to an error
          }
          c.end();
        });
        c.localGet(0);
      });
      // The index-keyed sources go through their own ENTRIES walk, which
      // is what makes the copied keys agree with Object.keys by
      // construction. (BYTES belongs here in C too; its own objWalk arm
      // — increment 18 stage C — answers this correctly now, no special
      // case needed here.)
      this.arm(c, K, [DK.ARR, DK.STR, DK.BYTES], () => {
        c.localGet(1);
        // ENTRIES, with the symbol-keyed ones after the string keys (an
        // array's extras table may hold an enumerable symbol member, which
        // the copy carries as Node's does)
        c.i32Const(2 | (this.symLive ? 8 : 0));
        c.call(this.objWalk());
        c.localSet(PAIRS);
        this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(PAIRS)));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        this.arrOwn(
          c,
          (x) => this.arrPayload(x, (y) => y.localGet(PAIRS)),
          (x) => x.localGet(I),
          "pair",
        );
        c.localSet(P);
        c.localGet(O);
        this.arrOwn(
          c,
          (x) => this.arrPayload(x, (y) => y.localGet(P)),
          (x) => x.i32Const(0),
          "pair",
        );
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        this.arrOwn(
          c,
          (x) => this.arrPayload(x, (y) => y.localGet(P)),
          (x) => x.i32Const(1),
          "pair",
        );
        c.call(this.objPutW()); // GH #137: through to an error
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(0);
      });
      // Nullish sources copy nothing; the scalar kinds have no own
      // enumerable string keys. Either way the target answers unchanged.
      c.localGet(0);
      this.mb.setBody(
        idx,
        dx !== undefined
          ? [
              I32,
              this.objRef(),
              I32,
              I32,
              this.entryRef(),
              this.dynRef(),
              this.dynRef(),
              I32,
              this.deps.strRef(),
              { kind: "ref", nullable: true, typeIndex: this.deps.errT() },
              ...(this.accessorsLive ? [this.dynRef(), this.dynRef()] : []),
              ...(except ? [I32, I32] : []),
              ...(this.accessorsLive ? ownEnumWalkLocalTypes(this) : []),
            ]
          : [
              I32,
              this.objRef(),
              I32,
              I32,
              this.entryRef(),
              this.dynRef(),
              this.dynRef(),
              ...(this.accessorsLive ? [this.dynRef(), this.dynRef()] : []),
              ...(except ? [I32, I32] : []),
              ...(this.accessorsLive ? ownEnumWalkLocalTypes(this) : []),
            ],
        c.bytes(),
      );
    });
  },

  /** %w.dyn.spreadSource(src) → the value an island object spread copies
   * from (unit A1): a FUNC with an own-property table answers that
   * table's ENUMERABLE half (an ordinary OBJ, `defineProps`'s enumT), so
   * `assign` copies exactly the members Node's CopyDataProperties would;
   * an object carrying the error encoding's `%error` marker (a caught
   * error held in an `any`) refuses by name, null with the Error pending:
   * Node's error members are non-enumerable and copy nothing, while the
   * encoding's would copy, marker included, and make the copy an error
   * (S021/S025); every other value answers itself. */
  spreadSource(): number {
    return this.cached("spreadSource", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const FP = 1;
      if (this.typedLive) {
        // Unit I: a dynamic typed array's elements are not an entry table.
        c.localGet(0);
        c.structGet(this.dynT(), DYN_KIND);
        c.localSet(2);
        this.typedArm(c, 0, 2, () => this.typedFence(c, "spreading", (x) => x.refNull(this.dynT())));
      }
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      // GH #191: an error's own encoding copies what Node's
      // CopyDataProperties would — its listing (errUserView: a mirrored
      // class's own members, a program's expandos).
      this.objPayload(c, (x) => x.localGet(0));
      c.call(this.errLinkOf());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.boxObj(c, (x) => {
        this.objPayload(x, (y) => y.localGet(0));
        x.call(this.errUserView());
      });
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, "%error");
      c.call(this.objGet());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "spreading an error value (an object carrying the reserved %error member) into an island object literal is not supported yet"));
      c.refNull(this.dynT());
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_CLOS);
      c.call(this.fnPropsFind());
      c.localTee(FP);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(FP);
      c.structGet(this.fnPropsT(), 1);
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }, ...(this.typedLive ? [I32] : [])], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    assignRaw: (typeof dynAssignPart)["assignRaw"];
    spreadSource: (typeof dynAssignPart)["spreadSource"];
  }
}
