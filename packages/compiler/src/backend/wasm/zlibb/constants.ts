/* deflate.h's constants under Node's defaults (windowBits 15, memLevel
 * 8), zlib.h's flush and return codes, deflate()'s states and block
 * states, and processChunkSync's chunk size. */

/* ── deflate's constants (deflate.h, Node's defaults) ─────────────────── */
export const W_SIZE = 32768;
export const W_MASK = W_SIZE - 1;
export const WINDOW_SIZE = 2 * W_SIZE;
export const WINDOW_PADDING = 8;
export const HASH_SIZE = 32768; // memLevel 8 + 7 = 15 bits (Chromium's minimum too)
export const HASH_MASK = HASH_SIZE - 1;
export const LIT_BUFSIZE = 16384; // 1 << (memLevel + 6)
export const PENDING_BUF_SIZE = LIT_BUFSIZE * 4;
export const SYM_END = LIT_BUFSIZE - 1;
export const MIN_MATCH = 3;
export const MAX_MATCH = 258;
export const MIN_LOOKAHEAD = MAX_MATCH + MIN_MATCH + 1;
export const MAX_DIST = W_SIZE - MIN_LOOKAHEAD;
export const WIN_INIT = MAX_MATCH;
export const TOO_FAR = 4096;
export const L_CODES = 286;
export const D_CODES = 30;
export const BL_CODES = 19;
export const HEAP_SIZE = 2 * L_CODES + 1;
export const END_BLOCK = 256;
export const LITERALS = 256;
export const MAX_BL_BITS = 7;
export const MAX_BITS = 15;
export const Z_NO_FLUSH = 0;
export const Z_FINISH = 4;
export const Z_OK = 0;
export const Z_STREAM_END = 1;
export const Z_BUF_ERROR = -5;
export const Z_FIXED = 4;
export const INIT_STATE = 42;
export const BUSY_STATE = 113;
export const FINISH_STATE = 666;
/** block_state */
export const NEED_MORE = 0;
export const FINISH_STARTED = 2;
export const FINISH_DONE = 3;
/** Node's Z_DEFAULT_CHUNK. */
export const CHUNK = 16384;
