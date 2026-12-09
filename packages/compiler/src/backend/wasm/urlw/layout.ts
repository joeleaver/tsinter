/* The WHATWG URL's layout: the eq heap type, ada's scheme types and
 * default ports, the percent-encode sets (URL_PCT_SETS order), and the
 * field indices of $url, $sp (URLSearchParams) and $ob (the byte
 * buffer). */
import type { ValType } from "../module.js";

export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/** ada::scheme::type */
export const T_HTTP = 0;
export const T_NOT_SPECIAL = 1;
export const T_HTTPS = 2;
export const T_WS = 3;
export const T_FTP = 4;
export const T_WSS = 5;
export const T_FILE = 6;
export const SCHEMES: [string, number][] = [["http", T_HTTP], ["https", T_HTTPS], ["ws", T_WS], ["ftp", T_FTP], ["wss", T_WSS], ["file", T_FILE]];
export const DEFAULT_PORTS = [80, 0, 443, 80, 21, 443, 0];

/** Percent-encode sets, URL_PCT_SETS order. */
export const SET_C0 = 0;
export const SET_SPECIAL_QUERY = 1;
export const SET_QUERY = 2;
export const SET_FRAGMENT = 3;
export const SET_USERINFO = 4;
export const SET_PATH = 5;

/** $url fields */
export const U_SCHEME = 0;
export const U_TYPE = 1;
export const U_USER = 2;
export const U_PASS = 3;
export const U_HOST = 4;
export const U_PORT = 5;
export const U_PATH = 6;
export const U_OPAQUE = 7;
export const U_QUERY = 8;
export const U_FRAG = 9;
export const U_SP = 10;
/** $sp fields */
export const SP_LIST = 0;
export const SP_N = 1;
export const SP_URL = 2;
/** $ob (a growable byte buffer) fields */
export const OB_A = 0;
export const OB_N = 1;
