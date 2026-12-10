/* What http-llhttp.ts's LlhttpBuilder needs from http.ts: the parser
 * struct's llhttp fields (LlFields) and LlDeps. */
import type { Code } from "../code.js";
import type { ValType } from "../module.js";

/** The llhttp__internal_t fields, as struct field indices of the parser. */
export interface LlFields {
  _index: number;
  _span_pos0: number;
  _span_cb0: number;
  error: number;
  reason: number;
  error_pos: number;
  _current: number;
  content_length: number;
  type: number;
  method: number;
  http_major: number;
  http_minor: number;
  header_state: number;
  lenient_flags: number;
  upgrade: number;
  finish: number;
  flags: number;
  status_code: number;
  initial_message_completed: number;
}

/** What the builder needs from http.ts. */
export interface LlDeps {
  /** The parser struct type and its llhttp fields. */
  parserType: () => number;
  fields: LlFields;
  /** The bytes array type (`(array (mut i8))`). */
  bufType: () => number;
  /** Push a string literal (the tier's string value). */
  pushStrLit: (c: Code, s: string) => void;
  strRef: () => ValType;
  /** Node's span callbacks: `(parser, buf, start, end) -> i32` by C name
   * (null = the callback is NULL in Node's settings: answers 0). */
  spanCb: (name: string) => number | null;
  /** Node's plain callbacks: `(parser) -> i32` by C name (null = NULL). */
  plainCb: (name: string) => number | null;
  /** llhttp_should_keep_alive is used by the hooks in hooks.ts and by Node. */
}
