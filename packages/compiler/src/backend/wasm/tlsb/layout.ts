/* The eqref type, the checked-dynamic kinds, and the field layouts of
 * $tls (a TLSSocket's state), $tsrv (a tls.Server's), $tlso (an https
 * request's TLS options) and the closure environments. */
import type { ValType } from "../module.js";

export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/* checked-dynamic kinds (dyn.ts DK). */
export const K_NULL = 0;
export const K_BOOL = 1;
export const K_NUM = 2;
export const K_STR = 3;
export const K_ARR = 4;
export const K_OBJ = 5;
export const K_UNDEF = 6;
export const K_BYTES = 7;
export const K_FUNC = 8;

/* ── $tls: one TLSSocket's state (the $sock's S_TLS) ─────────────────── */
export const X_MODE = 0; // i32: 1 client, 2 server
export const X_CTX = 1; // i32: the host context
export const X_SECURE = 2; // i32: _secureEstablished
export const X_CTRL = 3; // i32: _controlReleased
export const X_AUTH = 4; // i32: authorized
export const X_AUTHERR = 5; // string: authorizationError (null)
export const X_HOSTID = 6; // string: getSessionServerIdentity(options)
export const X_SNI = 7; // string: the servername sent (null = none)
export const X_REJECT = 8; // i32: options.rejectUnauthorized !== false
export const X_PEER = 9; // bytes: the peer's leaf certificate (DER)
export const X_HADERR = 10; // i32: _hadError
export const X_SOCK = 11; // $sock
export const X_SRV = 12; // $srv (server sockets)
export const X_ENDCB = 13; // eqref: onConnectEnd, the prepended 'end' listener
export const X_REL = 14; // i32: the module accepted the handshake: writes go to the host
export const X_HELD = 15; // bytes: a write held until then (null)

/* ── $tsrv: a tls.Server's state (the $srv's V_TLS) ─────────────────── */
export const TS_CTX = 0; // i32

// TS_HTTPS = 1: not read in this file. (i32)

/* ── $tlso: an https request's TLS options (http.ts carries it) ─────── */
export const TO_REJECT = 0; // i32
export const TO_CA = 1; // bytes, null = none
export const TO_CANAME = 2; // string: `options.ca` as getName prints it ("" = none)

/* closure environment fields */
export const E_A = 1;
export const E_B = 2;
export const E_N = 3;

export type Env = { a: number; b: number; n: number };
