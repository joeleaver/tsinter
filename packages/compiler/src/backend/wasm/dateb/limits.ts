/* The bound on a local time value before any zone is asked (V8's
 * DateCache::kMaxTimeBeforeUTCInMs). */

/** V8's DateCache::kMaxTimeBeforeUTCInMs: a local time value outside
 * ±(8.64e15 + 10 days) is NaN before any zone is asked (date.h). */
export const MAX_TIME_BEFORE_UTC_MS = 8640000000000000 + 864000000;
