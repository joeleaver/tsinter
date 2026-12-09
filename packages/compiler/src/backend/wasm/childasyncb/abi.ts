/* child_process's asynchronous host ABI (abi.ts): cpCall's async op
 * numbers, the spawn request's header, evPoll's header and first buffer
 * size, the message of a host failure, and the errnos Node reports
 * later as an 'error' event. */

/** cpCall's async op numbers (abi.ts). */
export const OP_SPAWN = 5;
export const OP_KILL = 6;
export const OP_UNREF = 7;
export const OP_RELEASE = 8;
/** INC-28 U3: a stream's first 'data' listener (abi.ts). */
export const OP_FLOW = 9;
/** The request header and the reply, in bytes (abi.ts). */
export const SPAWN_HEADER_BYTES = 32;
/** evPoll's header, in bytes, and the module's first buffer size. */
export const EV_HEADER_BYTES = 24;
export const EV_FIRST_CAPACITY = 1024;
export const HOST_FAILURE = "cpCall: host failure";
/** The errnos Node reports later as an 'error' event (child_process.js:
 * UV_EACCES, UV_EAGAIN, UV_EMFILE, UV_ENFILE, UV_ENOENT); every other one
 * is thrown at once. By NAME: the numbers are the host OS's (SEMANTICS.md
 * S118, ostables.ts). */
export const EMIT_LATER_ERRNOS: readonly string[] = ["EACCES", "EAGAIN", "EMFILE", "ENFILE", "ENOENT"];
