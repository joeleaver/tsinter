/* The field indices of the module's ChildProcess struct and of its piped
 * ChildStream struct. */

/* The child struct's fields. */
export const CH_HANDLE = 0; // i32, -1 = no host child
export const CH_PID = 1; // f64
export const CH_HAS_PID = 2; // i32
export const CH_STATE = 3; // i32: 0 running, 1 exited with a code, 2 ended by a signal, 3 failed spawn's error fired
export const CH_CODE = 4; // f64: the exit code, or the negative errno in state 3
export const CH_SIGNAL = 5; // i32: the host OS's signal number in state 2
export const CH_KILLED = 6; // i32
export const CH_REFFED = 7; // i32
export const CH_CONSUMED = 8; // i32: the exit (or the failure) has been delivered
export const CH_FILE = 9; // string
export const CH_EXIT_LIST = 10;
export const CH_EXIT_N = 11;
export const CH_ERR_LIST = 12;
export const CH_ERR_N = 13;
/* INC-28 U3, pipe modules only: the piped streams, the count of them whose
 * end has not been delivered, and the host's handle for them (the child's
 * own CH_HANDLE stays -1 for a failed spawn, whose streams still end). */
export const CH_OUT = 14;
export const CH_ERR = 15;
export const CH_OPEN = 16;
export const CH_HOSTH = 17;
export const CH_FLUSHQ = 18; // i32: onexit's flushStdio tick is queued and has not run

/* The ChildStream struct's fields (INC-28 U3). */
export const S_HANDLE = 0; // i32: the host handle (>= 1)
export const S_WHICH = 1; // i32: 1 stdout, 2 stderr
export const S_FLOWING = 2; // i32: a 'data' listener was added (Node's flowing)
export const S_EOF = 3; // i32: the host's 'end' was delivered
export const S_RESUMED = 4; // i32: resumed by the exit's flushStdio
export const S_ENDED = 5; // i32: 'end' scheduled (Node's endEmitted path taken)
export const S_DATA = 6;
export const S_DATA_N = 7;
export const S_END = 8;
export const S_END_N = 9;
export const S_RESUME_PENDING = 10; // i32: a resume_ tick is queued (Node's resumeScheduled)
export const S_HELD = 11; // the chunks Node's stream holds for that resume_ (kind 6)
export const S_HELD_N = 12;
