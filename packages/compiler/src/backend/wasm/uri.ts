/* INC-25 pass P5 — the "str.*" IR-key family: the URI component codecs
 * and (D5) the WHATWG base64 globals. A structurally NEW subsystem (CP1
 * §8): the tier's first UTF-8 bridge with a THROW disposition, versus
 * typed/'s existing bridges, which are both lenient (%w.bytes.
 * fromStr:utf8 substitutes U+FFFD for a lone surrogate on encode;
 * %w.bytes.toStr:utf8 is the WHATWG maximal-subpart REPLACEMENT decode).
 * Neither is reused here — CP1 §5/§6 read both for STRUCTURE and found
 * the one branch that must differ (the lone-surrogate/malformed-input
 * disposition) sits exactly where reuse would have to widen an existing
 * `cached()` name with other live callers (the CACHED lesson, v6 §11.2).
 *
 * MEASURED, not transcribed (CP1 §3, the alphabet sweep, run BEFORE any
 * of this file existed): both encoders throw `URIError: "URI malformed"`
 * on EVERY lone-surrogate shape, identical text; decodeURIComponent
 * throws the SAME text on every malformed-escape/overlong/encoded-
 * surrogate/out-of-range/truncated row (CP1 addendum §E12 — three
 * independent instruments, rev's, the lead's, and this file's own,
 * agree). The unreserved sets (82 for encodeURI, 71 for
 * encodeURIComponent, delta exactly `#$&+,/:;=?@`) are likewise
 * measured, not copied from scr_string.c (whose LIVE implementation,
 * per CP1 addendum §B4/E11, is `scr_str_encode_uri_component` — the
 * dead `scr_encode_uri_component` at scr_string.c:1147 is board #130,
 * not this pass's to fix).
 *
 * THIS PASS OF THE FILE builds the ENCODE direction (percentEncode,
 * encodeUriComponent, encodeUri) and the two unreserved-set predicates
 * (baseUnreserved/extraReserved) fully, and is wired into emitter.ts's
 * P5 dispatch. decodeUriComponent and atob/btoa are the next unit of
 * work — not present in this file yet, so str.decodeUriComponent/
 * str.atob/str.btoa continue to refuse by name exactly as before this
 * pass, per rule 1 (never a silent miscompile: an unwired key must keep
 * refusing, not trap). */
import { Code } from "./code.js";
import { ModuleBuilder, type ValType } from "./module.js";
import { installPart } from "../../partial-class/install-part.js";
import { uriEncodePart } from "./urib/encode.js";
import { uriDecodePart } from "./urib/decode.js";
import { uriBase64AlphabetPart } from "./urib/base64-alphabet.js";
import { uriAtobPart } from "./urib/atob.js";
import { uriBtoaPart } from "./urib/btoa.js";

export interface UriDeps {
  strRef: () => ValType;
  strType: () => number;
  /** assembler/errors/set-cell.ts's emitSetCellError, the json.ts/url.ts precedent: the
   * caller here (a standalone interned helper, no `this.fn` walk state)
   * pushes its own return-type-correct placeholder and `return_()`s
   * itself immediately after — the outer real-function call site does
   * the pending-check-and-propagate half via emitPendingCheck(). */
  throwError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void) => void;
  /** Push an interned string literal. */
  lit: (c: Code, s: string) => void;
  /** url.ts's %w.url.hexVal(ch)->i32 (-1 on non-hex) — REUSED, not re-
   * derived (Q2, the LEAD's ruling — CP1 addendum §C; D4/D5 are Joe's
   * own rulings this pass, Q1-Q3 are the lead's): board #130 is a stale-twin
   * board about duplicated URI-encoder logic in the C lane, and minting
   * a second hex-nibble table here would reproduce that exact defect
   * shape in the wasm lane. url.ts's own `hexValHelper` was widened from
   * `private` to enable this. */
  hexVal: () => number;
  dynRef: () => ValType;
  /** %w.dyn.toStr(d)->str, the tier's ToString-of-a-dyn-value walker
   * (dyn.ts, "the C emitter's sc_ds walker"). D5's atob/btoa arguments
   * arrive as DYN — WebIDL ToString runs in the runtime over the dyn
   * kind (Node's own caller is literally `_atob(\`${input}\`)` — a
   * template literal, MEAS-11). Symbol has no DK kind at all (dyn.ts's
   * DK enum: NULL/BOOL/NUM/STR/ARR/OBJ/UNDEF/BYTES/FUNC/HANDLE/PROMISE/
   * JSVAL, twelve kinds, none of them SYMBOL — TWO SOURCES, not one:
   * this enumeration, read directly, AND dyn.ts's own pre-existing
   * comment at ~L4323, predating this pass: "`bigint` and `symbol` have
   * no DK kind at all (this tier boxes neither), so no dyn value can
   * ever carry one in") — so MEAS-11's "atob(Symbol()) throws before
   * atob is entered" row cannot arise as a DYN argument on this tier at
   * all; it needs no special-casing here. (The SAME tier also refuses
   * an object-with-toString()/valueOf() argument at the FRONTEND,
   * SC2020, "has no scriptc lowering yet" — measured directly,
   * CP2 findings §3 — so MEAS-11's toString-vs-valueOf row is likewise
   * unreachable, not merely untested.) The
   * doc-comment claim that dynToStr is "String(u)" (the NON-throwing
   * wrapper) rather than the throwing ToString abstract operation is a
   * FINDING, not yet cross-checked in a compiled module (CP2's own named
   * deliverable — do not assume equal on doc-comment resemblance). */
  dynToStr: () => number;
}

export class UriBuilder {
  readonly fns = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: UriDeps,
  ) {}

  strRef(): ValType {
    return this.deps.strRef();
  }
  strType(): number {
    return this.deps.strType();
  }

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.uri.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  }
}

/* UriBuilder's methods that live in part files (urib/, partial-class/install-part.ts). */
installPart(UriBuilder, uriEncodePart);
installPart(UriBuilder, uriDecodePart);
installPart(UriBuilder, uriBase64AlphabetPart);
installPart(UriBuilder, uriAtobPart);
installPart(UriBuilder, uriBtoaPart);
