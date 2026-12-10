/* child_process's synchronous host ABI (abi.ts): the module's errno table
 * for the result record's errCode, cpCall's op numbers, the request
 * header's and the result record's sizes, and the message of a host
 * failure. */

/** The module's own errno table for `cpCall`'s errCode field: index i is
 * code i + 1 (0 = no error). Every code a program can reach through
 * Node's spawnSync is in it (measured: ENOENT, EACCES, ENOTDIR, ELOOP,
 * ENAMETOOLONG, E2BIG, ETIMEDOUT, EPIPE, ENOBUFS); an errno outside it
 * travels as -(256 + errno). The host's table is written independently
 * (tests/harness/wasm-differential.test.ts) and a row checks the two
 * agree. Append-only. */
export const CP_CODES: readonly string[] = [
  "ENOENT",
  "EACCES",
  "EPERM",
  "ENOTDIR",
  "ENOEXEC",
  "ELOOP",
  "ENAMETOOLONG",
  "E2BIG",
  "ENOMEM",
  "EAGAIN",
  "EIO",
  "EINVAL",
  "ETIMEDOUT",
  "EPIPE",
  "ENOBUFS",
];

/** `cpCall`'s op numbers (abi.ts). */
export const OP_RUN = 1;
export const OP_META = 2;
export const OP_READ = 3;
export const OP_FREE = 4;
/** The request header's and the result record's byte size (abi.ts). */
export const HEADER_BYTES = 32;
export const RESULT_BYTES = 32;
export const HOST_FAILURE = "cpCall: host failure";
