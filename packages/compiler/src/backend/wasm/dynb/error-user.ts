/* DynBuilder part: errors as user objects: the user view of an error,
 * its hidden entries, name fences, the user walk, Error.prototype, and
 * the global box's guards.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { ERR_MSG_UNSURE, ERR_OWN_NAME, ERRV_PROBE } from "../../../ir/nodes.js";
import { F64, I32, type ValType } from "../module.js";
import { DK, DYN_KIND, DYN_REF, ENTRY_KEY, ENTRY_VALUE, OBJ_LEN, OBJ_ENTRIES } from "./layout.js";
import { CONV_FNS, PRIM_PROTO } from "./conv-fn-members.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynErrorUserPart = {
  /** %w.dyn.objWalk(d, mode) → the fresh dyn array behind Object.keys
   * (mode 0), Object.values (1) and Object.entries (2) — `scr_dyn_objwalk`
   * ported. OBJ walks its members in JS OWN-KEY ORDER: array-index keys
   * ascending FIRST (the `idxKey` range, not canonIdx's), then everything
   * else in insertion order. ARR answers its dense indices; a nullish
   * receiver throws ToObject's TypeError; the scalar kinds have no own
   * enumerable string keys and answer the empty array.
   *
   * Two departures from the C body, neither observable:
   *  - C precomputes each key's index-ness into a scratch array and
   *    selection-scans that; the scan here re-derives it per pass, which
   *    is the same order without the allocation (dyn objects are small
   *    and index keys in them are rare).
   *  - STRING receivers list one key PER UTF-16 CODE UNIT, which is
   *    Node's own answer. C walks code POINTS over its UTF-8 storage and
   *    says so in a comment ("one entry where JS lists two lone
   *    surrogates"); S002's storage makes the exact answer free here, and
   *    the two agree on every string without an astral character — which
   *    is every string a corpus program can hold, since the C lane would
   *    already fail the differential on one. */
  /** %w.dyn.errUserView(obj) → obj itself, or for an error's dynamic
   * encoding a copy without its `%error` marker and the error's `name`,
   * `message`, `stack` and stamped `code` entries (GH #193): Node does not
   * list them (the marker does not exist; the rest are non-enumerable or on
   * the prototype), so a program's key listing or Object.assign walks the
   * copy and an expando the program wrote still shows — a `code` it wrote
   * included. A `name` the program made own is listed where it was first
   * written, and a `message` written over "" stops by name (err-own.ts).
   * The runtime's own walks (inspection, JSON) hide them their own way. */
  errUserView(): number {
    return this.cached("errUserView", [this.objRef()], [this.objRef()], (idx) => this.emitErrUserView(idx, false));
  },

  /** %w.dyn.errListMember(obj, key) → errListView(obj) cut down to the
   * entry it lists for `key`: at most that one entry, so a walk that reads
   * each member again costs a listing in all, not one per member
   * (GH #945). Any object but a mirrored error's encoding is itself. */
  errListMember(): number {
    return this.cached("errListMember", [this.objRef(), this.deps.strRef()], [this.objRef()], (idx) => this.emitErrUserView(idx, true));
  },

  /** The body of errUserView, or (`one`) of errListMember. */
  emitErrUserView(idx: number, one: boolean): void {
    const objT = this.objT();
    const entryT = this.entryT();
    const entries = this.entriesArrayType();
    const c = new Code();
    const P = one ? 2 : 1; // the first local after the parameters
    const CP = P;
    const N = P + 1;
    const I = P + 2;
    const E = P + 3;
    const ERR = P + 4;
    const ALT = P + 6; // `one`: the marker key that lists as `key`
    if (one) {
      c.localGet(0);
      this.deps.lit(c, ERRV_PROBE);
      c.call(this.errViewKind());
      c.f64Const(9);
      c.f64Ne();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      c.localGet(1);
      c.localSet(ALT);
      for (const [key, marker] of [["name", ERR_OWN_NAME], ["message", ERR_MSG_UNSURE]] as const) {
        c.localGet(1);
        this.deps.lit(c, key);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.deps.lit(c, marker);
        c.localSet(ALT);
        c.end();
      }
    }
    c.localGet(0);
    c.call(this.errLinkOf());
    c.localTee(ERR);
    c.refIsNull();
    c.ifVoid();
    c.localGet(0);
    c.return_();
    c.end();
    this.errNameFence(c, ERR);
    this.pushNewObj(c, false);
    c.localSet(CP);
    c.localGet(0);
    c.structGet(objT, OBJ_LEN);
    c.localSet(N);
    const view = this.deps.errView;
    if (view !== undefined) {
      // GH #191: an error whose class mirrors it lists its own keys in
      // the encoding's order (Node's: errFieldSync places a property
      // first assigned after the crossing), values live, then the
      // program's expandos; errT's `name` and `message` only where the
      // class makes them own (kind 1), a place unknown (kind 4) stops.
      const KD = P + 5;
      c.localGet(0);
      this.deps.lit(c, ERRV_PROBE);
      c.call(this.errViewKind());
      c.f64Const(9);
      c.f64Eq();
      c.ifVoid();
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(I);
      c.arrayGet(entries);
      c.localSet(E);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.localGet(E);
      c.structGet(entryT, ENTRY_KEY);
      this.deps.lit(c, "%error");
      c.call(this.deps.strEq());
      c.brIf(0);
      if (one) {
        for (const key of [1, ALT]) {
          c.localGet(E);
          c.structGet(entryT, ENTRY_KEY);
          c.localGet(key);
          c.call(this.deps.strEq());
        }
        c.i32Or();
        c.i32Eqz();
        c.brIf(0);
      }
      // an own `name` a write from outside the class made, a `message`
      // written over "" (err-own.ts)
      this.errOwn.markerArm(c, E, ERR, CP, 0);
      view(c, "kind", (x) => {
        x.localGet(ERR);
        x.localGet(E);
        x.structGet(entryT, ENTRY_KEY);
      });
      c.localTee(KD);
      c.f64Const(4);
      c.f64Eq();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "JSON, a key listing or Object.assign of an instance of an Error subclass held in a dynamic value (unknown, any, a catch binding) whose own 'name' or 'message' is set where its place or presence is unknown (SEMANTICS.md S138)"));
      c.end();
      // errT's own members, unless the class owns them
      c.localGet(KD);
      c.f64Const(1);
      c.f64Ne();
      c.ifVoid();
      this.errHiddenEntry(c, E, ERR);
      c.brIf(1);
      c.end();
      c.localGet(CP);
      c.localGet(E);
      c.structGet(entryT, ENTRY_KEY);
      c.localGet(KD);
      c.f64Const(1);
      c.f64Eq();
      c.ifResult(this.dynRef());
      view(c, "get", (x) => {
        x.localGet(ERR);
        x.localGet(E);
        x.structGet(entryT, ENTRY_KEY);
      });
      c.else_();
      c.localGet(E);
      c.structGet(entryT, ENTRY_VALUE);
      c.end();
      c.call(this.objPut());
      c.br(0);
      c.end();
      c.end();
      c.localGet(CP);
      c.return_();
      c.end();
    }
    if (!one) {
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(I);
      c.arrayGet(entries);
      c.localSet(E);
      c.block();
      this.errOwn.markerArm(c, E, ERR, CP, 0);
      this.errHiddenEntry(c, E, ERR);
      c.brIf(0);
      c.localGet(CP);
      c.localGet(E);
      c.structGet(entryT, ENTRY_KEY);
      c.localGet(E);
      c.structGet(entryT, ENTRY_VALUE);
      c.call(this.objPut());
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
    }
    c.localGet(CP);
    const locals: ValType[] = [this.objRef(), I32, I32, this.entryRef(), { kind: "ref", nullable: true, typeIndex: this.deps.errT() }, F64];
    if (one) locals.push(this.deps.strRef());
    this.mb.setBody(idx, locals, c.bytes());
  },

  /** Pushes i32: is entry local `E` of the encoding of the error in local
   * `ERR` one the user view hides — the marker, the error's `name`,
   * `message` and `stack`, and a `code` the runtime placed (GH #193)? */
  errHiddenEntry(c: Code, E: number, ERR: number): void {
    const entryT = this.entryT();
    c.i32Const(0);
    for (const key of ["%error", "name", "message", "stack"]) {
      c.localGet(E);
      c.structGet(entryT, ENTRY_KEY);
      this.deps.lit(c, key);
      c.call(this.deps.strEq());
      c.i32Or();
    }
    c.localGet(E);
    c.structGet(entryT, ENTRY_KEY);
    this.deps.lit(c, "code");
    c.call(this.deps.strEq());
    c.ifResult(I32);
    this.errOwn.codeHidden(c, ERR);
    c.else_();
    c.i32Const(0);
    c.end();
    c.i32Or();
  },

  /** S138: when the error in local `err` (non-null) is an instance of a
   * user Error subclass setting its own `name`, a listing of its encoding
   * stops by name (Node lists the own name; the encoding cannot). */
  errNameFence(c: Code, err: number): void {
    const test = this.deps.errNameTest;
    if (test === undefined) return;
    test(c, (x) => x.localGet(err));
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, "JSON, a key listing or Object.assign of an instance of an Error subclass setting its own name, held in a dynamic value (unknown, any, a catch binding) — Node lists the own name, the dynamic error does not (SEMANTICS.md S138)"),
    );
    c.end();
  },

  /** %w.dyn.errNameListFence(obj) — errNameFence over an encoding (JSON's
   * object walk): nothing for any other object. */
  errNameListFence(): number {
    return this.cached("errNameListFence", [this.objRef()], [], (idx) => {
      const c = new Code();
      const ERR = 1;
      if (this.deps.errNameTest !== undefined) {
        c.localGet(0);
        c.call(this.errLinkOf());
        c.localTee(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.errNameFence(c, ERR);
        c.end();
      }
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  },

  /** %w.dyn.objWalkUser(d, mode) — objWalk for a PROGRAM's key listing
   * (Object.keys/values/entries, an object rest): an error's encoding walks
   * as errUserView (GH #193). */
  objWalkUser(): number {
    return this.cached("objWalkUser", [this.dynRef(), I32], [this.dynRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      this.boxObj(c, (x) => {
        this.objPayload(x, (y) => y.localGet(0));
        x.call(this.errUserView());
      });
      c.localGet(1);
      c.call(this.objWalk());
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(this.objWalk());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  errProtoG(k: number): number {
    this.errProtoGl[k] ??= this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    return this.errProtoGl[k]!;
  },

  /** %w.dyn.errorProto<k>() → the prototype object of builtin error kind
   * `k` (0 Error, 1 TypeError, 2 RangeError, 3 SyntaxError), created once:
   * a linked object whose prototype is Error.prototype (kinds 1-3) or the
   * Object.prototype stand-in (Error). Only its identity is modeled.
   * Kinds PRIM_PROTO and up are String.prototype, Number.prototype and
   * Boolean.prototype (GH #647), modeled the same way (and printed: each
   * has no enumerable property, so Node prints `{}`). */
  errorProto(k: number): number {
    return this.cached(`errorProto${k}`, [], [this.dynRef()], (idx) => {
      const c = new Code();
      const g = this.errProtoG(k);
      c.globalGet(g);
      c.refIsNull();
      c.ifVoid();
      // U8b: unshaped, as keyGet fences reads through it (errProtoGuard).
      this.boxObj(c, (x) => this.pushNewLinkedObj(x, (y) => y.call(k === 0 || k >= PRIM_PROTO ? this.om.objectProto() : this.errorProto(0)), false));
      c.globalSet(g);
      c.end();
      c.globalGet(g);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.isErrProto(d) → i32: is `d` one of errorProto's objects?
   * 1 an error prototype, 2 + i the prototype of CONV_FNS[i], else 0. */
  isErrProto(): number {
    return this.cached("isErrProto", [this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      for (let k = 0; k < PRIM_PROTO + CONV_FNS.length; k++) {
        const g = this.errProtoG(k);
        c.globalGet(g);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.globalGet(g);
        c.structGet(dynT, DYN_REF);
        c.refEq();
        c.ifVoid();
        c.i32Const(k < PRIM_PROTO ? 1 : 2 + k - PRIM_PROTO);
        c.return_();
        c.end();
        c.end();
      }
      c.i32Const(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** GH #238: stop by name when the value `getD` pushes is an error
   * prototype object — only its identity is modeled (===, Set/WeakSet/Map
   * keys); `what` names the use. */
  errProtoGuard(c: Code, getD: (c: Code) => void, what: string): void {
    if (!this.errProtoLive) return;
    getD(c);
    c.call(this.isErrProto());
    c.ifVoid();
    getD(c);
    c.call(this.isErrProto());
    c.i32Const(2);
    c.i32GeS();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, `${what} String.prototype, Number.prototype or Boolean.prototype held as a dynamic value is not supported yet: only its identity and how it prints are modeled`));
    c.end();
    this.deps.fence(c, (x) => this.deps.lit(x, `${what} an error prototype (Error.prototype, or the prototype of an Error, TypeError, RangeError or SyntaxError) held as a dynamic value is not supported yet: only its identity is modeled`));
    c.unreachable();
    c.end();
  },

  /** The globalThis box (null until its builtin value is first built). */
  globalBoxG(): number {
    this.globalBoxGl ??= this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    return this.globalBoxGl;
  },

  /** Stop by name when the value `getD` pushes is the globalThis box:
   * its own keys are a stand-in (hidden accessors for the standard
   * globals), so no reflection may report them. */
  globalReflectGuard(c: Code, getD: (c: Code) => void, errProtoToo = true): void {
    if (errProtoToo) this.errProtoGuard(c, getD, "reflecting over (listing, copying, printing, serializing or describing the properties of)");
    if (!this.globalBoxLive) return;
    const dynT = this.dynT();
    c.globalGet(this.globalBoxG());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    getD(c);
    c.structGet(dynT, DYN_REF);
    c.globalGet(this.globalBoxG());
    c.structGet(dynT, DYN_REF);
    c.refEq();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, "reflecting over globalThis held as a dynamic value (listing, copying, printing, serializing or describing its properties, or reading its prototype) is not supported yet"));
    c.unreachable();
    c.end();
    c.end();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    errUserView: (typeof dynErrorUserPart)["errUserView"];
    errListMember: (typeof dynErrorUserPart)["errListMember"];
    emitErrUserView: (typeof dynErrorUserPart)["emitErrUserView"];
    errHiddenEntry: (typeof dynErrorUserPart)["errHiddenEntry"];
    errNameFence: (typeof dynErrorUserPart)["errNameFence"];
    errNameListFence: (typeof dynErrorUserPart)["errNameListFence"];
    objWalkUser: (typeof dynErrorUserPart)["objWalkUser"];
    errProtoG: (typeof dynErrorUserPart)["errProtoG"];
    errorProto: (typeof dynErrorUserPart)["errorProto"];
    isErrProto: (typeof dynErrorUserPart)["isErrProto"];
    errProtoGuard: (typeof dynErrorUserPart)["errProtoGuard"];
    globalBoxG: (typeof dynErrorUserPart)["globalBoxG"];
    globalReflectGuard: (typeof dynErrorUserPart)["globalReflectGuard"];
  }
}
