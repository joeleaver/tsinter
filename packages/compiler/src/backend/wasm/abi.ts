/* The .wasm artifact's embedding contract — the ONE list a host has to
 * satisfy, shared by the emitter (which mints the names into the binary)
 * and every host that instantiates one (the differential harness today,
 * `tsinter run` and embedders tomorrow). A name change here is an ABI
 * break for every host, so nothing else may spell these strings.
 *
 * This file holds the names and constants: the code side of the contract.
 * The contract itself — every import, its signature, its enforcement
 * tiers, its §-numbered sections — is docs/design/host-abi.md. A reference
 * anywhere in the codebase to "abi.ts §x", or to "abi.ts's X paragraph",
 * means that section or paragraph of docs/design/host-abi.md.
 */

export const IMPORT_MODULE = "tsinter";
export const IMPORT_WRITE = "write";
export const IMPORT_NOW = "now";
export const IMPORT_SEED = "seed";
export const IMPORT_WALL_CLOCK = "wallClock";
export const IMPORT_HOST_STR = "hostStr";
export const IMPORT_HOST_NUM = "hostNum";
export const IMPORT_EXIT = "exit";
export const IMPORT_KILL = "kill";
export const IMPORT_CHDIR = "chdir";
export const IMPORT_UMASK = "umask";
export const IMPORT_FS_CALL = "fsCall";
export const IMPORT_CP_CALL = "cpCall";
export const IMPORT_EV_POLL = "evPoll";
export const IMPORT_NET_CALL = "netCall";
export const IMPORT_TLS_CALL = "tlsCall";
export const IMPORT_RANDOM = "random";
export const IMPORT_SLEEP = "sleep";
export const IMPORT_SIG_CALL = "sigCall";
export const IMPORT_WATCH_CALL = "watchCall";
export const IMPORT_STDIN_CALL = "stdinCall";
export const IMPORT_FETCH = "fetch";
export const IMPORT_TZ_CALL = "tzCall";
/** tzCall's ops (the numbers ARE the ABI). */
export const TZ_OP_OFFSET = 0;
export const TZ_OP_NAME = 1;
export const TZ_OP_ZONE = 2;
export const EXPORT_ENTRY = "_start";
export const EXPORT_TICK = "_tick";
export const EXPORT_LOOP = "_loop";
export const EXPORT_STATUS = "_status";
export const EXPORT_FENCED = "_fenced";
export const EXPORT_MEMORY = "memory";

export const FD_STDOUT = 1;
export const FD_STDERR = 2;

/* hostStr's KIND table (0..17) — see the import's own doc comment above.
 * Append-only: a later pass adds a new constant at the next integer, never
 * renumbers one of these. INC-26 P1 mints and consumes 0-4; 5-17 are later
 * passes', declared now so the table ships whole and once. */
export const HOST_STR_KIND_ARGV = 0;
export const HOST_STR_KIND_ENV_KEY = 1;
export const HOST_STR_KIND_ENV_VALUE = 2;
export const HOST_STR_KIND_CWD = 3;
export const HOST_STR_KIND_PLATFORM = 4;
export const HOST_STR_KIND_ARCH = 5;
export const HOST_STR_KIND_VERSIONS_NODE = 6;
export const HOST_STR_KIND_VERSIONS_OPENSSL = 7;
export const HOST_STR_KIND_OS_TMPDIR = 8;
export const HOST_STR_KIND_OS_HOMEDIR = 9;
export const HOST_STR_KIND_OS_TYPE = 10;
export const HOST_STR_KIND_OS_RELEASE = 11;
export const HOST_STR_KIND_EXEC_PATH = 12;
export const HOST_STR_KIND_OS_USERINFO_USERNAME = 13;
export const HOST_STR_KIND_OS_USERINFO_HOMEDIR = 14;
export const HOST_STR_KIND_OS_USERINFO_SHELL = 15;
export const HOST_STR_KIND_OS_NETWORK_INTERFACES_JSON = 16;
export const HOST_STR_KIND_ERRNO_TEXT = 17;

/* hostNum's KIND table (0..15) — same append-only stance. INC-26 P1 mints
 * and consumes 0-1; 2-15 are later passes'. */
export const HOST_NUM_KIND_ARGC = 0;
export const HOST_NUM_KIND_ENV_PAIR_COUNT = 1;
export const HOST_NUM_KIND_PID = 2;
export const HOST_NUM_KIND_UID = 3;
export const HOST_NUM_KIND_GID = 4;
export const HOST_NUM_KIND_IS_TTY = 5;
export const HOST_NUM_KIND_COLUMNS = 6;
export const HOST_NUM_KIND_UPTIME = 7;
export const HOST_NUM_KIND_CPU_USER = 8;
export const HOST_NUM_KIND_CPU_SYSTEM = 9;
export const HOST_NUM_KIND_THREAD_CPU_USER = 10;
export const HOST_NUM_KIND_THREAD_CPU_SYSTEM = 11;
export const HOST_NUM_KIND_AVAILABLE_MEMORY = 12;
export const HOST_NUM_KIND_CONSTRAINED_MEMORY = 13;
export const HOST_NUM_KIND_RUSAGE = 14;
export const HOST_NUM_KIND_OS_TOTALMEM = 15;
/** SEMANTICS.md S118: the host OS's number for a signal / errno name. */
export const HOST_NUM_KIND_SIGNAL_NUMBER = 16;
export const HOST_NUM_KIND_ERRNO_NUMBER = 17;
/** S118: the host's OS as a number — what process.platform names, for the
 * module's own run-time choices (bare path, os.EOL, stream defaults). */
export const HOST_NUM_KIND_PLATFORM_ID = 18;
export const PLATFORM_ID_LINUX = 0;
export const PLATFORM_ID_DARWIN = 1;
export const PLATFORM_ID_WIN32 = 2;
export const PLATFORM_ID_OTHER = 3;
