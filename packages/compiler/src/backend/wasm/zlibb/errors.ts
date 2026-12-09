/* inflateSync's failures: ZLIB_ERRORS (id, Node's message, code), read
 * by the emitter when inflate answers null, and E, their ids by name. */

/** inflateSync's failures (the error global): id, Node's message, code.
 * 1-15 are zlib's strm->msg (Z_DATA_ERROR, errno -3); then Z_NEED_DICT
 * (errno 2) and Node's end-of-input text (Z_BUF_ERROR, errno -5). */
export const ZLIB_ERRORS: readonly (readonly [number, string, string])[] = [
  [1, "incorrect header check", "Z_DATA_ERROR"],
  [2, "unknown compression method", "Z_DATA_ERROR"],
  [3, "invalid window size", "Z_DATA_ERROR"],
  [4, "invalid block type", "Z_DATA_ERROR"],
  [5, "invalid stored block lengths", "Z_DATA_ERROR"],
  [6, "too many length or distance symbols", "Z_DATA_ERROR"],
  [7, "invalid code lengths set", "Z_DATA_ERROR"],
  [8, "invalid bit length repeat", "Z_DATA_ERROR"],
  [9, "invalid code -- missing end-of-block", "Z_DATA_ERROR"],
  [10, "invalid literal/lengths set", "Z_DATA_ERROR"],
  [11, "invalid distances set", "Z_DATA_ERROR"],
  [12, "invalid literal/length code", "Z_DATA_ERROR"],
  [13, "invalid distance code", "Z_DATA_ERROR"],
  [14, "invalid distance too far back", "Z_DATA_ERROR"],
  [15, "incorrect data check", "Z_DATA_ERROR"],
  [16, "Missing dictionary", "Z_NEED_DICT"],
  [17, "unexpected end of file", "Z_BUF_ERROR"],
];
export const E = {
  HEADER: 1, METHOD: 2, WSIZE: 3, BTYPE: 4, STORED: 5, NSYMS: 6, CLSET: 7, REPEAT: 8, NOEOB: 9, LLSET: 10, DSET: 11,
  LLCODE: 12, DCODE: 13, FAR: 14, CHECK: 15, DICT: 16, EOF: 17,
} as const;
