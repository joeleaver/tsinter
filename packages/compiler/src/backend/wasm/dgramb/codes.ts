/* The codes dgram.ts's DgramBuilder speaks: netCall's UDP ops (abi.ts),
 * evPoll's UDP kinds (source 2), the host-failure trap's text, and the
 * checked-dynamic kinds (dyn.ts DK). */

/* netCall's UDP ops (abi.ts). */
export const OP_CLOSE = 7;
export const OP_UDP_BIND = 20;
export const OP_UDP_CONNECT = 21;
export const OP_UDP_SEND = 22;
export const OP_UDP_RECV_START = 23;

/* evPoll's UDP kinds (source 2). */
export const EV_UDP_MESSAGE = 20;
export const EV_UDP_ERROR = 21;

export const HOST_FAILURE = "netCall: host failure";

/* checked-dynamic kinds (dyn.ts DK). */
export const K_NULL = 0;
export const K_BOOL = 1;
export const K_NUM = 2;
export const K_STR = 3;
export const K_ARR = 4;
export const K_UNDEF = 6;
export const K_BYTES = 7;
export const K_FUNC = 8;
