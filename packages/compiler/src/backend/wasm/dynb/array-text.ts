/* DynBuilder part: the text of a dynamic array — Array.prototype.toString's
 * join(",") over nested arrays, as a loop — and the stack of the arrays
 * being joined, which finds cycles and holds the one depth limit.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { VEC_LEN, emitArrGetLive } from "../dyn-array.js";
import { I32, type ValType } from "../module.js";
import { DK, DYN_KIND, DYN_REF } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** How many arrays may be in conversion to text at once, one inside the
 * other: the next one is the RangeError "Maximum call stack size exceeded"
 * (SEMANTICS.md S183). Node recurses and throws the same error where its
 * stack ends, from about 3,046 levels on. This tier recursed too until the
 * conversion became a loop, and answered up to about 7,600 levels on the
 * wasm lane before it crashed past every `catch`: 8,000 keeps each depth
 * that worked there. The same on both lanes. */
export const MAX_JOIN_DEPTH = 8000;

/** The named stop at the same limit of the total ToString helper (toStr):
 * the sites that convert through it can't unwind a throw. */
export const TOO_DEEP_REFUSAL =
  `converting arrays nested more than ${MAX_JOIN_DEPTH} deep to a string at this site is not supported`;

/** Node's TypeError for ToString of a symbol. */
export const SYMBOL_TO_STRING = "Cannot convert a Symbol value to a string";

/** joinEnter's answers. */
export const JOIN_CYCLE = 0;
export const JOIN_ENTERED = 1;
export const JOIN_TOO_DEEP = 2;

/** `$joinFrame`'s field indices: an array whose conversion waits for that
 * of a nested one — the text so far, the array, the length read when it
 * started, the index of the nested element, and the frame around it. */
const FRAME_TEXT = 0;
const FRAME_ARR = 1;
const FRAME_LEN = 2;
const FRAME_INDEX = 3;
const FRAME_OUTER = 4;

