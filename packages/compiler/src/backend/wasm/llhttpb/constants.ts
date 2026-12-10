/* llhttp's constants: the C field widths, the span callback ids,
 * llhttp.h's errnos, flags, types, lenient flags and finish states, and
 * llhttp_errno_name's table. */

/** The C field widths (stores truncate to them). */
export const FIELD_BITS: Record<string, number> = {
  _index: 32, error: 32, error_pos: 32, _span_pos0: 32, _span_cb0: 32, _current: 32,
  type: 8, method: 8, http_major: 8, http_minor: 8, header_state: 8, lenient_flags: 16,
  upgrade: 8, finish: 8, flags: 16, status_code: 16, initial_message_completed: 8,
};

/** Span callback ids (the value `_span_cb0` holds). */
export const SPAN_CB: Record<string, number> = {
  llhttp__on_body: 1,
  llhttp__on_url: 2,
  llhttp__on_status: 3,
  llhttp__on_header_field: 4,
  llhttp__on_header_value: 5,
  llhttp__on_method: 6,
  llhttp__on_protocol: 7,
  llhttp__on_version: 8,
  llhttp__on_chunk_extension_name: 9,
  llhttp__on_chunk_extension_value: 10,
};

/* llhttp.h */
export const HPE_OK = 0;
export const HPE_INVALID_EOF_STATE = 14;
export const HPE_PAUSED = 21;
export const HPE_PAUSED_UPGRADE = 22;
export const HPE_USER = 24;
export const F_CONNECTION_KEEP_ALIVE = 0x1;
export const F_CONNECTION_CLOSE = 0x2;
export const F_CONNECTION_UPGRADE = 0x4;
export const F_CHUNKED = 0x8;
export const F_UPGRADE = 0x10;
export const F_CONTENT_LENGTH = 0x20;
export const F_SKIPBODY = 0x40;
export const F_TRANSFER_ENCODING = 0x200;
export const HTTP_REQUEST = 1;
export const HTTP_RESPONSE = 2;
export const HTTP_CONNECT = 5;
export const LENIENT_CHUNKED_LENGTH = 0x2;
export const LENIENT_TRANSFER_ENCODING = 0x8;
export const HTTP_FINISH_SAFE = 0;
export const HTTP_FINISH_SAFE_WITH_CB = 1;
export const HTTP_FINISH_UNSAFE = 2;

/** llhttp_errno_name's table (HTTP_ERRNO_MAP). */
export const HPE_NAMES: readonly (readonly [number, string])[] = [
  [0, "HPE_OK"], [1, "HPE_INTERNAL"], [2, "HPE_STRICT"], [25, "HPE_CR_EXPECTED"], [3, "HPE_LF_EXPECTED"],
  [4, "HPE_UNEXPECTED_CONTENT_LENGTH"], [30, "HPE_UNEXPECTED_SPACE"], [5, "HPE_CLOSED_CONNECTION"],
  [6, "HPE_INVALID_METHOD"], [7, "HPE_INVALID_URL"], [8, "HPE_INVALID_CONSTANT"], [9, "HPE_INVALID_VERSION"],
  [10, "HPE_INVALID_HEADER_TOKEN"], [11, "HPE_INVALID_CONTENT_LENGTH"], [12, "HPE_INVALID_CHUNK_SIZE"],
  [13, "HPE_INVALID_STATUS"], [14, "HPE_INVALID_EOF_STATE"], [15, "HPE_INVALID_TRANSFER_ENCODING"],
  [16, "HPE_CB_MESSAGE_BEGIN"], [17, "HPE_CB_HEADERS_COMPLETE"], [18, "HPE_CB_MESSAGE_COMPLETE"],
  [19, "HPE_CB_CHUNK_HEADER"], [20, "HPE_CB_CHUNK_COMPLETE"], [21, "HPE_PAUSED"], [22, "HPE_PAUSED_UPGRADE"],
  [23, "HPE_PAUSED_H2_UPGRADE"], [24, "HPE_USER"], [26, "HPE_CB_URL_COMPLETE"], [27, "HPE_CB_STATUS_COMPLETE"],
  [32, "HPE_CB_METHOD_COMPLETE"], [33, "HPE_CB_VERSION_COMPLETE"], [38, "HPE_CB_PROTOCOL_COMPLETE"],
  [28, "HPE_CB_HEADER_FIELD_COMPLETE"], [29, "HPE_CB_HEADER_VALUE_COMPLETE"],
  [34, "HPE_CB_CHUNK_EXTENSION_NAME_COMPLETE"], [35, "HPE_CB_CHUNK_EXTENSION_VALUE_COMPLETE"], [31, "HPE_CB_RESET"],
];
