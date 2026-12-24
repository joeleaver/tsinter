/* DynBuilder part: hasOwn, the sloppy-mode set, the binary-like test,
 * `in` (hasKey), and the index key.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_REF, FN_CLOS, FN_PROTO } from "./layout.js";
import { fnSet } from "./fn-set.js";
import { fnHas } from "./conv-fn-members.js";
import { KEY_ABSENT, KEY_UNKNOWN, builtinKey } from "./builtin-ctor-keys.js";
import { bytesHas, pushIsByteArray } from "./bytes-has.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynHasKeyPart = {
  /** %w.dyn.hasOwn(d, k) → i32 — `Object.hasOwn(d, k)`,
   * `scr_dyn_has_own` ported: OBJ answers own-member presence (a member
   * holding undefined still answers true — the tree stores PRESENCE),
   * ARR and STR answer "length" and canonical in-range indices, every
   * other kind answers false, and a NULLISH receiver throws ToObject's
   * catchable "Cannot convert undefined or null to object".
   *
   * THE STR AND FUNC ARMS ARE NOT IN THE C RUNTIME, deliberately.
   * `scr_dyn_has_own` has OBJ and ARR arms and stops, so it answers false
   * where Node answers true for `Object.hasOwn("abc", "length")` and for
   * `Object.hasOwn(f, "name")` — while `scr_dyn_key_get` DOES model
   * string length and index reads AND the two function-instance members,
   * which S015 names as the forms that work — answering false for them
   * would contradict the register's own stated boundary. That reads as an
   * omission rather than a stance, so this lane matches NODE (verified:
   * Node answers true for `name` and `length` on a function; `call` is
   * a PROTOTYPE member, which `in` finds through fnHas and this own-key
   * test does not). The C lane lacks both arms today; the convergence is
   * task-tracked, and matching Node REMOVES a divergence rather than
   * adding one, so there is nothing to register here. */
  hasOwn(): number {
    return this.cached("hasOwn", [this.dynRef(), this.deps.strRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      const IDX = 3;
      const FP = 4;
      const R = 5;
      const XT = 6; // view-extras.ts' table
      this.deps.envViewName(c);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "'in' or Object.hasOwn on");
      this.symFence(c, K, "'in' or Object.hasOwn on");
      // Unit I: a typed array's own properties are its elements (GH #904).
      this.typedArm(c, 0, K, () => {
        c.localGet(1);
        c.call(this.canonIdx());
        c.localTee(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.ifResult(I32);
        c.localGet(IDX);
        c.f64ConvertI32U();
        this.typedLength(c, 0);
        c.f64Lt();
        c.else_();
        c.i32Const(0);
        c.end();
      });
      this.errProtoGuard(c, (x) => x.localGet(0), "'in', Object.hasOwn or hasOwnProperty on"); // GH #238 (review)
      if (this.viewExtrasOn()) {
        // an array-extending interface's named member (view-extras.ts)
        this.viewExtras(c, (x) => x.localGet(0));
        c.localTee(XT);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(XT);
        c.localGet(1);
        c.call(idx);
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        c.end();
      }
      this.arm(c, K, [DK.UNDEF, DK.NULL], () => {
        this.pushToObjectFail(c);
        c.i32Const(0);
      });
      // INC-29 U1: a net handle's own and inherited members are not
      // modelled as a table, so `in` and Object.hasOwn on one are fenced
      // rather than answered false (SEMANTICS.md S087 (f)).
      if (this.handleLive()) {
        this.arm(c, K, [DK.HANDLE], () => {
          this.handleFence(c, "'in' or Object.hasOwn");
          c.i32Const(0);
        });
      }
      this.arm(c, K, [DK.OBJ], () => {
        this.objPayload(c, (x) => x.localGet(0));
        c.localGet(1);
        c.call(this.objGetRaw());
        c.refIsNull();
        c.i32Eqz();
        if (this.regexLive) {
          // Unit F1: a RegExp's lastIndex is an own (non-enumerable) data
          // property.
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objRegexT());
          c.localGet(1);
          this.deps.lit(c, "lastIndex");
          c.call(this.deps.strEq());
          c.i32And();
          c.i32Or();
        }
      });
      if (this.tplLive) {
        // Unit A2: a tag call's strings array owns `raw` (non-enumerable);
        // its raw array (S080: a `$dynTpl` box holding the undefined
        // immortal) does not.
        c.localGet(0);
        c.refTest(this.tplT());
        c.ifVoid();
        c.localGet(1);
        this.deps.lit(c, "raw");
        c.call(this.deps.strEq());
        c.ifVoid();
        c.localGet(0);
        c.refCast(this.tplT());
        c.structGet(this.tplT(), 3);
        c.globalGet(this.undefinedGlobal());
        c.refEq();
        c.i32Eqz();
        c.return_();
        c.end();
        c.end();
      }
      this.arm(c, K, [DK.ARR, DK.STR], () => {
        this.pushIsLength(c, (x) => x.localGet(1));
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(1);
        c.call(this.canonIdx());
        c.localTee(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.ifResult(I32);
        c.localGet(IDX);
        c.localGet(K);
        c.i32Const(DK.ARR);
        c.i32Eq();
        c.ifResult(I32);
        this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(0)));
        c.else_();
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.arrayLen();
        c.end();
        c.i32LtU();
        c.else_();
        c.i32Const(0);
        c.end();
        c.end();
        // An in-range index of an ARRAY whose slot is a hole answers false,
        // as HasProperty does (a slot holding a typed array's `undefined`
        // once the program made a typed hole stops in arrHas, S119 (b)).
        c.localTee(R);
        c.localGet(K);
        c.i32Const(DK.ARR);
        c.i32Eq();
        c.i32And();
        c.localGet(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.i32And();
        c.ifVoid();
        this.arrHas(c, (x) => this.arrPayload(x, (y) => y.localGet(0)), (x) => x.localGet(IDX));
        c.refIsNull();
        c.ifVoid();
        c.i32Const(0);
        c.localSet(R);
        c.end();
        c.end();
        c.localGet(R);
      });
      // BYTES: canonical in-range indices ONLY — NOT "length", unlike the
      // ARR/STR arm just above. Measured directly: `Object.hasOwn([1,2],
      // "length")` and `Object.hasOwn("ab", "length")` are both true
      // (array/string length IS a real own property, non-enumerable but
      // present), while `Object.hasOwn(new Uint8Array(2), "length")` is
      // FALSE — `Object.getOwnPropertyNames(new Uint8Array(n))` lists only
      // the numeric indices; TypedArray's `length` is an INHERITED
      // prototype accessor, not an own slot. `keyGet`'s "length" handling
      // is unaffected (reading `u["length"]` still answers correctly —
      // this is only about OWN-ness, not readability).
      this.arm(c, K, [DK.BYTES], () => {
        c.localGet(1);
        c.call(this.canonIdx());
        c.localTee(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.ifResult(I32);
        c.localGet(IDX);
        this.bytesLenI32(c, (x) => this.bytesPayloadBytes(x, (y) => y.localGet(0)));
        c.i32LtU();
        c.else_();
        c.i32Const(0);
        c.end();
      });
      // The two members a FUNC box owns — keyGet's arm, asked the other
      // way round — OR'd with the P4 table (BOTH enum and hidden: get-
      // shaped surfaces ignore enumerability). Every other key falls
      // through to false.
      this.arm(c, K, [DK.FUNC], () => {
        c.localGet(1);
        this.deps.lit(c, "name");
        c.call(this.deps.strEq());
        this.pushIsLength(c, (x) => x.localGet(1));
        c.i32Or();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_CLOS);
        c.call(this.fnPropsFind());
        c.localTee(FP);
        c.refIsNull();
        c.i32Eqz();
        c.ifResult(I32);
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), 1);
        });
        c.localGet(1);
        c.call(this.objGet());
        c.refIsNull();
        c.i32Eqz();
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), 2);
        });
        c.localGet(1);
        c.call(this.objGet());
        c.refIsNull();
        c.i32Eqz();
        c.i32Or();
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Or();
        // GH #647: what else a built-in constructor read from a dynamic
        // value owns now (builtin-ctor-keys.ts).
        c.localSet(R);
        c.localGet(0);
        c.localGet(1);
        c.call(builtinKey(this));
        c.localTee(IDX);
        c.i32Const(KEY_ABSENT);
        c.i32GeS();
        c.ifVoid();
        c.localGet(R);
        c.localGet(IDX);
        c.i32Const(KEY_ABSENT);
        c.i32GtS();
        c.i32Or();
        c.return_();
        c.end();
        c.localGet(R);
        c.i32Eqz();
        c.localGet(IDX);
        c.i32Const(KEY_UNKNOWN);
        c.i32Eq();
        c.i32And();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "'in' or Object.hasOwn on a constructor read from a dynamic value (`x.constructor`) is not supported yet"));
        c.end();
        c.localGet(R);
        // GH #86 review: Node's ordinary functions OWN `prototype` and
        // arrows and methods do not. A box built from a function of known
        // kind answers (FN_PROTO); one that crossed anonymously fences
        // rather than answer false for a constructor.
        c.localTee(R);
        c.i32Eqz();
        c.localGet(1);
        this.deps.lit(c, "prototype");
        c.call(this.deps.strEq());
        c.i32And();
        c.ifVoid();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_PROTO);
        c.i32Const(3); // GH #156: the kind bits above
        c.i32And();
        c.i32Const(1);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_PROTO);
        c.i32Const(3); // GH #156: the kind bits above
        c.i32And();
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "'prototype' in or Object.hasOwn on a function held in a dynamic value (whether it is a constructor is not recorded) is not supported yet"));
        c.end();
        c.localGet(R);
      });
      // C routes an island receiver to the ENGINE's own Object.hasOwn;
      // unconstructible here, and `false` would be a silent wrong answer.
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      c.i32Const(0);
      this.mb.setBody(
        idx,
        [
          I32 /* K=2 */,
          I32 /* IDX=3 */,
          { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=4 */,
          I32 /* R=5 */,
          ...(this.viewExtrasOn() ? [this.dynRef() /* XT=6 */] : []),
        ],
        c.bytes(),
      );
    });
  },

  /** A write in sloppy code (GH #86 review): a string, number or boolean
   * receiver ignores it, as JS does; everything else writes as keySet
   * does — undefined and null still throw. */
  sloppySet(): number {
    return this.cached("sloppy:keySet", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      const K = 3;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "assigning a member of");
      this.symFence(c, K, "assigning a member of");
      this.arm(c, K, [DK.STR, DK.NUM, DK.BOOL], () => {});
      if (this.tplLive) {
        // S080: sloppy code's write into a frozen tag strings array is
        // ignored, as in Node.
        c.localGet(0);
        c.refTest(this.tplT());
        c.ifVoid();
        c.return_();
        c.end();
      }
      if (!this.objModelLive) {
        // (with the object model the flag below tells keySet's arm)
        this.arm(c, K, [DK.FUNC], () => {
          c.localGet(0);
          c.localGet(1);
          c.localGet(2);
          c.i32Const(1);
          c.call(fnSet(this));
        });
      }
      if (this.objModelLive) {
        // Units U3 + U4: the write's rejections are silent (om.set reads
        // and clears the flag on entry).
        c.i32Const(1);
        c.globalSet(this.om.sloppyGlobal());
      }
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.keySet());
      if (this.objModelLive) {
        c.i32Const(0);
        c.globalSet(this.om.sloppyGlobal());
      }
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** %w.dyn.isBinaryLike(d) → i32: a Uint8Array/Buffer, a typed array, or a
   * URL held in a dynamic value (dyn.argStr's wide parameters). */
  isBinaryLike(): number {
    return this.cached("isBinaryLike", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => c.i32Const(0));
      this.symArm(c, K, () => c.i32Const(0));
      this.typedArm(c, 0, K, () => c.i32Const(1));
      this.arm(c, K, [DK.BYTES], () => c.i32Const(1));
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult(I32);
      if (this.urlLive) {
        this.objPayload(c, (x) => x.localGet(0));
        c.refTest(this.objUrlT());
      } else {
        c.i32Const(0);
      }
      c.else_();
      c.i32Const(0);
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** %w.dyn.hasKey(d, k) → i32 — `k in d` with a RUNTIME string key (the
   * `dyn.hasKey` libCall; the compile-time `dynHasKey` fold, per value).
   * HasProperty as far as the tree models it:
   *  - a primitive receiver (undefined, null, boolean, number, string)
   *    throws Node's TypeError "Cannot use 'in' operator to search for
   *    'k' in <String(d)>" — `in` never boxes its right operand;
   *  - OBJ answers through `memberLookup` — the own entry, then each
   *    prototype link where Object.create links exist, accessor members
   *    included, an island RegExp's own lastIndex too; an INHERITED
   *    Object.prototype name still answers false (SEMANTICS.md S015);
   *  - ARR, a tag call's strings array and FUNC (name, length, its own
   *    property table) answer exactly as Object.hasOwn does (hasOwn below,
   *    reused);
   *  - a typed array, Uint8Array or Buffer answers its elements and the
   *    names it inherits, from a replaced prototype too (bytes-has.ts);
   *  - what the tree cannot answer is refused BY NAME, never answered
   *    false: a net/http handle (S087 (f)), an island (engine) value and a
   *    non-index key on a DataView.
   * Borrows both; may throw (the pending check follows the call). */
  hasKey(): number {
    return this.cached("hasKey", [this.dynRef(), this.deps.strRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      this.deps.envViewName(c);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "'in' on");
      this.symFence(c, K, "'in' on");
      this.errProtoGuard(c, (x) => x.localGet(0), "'in' on");
      // GH #904: elements and inherited names (bytes-has.ts).
      this.typedArm(c, 0, K, () => {
        c.localGet(0);
        c.localGet(1);
        c.call(bytesHas(this));
      });
      if (this.bytesDynLive) {
        pushIsByteArray(this, c, 0);
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.call(bytesHas(this));
        c.return_();
        c.end();
      }
      if (this.viewExtrasOn()) {
        // an array-extending interface's named member (view-extras.ts)
        c.localGet(0);
        c.localGet(1);
        c.call(this.hasOwn());
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      }
      this.arm(c, K, [DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.STR], () => {
        this.deps.throwTypeError(c, (x) => {
          this.deps.lit(x, "Cannot use 'in' operator to search for '");
          x.localGet(1);
          x.call(this.deps.concat());
          this.deps.lit(x, "' in ");
          x.call(this.deps.concat());
          x.localGet(0);
          x.call(this.toStr());
          x.call(this.deps.concat());
        });
        c.i32Const(0);
      });
      // GH #647: a function's own members, then Function.prototype's and
      // Object.prototype's.
      this.arm(c, K, [DK.FUNC], () => {
        c.localGet(0);
        c.localGet(1);
        c.call(fnHas(this));
      });
      if (this.handleLive()) {
        this.arm(c, K, [DK.HANDLE], () => {
          this.handleFence(c, "'in' or Object.hasOwn");
          c.i32Const(0);
        });
      }
      this.arm(c, K, [DK.OBJ], () => {
        if (this.builtinTablesLive) {
          // GH #183/#185: an untyped container's prototype members.
          c.localGet(0);
          c.localGet(1);
          c.call(this.builtinProtoHas());
          c.ifVoid();
          c.i32Const(1);
          c.return_();
          c.end();
        }
        // A class-instance view: its prototype's methods and getters are
        // `in` it, as in Node (the snapshot holds the own fields only).
        this.classViewHasMember(c, 0, 1);
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        // GH #191: a mirrored error's prototype method or accessor (and
        // an own member) is `in` it.
        if (this.deps.errView !== undefined) {
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errViewKind());
          c.f64Const(1);
          c.f64Eq();
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errViewKind());
          c.f64Const(3);
          c.f64Eq();
          c.i32Or();
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errViewKind());
          c.f64Const(5);
          c.f64Eq();
          c.i32Or();
          c.ifVoid();
          c.i32Const(1);
          c.return_();
          c.end();
        }
        // S138: an Error subclass's prototype member, which its encoding
        // lacks (Node: true).
        if (this.deps.errProtoDeclares !== undefined) {
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errProtoFence());
        }
        this.objPayload(c, (x) => x.localGet(0));
        c.localGet(1);
        c.call(this.memberLookup());
        c.refIsNull();
        c.i32Eqz();
        if (this.regexLive) {
          // Unit F1: a RegExp's lastIndex is an own data property.
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objRegexT());
          c.localGet(1);
          this.deps.lit(c, "lastIndex");
          c.call(this.deps.strEq());
          c.i32And();
          c.i32Or();
        }
      });
      // A DataView: a canonical index is asked of hasOwn, every other key
      // stops (GH #395). Every other BYTES value was answered above.
      this.arm(c, K, [DK.BYTES], () => {
        c.localGet(1);
        c.call(this.canonIdx());
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "'in' with a non-index key on a Uint8Array or Buffer held in a dynamic value is not supported yet"));
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(0);
        c.localGet(1);
        c.call(this.hasOwn());
      });
      this.arm(c, K, [DK.JSVAL], () => {
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "'in' on an engine (island) value held in a dynamic value is not supported yet"));
        c.i32Const(0);
      });
      c.localGet(0);
      c.localGet(1);
      c.call(this.hasOwn());
      this.mb.setBody(idx, [I32 /* K=2 */], c.bytes());
    });
  },

  /** ToObject's refusal, shared by every walk that takes a receiver:
   * leaves a catchable TypeError in the cell, caller unwinds. */
  pushToObjectFail(c: Code): void {
    this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert undefined or null to object"));
  },

  /** %w.dyn.idxKey(k) → the ARRAY-INDEX number `k` spells, or -1 when it
   * spells none — the ORDERING predicate, deliberately distinct from
   * `canonIdx`. Object.keys puts integer-like keys first, and the range
   * that qualifies is the full [0, 2^32-2]: canonIdx's overflow guard
   * bails around 2^31, which is harmless for reads (both rules answer
   * undefined) and WRONG here. Verified against Node with keys
   * {z, "4294967295", "4294967294", "0"} → ["0","4294967294","z",
   * "4294967295"]: 2^32-2 sorts as an index and 2^32-1 does not.
   * `scr_dyn_key_is_index` exactly, accumulating in f64 because the
   * answers do not fit i32. */
  idxKey(): number {
    return this.cached("idxKey", [this.deps.strRef()], [F64], (idx) => {
      const c = new Code();
      const N = 1;
      const I = 2;
      const V = 3;
      const U = 4;
      c.localGet(0);
      c.arrayLen();
      c.localTee(N);
      c.i32Eqz();
      c.localGet(N);
      c.i32Const(10); // 4294967294 is ten digits; anything longer cannot be one
      c.i32GtU();
      c.i32Or();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.localGet(N);
      c.i32Const(1);
      c.i32GtU();
      c.ifVoid();
      c.localGet(0);
      c.i32Const(0);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x30);
      c.i32Eq();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.end();
      c.f64Const(0);
      c.localSet(V);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x30);
      c.i32Sub();
      c.localTee(U);
      c.i32Const(9);
      c.i32GtU();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.localGet(V);
      c.f64Const(10);
      c.f64Mul();
      c.localGet(U);
      c.f64ConvertI32U();
      c.f64Add();
      c.localSet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      c.f64Const(4294967294);
      c.f64Gt();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, F64, I32], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    hasOwn: (typeof dynHasKeyPart)["hasOwn"];
    sloppySet: (typeof dynHasKeyPart)["sloppySet"];
    isBinaryLike: (typeof dynHasKeyPart)["isBinaryLike"];
    hasKey: (typeof dynHasKeyPart)["hasKey"];
    pushToObjectFail: (typeof dynHasKeyPart)["pushToObjectFail"];
    idxKey: (typeof dynHasKeyPart)["idxKey"];
  }
}
