/* The fetch import's ops (abi.ts), evPoll source 6 and its event
 * kinds and sizes, the room a START leaves for a synchronous failure's
 * reply, and the text of a host failure. */

/* The import's ops (abi.ts). */
export const OP_START = 1;
export const OP_ABORT = 2;

/* evPoll source 6's kinds (hostev.ts owns 3-5). */
export const SRC_FETCH = 6;
export const EV_HEAD = 1;
export const EV_BODY = 2;
export const EV_FAIL = 3;
export const EV_HEADER_BYTES = 24;
export const EV_FIRST_CAPACITY = 1024;
/* The room a START leaves at ptr for a synchronous failure's reply. */
export const REPLY_ROOM = 16384;
export const HOST_FAILURE = "fetch: host failure";
