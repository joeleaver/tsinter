/* UrlEngine part: what is read as a property: the byte and i32 array
 * types, the emitter's string type, the string list's backing array,
 * and the lazily defined $ob and UTF-16 buffer types and their refs.
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import { I32, type ValType } from "../module.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const urlwTypeAccessorsPart = {
  get B8(): number {
    return this.mb.arrayType("i8", true);
  },

  get I32A(): number {
    return this.mb.arrayType(I32, true);
  },

  get S(): number {
    return this.deps.strType();
  },

  get sRef(): ValType {
    return this.deps.strRef();
  },

  get bRef(): ValType {
    return this.ref(this.B8);
  },

  /** The string list's backing array — the same type a string[] vector's
   * buffer has. */
  get listT(): number {
    return this.deps.strVec().bufType;
  },

  get OB(): number {
    this.obT_ ??= this.mb.openStructType("url:bytebuf", [
      { storage: this.bRef, mutable: true },
      { storage: I32, mutable: true },
    ]);
    return this.obT_;
  },

  get obRef(): ValType {
    return this.ref(this.OB);
  },

  get UB(): number {
    this.obT16_ ??= this.mb.openStructType("url:u16buf", [
      { storage: this.sRef, mutable: true },
      { storage: I32, mutable: true },
    ]);
    return this.obT16_;
  },

  get ubRef(): ValType {
    return this.ref(this.UB);
  },
} satisfies ThisType<UrlEngine> & PartAccessors;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    readonly B8: (typeof urlwTypeAccessorsPart)["B8"];
    readonly I32A: (typeof urlwTypeAccessorsPart)["I32A"];
    readonly S: (typeof urlwTypeAccessorsPart)["S"];
    readonly sRef: (typeof urlwTypeAccessorsPart)["sRef"];
    readonly bRef: (typeof urlwTypeAccessorsPart)["bRef"];
    readonly listT: (typeof urlwTypeAccessorsPart)["listT"];
    readonly OB: (typeof urlwTypeAccessorsPart)["OB"];
    readonly obRef: (typeof urlwTypeAccessorsPart)["obRef"];
    readonly UB: (typeof urlwTypeAccessorsPart)["UB"];
    readonly ubRef: (typeof urlwTypeAccessorsPart)["ubRef"];
  }
}
