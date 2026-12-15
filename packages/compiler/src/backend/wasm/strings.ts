/* The UTF-16-exact string method surface (strIntrinsic) over the wasm
 * tier's faithful (array (mut i16)) storage — the former C
 * runtime's semantics with the UTF-8 index translation deleted: code-unit
 * indexing IS the storage here, so the ports keep the ECMA clamps and edge
 * cases and drop the byte walking entirely.
 *
 * Where upstream's well-formed UTF-8 storage forced its divergence 2
 * (U+FFFD standing in for the lone surrogate halves charAt/split("")/pad
 * truncation can produce), this backend is JS-EXACT: S002 removed that
 * divergence class, lone surrogates live in storage with identity, and
 * only the write boundary substitutes. The same faithfulness makes
 * isWellFormed/toWellFormed REAL scans here where the C runtime answers
 * the constant its storage invariant guarantees.
 *
 * Helpers BORROW everything (the GC owns storage); string results are
 * fresh arrays except the documented identity returns (pad at or below
 * the target, toWellFormed of well-formed input) and one-unit results,
 * which come from the shared single-character table (%w.str.unit, #299)
 * — string identity is unobservable for JS primitives, and no helper
 * writes into an array it did not allocate itself. RangeError sites (repeat's negative or
 * infinite count, repeat/pad results past V8's string length limit) TRAP — the
 * S003 bridge, exit 1 like Node's uncaught RangeError; Node's own
 * threshold is lower (~2^29 units) but everything between traps on
 * allocation anyway. toLowerCase/toUpperCase are NOT here: ECMA Default
 * Case Conversion wants libunicode's tables (the lre-backed pair), and
 * the emitter refuses them by member. */
import { ModuleBuilder } from "./module.js";
import type { StrDeps } from "./stringsb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { strSupportPart } from "./stringsb/support.js";
import { strUnitsPart } from "./stringsb/units.js";
import { strSearchPart } from "./stringsb/search.js";
import { strSlicePart } from "./stringsb/slice.js";
import { strResizePart } from "./stringsb/resize.js";
import { strWellFormedPart } from "./stringsb/well-formed.js";
import { strFromCodePart } from "./stringsb/from-code.js";

export class StrBuilder {
  readonly fns = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly strType: number,
    readonly deps: StrDeps,
  ) {}
}

/* StrBuilder's methods that live in part files (stringsb/, partial-class/install-part.ts). */
installPart(StrBuilder, strSupportPart);
installPart(StrBuilder, strUnitsPart);
installPart(StrBuilder, strSearchPart);
installPart(StrBuilder, strSlicePart);
installPart(StrBuilder, strResizePart);
installPart(StrBuilder, strWellFormedPart);
installPart(StrBuilder, strFromCodePart);
