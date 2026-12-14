/* InspectBuilder part: the assert diff's Myers backtrack (myersBacktrack).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspMyersBacktrackPart = {
  /** `%w.assert.myersBacktrack(strA, offA, nA, strB, offB, nB, comma,
   * trace, traceLen, max) -> (ops, sides, idxs, resultLen)` — C.6's
   * port of `backtrack` (myers_diff.js:80-125), walking `diffLevel`
   * from `traceLen-1` down to 0 in REVERSE document order (the caller
   * — `printMyersDiff` — walks it back to front to recover forward
   * order, exactly as Node's own printer does).
   *
   * REPRESENTATION: rather than push JS-style `[op, value]` pairs (a
   * STRING per NOP/INSERT/DELETE), this stores three parallel
   * `array i32`s — `ops` ({-1,0,1} = DELETE/NOP/INSERT), `sides` (0 =
   * slice from the actual/`strA` side, 1 = expected/`strB`), `idxs`
   * (the LINE INDEX within that side) — deferring the actual byte
   * slice to `printMyersDiff`, which already needs strA/offA/strB/offB
   * to render. Pre-sized to `max` entries: NOP+INSERT sum to exactly
   * `nA` (x's total descent from nA to 0) and NOP+DELETE sum to
   * exactly `nB`, so total pushes = nA+nB-NOP <= nA+nB = max — same
   * "exact safe upper bound, no growable array" style as `myersForward`'s
   * own `trace`.
   *
   * THE NOP-VALUE RULE (C.6's own citation, MEASURED reachable BOTH
   * directions in the corpus): `value = comma && !actualItem.endsWith(',')
   * ? expected[y-1] : actual[x-1]` — a NOP can render EITHER side's
   * line. 1771 L4 (`{a:1,b:2}` vs `{a:1}`) takes the actual side (its
   * own comma-suffixed `a: 1,`); 1771 L16 (`{a:1}` vs `{a:1,b:undefined}`)
   * takes the expected side, because the ACTUAL line there has no
   * trailing comma. `endsWithComma` is read EAGERLY regardless of
   * `comma`'s own value (a pure, always-in-bounds read of the actual
   * line at index x-1, x>=1 guaranteed by the while-loop's own guard)
   * and ANDed flat with `comma` — safe for the same reason `myersForward`'s
   * own flat `i32And` is safe: neither operand is an array read gated
   * by the other.
   *
   * WINDOWED-TRACE READS: `trace[diffLevel]` is the SAME 2L+3-windowed
   * snapshot `myersForward` writes (C.4's own base = `max-diffLevel-1`,
   * i.e. physical = logical - (max-diffLevel-1) via the SAME "+1"
   * shift myersForward's own `pushPhysV` uses for the live `v`,
   * substituting `max-diffLevel` for myersForward's plain `max`).
   * C.4's own proof explicitly covers backtrack's three reads here
   * (`v[offset-1]`, `v[offset+1]`, `v[prevDiagonalIndex+max]`) as
   * "all three indices lie in [max-L-1, max+L+1]" — i.e. ALWAYS within
   * the window's own allocated bounds (no trap), even at the diagIdx
   * extremes where Node's own `||`/`&&` would have short-circuited
   * past reading them — so, exactly as in `myersForward`, eager reads
   * plus a selection that matches Node's short-circuit STRUCTURE
   * (not its evaluation order) reproduce the same result. */
  myersBacktrack(): number {
    const i32ArrRefT = this.i32ArrRef();
    return this.cached(
      "myersBacktrack",
      [
        this.deps.strRef(),
        i32ArrRefT,
        I32,
        this.deps.strRef(),
        i32ArrRefT,
        I32,
        I32,
        this.traceArrRef(),
        I32,
        I32,
      ],
      [i32ArrRefT, i32ArrRefT, i32ArrRefT, I32],
      (idx) => {
        const c = new Code();
        const STRA = 0;
        const OFFA = 1;
        const NA = 2;
        const STRB = 3;
        const OFFB = 4;
        const NB = 5;
        const COMMA = 6;
        const TRACE = 7;
        const TRACELEN = 8;
        const MAXV = 9;
        const X = 10;
        const Y = 11;
        const RESLEN = 12;
        const OPS = 13;
        const SIDES = 14;
        const IDXS = 15;
        const DIFFLEVEL = 16;
        const V = 17;
        const DIAGIDX = 18;
        const OFFSET = 19;
        const PREVDIAGIDX = 20;
        const PREVOFF = 21;
        const NEXTOFF = 22;
        const PREVX = 23;
        const PREVY = 24;
        const ENDSCOMMA = 25;
        const USEEXP = 26;
        const i32ArrT = this.i32Arr();
        const traceArrT = this.traceArr();
        const strT = this.deps.strType();
        void OFFB;
        void STRB;
        void NB;

        const pushLineFrom = (off: number, pushIdx: (c: Code) => void): void => {
          c.localGet(off);
          pushIdx(c);
          c.arrayGet(i32ArrT);
        };
        const pushLineTo = (off: number, pushIdx: (c: Code) => void): void => {
          c.localGet(off);
          pushIdx(c);
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(i32ArrT);
          c.i32Const(1);
          c.i32Sub();
        };
        // 1 iff the ACTUAL line at pushIdx is non-empty and its last
        // unit is ','  (matches ''.endsWith(',') === false for empty).
        const pushEndsWithComma = (pushIdx: (c: Code) => void): void => {
          pushLineTo(OFFA, pushIdx);
          pushLineFrom(OFFA, pushIdx);
          c.i32GtS();
          c.ifResult(I32);
          c.localGet(STRA);
          pushLineTo(OFFA, pushIdx);
          c.i32Const(1);
          c.i32Sub();
          c.arrayGetU(strT);
          c.i32Const(44); // ','
          c.i32Eq();
          c.else_();
          c.i32Const(0);
          c.end();
        };
        // physical window index = logical - (max-diffLevel) + 1, the
        // SAME "+1" shift myersForward's own physV uses, with the
        // window's base (max-diffLevel) standing in for myersForward's
        // plain max (C.4).
        const pushWinGet = (pushLogical: (c: Code) => void): void => {
          c.localGet(V);
          pushLogical(c);
          c.localGet(MAXV);
          c.i32Sub();
          c.localGet(DIFFLEVEL);
          c.i32Add();
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(i32ArrT);
        };

        c.localGet(NA);
        c.localSet(X);
        c.localGet(NB);
        c.localSet(Y);
        c.i32Const(0);
        c.localSet(RESLEN);
        c.localGet(MAXV);
        c.arrayNewDefault(i32ArrT);
        c.localSet(OPS);
        c.localGet(MAXV);
        c.arrayNewDefault(i32ArrT);
        c.localSet(SIDES);
        c.localGet(MAXV);
        c.arrayNewDefault(i32ArrT);
        c.localSet(IDXS);

        c.localGet(TRACELEN);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(DIFFLEVEL);
        c.block(); // outer break
        c.loop(); // outer continue
        c.localGet(DIFFLEVEL);
        c.i32Const(0);
        c.i32LtS();
        c.brIf(1); // break outer block (loop=0 here, block=1)

        c.localGet(TRACE);
        c.localGet(DIFFLEVEL);
        c.arrayGet(traceArrT);
        c.localSet(V);

        c.localGet(X);
        c.localGet(Y);
        c.i32Sub();
        c.localSet(DIAGIDX);
        c.localGet(DIAGIDX);
        c.localGet(MAXV);
        c.i32Add();
        c.localSet(OFFSET);

        pushWinGet((x) => {
          x.localGet(OFFSET);
          x.i32Const(1);
          x.i32Sub();
        });
        c.localSet(PREVOFF);
        pushWinGet((x) => {
          x.localGet(OFFSET);
          x.i32Const(1);
          x.i32Add();
        });
        c.localSet(NEXTOFF);
        c.localGet(DIAGIDX);
        c.localGet(DIFFLEVEL);
        c.i32Const(-1);
        c.i32Mul();
        c.i32Eq();
        c.ifResult(I32);
        c.localGet(DIAGIDX);
        c.i32Const(1);
        c.i32Add();
        c.else_();
        c.localGet(DIAGIDX);
        c.localGet(DIFFLEVEL);
        c.i32Ne();
        c.localGet(PREVOFF);
        c.localGet(NEXTOFF);
        c.i32LtS();
        c.i32And();
        c.ifResult(I32);
        c.localGet(DIAGIDX);
        c.i32Const(1);
        c.i32Add();
        c.else_();
        c.localGet(DIAGIDX);
        c.i32Const(1);
        c.i32Sub();
        c.end();
        c.end();
        c.localSet(PREVDIAGIDX);

        pushWinGet((x) => {
          x.localGet(PREVDIAGIDX);
          x.localGet(MAXV);
          x.i32Add();
        });
        c.localSet(PREVX);
        c.localGet(PREVX);
        c.localGet(PREVDIAGIDX);
        c.i32Sub();
        c.localSet(PREVY);

        // The NOP while-loop: while (x>prevX && y>prevY).
        c.block(); // NOP break
        c.loop(); // NOP continue
        c.localGet(X);
        c.localGet(PREVX);
        c.i32GtS();
        c.localGet(Y);
        c.localGet(PREVY);
        c.i32GtS();
        c.i32And();
        c.i32Eqz();
        c.brIf(1); // break NOP block (loop=0, block=1 here)

        pushEndsWithComma((x) => {
          x.localGet(X);
          x.i32Const(1);
          x.i32Sub();
        });
        c.localSet(ENDSCOMMA);
        c.localGet(COMMA);
        c.localGet(ENDSCOMMA);
        c.i32Eqz();
        c.i32And();
        c.localSet(USEEXP);

        c.localGet(OPS);
        c.localGet(RESLEN);
        c.i32Const(0); // NOP
        c.arraySet(i32ArrT);
        c.localGet(USEEXP);
        c.ifVoid();
        c.localGet(SIDES);
        c.localGet(RESLEN);
        c.i32Const(1); // expected side
        c.arraySet(i32ArrT);
        c.localGet(IDXS);
        c.localGet(RESLEN);
        c.localGet(Y);
        c.i32Const(1);
        c.i32Sub();
        c.arraySet(i32ArrT);
        c.else_();
        c.localGet(SIDES);
        c.localGet(RESLEN);
        c.i32Const(0); // actual side
        c.arraySet(i32ArrT);
        c.localGet(IDXS);
        c.localGet(RESLEN);
        c.localGet(X);
        c.i32Const(1);
        c.i32Sub();
        c.arraySet(i32ArrT);
        c.end();

        c.localGet(RESLEN);
        c.i32Const(1);
        c.i32Add();
        c.localSet(RESLEN);
        c.localGet(X);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(X);
        c.localGet(Y);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(Y);
        c.br(0); // continue NOP loop (loop=0 here, directly inside it)
        c.end();
        c.end();

        // diffLevel > 0: exactly one INSERT or DELETE.
        c.localGet(DIFFLEVEL);
        c.i32Const(0);
        c.i32GtS();
        c.ifVoid();
        c.localGet(X);
        c.localGet(PREVX);
        c.i32GtS();
        c.ifVoid();
        c.localGet(X);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(X);
        c.localGet(OPS);
        c.localGet(RESLEN);
        c.i32Const(1); // INSERT
        c.arraySet(i32ArrT);
        c.localGet(SIDES);
        c.localGet(RESLEN);
        c.i32Const(0); // actual side
        c.arraySet(i32ArrT);
        c.localGet(IDXS);
        c.localGet(RESLEN);
        c.localGet(X);
        c.arraySet(i32ArrT);
        c.localGet(RESLEN);
        c.i32Const(1);
        c.i32Add();
        c.localSet(RESLEN);
        c.else_();
        c.localGet(Y);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(Y);
        c.localGet(OPS);
        c.localGet(RESLEN);
        c.i32Const(-1); // DELETE
        c.arraySet(i32ArrT);
        c.localGet(SIDES);
        c.localGet(RESLEN);
        c.i32Const(1); // expected side
        c.arraySet(i32ArrT);
        c.localGet(IDXS);
        c.localGet(RESLEN);
        c.localGet(Y);
        c.arraySet(i32ArrT);
        c.localGet(RESLEN);
        c.i32Const(1);
        c.i32Add();
        c.localSet(RESLEN);
        c.end();
        c.end();

        c.localGet(DIFFLEVEL);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(DIFFLEVEL);
        c.br(0); // continue outer loop (loop=0 here, directly inside it)
        c.end();
        c.end();

        c.localGet(OPS);
        c.localGet(SIDES);
        c.localGet(IDXS);
        c.localGet(RESLEN);
        this.mb.setBody(
          idx,
          [
            I32 /* X=10 */,
            I32 /* Y=11 */,
            I32 /* RESLEN=12 */,
            i32ArrRefT /* OPS=13 */,
            i32ArrRefT /* SIDES=14 */,
            i32ArrRefT /* IDXS=15 */,
            I32 /* DIFFLEVEL=16 */,
            this.i32ArrRef() /* V=17 */,
            I32 /* DIAGIDX=18 */,
            I32 /* OFFSET=19 */,
            I32 /* PREVDIAGIDX=20 */,
            I32 /* PREVOFF=21 */,
            I32 /* NEXTOFF=22 */,
            I32 /* PREVX=23 */,
            I32 /* PREVY=24 */,
            I32 /* ENDSCOMMA=25 */,
            I32 /* USEEXP=26 */,
          ],
          c.bytes(),
        );
      },
    );
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    myersBacktrack: (typeof inspMyersBacktrackPart)["myersBacktrack"];
  }
}
