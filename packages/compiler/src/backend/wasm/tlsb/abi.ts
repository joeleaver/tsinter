/* tlsCall's ops (abi.ts), the text of a host failure, and the reply
 * room every material op gets. */

/* tlsCall's ops (abi.ts). */
export const OP_CTX_NEW = 1;
export const OP_CTX_ROOTS = 2;
export const OP_CTX_ADD_CA = 3;
export const OP_CTX_SET_CERT = 4;
export const OP_CTX_SET_KEY = 5;
export const OP_SECURE = 6;
export const OP_CA_STORE = 7;
export const OP_SYSTEM_CA = 8;

export const HOST_FAILURE = "tlsCall: host failure";
/** The reply room every material op gets (abi.ts: a failure's two runs). */
export const REPLY_ROOM = 4096;
