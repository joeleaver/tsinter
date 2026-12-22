/* The `copyOrigin` source that says a record stands for `process.env`.
 *
 * `process.env` as a value is a record that copies the environment (GH #30).
 * Where the program starts a child process, that record also carries this
 * number, through variables, calls and type conversions, so that a child
 * given it reads the environment itself, in the call
 * (frontend/lowering/child-options/env-mark.ts). A thenable's sources
 * (SEMANTICS.md S083) count up from 1, and never reach it. */
export const PROCESS_ENV_ORIGIN = 0x7fff_ffff;
