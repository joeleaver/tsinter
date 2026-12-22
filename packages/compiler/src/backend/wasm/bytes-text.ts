/* The Buffer a string becomes in a slot typed Buffer (SEMANTICS.md S166).
 *
 * Node hands a program the elements of a `Readable.from(["ab"])` stream as
 * strings, whatever its types say, and code that calls such a chunk a
 * Buffer often works there (`(c: Buffer) => c.toString()`). A slot typed
 * Buffer holds a `$bytes`, so there the chunk is a `$bytesText`: a marked
 * Buffer (bytes-mark.ts) over the text's utf8 bytes that keeps the `$dyn`
 * box of the string. The box (`$dynStreamText`, dynb/layout.ts) keeps the
 * Buffer in turn, so a chunk that goes from one kind of slot to the other
 * and back is the same value throughout.
 *
 * What only a string can answer asks it: leaving for a dynamic slot
 * (BytesMarks.boxU8Fn), truth, `===`, a Map key, toString, the length.
 * What works on bytes reads the `$bytes` it is.
 *
 * Emitted only in a module that makes a Readable.from stream
 * (`objectStreamsLive`): no other string becomes a Buffer. */
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { DYN_REF, TEXT_BUFFER } from "./dynb/layout.js";
import { BYTES_MARK, type BytesMarks } from "./bytes-mark.js";
import { F64, I32, type ModuleBuilder, type ValType } from "./module.js";
import { emitFlat, emitFlatCast } from "./stringsb/flat.js";
import type { BytesBuilder } from "./typedarrays.js";

export interface BytesTextDeps {
  strType: () => number;
  strRef: () => ValType;
  strEq: () => number;
}

