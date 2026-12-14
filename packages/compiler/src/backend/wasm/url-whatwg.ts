/* INC-29 U3 — the WHATWG URL on the WasmGC tier: Node v24.18.1's URL
 * parser (its vendored ada 3.4.4, deps/ada) and its lib/internal/url.js
 * surface, built in the module with no host import.
 *
 * THE PARSER is ada's parse_url_impl (src/parser.cpp) over the input's
 * UTF-8 bytes (Node hands ada a Utf8Value, so a lone surrogate arrives as
 * U+FFFD), transcribed state for state with ada::url's component model:
 * scheme, username, password, host (null or a string), port (-1 = null),
 * path, the opaque-path flag, query and fragment. Node runs ada's
 * url_aggregator; the two share the parser and every helper that decides
 * an observable byte (parse_host, parse_ipv4/ipv6, parse_port, the
 * percent-encode sets, parse_prepared_path's general case, which its
 * trivial and fast paths only shortcut), and the getters below answer what
 * lib/internal/url.js slices out of the aggregator's href. One builder
 * makes two parsers: `parse` (no base — a scheme-less input fails, as in
 * Node) and `parseBase` (a non-null, already-parsed base: ada's NO_SCHEME,
 * SPECIAL_RELATIVE_OR_AUTHORITY, RELATIVE_SCHEME and RELATIVE_SLASH states
 * and the FILE / FILE_SLASH base arms), so the base-less function's bytes
 * are what they were before the base existed.
 *
 * Every component the parser produces is ASCII (non-ASCII bytes are
 * percent-encoded or IDNA-encoded), so components are built as bytes and
 * become JS strings by zero-extension.
 *
 * Hosts: special-scheme domains run domain-to-ASCII (url-idna.ts, ada's
 * idna with its UTS #46 tables); opaque hosts percent-encode; IPv4 accepts
 * the WHATWG decimal/octal/hex forms and IPv6 serializes with the longest
 * zero run compressed — ada's parse_ipv4 / parse_ipv6 / serializers.
 *
 * URLSearchParams and the URL's live searchParams view are
 * lib/internal/url.js: the list is name/value strings, the urlencoded
 * parser is parseParams (with querystring.unescape's decodeURIComponent-
 * then-unescapeBuffer fallback), the serializer is serializeParams over
 * encodeStr's noEscape table, sort is Node's stable insertion / merge
 * sort. A view's mutation re-serializes into its URL's query at once
 * (Node does it lazily, on the next read — unobservable). */
import { ModuleBuilder } from "./module.js";
import type { UrlEngineDeps } from "./urlw/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { urlwPlumbingPart } from "./urlw/plumbing.js";
import { urlwTypeAccessorsPart } from "./urlw/type-accessors.js";
import { urlwScanPart } from "./urlw/scan.js";
import { urlwHostPart } from "./urlw/host.js";
import { urlwParserPart } from "./urlw/parser.js";
import { urlwApiPart } from "./urlw/api.js";
import { urlwUtf16Part } from "./urlw/utf16.js";
import { urlwSearchParamsPart } from "./urlw/search-params.js";
import { urlwFileUrlsPart } from "./urlw/file-urls.js";
import { urlwHttpClientPart } from "./urlw/http-client.js";

export class UrlEngine {
  readonly fns = new Map<string, number>();
  urlT_: number | null = null;
  spT_: number | null = null;
  obT_: number | null = null;
  setsG: number | null = null;
  setsOff = 0;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: UrlEngineDeps,
  ) {}

  /* ── UTF-16 buffers ───────────────────────────────────────────────── */

  obT16_: number | null = null;
}

/* UrlEngine's methods that live in part files (urlw/, partial-class/install-part.ts). */
installPart(UrlEngine, urlwPlumbingPart);
installPart(UrlEngine, urlwTypeAccessorsPart);
installPart(UrlEngine, urlwScanPart);
installPart(UrlEngine, urlwHostPart);
installPart(UrlEngine, urlwParserPart);
installPart(UrlEngine, urlwApiPart);
installPart(UrlEngine, urlwUtf16Part);
installPart(UrlEngine, urlwSearchParamsPart);
installPart(UrlEngine, urlwFileUrlsPart);
installPart(UrlEngine, urlwHttpClientPart);
