/* The dyn HANDLE tags of fetch's values and their class names, the eq
 * heap type, the field layouts of $req, $resp, $hdrs and $sig, the body
 * readers' kinds, and the RequestInit members the module does not model. */

/* dyn HANDLE tags (DYN_NUM). net.ts owns 1-2 and http.ts 3-6. */
export const TAG_RESPONSE = 7;
export const TAG_HEADERS = 8;
export const TAG_SIGNAL = 9;
export const TAG_ARRAYBUFFER = 10;
export const FETCH_CLASS_NAMES: readonly (readonly [number, string])[] = [
  [TAG_RESPONSE, "Response"],
  [TAG_HEADERS, "Headers"],
  [TAG_SIGNAL, "AbortSignal"],
  [TAG_ARRAYBUFFER, "ArrayBuffer"],
];

/** The abstract `eq` heap type: errT's encoding slot (emitter.ts ERR_BOX,
 * GH #146) starts null in every error built here. */
export const EQ_HEAP = -0x13;

/* $req */
export const R_H = 0;
export const R_P = 1;
export const R_RESP = 2;
export const R_STATE = 3; // 0 awaiting the head, 1 awaiting the body, 2 finished

/* $resp */
export const S_STATUS = 0;
export const S_STATUSTEXT = 1;
export const S_URL = 2;
export const S_REDIRECTED = 3;
export const S_NULLBODY = 4;
export const S_HDRS = 5;
export const S_BODYST = 6; // 0 pending, 1 ready, 2 failed
export const S_BODY = 7;
export const S_ERR = 8; // the failure (an error object)
export const S_USED = 9;
export const S_WAITP = 10;
export const S_WAITK = 11;
export const S_TYPE = 12;

/* $hdrs */
export const H_NAMES = 0;
export const H_VALUES = 1;
export const H_N = 2;

/* $sig */
export const G_ABORTED = 0;
export const G_REASON = 1;
export const G_LIS = 2;
export const G_LISN = 3;

/* the body readers */
export const K_TEXT = 0;
export const K_JSON = 1;
export const K_ARRAYBUFFER = 2;
export const K_BYTES = 3;

/* RequestInit members the module does not model: present and not
 * undefined, each is a named Error. */
export const UNMODELLED_INIT = [
  "cache",
  "credentials",
  "integrity",
  "keepalive",
  "mode",
  "referrer",
  "referrerPolicy",
  "window",
  "duplex",
  "priority",
  "dispatcher",
];
