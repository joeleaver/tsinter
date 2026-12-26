/* The runtime calls of IrLibFnFileChild (ir/nodes/lib-fn/file-child.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnFileChild } from "../../../ir/nodes/lib-fn/file-child.js";
import { THROWS, THROWS_COPIED, cannot, unsure, type RuntimeThrow } from "./entry.js";

const UNREAD = unsure("callers don't know", "no program of the corpus uses it, so it was not read");

export const FILE_CHILD_THROWS = {
  "fs.statSync": THROWS,
  // The full stat record's syscall errors (fs.ts statFullHelper).
  "fs.statBig": THROWS,
  "fs.fstatBig": THROWS,
  "fsp.statBig": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fsp.open": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fsp.openNum": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.fd": cannot("reads a field of the file handle and converts it to a number"),
  "fh.close": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.stat": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.read": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.write": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.writeStr": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.writeFile": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.readFile": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.readFileStr": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.sync": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.chmod": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "fh.truncate": cannot("a failure rejects the promise it returns, and the cell is cleared"),
  "stats.big": cannot("reads a number of the stats record and makes a bigint of it"),
  "stats.isKind": cannot("compares the file type bits in the stats record with a constant"),
  "stats.num": UNREAD,
  "stats.isFile": cannot("reads a field of the stats record"),
  "stats.isDirectory": cannot("reads a field of the stats record"),
  "stats.size": cannot("reads a field of the stats record"),
  // Node's argument validation, before the child runs (INC-28 U1); spawn also throws a spawn
  // failure
  "cp.spawnSync": THROWS_COPIED,
  "spawnRes.status": cannot("reads a field of the finished child's result record"),
  "spawnRes.stdout": cannot("reads a field of the finished child's result record"),
  "spawnRes.stderr": cannot("reads a field of the finished child's result record"),
  "spawnRes.error": cannot("builds an Error from the result record and returns it as a value, or gives undefined"),
  "cp.spawn": THROWS_COPIED,
  "child.onExit": cannot("only stores the listener on the child, to be called later"),
  "child.onError": cannot("only stores the listener on the child, to be called later"),
  "child.pid": cannot("reads fields of the child record"),
  "child.exitCode": cannot("reads fields of the child record"),
  "child.signalCode": UNREAD,
  "child.killed": cannot("reads fields of the child record"),
  "child.kill": THROWS,
  // a number naming no signal: ERR_UNKNOWN_SIGNAL
  "child.killNum": THROWS_COPIED,
  "child.unref": cannot("clears a flag, lowers a count and tells the host; a host failure is a trap"),
  "child.stdout": cannot("reads fields of the child record"),
  "child.stderr": cannot("reads fields of the child record"),
  "stream.onData": cannot("stores the listener and queues the resume for a later tick; host failure traps"),
  "stream.onEnd": cannot("only stores the listener on the stream, to be called later"),
  "procStream.write": UNREAD,
} satisfies Readonly<Record<IrLibFnFileChild, RuntimeThrow>>;
