/* The listener lists on an http object (its owner struct, array and
 * count fields, and what one listener takes). */
import {
  I_LDATA,
  I_LDATA_N,
  I_LEND,
  I_LEND_N,
  I_LCLOSE,
  I_LCLOSE_N,
  I_LERROR,
  I_LERROR_N,
  I_LABORTED,
  I_LABORTED_N,
  O_LFINISH,
  O_LFINISH_N,
  O_LCLOSE,
  O_LCLOSE_N,
  O_LPREFINISH,
  O_LPREFINISH_N,
  O_LDRAIN,
  O_LDRAIN_N,
  O_LERROR,
  O_LERROR_N,
  O_LUNPIPE,
  O_LUNPIPE_N,
  O_LTIMEOUT,
  O_LTIMEOUT_N,
  C_LRESPONSE,
  C_LRESPONSE_N,
  H_LREQ,
  H_LREQ_N,
} from "./layout.js";

/** An http listener list: owner struct, array field, count field, and
 * what one listener takes. */
export interface HList {
  owner: "inc" | "out" | "hsrv" | "creq";
  arr: number;
  n: number;
  arg: "void" | "data" | "err" | "reqres" | "inc";
}

export const HL = {
  INC_DATA: { owner: "inc", arr: I_LDATA, n: I_LDATA_N, arg: "data" } as HList,
  INC_END: { owner: "inc", arr: I_LEND, n: I_LEND_N, arg: "void" } as HList,
  INC_CLOSE: { owner: "inc", arr: I_LCLOSE, n: I_LCLOSE_N, arg: "void" } as HList,
  INC_ERROR: { owner: "inc", arr: I_LERROR, n: I_LERROR_N, arg: "err" } as HList,
  INC_ABORTED: { owner: "inc", arr: I_LABORTED, n: I_LABORTED_N, arg: "void" } as HList,
  OUT_FINISH: { owner: "out", arr: O_LFINISH, n: O_LFINISH_N, arg: "void" } as HList,
  OUT_CLOSE: { owner: "out", arr: O_LCLOSE, n: O_LCLOSE_N, arg: "void" } as HList,
  OUT_PREFINISH: { owner: "out", arr: O_LPREFINISH, n: O_LPREFINISH_N, arg: "void" } as HList,
  OUT_DRAIN: { owner: "out", arr: O_LDRAIN, n: O_LDRAIN_N, arg: "void" } as HList,
  OUT_ERROR: { owner: "out", arr: O_LERROR, n: O_LERROR_N, arg: "err" } as HList,
  OUT_UNPIPE: { owner: "out", arr: O_LUNPIPE, n: O_LUNPIPE_N, arg: "void" } as HList,
  OUT_TIMEOUT: { owner: "out", arr: O_LTIMEOUT, n: O_LTIMEOUT_N, arg: "void" } as HList,
  SRV_REQUEST: { owner: "hsrv", arr: H_LREQ, n: H_LREQ_N, arg: "reqres" } as HList,
  CREQ_RESPONSE: { owner: "creq", arr: C_LRESPONSE, n: C_LRESPONSE_N, arg: "inc" } as HList,
};
