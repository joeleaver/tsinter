/* The host-event surfaces' host ABI (abi.ts): evPoll's header and first
 * buffer size, its sources 3-5, the sigCall, watchCall and stdinCall
 * ops and event kinds, libuv's uv_fs_event bits, the signal table's
 * length and the messages of a host failure. */

/** evPoll's header, in bytes, and the module's first buffer size. */
export const EV_HEADER_BYTES = 24;
export const EV_FIRST_CAPACITY = 1024;
export const HOST_FAILURE = "evPoll: host failure";
/** evPoll sources (abi.ts). */
export const SRC_SIGNAL = 3;
export const SRC_WATCH = 4;
/** watchCall ops and event kinds (abi.ts). */
export const WATCH_STOP = 2;
export const WATCH_EV_CHANGE = 1;
export const WATCH_EV_ERROR = 2;
/** libuv's uv_fs_event bits. */
export const UV_RENAME = 1;
export const UV_CHANGE = 2;
/** sigCall ops (abi.ts). */
export const SIG_START = 1;
export const SIG_STOP = 2;
/** Signal numbers index a table this long (Linux numbers 1..64). */
export const SIG_TABLE_LEN = 65;

/** evPoll source 5 and stdinCall (abi.ts). */
export const SRC_STDIN = 5;
export const STDIN_READ_START = 1;
export const STDIN_READ_STOP = 2;
export const STDIN_EV_DATA = 1;
export const STDIN_EV_EOF = 2;
export const STDIN_EV_ERROR = 3;
export const STDIN_READ_ERROR = "process.stdin: a read error from the host is not supported yet";
export const STDIN_START_FAILED = "process.stdin: the host could not start reading fd 0";
