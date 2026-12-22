/* DynBuilder part: the object REST copy (`const { a, ...rest } = src` over a
 * dynamic source) and the property key a computed sibling leaves out.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitOwnEnumWalk, ownEnumWalkLocalTypes, ownEnumWalkLocalsAt } from "../dyn-assign-walk.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { emitBytesPropertyKey } from "./bytes-proto-text.js";
import { DK, DYN_KIND, DYN_REF, ENTRY_KEY, ENTRY_VALUE } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynRestCopyPart = {
  /** `%w.dyn.assignExcept(target, src, keys)` → the target: ECMA-262's
   * CopyDataProperties with its excluded list. Copies the source's own
   * enumerable members, its symbol-keyed ones after the string keys, onto
   * the fresh plain object `target`, except the ones `keys` names (an ARR
   * of property keys, each a string or a symbol: the pattern's other
   * elements). An excluded member is never read, so its getter does not
   * run. Any source kind Object.keys lists copies: an array's or a
   * string's indices, a function's own members; a number has none. */
  assignExcept(): number {
    return this.cached("assignExcept", [this.dynRef(), this.dynRef(), this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const KEYS = 3;
      const N = 4;
      const I = 5;
      const K = 6;
      const V = 7;
      const WALK = this.accessorsLive ? ownEnumWalkLocalsAt(8) : undefined;
      const nullAnswer = (x: Code): void => x.refNull(this.dynT());
      /** Puts member K, its value in V, unless K is left out. */
      const put = (pushValue: () => void): void => {
        c.localGet(K);
        c.localGet(2);
        c.call(this.keyListed());
        c.i32Eqz();
        c.ifVoid();
        pushValue();
        this.objPayload(c, (x) => x.localGet(0));
        c.localGet(K);
        c.localGet(V);
        c.call(this.objPut());
        c.end();
      };
      if (WALK !== undefined) {
        // A getter may change the source under the copy: the walk looks
        // every member up again at its turn (dyn-assign-walk.ts).
        c.localGet(1);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifVoid();
        this.boxObj(c, (x) => {
          this.objPayload(x, (y) => y.localGet(1));
          x.call(this.errUserView());
        });
        c.localSet(1);
        emitOwnEnumWalk(this, c, 1, WALK, nullAnswer, () => {
          c.localGet(WALK.e);
          c.structGet(this.entryT(), ENTRY_KEY);
          c.localSet(K);
          put(() => {
            c.localGet(WALK.e);
            c.structGet(this.entryT(), ENTRY_VALUE);
            c.localSet(V);
            this.resolveCellInto(c, 1, V, nullAnswer);
          });
        });
        c.localGet(0);
        c.return_();
        c.end();
      }
      c.localGet(1);
      c.i32Const(this.symLive ? 8 : 0); // KEYS, the symbol ones too
      c.call(this.objWalkUser());
      c.localTee(KEYS);
      c.refIsNull();
      c.ifVoid();
      nullAnswer(c);
      c.return_();
      c.end();
      this.eachListed(c, KEYS, N, I, K, () => {
        put(() => {
          c.localGet(1);
          c.localGet(K);
          c.i32Const(0);
          c.call(this.keyGet());
          c.localTee(V);
          c.refIsNull();
          c.ifVoid();
          nullAnswer(c);
          c.return_();
          c.end();
        });
      });
      c.localGet(0);
      this.mb.setBody(
        idx,
        [this.dynRef(), I32, I32, this.deps.strRef(), this.dynRef(), ...(WALK !== undefined ? ownEnumWalkLocalTypes(this) : [])],
        c.bytes(),
      );
    });
  },

  /** `%w.dyn.keyListed(key, keys)` → i32: whether the ARR `keys` holds the
   * property key `key` (a symbol's reserved string included). */
  keyListed(): number {
    return this.cached("keyListed", [this.deps.strRef(), this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const N = 2;
      const I = 3;
      this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(1)));
      c.localSet(N);
      this.countTo(c, I, N, () => {
        c.localGet(0);
        this.arrOwn(c, (x) => this.arrPayload(x, (y) => y.localGet(1)), (x) => x.localGet(I), "keys");
        c.call(this.toPropertyKey());
        c.call(this.deps.strEq());
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      });
      c.i32Const(0);
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** `body` once per key string of the listing boxed in `list`, the key in
   * `key`. */
  eachListed(c: Code, list: number, n: number, i: number, key: number, body: () => void): void {
    this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(list)));
    c.localSet(n);
    this.countTo(c, i, n, () => {
      this.arrOwn(c, (x) => this.arrPayload(x, (y) => y.localGet(list)), (x) => x.localGet(i), "keys");
      c.structGet(this.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localSet(key);
      body();
    });
  },

  /** `body` with local `i` counting from 0 to local `n`. */
  countTo(c: Code, i: number, n: number, body: () => void): void {
    c.i32Const(0);
    c.localSet(i);
    c.block();
    c.loop();
    c.localGet(i);
    c.localGet(n);
    c.i32GeU();
    c.brIf(1);
    body();
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
  },

  /** `%w.dyn.propKey(v)` → ToPropertyKey(v) as a value: a symbol, or a
   * string box; null with the conversion's error pending. A pattern's
   * computed key converts once, then serves its read and the rest's
   * excluded list. */
  propKey(): number {
    return this.cached("propKey", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const K = 1;
      const S = 2;
      const kindOf0 = (): void => {
        c.localGet(0);
        c.structGet(this.dynT(), DYN_KIND);
        c.localSet(K);
      };
      const boxed = (convert: () => number): void => {
        c.localGet(0);
        c.call(convert());
        c.localTee(S);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.dynT());
        c.return_();
        c.end();
        this.boxStr(c, (x) => x.localGet(S));
      };
      emitBytesPropertyKey(this, c, this.dynT()); // GH #914
      kindOf0();
      this.arm(c, K, [DK.OBJ, DK.FUNC], () => {
        c.localGet(0);
        c.call(this.toPrimitive("string"));
        c.localTee(0);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.dynT());
        c.return_();
        c.end();
        kindOf0();
        this.symArm(c, K, () => c.localGet(0));
        // toPrimitive hands back an object whose conversion is the built-in
        // one: its text, as toPropertyKey takes it.
        boxed(() => this.toStr());
      });
      this.symArm(c, K, () => c.localGet(0));
      boxed(() => this.toPropertyKey());
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    assignExcept: (typeof dynRestCopyPart)["assignExcept"];
    keyListed: (typeof dynRestCopyPart)["keyListed"];
    eachListed: (typeof dynRestCopyPart)["eachListed"];
    countTo: (typeof dynRestCopyPart)["countTo"];
    propKey: (typeof dynRestCopyPart)["propKey"];
  }
}
