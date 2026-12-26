/* The runtime calls of IrLibFnUrlSymbol (ir/nodes/lib-fn/url-symbol.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnUrlSymbol } from "../../../ir/nodes/lib-fn/url-symbol.js";
import { THROWS, THROWS_COPIED, cannot, unsure, type RuntimeThrow } from "./entry.js";

const UNREAD = unsure("callers don't know", "no program of the corpus uses it, so it was not read");

export const URL_SYMBOL_THROWS = {
  "intl.numFormatEnUs": cannot("writes a number's digits into a new string"),
  "process.envUnset": cannot("removes a name from the module's own environment lists; a time zone failure traps"),
  "url.new": THROWS,
  "url.newBase": THROWS,
  "url.parse": THROWS,
  "url.parseBase": THROWS,
  "url.canParse": THROWS,
  "url.canParseBase": THROWS,
  "url.protocol": cannot("builds a string from fields of the parsed URL"),
  "url.host": cannot("builds a string from fields of the parsed URL"),
  "url.hostname": cannot("reads a string field of the parsed URL"),
  "url.username": UNREAD,
  "url.password": UNREAD,
  "url.port": UNREAD,
  "url.origin": UNREAD,
  "url.pathname": cannot("reads a string field of the parsed URL"),
  "url.href": cannot("builds a string from fields of the parsed URL"),
  "url.fileURLToPathUrl": THROWS,
  "url.fileURLToPathStr": THROWS,
  "url.pathToFileURL": UNREAD,
  // S118: the host-dispatched flavor runs the win32 arm on a win32 host
  "url.pathToFileURLHost": THROWS,
  "sp.new": cannot("makes an empty list"),
  "sp.parse": cannot("splits a string into pairs; a malformed escape is decoded leniently"),
  "sp.copy": cannot("copies the strings of one list into a new one"),
  // a string[][] row that is not a [name, value] pair: Node's ERR_INVALID_TUPLE
  "sp.fromPairs": THROWS,
  "sp.with": cannot("adds a pair of strings to the list and rewrites its URL's query"),
  "url.searchParams": cannot("returns the URL's cached list, or parses its query leniently into one"),
  "url.search": cannot("builds a string from fields of the parsed URL"),
  "url.hash": UNREAD,
  "sp.get": cannot("compares the list's names with a string and reads the matching values"),
  "sp.getAll": cannot("compares the list's names with a string and reads the matching values"),
  "sp.append": cannot("adds a pair of strings to the list and rewrites its URL's query"),
  "sp.set": cannot("edits the list of strings in place and rewrites its URL's query"),
  "sp.delete": cannot("edits the list of strings in place and rewrites its URL's query"),
  "sp.deleteValue": cannot("edits the list of strings in place and rewrites its URL's query"),
  "sp.has": cannot("compares the list's strings with the given ones"),
  "sp.hasValue": cannot("compares the list's strings with the given ones"),
  "sp.sort": cannot("sorts by comparing strings itself, then rewrites its URL's query"),
  "sp.size": cannot("halves the list's stored length"),
  "sp.toString": cannot("percent-encodes the list's strings, made well formed when they were stored"),
  "sp.keyAt": cannot("reads one string of the list at the loop's index"),
  "sp.valAt": cannot("reads one string of the list at the loop's index"),
  "qs.parse": cannot("splits a string into a new record; a malformed escape is decoded leniently"),
  "qs.stringify": THROWS_COPIED,
  // escape and stringify throw URIError [ERR_INVALID_URI] for a string ending in a surrogate
  // (board #232)
  "qs.escape": THROWS_COPIED,
  "qs.unescape": cannot("decodes escapes itself; a malformed one falls back to lenient decoding"),
  "sym.new": cannot("makes a symbol from a new id and a string or nothing"),
  "sym.newAnon": cannot("makes a symbol from a new id and a string or nothing"),
  "sym.for": cannot("looks a string up in the symbol registry, adding a symbol if absent"),
  "sym.keyFor": cannot("reads a string field of the symbol record"),
  "sym.desc": cannot("reads a string field of the symbol record"),
  "sym.toString": cannot("joins the symbol's description, a string, into a new string"),
} satisfies Readonly<Record<IrLibFnUrlSymbol, RuntimeThrow>>;
