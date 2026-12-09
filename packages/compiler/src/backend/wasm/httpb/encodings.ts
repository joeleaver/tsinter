/* The encodings node:http's writes take (Buffer's names; ENC_NONE =
 * undefined / null) and their names. */

/* Encodings (Buffer's names; ENC_NONE = undefined / null). */
export const ENC_NONE = 0;
export const ENC_UTF8 = 1;
export const ENC_LATIN1 = 2;
export const ENC_ASCII = 3;
export const ENC_HEX = 4;
export const ENC_BASE64 = 5;
export const ENC_BASE64URL = 6;
export const ENC_UCS2 = 7;
export const ENC_NAMES: readonly (readonly [number, string])[] = [
  [ENC_UTF8, "utf8"], [ENC_LATIN1, "latin1"], [ENC_ASCII, "ascii"], [ENC_HEX, "hex"],
  [ENC_BASE64, "base64"], [ENC_BASE64URL, "base64url"], [ENC_UCS2, "utf16le"],
];
