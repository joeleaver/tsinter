/* An IncomingMessage's Readable state bits (Node's own names, from
 * lib/internal/streams/readable.js; the same values netb/bits.ts
 * holds). */

/* ── the Readable state bits (lib/internal/streams/readable.js; the
 * IncomingMessage subset, the same values net.ts uses) ─────────────── */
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
export const kMultiAwaitDrain = 1 << 18;
