/* Assembler part: DOMException (INC-27 U5). `class:domex`, the legacy
 * code, the inspect header, the constructor, the class test, the
 * getter-only refusal and the cause; and an error's name / message
 * slot write.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { CI_PRE } from "../../classes.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import { DOMEX_HAS_CAUSE, DOMEX_CAUSE, EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsDomexceptionPart = {
  /** `class:domex` — errT's five fields, then `hasCause` (i32, the
   * PRESENCE of the options bag's own `cause` member: an explicit
   * `cause: undefined` counts) and `cause` (the value, the undefined
   * singleton when absent). Both immutable: Node's `cause` is fixed at
   * construction. Field indices 5 and 6, one further with ERR_IDH (DOMEX_HAS_CAUSE, DOMEX_CAUSE). */
  domexT(): number {
    if (this.domexType !== null) return this.domexType;
    const exc = this.exc();
    this.domexType = this.mb.subStructType(
      "class:domex",
      [...exc.errFields, { storage: I32, mutable: false }, { storage: this.dyn.dynRef(), mutable: false }],
      exc.errT,
    );
    return this.domexType;
  },

  /** %w.domex.code(name) → f64 — Node's legacy DOMException code table,
   * transcribed from a measured Node v24 run over every legacy name
   * (exact and case-sensitive; DOMStringSizeError, NoDataAllowedError and
   * ValidationError are 0 there, as is every non-legacy name). */
  domexCodeHelper(): number {
    if (this.domexCodeFunc !== null) return this.domexCodeFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [F64]), "%w.domex.code");
    this.domexCodeFunc = idx;
    const table: [string, number][] = [
      ["IndexSizeError", 1],
      ["HierarchyRequestError", 3],
      ["WrongDocumentError", 4],
      ["InvalidCharacterError", 5],
      ["NoModificationAllowedError", 7],
      ["NotFoundError", 8],
      ["NotSupportedError", 9],
      ["InUseAttributeError", 10],
      ["InvalidStateError", 11],
      ["SyntaxError", 12],
      ["InvalidModificationError", 13],
      ["NamespaceError", 14],
      ["InvalidAccessError", 15],
      ["TypeMismatchError", 17],
      ["SecurityError", 18],
      ["NetworkError", 19],
      ["AbortError", 20],
      ["URLMismatchError", 21],
      ["QuotaExceededError", 22],
      ["TimeoutError", 23],
      ["InvalidNodeTypeError", 24],
      ["DataCloneError", 25],
    ];
    const c = new Code();
    c.localGet(0);
    c.refIsNull();
    c.ifVoid();
    c.f64Const(0);
    c.return_();
    c.end();
    for (const [name, code] of table) {
      c.localGet(0);
      this.pushStrLitInto(c, name);
      c.call(this.strEqHelper());
      c.ifVoid();
      c.f64Const(code);
      c.return_();
      c.end();
    }
    c.f64Const(0);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.domex.inspHead(name) → the header util.inspect prints inside a
   * DOMException's stackless bracket (SEMANTICS.md S027's form), Node's
   * improveStack rule against the constructor name "DOMException",
   * measured branch by branch: a name ending in "Error" (legacy or not,
   * the default "Error" included) is `DOMException [<name>]`; the name
   * "DOMException" is itself; any other name ("Whatever", "Abort", the
   * options form's "undefined") stands alone. */
  domexInspHeadHelper(): number {
    if (this.domexInspHeadFunc !== null) return this.domexInspHeadFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [this.strRef]), "%w.domex.inspHead");
    this.domexInspHeadFunc = idx;
    const c = new Code();
    const N = 1;
    c.localGet(0);
    this.pushStrLitInto(c, "DOMException");
    c.call(this.strEqHelper());
    c.ifVoid();
    c.localGet(0);
    c.return_();
    c.end();
    c.localGet(0);
    c.arrayLen();
    c.localSet(N);
    // endsWith("Error"): the length first, then the five units — nested,
    // because the unit reads must not run on a shorter string.
    c.localGet(N);
    c.i32Const(5);
    c.i32GeU();
    c.ifVoid();
    const tail = "Error";
    for (let k = 0; k < 5; k++) {
      c.localGet(0);
      c.localGet(N);
      c.i32Const(5 - k);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.i32Const(tail.charCodeAt(k));
      c.i32Eq();
      if (k > 0) c.i32And();
    }
    c.ifVoid();
    this.pushStrLitInto(c, "DOMException [");
    c.localGet(0);
    c.call(this.concatHelper());
    this.pushStrLitInto(c, "]");
    c.call(this.concatHelper());
    c.return_();
    c.end();
    c.end();
    c.localGet(0);
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },

  /** %w.domex.new(message, nameOrOptions) → a fresh `class:domex` —
   * `new DOMException(message?, nameOrOptions?)` with Node's argument
   * rules, measured: an undefined message is "" and anything else is its
   * ToString; an undefined second argument names it "Error"; an object
   * second argument is the OPTIONS form — the name is ToString of its own
   * `name` member, and the STRING "undefined" when that member is absent
   * (Node v24), while `cause` records presence and value; arrays, byte
   * arrays and promises are objects too, with no such members; any other
   * value is ToString'd into the name. Never throws. */
  domexNewHelper(): number {
    if (this.domexNewFunc !== null) return this.domexNewFunc;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const dynRef = dyn.dynRef();
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef, dynRef], [errRef]), "%w.domex.new");
    this.domexNewFunc = idx;
    const domexT = this.domexT();
    const c = new Code();
    const K = 2;
    const NAME = 3;
    const MSG = 4;
    const HC = 5;
    const CAUSE = 6;
    const O = 7;
    const V = 8;
    // The message.
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifResult(this.strRef);
    this.pushStrLitInto(c, "");
    c.else_();
    c.localGet(0);
    c.call(dyn.toStr());
    c.end();
    c.localSet(MSG);
    // No cause unless the options form supplies one.
    c.globalGet(dyn.undefinedGlobal());
    c.localSet(CAUSE);
    c.i32Const(0);
    c.localSet(HC);
    c.localGet(1);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);
    c.localGet(K);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    this.pushStrLitInto(c, "Error");
    c.localSet(NAME);
    c.else_();
    c.localGet(K);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    dyn.objPayload(c, (x) => x.localGet(1));
    c.localSet(O);
    c.localGet(O);
    this.pushStrLitInto(c, "name");
    c.call(dyn.objGet());
    c.localTee(V);
    c.refIsNull();
    c.ifResult(this.strRef);
    this.pushStrLitInto(c, "undefined");
    c.else_();
    c.localGet(V);
    c.call(dyn.toStr());
    c.end();
    c.localSet(NAME);
    c.localGet(O);
    this.pushStrLitInto(c, "cause");
    c.call(dyn.objGet());
    c.localTee(V);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(1);
    c.localSet(HC);
    c.localGet(V);
    c.localSet(CAUSE);
    c.end();
    c.else_();
    // Arrays, byte arrays and promises are objects: the options form,
    // with neither member.
    c.localGet(K);
    c.i32Const(DK.ARR);
    c.i32Eq();
    c.localGet(K);
    c.i32Const(DK.BYTES);
    c.i32Eq();
    c.i32Or();
    c.localGet(K);
    c.i32Const(DK.PROMISE);
    c.i32Eq();
    c.i32Or();
    c.ifResult(this.strRef);
    this.pushStrLitInto(c, "undefined");
    c.else_();
    c.localGet(1);
    c.call(dyn.toStr());
    c.end();
    c.localSet(NAME);
    c.end();
    c.end();
    c.globalGet(this.classes.vtGlobal("%DOMException"));
    c.localGet(NAME);
    c.localGet(MSG);
    c.refNull(this.strType);
    c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
    if (this.idKeys) c.i32Const(0); // ERR_IDH (object keys)
    c.localGet(HC);
    c.localGet(CAUSE);
    c.structNew(domexT);
    this.mb.setBody(
      idx,
      [I32, this.strRef, this.strRef, I32, dynRef, dyn.objRef(), dynRef],
      c.bytes(),
    );
    return idx;
  },

  /** `err.name = v` (slot 1) or `err.message = v` (slot 2) on the error
   * in local `o`, the string in local `v`: the slot write, with the
   * listing's record of what the write makes own (GH #191, GH #193: dyn.ts
   * errNameOwned after a `name`, errMessageWriting before a `message`). */
  emitErrSlotWrite(c: Code, o: number, v: number, slot: number): void {
    if (slot === 2) {
      c.localGet(o);
      c.call(this.dyn.errMessageWriting());
    }
    c.localGet(o);
    c.localGet(v);
    c.structSet(this.exc().errT, slot);
    if (slot === 1) {
      c.localGet(o);
      c.call(this.dyn.errNameOwned());
    }
  },

  /** Push i32: is the errT in local `slot` (of Code `c`) a DOMException —
   * its vt's preorder position equal to %DOMException's? The class has
   * no subclasses (the frontend fences `extends DOMException`), so an
   * equality is the whole interval. */
  emitIsDomexInto(c: Code, slot: number): void {
    this.emitIsDomexOf(c, (x) => x.localGet(slot));
  },

  /** Pushes i32: is the (non-null) error `pushErr` leaves a DOMException? */
  emitIsDomexOf(c: Code, pushErr: (c: Code) => void): void {
    const meta = this.classes.meta("%DOMException");
    if (meta === undefined) throw new Error("wasm emitter bug: %DOMException has no class metadata");
    pushErr(c);
    c.structGet(this.exc().errT, 0);
    c.structGet(this.classes.ci(), CI_PRE);
    c.i32Const(meta.pre);
    c.i32Eq();
  },

  /** A DOMException's getter-only member written through a dynamic value
   * (INC-27 U5, board #198): when the string in local `keyLocal` is
   * "name", "message" or "code", fill the cell with the named refusal and
   * report it as uncaught — the text the typed member write uses; any
   * other key falls through untouched. */
  emitDomexMemberRefusalInto(c: Code, keyLocal: number): void {
    for (const field of ["name", "message", "code"]) {
      c.localGet(keyLocal);
      this.pushStrLitInto(c, field);
      c.call(this.strEqHelper());
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, `writing a DOMException's ${field} is not supported yet (Node's ${field} is getter-only)`), null);
      c.call(this.reportUncaughtHelper());
      c.end();
    }
  },

  /** Push i32: does the errT in local `slot` carry a DOMException cause?
   * (A plain-errT DOMException never does.) */
  emitDomexHasCauseInto(c: Code, slot: number): void {
    const domexT = this.domexT();
    c.localGet(slot);
    c.refTest(domexT);
    c.ifResult(I32);
    c.localGet(slot);
    c.refCast(domexT);
    c.structGet(domexT, DOMEX_HAS_CAUSE + this.errIdhN);
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** Push the DOMException cause of the errT in local `slot` — the
   * undefined singleton when there is none. */
  emitDomexCauseInto(c: Code, slot: number): void {
    const domexT = this.domexT();
    c.localGet(slot);
    c.refTest(domexT);
    c.ifResult(this.dyn.dynRef());
    c.localGet(slot);
    c.refCast(domexT);
    c.structGet(domexT, DOMEX_CAUSE + this.errIdhN);
    c.else_();
    c.globalGet(this.dyn.undefinedGlobal());
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    domexT: (typeof errorsDomexceptionPart)["domexT"];
    domexCodeHelper: (typeof errorsDomexceptionPart)["domexCodeHelper"];
    domexInspHeadHelper: (typeof errorsDomexceptionPart)["domexInspHeadHelper"];
    domexNewHelper: (typeof errorsDomexceptionPart)["domexNewHelper"];
    emitErrSlotWrite: (typeof errorsDomexceptionPart)["emitErrSlotWrite"];
    emitIsDomexInto: (typeof errorsDomexceptionPart)["emitIsDomexInto"];
    emitIsDomexOf: (typeof errorsDomexceptionPart)["emitIsDomexOf"];
    emitDomexMemberRefusalInto: (typeof errorsDomexceptionPart)["emitDomexMemberRefusalInto"];
    emitDomexHasCauseInto: (typeof errorsDomexceptionPart)["emitDomexHasCauseInto"];
    emitDomexCauseInto: (typeof errorsDomexceptionPart)["emitDomexCauseInto"];
  }
}
