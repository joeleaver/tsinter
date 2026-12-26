/* The runtime calls of IrLibFnFsPathOs (ir/nodes/lib-fn/fs-path-os.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnFsPathOs } from "../../../ir/nodes/lib-fn/fs-path-os.js";
import { THROWS, cannot, type RuntimeThrow } from "./entry.js";

/** Declared throwing because nobody has read it: no program of the corpus uses it. */
const UNREAD = THROWS;

export const FS_PATH_OS_THROWS = {
  "fs.readFileSync": THROWS,
  "fs.readFileSyncBuf": THROWS,
  "fs.readFileSyncDyn": THROWS,
  "fs.writeFileSync": THROWS,
  "fs.appendFileSync": THROWS,
  "fs.existsSync": cannot("every host failure, and a path with a NUL, answers false"),
  "fs.mkdirSync": THROWS,
  "fs.rmSync": THROWS,
  "fs.rmdirSync": THROWS,
  "fs.readdirSync": THROWS,
  "path.join": cannot("only scans and builds strings from arguments that are already strings"),
  "path.resolve": UNREAD,
  "path.normalize": UNREAD,
  "path.dirname": UNREAD,
  "path.basename": UNREAD,
  "path.extname": UNREAD,
  "path.isAbsolute": UNREAD,
  "path.relative": UNREAD,
  "path.toNamespacedPath": cannot("only builds strings, from its arguments and at most the working directory"),
  "path.win32Join": cannot("only scans and builds strings from arguments that are already strings"),
  "path.win32Resolve": cannot("only builds strings, from its arguments and at most the working directory"),
  "path.win32Normalize": cannot("only scans and builds strings from arguments that are already strings"),
  "path.win32Dirname": cannot("only scans and builds strings from arguments that are already strings"),
  "path.win32Basename": cannot("only scans and builds strings from arguments that are already strings"),
  "path.win32Extname": cannot("only scans and builds strings from arguments that are already strings"),
  "path.win32IsAbsolute": cannot("only scans and builds strings from arguments that are already strings"),
  "path.win32Relative": cannot("only builds strings, from its arguments and at most the working directory"),
  "path.win32ToNamespacedPath": cannot("only builds strings, from its arguments and at most the working directory"),
  // Unit U: the packed argument list's own check (a slot's undefined).
  "path.hostJoin": THROWS,
  "path.hostResolve": THROWS,
  "path.hostNormalize": cannot("only scans and builds strings from arguments that are already strings"),
  "path.hostDirname": cannot("only scans and builds strings from arguments that are already strings"),
  "path.hostBasename": cannot("only scans and builds strings from arguments that are already strings"),
  "path.hostExtname": cannot("only scans and builds strings from arguments that are already strings"),
  "path.hostIsAbsolute": cannot("only scans and builds strings from arguments that are already strings"),
  "path.hostRelative": cannot("only builds strings, from its arguments and at most the working directory"),
  "path.hostToNamespacedPath": cannot("only builds strings, from its arguments and at most the working directory"),
  "os.hostChoice": cannot("picks one of two strings by the host system"),
  "fs.oFlag": cannot("picks a constant by host system, and a missing one stops the program"),
  "stream.hostDefaultHwm": cannot("picks one of two constants by the host system"),
  "os.homedir": cannot("copies a string from the host, and a missing one stops the program"),
  "os.release": cannot("copies a string from the host, and a missing one stops the program"),
  "os.userName": cannot("copies a string from the host, and a missing one stops the program"),
  "os.userShell": cannot("copies a string from the host, and a missing one stops the program"),
  "os.userHomedir": cannot("copies a string from the host, and a missing one stops the program"),
  "os.tmpdir": cannot("copies a string from the host, and a missing one stops the program"),
  "os.networkInterfaces": THROWS, // it parses the host's text as JSON, which throws if the text is malformed
} satisfies Readonly<Record<IrLibFnFsPathOs, RuntimeThrow>>;