export const dynArrayTextPart = {
  /** The arrays whose ToString / join is running, innermost last — V8's
   * join stack (CycleProtectedArrayJoin): an array met again while its own
   * join runs renders "" instead of recursing (GH #134 review). */
  joinStack(): number {
    this.joinStackG ??= this.mb.addGlobal(this.arrRef(), true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(this.deps.arrVec().struct);
    });
    return this.joinStackG;
  },

  /** %w.dyn.joinEnter(arr) → i32: JOIN_CYCLE when the array is already
   * being joined (the caller answers ""); JOIN_TOO_DEEP when MAX_JOIN_DEPTH
   * arrays are; else JOIN_ENTERED with it pushed — the caller then calls
   * joinLeave on every way out. It raises nothing itself: toStr, which can't
   * throw, comes here too. A caller that can throw calls throwTooDeep. */
  joinEnter(): number {
    return this.cached("joinEnter", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const S = 1;
      const I = 2;
      const N = 3;
      const g = this.joinStack();
      c.globalGet(g);
      c.refIsNull();
      c.ifVoid();
      this.pushNewArr(c);
      c.globalSet(g);
      c.end();
      c.globalGet(g);
      c.localSet(S);
      this.arrLen(c, (x) => x.localGet(S));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrOwn(c, (x) => x.localGet(S), (x) => x.localGet(I), "internal");
      c.structGet(this.dynT(), DYN_REF);
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refEq();
      c.ifVoid();
      c.i32Const(JOIN_CYCLE);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.i32Const(MAX_JOIN_DEPTH);
      c.i32GeU();
      c.ifVoid();
      c.i32Const(JOIN_TOO_DEEP);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(0);
      c.call(this.arrPush());
      c.i32Const(JOIN_ENTERED);
      this.mb.setBody(idx, [this.arrRef(), I32, I32], c.bytes());
    });
  },

  /** Sets Node's RangeError for a JOIN_TOO_DEEP answer pending. */
  throwTooDeep(c: Code): void {
    this.deps.throwError(c, "%RangeError", "RangeError", (x) => this.deps.lit(x, "Maximum call stack size exceeded"));
  },

  /** %w.dyn.joinLeave() — pops joinEnter's push. */
  joinLeave(): number {
    return this.cached("joinLeave", [], [], (idx) => {
      const c = new Code();
      const v = this.deps.arrVec();
      const g = this.joinStack();
      c.globalGet(g);
      c.globalGet(g);
      c.structGet(v.struct, VEC_LEN);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(v.struct, VEC_LEN);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  joinFrameT(): number {
    // selfStructType's contract: nothing inside `make` may intern a type.
    const str = this.deps.strRef();
    const arr = this.arrRef();
    return this.mb.selfStructType("dyn:joinFrame", (self) => [
      { storage: str, mutable: false },
      { storage: arr, mutable: false },
      { storage: I32, mutable: false },
      { storage: I32, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: false },
    ]);
  },

  joinFrameRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.joinFrameT() };
  },

  /** %w.dyn.joinUnwind(frame) — an arrText that throws leaves the join
   * stack as it found it: pops the array being converted and each one that
   * waits in `frame`. */
  joinUnwind(): number {
    return this.cached("joinUnwind", [this.joinFrameRef()], [], (idx) => {
      const c = new Code();
      c.loop();
      c.call(this.joinLeave());
      c.localGet(0);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(0);
      c.structGet(this.joinFrameT(), FRAME_OUTER);
      c.localSet(0);
      c.br(1);
      c.end();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.arrText(d) → Array.prototype.toString of the array d —
   * join(",") — or null with the exception pending: each element converts
   * as toStrUser does. */
  arrText(): number {
    return this.cached("arrText", [this.dynRef()], [this.deps.strRef()], (idx) => this.arrTextBody(idx, true));
  },

  /** %w.dyn.arrTextTotal(d) → the same for toStr, whose callers can't
   * unwind: elements convert through toStr, and past MAX_JOIN_DEPTH it
   * stops by name. */
  arrTextTotal(): number {
    return this.cached("arrTextTotal", [this.dynRef()], [this.deps.strRef()], (idx) => this.arrTextBody(idx, false));
  },

  /** The body of both: a null or undefined element renders empty, a nested
   * array as its own text, an array already being converted as "".
   *
   * One loop, whatever the depth: a nested array parks the one around it in
   * a frame and goes on with itself, so no value is deep enough to end the
   * wasm stack, which no `catch` could see. Only an object's or function's
   * conversion runs code of the program; a toString there that converts an
   * array again starts a loop of its own, on the same join stack.
   *
   * THE STACK. Such a toString may recurse, and how deep it gets before the
   * stack ends is what this function and its callers leave of it. So the
   * loop is in a function of its own, off the stack where no array converts
   * (toStrUser, toStr), and calls toPrimitive itself, with no toStrUser in
   * between. */
  arrTextBody(idx: number, user: boolean): void {
    const dynT = this.dynT();
    const frameT = this.joinFrameT();
    const concat = this.deps.concat();
    const c = new Code();
    const KIND = 1; // an element's kind, joinEnter's answer
    const OUT = 2; // the text of the array being converted
    const ARR = 3; // that array, its length as it started, the index
    const LEN = 4;
    const INDEX = 5;
    const ELEM = 6; // the element, then its primitive
    const FRAME = 7; // the arrays around it, null for the outermost
    /** Starts on the array `box` holds, which joinEnter has pushed. */
    const start = (box: number): void => {
      this.deps.lit(c, "");
      c.localSet(OUT);
      this.arrPayload(c, (x) => x.localGet(box));
      c.localSet(ARR);
      this.arrLen(c, (x) => x.localGet(ARR));
      c.localSet(LEN);
      c.i32Const(0);
      c.localSet(INDEX);
    };
    const kindIs = (k: number): void => {
      c.localGet(KIND);
      c.i32Const(k);
      c.i32Eq();
    };
    /** OUT += the text `push` leaves. */
    const append = (push: () => void): void => {
      c.localGet(OUT);
      push();
      c.call(concat);
      c.localSet(OUT);
    };
    const field = (f: number): void => {
      c.localGet(FRAME);
      c.structGet(frameT, f);
    };
    /** Leaves with the exception pending, the join stack as it was found. */
    const unwind = (): void => {
      c.localGet(FRAME);
      c.call(this.joinUnwind());
      c.refNull(this.deps.strType());
      c.return_();
    };
    /** Ends the program by name: no text to go on with. */
    const stop = (): void => {
      this.deps.fence(c, (x) => this.deps.lit(x, TOO_DEEP_REFUSAL));
      c.unreachable();
    };

    c.localGet(0);
    c.call(this.joinEnter());
    c.localSet(KIND);
    kindIs(JOIN_CYCLE);
    c.ifVoid();
    this.deps.lit(c, "");
    c.return_();
    c.end();
    kindIs(JOIN_TOO_DEEP);
    c.ifVoid();
    if (user) {
      this.throwTooDeep(c);
      c.refNull(this.deps.strType());
      c.return_();
    } else stop();
    c.end();
    start(0);

    c.loop();
    c.localGet(INDEX);
    c.localGet(LEN);
    c.i32GeU();
    c.ifVoid();
    // The end of an array: the result, or an element of the one around it.
    c.call(this.joinLeave());
    c.localGet(FRAME);
    c.refIsNull();
    c.ifVoid();
    c.localGet(OUT);
    c.return_();
    c.end();
    field(FRAME_TEXT);
    c.localGet(OUT);
    c.call(concat);
    c.localSet(OUT);
    field(FRAME_ARR);
    c.localSet(ARR);
    field(FRAME_LEN);
    c.localSet(LEN);
    field(FRAME_INDEX);
    c.localSet(INDEX);
    field(FRAME_OUTER);
    c.localSet(FRAME);
    c.else_();
    c.localGet(INDEX);
    c.ifVoid();
    append(() => this.deps.lit(c, ","));
    c.end();
    // §3.2: a conversion may shrink the array. toStr runs none.
    if (user) emitArrGetLive(this, c, (x) => x.localGet(ARR), (x) => x.localGet(INDEX));
    else this.arrGet(c, (x) => x.localGet(ARR), (x) => x.localGet(INDEX));
    c.localTee(ELEM);
    c.structGet(dynT, DYN_KIND);
    c.localSet(KIND);
    kindIs(DK.ARR);
    c.ifVoid();
    c.localGet(ELEM);
    c.call(this.joinEnter());
    c.localSet(KIND);
    kindIs(JOIN_ENTERED);
    c.ifVoid();
    c.localGet(OUT);
    c.localGet(ARR);
    c.localGet(LEN);
    c.localGet(INDEX);
    c.localGet(FRAME);
    c.structNew(frameT);
    c.localSet(FRAME);
    start(ELEM);
    c.br(3); // the loop: the nested array's first element
    c.end();
    kindIs(JOIN_TOO_DEEP);
    c.ifVoid();
    if (user) {
      this.throwTooDeep(c);
      unwind();
    } else stop();
    c.end();
    c.else_();
    kindIs(DK.UNDEF);
    kindIs(DK.NULL);
    c.i32Or();
    c.i32Eqz();
    c.ifVoid();
    if (user) {
      kindIs(DK.OBJ);
      kindIs(DK.FUNC);
      c.i32Or();
      if (this.typedLive) {
        // A typed array keeps toStr's own answer, as in toStrUser.
        this.isTyped(c, ELEM, KIND);
        c.i32Eqz();
        c.i32And();
      }
      c.ifVoid();
      c.localGet(ELEM);
      c.call(this.toPrimitive("string"));
      c.localTee(ELEM);
      c.refIsNull();
      c.ifVoid();
      unwind();
      c.end();
      c.end();
      if (this.deps.sym !== undefined) {
        // The element itself, or the primitive it converted to.
        c.localGet(ELEM);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.SYMBOL);
        c.i32Eq();
        c.ifVoid();
        this.deps.throwTypeError(c, (x) => this.deps.lit(x, SYMBOL_TO_STRING));
        unwind();
        c.end();
      }
    }
    append(() => {
      c.localGet(ELEM);
      c.call(this.toStr());
    });
    c.end();
    c.end();
    c.end();
    // Past the element just converted, a nested array included.
    c.localGet(INDEX);
    c.i32Const(1);
    c.i32Add();
    c.localSet(INDEX);
    c.br(0);
    c.end();
    c.unreachable();
    this.mb.setBody(
      idx,
      [I32, this.deps.strRef(), this.arrRef(), I32, I32, this.dynRef(), this.joinFrameRef()],
      c.bytes(),
    );
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    joinStack: (typeof dynArrayTextPart)["joinStack"];
    joinEnter: (typeof dynArrayTextPart)["joinEnter"];
    throwTooDeep: (typeof dynArrayTextPart)["throwTooDeep"];
    joinLeave: (typeof dynArrayTextPart)["joinLeave"];
    joinFrameT: (typeof dynArrayTextPart)["joinFrameT"];
    joinFrameRef: (typeof dynArrayTextPart)["joinFrameRef"];
    joinUnwind: (typeof dynArrayTextPart)["joinUnwind"];
    arrText: (typeof dynArrayTextPart)["arrText"];
    arrTextTotal: (typeof dynArrayTextPart)["arrTextTotal"];
    arrTextBody: (typeof dynArrayTextPart)["arrTextBody"];
  }
}
