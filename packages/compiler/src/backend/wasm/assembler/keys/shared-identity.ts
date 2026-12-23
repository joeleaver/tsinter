/* Assembler part: a copy that compares as its original (SEMANTICS.md S083,
 * IrModule.sharedIdentity; frontend/lowering/thenables/copy-origins.ts
 * `shareIdentity`).
 *
 * An object in a slot of another type is a copy here, where JavaScript
 * shares the object. In a module with `sharedIdentity` each copy takes its
 * original's identity number, the one the identity-hash slot of every record,
 * tuple, array, class instance, Map and Set holds (hash-eq.ts), as it is made:
 * by a width helper (IR `copyOrigin` op "same"), and by the walkers that
 * convert into a dynamic value and out of one (dyn/walker-kit.ts), nested
 * values included. A copy of a copy so has the number of the first original.
 * Two objects with one number are one object to the program, for `===` as for
 * a Set's hash.
 *
 * The numbers repeat after 2^32 of them. From then on two objects of one
 * number may be a copy and its original or two strangers, and comparing
 * those stops the program by name; different numbers are always different
 * objects. No other module has any of this.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType } from "../../../../ir/nodes.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { DK, DYN_KIND, DYN_REF, OBJ_IDH, VIEW_TOKEN } from "../../dynb/layout.js";
import type { Assembler } from "../../emitter.js";
import type { WExpr } from "../../smb/wir.js";
import { VEC_IDH } from "../../vec/layout.js";

export const keysSharedIdentityPart = {
  /** The global that says the numbers have started to repeat. */
  idhRepeats(): number {
    this.idhRepeatsG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.idhRepeatsG;
  },

  /** `%w.key.identityOf(d)`: the number of a dynamic object or array, 0 for
   * a value that has none. */
  dynIdentityFn(): number {
    return this.keyFn("identityOf", [this.dyn.dynRef()], [I32], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(this.dyn.dynT(), DYN_KIND);
      c.localTee(1);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.localGet(1);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.i32Or();
      c.ifResult(I32);
      c.localGet(0);
      c.call(this.keyDynHashFn());
      c.else_();
      c.i32Const(0);
      c.end();
    });
  },

  /** `%w.key.sameObject(a, b)`: whether two dynamic values, one of them a
   * view, are one object. */
  sameObjectFn(): number {
    const dyn = this.dyn.dynRef();
    return this.keyFn("sameObject", [dyn, dyn], [I32], (c) => {
      const isView = (i: number): void => this.dyn.isView(c, (x) => x.localGet(i));
      isView(0);
      isView(1);
      c.i32And();
      c.ifVoid();
      for (const i of [0, 1]) this.dyn.viewField(c, (x) => x.localGet(i), VIEW_TOKEN);
      c.refEq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.call(this.dynIdentityFn());
      c.localTee(2);
      c.i32Eqz();
      c.localGet(2);
      c.localGet(1);
      c.call(this.dynIdentityFn());
      c.i32Ne();
      c.i32Or();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.globalGet(this.idhRepeats());
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "comparing an object a '() => void' function returned in a program that has told more than 4294967295 objects apart is not supported yet (SEMANTICS.md S083)"), "SC1090");
      c.unreachable();
      c.end();
      c.i32Const(1);
    });
  },

  /** Gives the object of type `t` in local `copy` the number `push` leaves,
   * which is 0 where its original has none. A null `copy` (a failed
   * conversion, a slot's undefined) is left alone. */
  emitTakeIdentity(c: Code, t: IrType, copy: number, H: number, push: () => void): void {
    const slot = this.idhSlotOf(t);
    if (slot === null) return;
    c.localGet(copy);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    push();
    c.localTee(H);
    c.ifVoid();
    c.localGet(copy);
    c.localGet(H);
    c.structSet(slot.struct, slot.field);
    c.end();
    c.end();
  },

  /** Gives the dynamic object or array in local `d` the number `pushNumber`
   * leaves. A view shows the original itself, and needs none. */
  emitDynTakesIdentity(c: Code, d: number, pushNumber: () => void): void {
    const vec = this.dyn.arrRef();
    const structs = [{ struct: this.dyn.objT(), field: OBJ_IDH }, ...(vec.kind === "ref" ? [{ struct: vec.typeIndex, field: VEC_IDH }] : [])];
    c.localGet(d);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    for (const { struct, field } of structs) {
      const ref = (): void => {
        c.localGet(d);
        c.structGet(this.dyn.dynT(), DYN_REF);
      };
      ref();
      c.refTest(struct);
      c.ifVoid();
      ref();
      c.refCast(struct);
      pushNumber();
      c.structSet(struct, field);
      c.end();
    }
    c.end();
  },

  /** `convert`, a walker between the static type `t` and a dynamic value,
   * in a function that gives what it makes the number of what it is given. */
  sharedConversion(name: string, params: ValType[], ret: ValType, t: IrType, into: "dynamic" | "static", convert: number): number {
    const slot = this.idhSlotOf(t);
    const val = this.mapTypeSoft(t);
    if (slot === null || val.kind !== "ref") return convert;
    const MADE = params.length;
    const H = MADE + 1;
    const idx = this.mb.declareFunc(this.mb.funcType(params, [ret]), `${name}:shared`);
    const c = new Code();
    params.forEach((_, i) => c.localGet(i));
    c.call(convert);
    c.localSet(MADE);
    if (into === "static") {
      this.emitTakeIdentity(c, t, MADE, H, () => {
        c.localGet(0);
        c.call(this.dynIdentityFn());
      });
    } else {
      c.localGet(0);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.emitDynTakesIdentity(c, MADE, () => {
        c.localGet(0);
        c.call(this.keyIdHashFn(t, val));
      });
      c.end();
    }
    c.localGet(MADE);
    this.mb.setBody(idx, [ret, I32], c.bytes());
    return idx;
  },

  /** `copyOrigin` op "same". */
  emitSameIdentity(e: Extract<WExpr, { kind: "copyOrigin" }>): void {
    const c = this.fn.code;
    const own = this.mapType(e.value.type, e.loc)!;
    const from = this.mapType(e.origin!.type, e.loc)!;
    const copy = this.acquireScratch(own);
    const number = this.acquireScratch(I32);
    this.walkExpr(e.value);
    c.localSet(copy);
    this.emitTakeIdentity(c, e.value.type, copy, number, () => {
      this.walkExpr(e.origin!);
      if (this.idhSlotOf(e.origin!.type) === null) {
        c.drop();
        c.i32Const(0);
      } else c.call(this.keyIdHashFn(e.origin!.type, from));
    });
    this.releaseScratch(I32, number);
    this.releaseScratch(own, copy);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    idhRepeats: (typeof keysSharedIdentityPart)["idhRepeats"];
    dynIdentityFn: (typeof keysSharedIdentityPart)["dynIdentityFn"];
    sameObjectFn: (typeof keysSharedIdentityPart)["sameObjectFn"];
    emitTakeIdentity: (typeof keysSharedIdentityPart)["emitTakeIdentity"];
    emitDynTakesIdentity: (typeof keysSharedIdentityPart)["emitDynTakesIdentity"];
    sharedConversion: (typeof keysSharedIdentityPart)["sharedConversion"];
    emitSameIdentity: (typeof keysSharedIdentityPart)["emitSameIdentity"];
  }
}
