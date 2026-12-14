/* ObjModel part: its own struct types (the attributed entry `$dynEntryA`
 * and the accessor with a setter `$dynAcc`), its globals (the
 * Object.prototype stand-in and the strictness flag of the write in
 * flight), and the small emit helpers (a counted loop, a TypeError
 * throw).
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { EQ_HEAP } from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omKitPart = {
  /* ── types ─────────────────────────────────────────────────────────── */

  entryAT(): number {
    this.entryAType ??= this.k.mb.subStructType(
      "dyn:entryA",
      [
        { storage: this.strRef(), mutable: false },
        { storage: this.d.dynRef(), mutable: true },
        { storage: I32, mutable: true },
      ],
      this.d.entryT(),
    );
    return this.entryAType;
  },

  accT(): number {
    this.accType ??= this.k.mb.subStructType(
      "dyn:acc",
      [
        { storage: I32, mutable: false },
        { storage: F64, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
        { storage: this.d.dynRef(), mutable: false },
      ],
      this.d.dynT(),
    );
    return this.accType;
  },

  /** The interned Object.prototype stand-in: a null-prototype linked OBJ
   * box (Node prints it `[Object: null prototype] {}`). Its members are
   * not modeled: it serves as the identity getPrototypeOf answers. */
  objectProto(): number {
    if (this.objProtoG !== null) return this.objProtoG;
    const g = this.k.mb.addGlobal(this.d.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.d.dynT());
    });
    this.objProtoG = this.fn("objectProto", [], [this.d.dynRef()], [], (c) => {
      c.globalGet(g);
      c.refIsNull();
      c.ifVoid();
      // U8b: unshaped, as keyGet fences reads through it.
      this.d.boxObj(c, (x) => this.d.pushNewObj(x, true, false));
      c.globalSet(g);
      c.end();
      c.globalGet(g);
    });
    return this.objProtoG;
  },

  /** The strictness of the write in flight: 1 while a sloppy-mode site's
   * property write runs (its rejections are silent), else 0. */
  sloppyGlobal(): number {
    this.sloppyG ??= this.k.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.sloppyG;
  },

  /* ── small emit helpers ─────────────────────────────────────────────── */

  /** for (i = 0; i < n; i++) body — `n` pushed by the caller's thunk each
   * iteration. */
  forI(c: Code, i: number, pushN: (c: Code) => void, body: () => void): void {
    c.i32Const(0);
    c.localSet(i);
    c.block();
    c.loop();
    c.localGet(i);
    pushN(c);
    c.i32GeS();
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

  throwType(c: Code, push: (c: Code) => void): void {
    this.k.deps.throwTypeError(c, push);
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    entryAT: (typeof omKitPart)["entryAT"];
    accT: (typeof omKitPart)["accT"];
    objectProto: (typeof omKitPart)["objectProto"];
    sloppyGlobal: (typeof omKitPart)["sloppyGlobal"];
    forI: (typeof omKitPart)["forI"];
    throwType: (typeof omKitPart)["throwType"];
  }
}
