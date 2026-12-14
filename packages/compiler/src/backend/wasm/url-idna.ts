/* INC-29 U3 — domain to ASCII for the WHATWG URL host parser: Node
 * v24.18.1's vendored ada 3.4.4 idna (ada::idna::to_ascii and everything
 * it reaches — unicode_transcoding.cpp, mapping.cpp, normalization.cpp,
 * punycode.cpp, validity.cpp, to_ascii.cpp), transcribed function for
 * function over code-point buffers, with ada's own UTS #46 / NFC / bidi
 * tables as data (url-tables.ts). The tables are materialized into GC
 * arrays on the first non-ASCII or "xn--" host, never before.
 *
 * Every quirk of ada's code is kept, not the spec's: map() answers an
 * empty string on a disallowed code point, is_label_valid's ZWNJ/ZWJ
 * ContextJ checks return early, and its LTR loop stops before the last
 * non-NSM character — Node runs exactly this code.
 *
 * The methods live in parts under idnab/, one per ada source file plus the
 * tables and the code-point buffers (partial-class/install-part.ts). */
import { A, Fn } from "./asm.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import type { Pack } from "./idnab/table-specs.js";
import { installPart } from "../../partial-class/install-part.js";
import { idnaTablesPart } from "./idnab/tables.js";
import { idnaCpbufPart } from "./idnab/cpbuf.js";
import { idnaTranscodingPart } from "./idnab/transcoding.js";
import { idnaMappingPart } from "./idnab/mapping.js";
import { idnaNormalizationPart } from "./idnab/normalization.js";
import { idnaPunycodePart } from "./idnab/punycode.js";
import { idnaValidityPart } from "./idnab/validity.js";
import { idnaToAsciiPart } from "./idnab/to-ascii.js";

export class IdnaBuilder {
  readonly fns = new Map<string, number>();
  readonly globals = new Map<string, { g: number; off: number; bytes: number; len: number; type: number }>();
  cbT_: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly bytesType: () => number,
  ) {}

  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.idna.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f, new A(f));
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  ref(t: number): ValType {
    return { kind: "ref", nullable: true, typeIndex: t };
  }
  get B8(): number {
    return this.bytesType();
  }
  get bRef(): ValType {
    return this.ref(this.B8);
  }
  get I32A(): number {
    return this.mb.arrayType(I32, true);
  }
  get I16A(): number {
    return this.mb.arrayType("i16", true);
  }
  /** The unpacked array type: bytes stay bytes, rowdelta blocks are u16,
   * u24 / u32 are i32. */
  arrType(p: Pack): number {
    return p === "u8" ? this.B8 : p === "rowdelta" ? this.I16A : this.I32A;
  }
  /** A code-point buffer. */
  get CB(): number {
    this.cbT_ ??= this.mb.openStructType("idna:cpbuf", [
      { storage: this.ref(this.I32A), mutable: true },
      { storage: I32, mutable: true },
    ]);
    return this.cbT_;
  }
  get cbRef(): ValType {
    return this.ref(this.CB);
  }
}

/* IdnaBuilder's methods that live in part files (idnab/, partial-class/install-part.ts). */
installPart(IdnaBuilder, idnaTablesPart);
installPart(IdnaBuilder, idnaCpbufPart);
installPart(IdnaBuilder, idnaTranscodingPart);
installPart(IdnaBuilder, idnaMappingPart);
installPart(IdnaBuilder, idnaNormalizationPart);
installPart(IdnaBuilder, idnaPunycodePart);
installPart(IdnaBuilder, idnaValidityPart);
installPart(IdnaBuilder, idnaToAsciiPart);
