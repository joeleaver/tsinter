/* InspectBuilder part: the frame stack's storage: the i32 and trace
 * array types, the flat item stack and the frame table's globals,
 * the current depth, and their growth.
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspStackPart = {
  /** `(array (mut i32))` — public since increment 23 P2b: `splitLines`'s
   * own offsets array type, which force-emit pins need to name
   * directly (`arrayGet`/`arraySet`'s own typeIndex argument) the same
   * way dyn.ts makes every struct/array type index public for exactly
   * this reason. */
  i32Arr(): number {
    this.i32ArrT ??= this.mb.arrayType(I32, true);
    return this.i32ArrT;
  },

  i32ArrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.i32Arr() };
  },

  /** `(array (mut (ref null (array (mut i32)))))` — the myers windowed
   * trace's own storage (design-p2.txt C.4): one nullable slot per
   * `diffLevel` reached, holding that level's own small window (an
   * `i32Arr()` of length `2*diffLevel+3`). Pre-sized ONCE to `max+1`
   * slots (the forward walk's own outer-loop bound is `0..max`
   * inclusive) — no growable-array machinery needed, since the exact
   * worst-case slot count is known before the walk starts.
   *
   * Public since increment 23 P2b (same reason as `i32Arr`/`i32ArrRef`
   * above): `myersForward`'s own `trace` return value flows into
   * `myersBacktrack`'s params, and force-emit pins wiring that call by
   * hand need to name the type directly for `setBody`'s locals list. */
  traceArr(): number {
    this.traceArrT ??= this.mb.arrayType(this.i32ArrRef(), true);
    return this.traceArrT;
  },

  traceArrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.traceArr() };
  },

  nullArrGlobal(field: "itemsG" | "fbaseG" | "fnumG", arrType: () => number): number {
    if (this[field] === null) {
      const t = arrType();
      this[field] = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: t }, true, (w) => {
        w.u8(0xd0);
        w.sleb(t);
      });
    }
    return this[field]!;
  },

  counterGlobal(field: "nitemsG" | "nframesG"): number {
    this[field] ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this[field]!;
  },

  items(): number {
    return this.nullArrGlobal("itemsG", () => this.eqArr());
  },

  nitems(): number {
    return this.counterGlobal("nitemsG");
  },

  fbase(): number {
    return this.nullArrGlobal("fbaseG", () => this.i32Arr());
  },

  fnum(): number {
    return this.nullArrGlobal("fnumG", () => this.i32Arr());
  },

  nframes(): number {
    return this.counterGlobal("nframesG");
  },

  /** `ctx.currentDepth` — the recursion depth of the last composite
   * ENTERED, which is what reduceToSingleString's compact window measures
   * against. */
  curDepth(): number {
    this.curDepthG ??= this.mb.addGlobal(F64, true, (w) => {
      w.u8(0x44);
      w.f64(0);
    });
    return this.curDepthG;
  },

  /** Grow a global i32 array to hold at least `need` elements, preserving
   * `keep` of them. Doubling from an 8-element floor. */
  growI32(name: string, global: () => number): number {
    return this.cached(name, [I32, I32], [], (idx) => {
      const arrT = this.i32Arr();
      const c = new Code();
      const NEED = 0;
      const KEEP = 1;
      const CAP = 2;
      const NA = 3;
      c.globalGet(global());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(NEED);
      c.globalGet(global());
      c.arrayLen();
      c.i32LeU();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(global());
      c.arrayLen();
      c.localSet(CAP);
      c.end();
      c.localGet(CAP);
      c.i32Const(8);
      c.i32LtU();
      c.ifVoid();
      c.i32Const(8);
      c.localSet(CAP);
      c.end();
      c.block();
      c.loop();
      c.localGet(CAP);
      c.localGet(NEED);
      c.i32GeU();
      c.brIf(1);
      c.localGet(CAP);
      c.i32Const(1);
      c.i32Shl();
      c.localSet(CAP);
      // The ibEnsure guard, for the same reason: a capacity that doubles
      // through the i32 top is 0 and would loop forever.
      c.localGet(CAP);
      c.i32Eqz();
      c.ifVoid();
      c.unreachable();
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(CAP);
      c.arrayNewDefault(arrT);
      c.localSet(NA);
      c.localGet(KEEP);
      c.ifVoid();
      c.localGet(NA);
      c.i32Const(0);
      c.globalGet(global());
      c.i32Const(0);
      c.localGet(KEEP);
      c.arrayCopy(arrT, arrT);
      c.end();
      c.localGet(NA);
      c.globalSet(global());
      this.mb.setBody(idx, [I32, this.i32ArrRef()], c.bytes());
    });
  },

  /** `%w.insp.growItems(need)` — the same doubling over the item stack. */
  growItems(): number {
    return this.cached("growItems", [I32], [], (idx) => {
      const arrT = this.eqArr();
      const c = new Code();
      const NEED = 0;
      const CAP = 1;
      const NA = 2;
      c.globalGet(this.items());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(NEED);
      c.globalGet(this.items());
      c.arrayLen();
      c.i32LeU();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(this.items());
      c.arrayLen();
      c.localSet(CAP);
      c.end();
      c.localGet(CAP);
      c.i32Const(16);
      c.i32LtU();
      c.ifVoid();
      c.i32Const(16);
      c.localSet(CAP);
      c.end();
      c.block();
      c.loop();
      c.localGet(CAP);
      c.localGet(NEED);
      c.i32GeU();
      c.brIf(1);
      c.localGet(CAP);
      c.i32Const(1);
      c.i32Shl();
      c.localSet(CAP);
      c.localGet(CAP);
      c.i32Eqz();
      c.ifVoid();
      c.unreachable();
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(CAP);
      c.arrayNewDefault(arrT);
      c.localSet(NA);
      c.globalGet(this.nitems());
      c.ifVoid();
      c.localGet(NA);
      c.i32Const(0);
      c.globalGet(this.items());
      c.i32Const(0);
      c.globalGet(this.nitems());
      c.arrayCopy(arrT, arrT);
      c.end();
      c.localGet(NA);
      c.globalSet(this.items());
      this.mb.setBody(idx, [I32, this.eqArrRef()], c.bytes());
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    i32Arr: (typeof inspStackPart)["i32Arr"];
    i32ArrRef: (typeof inspStackPart)["i32ArrRef"];
    traceArr: (typeof inspStackPart)["traceArr"];
    traceArrRef: (typeof inspStackPart)["traceArrRef"];
    nullArrGlobal: (typeof inspStackPart)["nullArrGlobal"];
    counterGlobal: (typeof inspStackPart)["counterGlobal"];
    items: (typeof inspStackPart)["items"];
    nitems: (typeof inspStackPart)["nitems"];
    fbase: (typeof inspStackPart)["fbase"];
    fnum: (typeof inspStackPart)["fnum"];
    nframes: (typeof inspStackPart)["nframes"];
    curDepth: (typeof inspStackPart)["curDepth"];
    growI32: (typeof inspStackPart)["growI32"];
    growItems: (typeof inspStackPart)["growItems"];
  }
}
