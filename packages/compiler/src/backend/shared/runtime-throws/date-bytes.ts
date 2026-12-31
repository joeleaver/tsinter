/* The runtime calls of IrLibFnDateBytes (ir/nodes/lib-fn/date-bytes.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnDateBytes } from "../../../ir/nodes/lib-fn/date-bytes.js";
import { THROWS, THROWS_COPIED, cannot, unsure, type RuntimeThrow } from "./entry.js";

const UNREAD = unsure("callers don't know", "no program of the corpus uses it, so it was not read");

export const DATE_BYTES_THROWS = {
  "number.isFinite": cannot("only tests a number that is already unboxed"),
  "number.isNaN": cannot("only tests a number that is already unboxed"),
  "number.isInteger": cannot("only tests a number that is already unboxed"),
  "number.isSafeInteger": cannot("only tests a number that is already unboxed"),
  "date.now": cannot("reads the host clock and rounds the number down"),
  "date.toISOString": THROWS,
  // S069's fence (board #233)
  "date.parseGetTime": THROWS_COPIED,
  "date.tzOffsetMin": UNREAD,
  // new ArrayBuffer(n): Node's RangeError for an invalid length.
  "ab.new": THROWS,
  "ab.byteLength": cannot("reads the length of the storage array"),
  "ab.slice": UNREAD,
  "ab.view": THROWS,
  "ab.bufferFrom": THROWS,
  "ab.asView": cannot("builds a view struct over storage that already exists"),
  "typed.ctor": cannot("hands back a function value made once per constructor name"),
  // new Float32Array(dyn): the RangeError of an invalid length.
  "typed.newFromDyn": THROWS,
  "bytes.proven": cannot("copies the fields of a view into a new header"),
  "date.utc": cannot("is arithmetic on numbers, and a bad date is NaN"),
  "fs.mkdirRecursiveSync": THROWS,
  "fs.rmOptsSync": THROWS,
  "fs.rmRetrySync": THROWS,
  "fs.mkdtempSync": THROWS,
  "fs.accessSync": THROWS,
  "fs.readFdSync": THROWS,
  "fs.readFdSyncBytes": THROWS,
  "process.isTTY": cannot("compares a number from the host with zero"),
  "undef.fieldAbsent": cannot("reads the record's own mark of the field"),
  "undef.fieldUnlisted": cannot("reads the record's own mark of the field, and its stop ends the program"),
  "undef.fieldMark": cannot("reads the record's own mark of the field"),
  "process.stdinDestroy": cannot("emits no code at all"),
  // Non-TTY stdin: Node's stdin has no setRawMode member, so the call is the exact catchable
  // TypeError.
  "process.stdinSetRawMode": THROWS,
  "process.columns": cannot("wraps a number from the host, or undefined, in a union"),
  "string.fromCharCode": cannot("writes numbers into a new string as 16-bit units"),
  "string.lastIndexOf": cannot("compares the code units of two strings"),
  "string.raw": cannot("joins two arrays whose elements are already strings"),
  "text.decode": cannot("decodes bytes and puts U+FFFD where they are malformed"),
} satisfies Readonly<Record<IrLibFnDateBytes, RuntimeThrow>>;
