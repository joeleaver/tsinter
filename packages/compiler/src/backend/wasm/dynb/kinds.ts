/* DynBuilder part: the BIGINT and SYMBOL kinds' arms, payloads, boxes
 * and fences, and the unmodeled-kind fence.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { DK, DYN_REF } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynKindsPart = {
  /** A dynamic-value kind a helper does not model reaching it (a typed
   * array, a runtime handle, an accessor cell). These arms were trusted
   * unreachable while such kinds could not reach the helper; with one
   * dynamic world on the WasmGC lanes (dynamic-values design §4.1) they
   * can, so each ends the program at a named fence (S122) instead of a
   * bare trap — never a silent stop. */
  /** The BIGINT arm (`if (kind == BIGINT) { arm(); return }`), in a module
   * that uses BigInt only. */
  bigArm(c: Code, kindLocal: number, arm: () => void): void {
    if (this.deps.big !== undefined) this.arm(c, kindLocal, [DK.BIGINT], arm);
  },

  /** The SYMBOL arm, in a module that holds a symbol. */
  symArm(c: Code, kindLocal: number, arm: () => void): void {
    if (this.deps.sym !== undefined) this.arm(c, kindLocal, [DK.SYMBOL], arm);
  },

  /** Param/local `p`'s SYMBOL payload, as the `$sym` struct. */
  symPayload(c: Code, p: number): void {
    c.localGet(p);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.deps.sym!.symType());
  },

  /** An operation with no Symbol arm: loud, by name. */
  symFence(c: Code, kindLocal: number, what: string): void {
    this.symArm(c, kindLocal, () => {
      this.deps.fence(c, (x) => this.deps.lit(x, `${what} a Symbol held in a dynamic value is not supported yet`));
      c.unreachable();
    });
  },

  /** Box a symbol the caller pushes (`$sym`). */
  boxSym(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.SYMBOL);
    c.f64Const(0);
    pushValue(c);
    c.structNew(this.dynT());
  },

  /** The symbol's `Symbol(desc)` text (symbols.ts toStringHelper). */
  symToStr(): number {
    return this.deps.sym!.toStr();
  },

  /** %w.dyn.symKeyText(key) → `Symbol(desc)` (inspect's key text) of the symbol a reserved key
   * names; a well-known symbol's key (no value to name) stops by name. */
  symKeyText(): number {
    return this.cached("symKeyText", [this.deps.strRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const S = 1;
      c.localGet(0);
      c.call(this.deps.sym!.fromKey());
      c.localTee(S);
      c.refIsNull();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "rendering a well-known symbol key (Symbol.hasInstance, Symbol.iterator, ...) of a dynamic value is not supported yet"));
      c.end();
      // Node 24 prints the key as `Symbol(desc)` (no brackets)
      c.localGet(S);
      c.call(this.deps.sym!.toStr());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.sym!.symType() }], c.bytes());
    });
  },

  /** The key on the stack as V8's error messages spell it: a symbol's
   * reserved key as `Symbol(desc)`, any other key as itself. A module that
   * holds no symbol has no reserved key, so the key stays as it is. */
  keyText(c: Code): void {
    if (!this.symLive) return;
    c.call(
      this.cached("keyText", [this.deps.strRef()], [this.deps.strRef()], (idx) => {
        const c2 = new Code();
        c2.localGet(0);
        c2.call(this.reservedKey());
        c2.ifResult(this.deps.strRef());
        c2.localGet(0);
        c2.call(this.symKeyText());
        c2.else_();
        c2.localGet(0);
        c2.end();
        this.mb.setBody(idx, [], c2.bytes());
      }),
    );
  },

  /** Param `p`'s BIGINT payload, as the `$big` struct. */
  bigPayload(c: Code, p: number): void {
    c.localGet(p);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.deps.big!.bigType());
  },

  /** An operation with no BigInt arm yet: loud, by name. */
  bigFence(c: Code, kindLocal: number, what: string): void {
    this.bigArm(c, kindLocal, () => {
      this.deps.fence(c, (x) => this.deps.lit(x, `${what} a BigInt held in a dynamic value is not supported yet`));
      c.unreachable();
    });
  },

  /** Box a BigInt the caller pushes (`$big`). */
  boxBig(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.BIGINT);
    c.f64Const(0);
    pushValue(c);
    c.structNew(this.dynT());
  },

  unmodeledKindFence(c: Code, kinds: number[]): void {
    const what = kinds.map((k) => (k === DK.BYTES ? "a typed array" : k === DK.HANDLE ? "a runtime handle" : k === DK.JSVAL ? "an accessor cell" : `kind ${k}`)).join(" or ");
    this.deps.fence(c, (x) => this.deps.lit(x, `this operation on ${what} held in a dynamic value is not supported yet`));
    // The arm's value slot: control never reaches past the fence (a
    // directly built module's stub fence included).
    c.unreachable();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    bigArm: (typeof dynKindsPart)["bigArm"];
    symArm: (typeof dynKindsPart)["symArm"];
    symPayload: (typeof dynKindsPart)["symPayload"];
    symFence: (typeof dynKindsPart)["symFence"];
    boxSym: (typeof dynKindsPart)["boxSym"];
    symToStr: (typeof dynKindsPart)["symToStr"];
    symKeyText: (typeof dynKindsPart)["symKeyText"];
    keyText: (typeof dynKindsPart)["keyText"];
    bigPayload: (typeof dynKindsPart)["bigPayload"];
    bigFence: (typeof dynKindsPart)["bigFence"];
    boxBig: (typeof dynKindsPart)["boxBig"];
    unmodeledKindFence: (typeof dynKindsPart)["unmodeledKindFence"];
  }
}
