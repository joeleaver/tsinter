/* Node's Buffer encoding names, folded as Node folds them, and the
 * encoding argument of a Buffer surface (Buffer.from, toString, write,
 * fill, indexOf, byteLength, alloc, StringDecoder, a stream's
 * setEncoding and `encoding` option). The runtime sees only canonical
 * names, chosen at compile time from the argument's literal TYPE; where
 * the program text does not prove the argument holds that literal, the
 * argument is evaluated and checked before the call (SEMANTICS.md S162
 * item 8, GH #722). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr } from "../../../ir/nodes.js";
import { own } from "../own.js";
import { foldedArgGuard, type ArgGuard } from "../exprs/literal-arg.js";

/** Node's Buffer encoding names (lower case) → the runtime's canonical
 * spelling. Node lowercases a name before it looks it up (Buffer's
 * getEncodingOps, util's normalizeEncoding: String.prototype.toLowerCase),
 * so 'UTF-8' and 'Latin1' are these names too. */
const BUF_ENCODINGS: Record<string, string | undefined> = {
  utf8: "utf8",
  "utf-8": "utf8",
  hex: "hex",
  base64: "base64",
  base64url: "base64url",
  latin1: "latin1",
  binary: "latin1",
  ascii: "ascii",
  utf16le: "utf16le",
  "utf-16le": "utf16le",
  ucs2: "utf16le",
  "ucs-2": "utf16le",
};

/** A spelling's canonical name, or undefined for one Node does not know
 * (the stream ladders turn unknown literals into Node's run-time
 * ERR_UNKNOWN_ENCODING throw). */
export function knownBufEncoding(name: string): string | undefined {
  return own(BUF_ENCODINGS, name.toLowerCase());
}

/** The lower-case spellings Node folds to `canonical`, or every one it knows. */
export const encodingSpellings = (canonical?: string): string[] =>
  Object.keys(BUF_ENCODINGS).filter((k) => canonical === undefined || BUF_ENCODINGS[k] === canonical);

/** The lower-case spellings Node folds to `canonical`, '' first where the
 * site reads an empty name as utf8. */
function spellingsOf(canonical: string, emptyIsUtf8: boolean): string[] {
  const names = encodingSpellings(canonical);
  return emptyIsUtf8 && canonical === "utf8" ? ["", ...names] : names;
}

/** A Buffer surface's encoding: the canonical name the site lowers, and
 * the guard to place when the text does not prove the argument (null
 * when it does: the site's code and bytes are develop's). */
export interface BufEnc {
  canonical: string;
  guard: ArgGuard | null;
}

/** The encoding argument `encNode` of `what` (say "Buffer.from"),
 * normalized from its literal type — or a fence when the type is no name
 * Node knows. `emptyIsUtf8`: the site reads '' as utf8, as Buffer.from,
 * write, fill, alloc, byteLength and StringDecoder do (toString and
 * indexOf throw Node's ERR_UNKNOWN_ENCODING for it). An unproven argument
 * passes its check when it holds any spelling Node folds to the same
 * encoding, in any case; it stops by name for every other value: one
 * Node knows lowers differently here, and one Node rejects would throw
 * there (the stop stands for that throw). A held undefined passes where
 * the literal is utf8: every Buffer surface, StringDecoder and setEncoding
 * read undefined as utf8 (`undefinedIsUtf8`, false for the Readable
 * option, where undefined is no encoding). `read`: foldedArgGuard's. */
export function bufEncoding(L: Lowerer, what: string, encNode: ts.Expression, emptyIsUtf8 = false, read?: () => IrExpr,
  undefinedIsUtf8 = true): BufEnc {
  const t = L.typeOf(encNode);
  const canonical = !t.isStringLiteralType() ? undefined
    : t.value === "" ? (emptyIsUtf8 ? "utf8" : undefined)
    : knownBufEncoding(t.value);
  if (canonical === undefined || !t.isStringLiteralType()) {
    L.noLowering(
      `${what} with this encoding`,
      encNode,
      'a literal "utf8", "hex", "base64", "base64url", "latin1", "binary", "ascii", "utf16le", or "ucs2" spelling (in any case) is the lowered encoding surface',
    );
  }
  const guard = foldedArgGuard(L, encNode, t.value, spellingsOf(canonical, emptyIsUtf8), `the encoding of ${what}`,
    { read, undefinedOk: undefinedIsUtf8 && canonical === "utf8" });
  return { canonical, guard };
}