export class BytesText {
  private readonly fns = new Map<string, number>();

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly bytesB: BytesBuilder,
    private readonly dyn: DynBuilder,
    private readonly marks: BytesMarks,
    private readonly deps: BytesTextDeps,
  ) {}

  /** `$bytesText`: `$bytesMarked`, then the string's `$dyn` box. */
  textT(): number {
    return this.mb.subStructType(
      "bytesText",
      [...this.bytesB.bytesFields(), { storage: I32, mutable: false }, { storage: this.dyn.dynRef(), mutable: false }],
      this.marks.markedT(),
    );
  }

  private get boxField(): number {
    return this.bytesB.bytesFields().length + 1;
  }

  private fn(name: string, params: ValType[], result: ValType, locals: ValType[], body: (c: Code) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, [result]), `%w.bytes.${name}`);
    this.fns.set(name, idx);
    const c = new Code();
    body(c);
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  }

  /** The `$bytes` on the stack to i32: is it a string's Buffer (null: no). */
  emitIs(c: Code): void {
    c.refTest(this.textT());
  }

  /** The string on the stack, flat. */
  emitFlat(c: Code): void {
    emitFlat(c, this.deps.strType());
  }

  /** The `$bytesText` in `local` to its string's box. */
  emitBox(c: Code, local: number): void {
    c.localGet(local);
    c.refCast(this.textT());
    c.structGet(this.textT(), this.boxField);
  }

  private emitStr(c: Code, local: number): void {
    this.emitBox(c, local);
    c.structGet(this.dyn.dynT(), DYN_REF);
    emitFlatCast(c, this.deps.strType());
  }

  /** `(dyn) -> bytes`: the Buffer of a `$dynStreamText`, made the first
   * time it is asked for. */
  ofBoxFn(): number {
    const bytes = this.bytesB.bytesRef();
    return this.fn("textOfBox", [this.dyn.dynRef()], bytes, [bytes], (c) => {
      const boxT = this.dyn.streamTextT();
      const BOX = 0, B = 1;
      const box = (): void => {
        c.localGet(BOX);
        c.refCast(boxT);
      };
      box();
      c.structGet(boxT, TEXT_BUFFER);
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.localGet(BOX);
      c.structGet(this.dyn.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.call(this.bytesB.fromStrHelper("utf8"));
      c.localSet(B);
      box();
      for (let f = 0; f < this.bytesB.bytesFields().length; f++) {
        c.localGet(B);
        c.structGet(this.bytesB.bytesType(), f);
      }
      c.i32Const(BYTES_MARK.Buffer);
      c.localGet(BOX);
      c.structNew(this.textT());
      c.localTee(B);
      c.structSet(boxT, TEXT_BUFFER);
      c.end();
      c.localGet(B);
    });
  }

  /** `(str) -> bytes`: a flat string's Buffer, in a box of its own. */
  ofStrFn(): number {
    return this.fn("textOfStr", [this.deps.strRef()], this.bytesB.bytesRef(), [], (c) => {
      this.dyn.boxStreamText(c, (x) => x.localGet(0));
      c.call(this.ofBoxFn());
    });
  }

  /** `(bytes) -> i32`: is it a string's Buffer. */
  isFn(): number {
    return this.fn("isText", [this.bytesB.bytesRef()], I32, [], (c) => {
      c.localGet(0);
      this.emitIs(c);
    });
  }

  /** `(bytes) -> str`: the string of a value `isFn` answered yes for. */
  strFn(): number {
    return this.fn("text", [this.bytesB.bytesRef()], this.deps.strRef(), [], (c) => this.emitStr(c, 0));
  }

  /** `(bytes) -> str`, or `(bytes, f64, f64) -> str` with a range:
   * toString(). A string's own ignores every argument. */
  toStrFn(enc: string, range: boolean): number {
    const params: ValType[] = [this.bytesB.bytesRef(), ...(range ? [F64, F64] : [])];
    return this.fn(`textToStr:${enc}${range ? ":range" : ""}`, params, this.deps.strRef(), [], (c) => {
      c.localGet(0);
      this.emitIs(c);
      c.ifResult(this.deps.strRef());
      this.emitStr(c, 0);
      c.else_();
      params.forEach((_, i) => c.localGet(i));
      c.call(range ? this.bytesB.toStrRangeHelper(enc) : this.bytesB.toStrHelper(enc));
      c.end();
    });
  }

  /** `(bytes) -> i32`: ToBoolean. An empty string is false, and so is a
   * null slot (Unit U's undefined). */
  truthyFn(): number {
    return this.fn("textTruthy", [this.bytesB.bytesRef()], I32, [], (c) => {
      c.localGet(0);
      this.emitIs(c);
      c.ifResult(I32);
      this.emitStr(c, 0);
      c.arrayLen();
      c.i32Const(0);
      c.i32Ne();
      c.else_();
      c.localGet(0);
      c.refIsNull();
      c.i32Eqz();
      c.end();
    });
  }

  /** `(bytes, bytes) -> i32`: `===`. Two strings compare by their text. */
  sameFn(): number {
    const bytes = this.bytesB.bytesRef();
    return this.fn("textSame", [bytes, bytes], I32, [], (c) => {
      c.localGet(0);
      c.localGet(1);
      c.refEq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(0);
      this.emitIs(c);
      c.localGet(1);
      this.emitIs(c);
      c.i32And();
      c.ifResult(I32);
      this.emitStr(c, 0);
      this.emitStr(c, 1);
      c.call(this.deps.strEq());
      c.else_();
      c.i32Const(0);
      c.end();
    });
  }

  /** `(bytes) -> bytes`: what a byte stream makes of the value handed to
   * it: a string becomes a new Buffer, a Buffer stays itself. */
  plainFn(): number {
    return this.fn("textPlain", [this.bytesB.bytesRef()], this.bytesB.bytesRef(), [], (c) => {
      c.localGet(0);
      this.emitIs(c);
      c.ifResult(this.bytesB.bytesRef());
      this.emitStr(c, 0);
      c.call(this.bytesB.fromStrHelper("utf8"));
      c.call(this.marks.markFn("Buffer"));
      c.else_();
      c.localGet(0);
      c.end();
    });
  }
}
