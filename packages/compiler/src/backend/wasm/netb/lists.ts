/* The listener lists on a socket or server (their array and count
 * fields and what one listener takes), and the set http.ts and the
 * Assembler's net parts name. */
import {
  S_LDATA,
  S_LDATA_N,
  S_LEND,
  S_LEND_N,
  S_LCLOSE,
  S_LCLOSE_N,
  S_LERROR,
  S_LERROR_N,
  S_LCONNECT,
  S_LCONNECT_N,
  S_LFINISH,
  S_LFINISH_N,
  S_LDRAIN,
  S_LDRAIN_N,
  S_LTIMEOUT,
  S_LTIMEOUT_N,
  S_LPAUSE,
  S_LPAUSE_N,
  S_LRESUME,
  S_LRESUME_N,
  S_LFREE,
  S_LFREE_N,
  S_LAGENTRM,
  S_LAGENTRM_N,
  V_LCONN,
  V_LCONN_N,
  V_LLISTENING,
  V_LLISTENING_N,
  V_LCLOSE,
  V_LCLOSE_N,
  V_LERROR,
  V_LERROR_N,
} from "./layout.js";

/** A listener list on an owner struct: the array field and the count. */
export interface ListSpec {
  owner: "sock" | "srv";
  arr: number;
  n: number;
  /** What one listener takes. */
  arg: "void" | "data" | "err" | "sock";
}

/* The lists. */
export const L_DATA: ListSpec = { owner: "sock", arr: S_LDATA, n: S_LDATA_N, arg: "data" };
export const L_END: ListSpec = { owner: "sock", arr: S_LEND, n: S_LEND_N, arg: "void" };
export const L_CLOSE: ListSpec = { owner: "sock", arr: S_LCLOSE, n: S_LCLOSE_N, arg: "void" };
export const L_ERROR: ListSpec = { owner: "sock", arr: S_LERROR, n: S_LERROR_N, arg: "err" };
export const L_CONNECT: ListSpec = { owner: "sock", arr: S_LCONNECT, n: S_LCONNECT_N, arg: "void" };
export const L_FINISH: ListSpec = { owner: "sock", arr: S_LFINISH, n: S_LFINISH_N, arg: "void" };
export const LV_CONN: ListSpec = { owner: "srv", arr: V_LCONN, n: V_LCONN_N, arg: "sock" };
export const LV_LISTENING: ListSpec = { owner: "srv", arr: V_LLISTENING, n: V_LLISTENING_N, arg: "void" };
export const LV_CLOSE: ListSpec = { owner: "srv", arr: V_LCLOSE, n: V_LCLOSE_N, arg: "void" };
export const LV_ERROR: ListSpec = { owner: "srv", arr: V_LERROR, n: V_LERROR_N, arg: "err" };

/* INC-29 U2: the http module's extra socket lists. */
export const L_DRAIN: ListSpec = { owner: "sock", arr: S_LDRAIN, n: S_LDRAIN_N, arg: "void" };
export const L_TIMEOUT: ListSpec = { owner: "sock", arr: S_LTIMEOUT, n: S_LTIMEOUT_N, arg: "void" };
export const L_PAUSE: ListSpec = { owner: "sock", arr: S_LPAUSE, n: S_LPAUSE_N, arg: "void" };
export const L_RESUME: ListSpec = { owner: "sock", arr: S_LRESUME, n: S_LRESUME_N, arg: "void" };
export const L_FREE: ListSpec = { owner: "sock", arr: S_LFREE, n: S_LFREE_N, arg: "void" };
export const L_AGENTRM: ListSpec = { owner: "sock", arr: S_LAGENTRM, n: S_LAGENTRM_N, arg: "void" };

export const NET_LISTS = {
  L_DATA, L_END, L_CLOSE, L_ERROR, L_CONNECT, L_FINISH, LV_CONN, LV_LISTENING, LV_CLOSE, LV_ERROR,
  L_DRAIN, L_TIMEOUT, L_PAUSE, L_RESUME, L_FREE, L_AGENTRM,
};
export type NetList = ListSpec;
