/* node:net's host ABI (abi.ts): netCall's ops, evPoll's net kinds
 * (the TLS kinds included), an event record's header and the poll
 * buffer's first capacity. */

/* netCall's ops (abi.ts). */
export const OP_LISTEN = 1;
export const OP_CONNECT = 2;
export const OP_READ_START = 3;
export const OP_READ_STOP = 4;
export const OP_WRITE = 5;
export const OP_SHUTDOWN = 6;
export const OP_CLOSE = 7;
export const OP_NODELAY = 8;
export const OP_RESOLVE = 9;

/* evPoll's net kinds (abi.ts; source 2). */
export const SRC_NET = 2;
export const EV_ACCEPT = 1;
export const EV_CONNECT = 2;
export const EV_DATA = 3;
export const EV_EOF = 4;
export const EV_READ_ERROR = 5;
export const EV_WRITE_DONE = 6;
// 7 was SHUTDOWN_DONE: retired, a shutdown completes in the pending pass.
export const EV_RESOLVE_DONE = 8;
export const EV_ACCEPT_ERROR = 9;
/* INC-29 U4 (abi.ts tlsCall): the TLS kinds on a secured socket. */
export const EV_SECURE = 10;
export const EV_TLS_ERROR = 11;

export const EV_HEADER_BYTES = 24;
export const EV_FIRST_CAPACITY = 1024;
export const HOST_FAILURE = "netCall: host failure";
