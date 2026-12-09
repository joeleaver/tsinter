/* A net.Socket's Readable and Writable state bits (Node's own names,
 * from lib/internal/streams/readable.js and writable.js). */

/* UV_ECANCELED and UV_ENOTCONN are the host OS's numbers (SEMANTICS.md
 * S118): pushed by name through deps.osErrnoNum. */


/* ── the Readable state bits (lib/internal/streams/readable.js's own
 * names; only the ones a Socket can reach — objectMode, a decoder, and
 * 'readable' listeners have no lowering). ───────────────────────────── */
export const kFlowing = 1 << 0;
export const kHasFlowing = 1 << 1;
export const kPaused = 1 << 2;
export const kHasPaused = 1 << 3;
export const kReading = 1 << 4;
export const kSync = 1 << 5;
export const kEnded = 1 << 6;
export const kEndEmitted = 1 << 7;
export const kNeedReadable = 1 << 8;
export const kEmittedReadable = 1 << 9;
export const kReadingMore = 1 << 10;
export const kResumeScheduled = 1 << 11;
export const kDataListening = 1 << 12;
export const kDestroyed = 1 << 13;
export const kErrored = 1 << 14;
export const kErrorEmitted = 1 << 15;
export const kCloseEmitted = 1 << 16;
export const kClosed = 1 << 17;

/* ── the Writable state bits (writable.js's names). kDestroyed, kErrored,
 * kErrorEmitted, kCloseEmitted and kClosed share the Readable values. ── */
export const wEnding = 1 << 0;
export const wEnded = 1 << 1;
export const wFinished = 1 << 2;
export const wWriting = 1 << 3;
export const wSync = 1 << 4;
export const wExpectWriteCb = 1 << 5;
export const wBuffered = 1 << 6;
export const wNeedDrain = 1 << 7;
export const wAfterWritePending = 1 << 8;
export const wAfterWriteTickInfo = 1 << 9;
export const wPrefinished = 1 << 10;
export const wFinalCalled = 1 << 11;
export const wOnFinished = 1 << 18;
export const wBufferProcessing = 1 << 19;
export const wAllNoop = 1 << 20;
export const wCorked = 1 << 21; // INC-29 U2 (http modules)
