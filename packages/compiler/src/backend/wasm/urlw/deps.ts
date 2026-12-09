/* What url-whatwg.ts's UrlEngine needs from the module it builds into:
 * UrlEngineDeps. */
import type { ValType } from "../module.js";
import type { VecInfo } from "../arrays.js";
import type { Code } from "../code.js";

export interface UrlEngineDeps {
  strRef: () => ValType;
  strType: () => number;
  lit: (c: Code, s: string) => void;
  setCellError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, codeLit: string | null) => void;
  /** The pending-exception kind global (nonzero = pending). */
  excKind: () => number;
  /** `(str) -> str` decodeURIComponent; a malformed input leaves Node's
   * URIError pending. */
  decodeUriComponent: () => number;
  /** `(str) -> str` path.posix.resolve(str) against the cwd. */
  resolve1: () => number;
  /** string[] and string[][] vectors. */
  strVec: () => VecInfo;
  strVecVec: () => VecInfo;
  /** `(B8, from, to) -> B8 | null` — ada::idna::to_ascii over UTF-8
   * bytes ("" on error is null here). */
  idnaToAscii: () => number;
}
