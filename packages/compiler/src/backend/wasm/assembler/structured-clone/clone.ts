/* Assembler part: structuredClone over the dynamic tree (INC-27 U5): the
 * deep clone through an identity memo, and the fresh error a cloned
 * error becomes.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND, DYN_REF, VIEW_TOKEN, ENTRY_KEY, ENTRY_VALUE, FN_SRC, OBJ_ENTRIES, OBJ_LEN, OBJ_PROTO, OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP, OBJ_PROTO_WEAKSET } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { ERR_NAME, ERR_MESSAGE, EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const structuredClonePart = {
  /** %w.sc.errClone(err) → a boxed FRESH error standing for Node's clone
   * of `err`: a DOMException keeps its name and message (its legacy code
   * re-derives from the name; its cause does not serialize); any other
   * error becomes an instance of the class its NAME selects — TypeError,
   * RangeError and SyntaxError have classes here, EvalError,
   * ReferenceError and URIError keep their name on the base class, and
   * every other name reads "Error" — with the message copied and no
   * `code`. Boxed through fromError, so the clone enters the identity
   * cache and answers instanceof. */
  scErrCloneHelper(): number {
    if (this.scErrCloneFunc !== null) return this.scErrCloneFunc;
    const dyn = this.dyn;
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([errRef], [dyn.dynRef()]), "%w.sc.errClone");
    this.scErrCloneFunc = idx;
    const c = new Code();
    const N = 1;
    const R = 2;
    const build = (className: string, pushName: () => void, pushVt?: () => void): void => {
      if (pushVt !== undefined) pushVt();
      else c.globalGet(this.classes.vtGlobal(className));
      pushName();
      c.localGet(0);
      c.structGet(exc.errT, ERR_MESSAGE);
      c.refNull(this.strType);
      c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
      c.structNew(exc.errT);
      c.localSet(R);
    };
    const nameIs = (lib: string): void => {
      c.localGet(N);
      this.pushStrLitInto(c, lib);
      c.call(this.strEqHelper());
    };
    c.localGet(0);
    c.structGet(exc.errT, ERR_NAME);
    c.localSet(N);
    this.emitIsDomexInto(c, 0);
    c.ifVoid();
    build("%DOMException", () => c.localGet(N));
    c.else_();
    nameIs("TypeError");
    c.ifVoid();
    build("%TypeError", () => this.pushStrLitInto(c, "TypeError"));
    c.else_();
    nameIs("RangeError");
    c.ifVoid();
    build("%RangeError", () => this.pushStrLitInto(c, "RangeError"));
    c.else_();
    nameIs("SyntaxError");
    c.ifVoid();
    build("%SyntaxError", () => this.pushStrLitInto(c, "SyntaxError"));
    c.else_();
    nameIs("EvalError");
    nameIs("ReferenceError");
    c.i32Or();
    nameIs("URIError");
    c.i32Or();
    c.ifVoid();
    // GH #141: the clone is built as that class (its class tag).
    build("%Error", () => c.localGet(N), () => this.emitPlainErrVtByName(c, N, "plain"));
    c.else_();
    build("%Error", () => this.pushStrLitInto(c, "Error"));
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
    c.localGet(R);
    c.call(dyn.fromError());
    this.mb.setBody(idx, [this.strRef, errRef], c.bytes());
    return idx;
  },

  /** %w.sc.clone(v, memoSrc, memoDst) → the clone of `v`, or NULL with
   * the error in the cell. Recursive; the memo pairs every source array /
   * object payload already visited with the box its clone answers, and a
   * clone enters the memo BEFORE its children are walked, which is what
   * lets a cycle close on itself. */
  scCloneHelper(): number {
    if (this.scCloneFunc !== null) return this.scCloneFunc;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const arrRef = dyn.arrRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dyn.dynRef(), arrRef, arrRef], [dyn.dynRef()]), "%w.sc.clone");
    this.scCloneFunc = idx;
    const c = new Code();
    const K = 3;
    const I = 4;
    const N = 5;
    const R = 6;
    const E = 7;
    const O = 8;
    const SO = 9;
    const EN = 10;
    const V = 11;
    const A = 12;
    const SA = 13;
    const push = this.vecs.pushOne(this.dynVecInfo());
    const ret = (): void => c.return_();
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);
    const kindIn = (kinds: number[]): void => {
      kinds.forEach((k, i) => {
        c.localGet(K);
        c.i32Const(k);
        c.i32Eq();
        if (i > 0) c.i32Or();
      });
    };
    // (a BigInt is an immutable primitive: it clones as itself)
    kindIn([DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.STR, ...(this.bigModule ? [DK.BIGINT] : [])]);
    c.ifVoid();
    c.localGet(0);
    ret();
    c.end();
    kindIn([DK.BYTES]);
    c.ifVoid();
    dyn.boxBytes(c, (x) =>
      dyn.pushNewBytesPayload(
        x,
        (y) => {
          dyn.bytesPayloadBytes(y, (z) => z.localGet(0));
          y.f64Const(0);
          dyn.bytesPayloadBytes(y, (z) => z.localGet(0));
          y.call(this.bytesB.length());
          y.call(this.bytesB.sliceHelper("u8", "Uint8Array"));
        },
        (y) => y.i32Const(0),
        "derived",
      ),
    );
    ret();
    c.end();
    kindIn([DK.PROMISE]);
    c.ifVoid();
    this.emitSetCellError(c, "%DOMException", "DataCloneError", (x) => this.pushStrLitInto(x, "#<Promise> could not be cloned."), null);
    c.refNull(dynT);
    ret();
    c.end();
    if (dyn.symLive) {
      // A symbol does not clone: Node's DataCloneError names it
      // (`Symbol(s) could not be cloned.`), alone or nested.
      kindIn([DK.SYMBOL]);
      c.ifVoid();
      this.emitSetCellError(c, "%DOMException", "DataCloneError", (x) => {
        dyn.symPayload(x, 0);
        x.call(dyn.symToStr());
        this.pushStrLitInto(x, " could not be cloned.");
        x.call(this.concatHelper());
      }, null);
      c.refNull(dynT);
      ret();
      c.end();
    }
    kindIn([DK.FUNC]);
    c.ifVoid();
    // GH #86 review: Node's DataCloneError quotes the function's source
    // text. A box built from a known function carries it; one that reached
    // here without it (a function that crossed anonymously) is a fence.
    this.dyn.fnPayload(c, (x) => x.localGet(0));
    c.structGet(this.dyn.fnT(), FN_SRC);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    this.emitSetCellError(c, "%DOMException", "DataCloneError", (x) => {
      this.dyn.fnPayload(x, (y) => y.localGet(0));
      x.structGet(this.dyn.fnT(), FN_SRC);
      emitFlatCast(x, this.strType);
      this.pushStrLitInto(x, " could not be cloned.");
      x.call(this.concatHelper());
    }, null);
    c.refNull(dynT);
    ret();
    c.end();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "structuredClone of a function value is not supported yet"), null);
    c.refNull(dynT);
    ret();
    c.end();
    // HANDLE and JSVAL are unconstructible on this tier (dyn.ts header).
    // INC-29 U1: a node:net handle does not clone (Node's DataCloneError
    // names it; this tier fences it, loudly).
    if (this.netModule || this.fetchModule || this.procStreamModule) {
      kindIn([DK.HANDLE]);
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, `structuredClone of a ${this.dyn.handleNoun()} is not supported yet`), null);
      c.refNull(dynT);
      ret();
      c.end();
    }
    kindIn([DK.HANDLE, DK.JSVAL]);
    c.ifVoid();
    c.unreachable();
    c.end();
    // An array-extending interface's value with named members
    // (dynb/view-extras.ts): a dynamic array holds no named members on
    // this tier, so the clone could not keep them (SEMANTICS.md S159).
    if (dyn.viewExtrasOn()) {
      dyn.viewExtras(c, (x) => x.localGet(0));
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      dyn.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
      // Node's clone drops symbol keys: only string-keyed members count
      c.call(this.extrasCountHelper(true));
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "structuredClone of an array with named members is not supported yet (SEMANTICS.md S159)"), null);
      c.refNull(dynT);
      ret();
      c.end();
      c.end();
    }
    // ARR or OBJ: the memo first.
    dyn.arrLen(c, (x) => x.localGet(1));
    c.localSet(N);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "internal");
    c.structGet(dynT, DYN_REF);
    c.localGet(0);
    c.structGet(dynT, DYN_REF);
    c.refEq();
    c.ifVoid();
    dyn.arrOwn(c, (x) => x.localGet(2), (x) => x.localGet(I), "internal");
    ret();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    const remember = (): void => {
      c.localGet(1);
      c.localGet(0);
      c.call(push);
      c.localGet(2);
      c.localGet(R);
      c.call(push);
    };
    kindIn([DK.OBJ]);
    c.ifVoid();
    c.localGet(0);
    c.call(dyn.toError());
    c.localTee(E);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(E);
    c.call(this.scErrCloneHelper());
    c.localSet(R);
    remember();
    c.localGet(R);
    ret();
    c.end();
    if (this.builtinObjLive) {
      // Board #218: an untyped Map stand-in clones to an empty Map (its
      // entries are always empty; structured clone copies a Map's entries,
      // never its own properties); a WeakMap or WeakSet does not clone.
      dyn.objPayload(c, (x) => x.localGet(0));
      c.structGet(dyn.objT(), OBJ_PROTO);
      c.localTee(I);
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifVoid();
      // GH #183/#185: a Map clones its entries (each key and value cloned
      // in turn, in insertion order), never its own properties.
      const info = this.builtinTableInfo(false);
      const T = 14;
      const KC = 15;
      c.call(this.maps.new_(info));
      c.localSet(T);
      dyn.boxObj(c, (x) => dyn.pushNewBuiltinObj(x, OBJ_PROTO_MAP, (y) => y.localGet(T)));
      c.localSet(R);
      remember();
      c.localGet(0);
      c.call(dyn.builtinMapEntries());
      c.localSet(V);
      dyn.arrPayload(c, (x) => x.localGet(V));
      c.localSet(SA);
      dyn.arrLen(c, (x) => x.localGet(SA));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      dyn.arrOwn(c, (x) => x.localGet(SA), (x) => x.localGet(I), "internal");
      c.localSet(V);
      dyn.arrPayload(c, (x) => x.localGet(V));
      c.localSet(A);
      for (const half of [0, 1]) {
        dyn.arrOwn(c, (x) => x.localGet(A), (x) => x.i32Const(half), "internal");
        c.localGet(1);
        c.localGet(2);
        c.call(idx);
        c.localTee(half === 0 ? KC : V);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        ret();
        c.end();
      }
      c.localGet(T);
      c.localGet(KC);
      c.localGet(V);
      c.call(this.maps.set(info));
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      ret();
      c.end();
      for (const [tag, name] of [[OBJ_PROTO_WEAKMAP, "WeakMap"], [OBJ_PROTO_WEAKSET, "WeakSet"]] as const) {
        c.localGet(I);
        c.i32Const(tag);
        c.i32Eq();
        c.ifVoid();
        this.emitSetCellError(c, "%DOMException", "DataCloneError", (x) => this.pushStrLitInto(x, `#<${name}> could not be cloned.`), null);
        c.refNull(dynT);
        ret();
        c.end();
      }
    }
    if (dyn.urlLive) {
      // Unit I: Node refuses to clone a URL — its DataCloneError (GH #86
      // review: Node's own catchable error, not a fence).
      dyn.objPayload(c, (x) => x.localGet(0));
      c.refTest(dyn.objUrlT());
      c.ifVoid();
      this.emitSetCellError(c, "%DOMException", "DataCloneError", (x) => this.pushStrLitInto(x, "Cannot clone object of unsupported type."), null);
      c.refNull(dynT);
      ret();
      c.end();
    }
    if (dyn.regexLive) {
      // Unit F1: Node clones a RegExp as a RegExp; the copy below would be
      // a plain object, so an island RegExp refuses by name.
      dyn.objPayload(c, (x) => x.localGet(0));
      c.refTest(dyn.objRegexT());
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "structuredClone of an island RegExp is not supported yet"), null);
      c.refNull(dynT);
      ret();
      c.end();
    }
    dyn.pushNewObj(c, false);
    c.localSet(O);
    dyn.boxObj(c, (x) => x.localGet(O));
    c.localSet(R);
    remember();
    dyn.objPayload(c, (x) => x.localGet(0));
    c.localTee(SO);
    c.structGet(dyn.objT(), OBJ_LEN);
    c.localSet(N);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(SO);
    c.structGet(dyn.objT(), OBJ_ENTRIES);
    c.localGet(I);
    c.arrayGet(dyn.entriesArrayType());
    c.localSet(EN);
    // Symbol keys (SEMANTICS.md S016's symbol-keys amendment): Node's
    // structured clone copies string keys only — a symbol-keyed property
    // (a reserved-prefix key) is dropped, at every depth.
    if (dyn.symLive) {
      c.localGet(EN);
      c.structGet(dyn.entryT(), ENTRY_KEY);
      c.call(dyn.reservedKey());
      c.i32Eqz();
      c.ifVoid();
    }
    c.localGet(EN);
    c.structGet(dyn.entryT(), ENTRY_VALUE);
    if (dyn.accessorsLive) {
      // Unit A2: structuredClone reads an island getter's answer (Node
      // runs it once, as a [[Get]]), the source as `this`; a throwing
      // getter abandons the clone with its error pending.
      c.localTee(V);
      dyn.isAccessorCell(c);
      c.ifVoid();
      c.localGet(0);
      c.localGet(V);
      c.call(dyn.callGetter());
      c.localTee(V);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      ret();
      c.end();
      c.end();
      c.localGet(V);
    }
    c.localGet(1);
    c.localGet(2);
    c.call(idx);
    c.localTee(V);
    c.refIsNull();
    c.ifVoid();
    c.refNull(dynT);
    ret();
    c.end();
    c.localGet(O);
    c.localGet(EN);
    c.structGet(dyn.entryT(), ENTRY_KEY);
    c.localGet(V);
    c.call(dyn.objPut());
    if (dyn.symLive) c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(R);
    ret();
    c.end();
    // ARR.
    dyn.pushNewArr(c);
    c.localSet(A);
    dyn.boxArr(c, (x) => x.localGet(A));
    c.localSet(R);
    remember();
    dyn.arrPayload(c, (x) => x.localGet(0));
    c.localSet(SA);
    dyn.arrLen(c, (x) => x.localGet(SA));
    c.localSet(N);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    dyn.arrMove(c, (x) => x.localGet(SA), (x) => x.localGet(I));
    c.localTee(V);
    c.refIsNull();
    c.ifVoid();
    // An absent slot stays absent.
    c.localGet(A);
    c.refNull(dynT);
    c.call(push);
    c.else_();
    c.localGet(V);
    c.localGet(1);
    c.localGet(2);
    c.call(idx);
    c.localTee(V);
    c.refIsNull();
    c.ifVoid();
    c.refNull(dynT);
    ret();
    c.end();
    c.localGet(A);
    c.localGet(V);
    c.call(push);
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(R);
    this.mb.setBody(
      idx,
      [
        I32, I32, I32, dyn.dynRef(), errRef, dyn.objRef(), dyn.objRef(), dyn.entryRef(), dyn.dynRef(), arrRef, arrRef,
        // GH #183/#185: a Map clone's table and cloned key.
        ...(this.builtinObjLive ? [this.maps.mapRef(this.builtinTableInfo(false)), dyn.dynRef()] : []),
      ],
      c.bytes(),
    );
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    scErrCloneHelper: (typeof structuredClonePart)["scErrCloneHelper"];
    scCloneHelper: (typeof structuredClonePart)["scCloneHelper"];
  }
}
