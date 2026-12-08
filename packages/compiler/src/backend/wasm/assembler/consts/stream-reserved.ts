/* The event names each stream class reserves at construction, in Node's
 * own eventNames() order (STAGE C PASS 2, shape-mode). */

/** STAGE C PASS 2, shape-mode: each stream class's OWN canonical
 * reserved `eventNames()` order, measured directly against Node
 * (reverse-registration probes, p2-shapemode-measure.ts/-measure2.ts) —
 * construction pre-creates these keys (invisible until a real listener
 * lands, surviving a later removeListener at their own rank —
 * BUCKET_RESERVED/BUCKETERR_RESERVED's own headers in events.ts).
 * `err: true` marks 'error' specifically, which rides the DEDICATED
 * err-bucket (errBucketEnsure), never the main chain — every other
 * name here goes through the ordinary bucketEnsure(reg, name, true). */
export const READABLE_RESERVED: ReadonlyArray<{ name: string; err: boolean }> = [
  { name: "close", err: false },
  { name: "error", err: true },
  { name: "data", err: false },
  { name: "end", err: false },
  { name: "readable", err: false },
];
export const WRITABLE_RESERVED: ReadonlyArray<{ name: string; err: boolean }> = [
  { name: "close", err: false },
  { name: "error", err: true },
  { name: "prefinish", err: false },
  { name: "finish", err: false },
  { name: "drain", err: false },
];
/** The union — writable trio before the readable trio (2626's own
 * comment), i.e. Writable's full reserved list first, then Readable's
 * OWN four non-'error' names (its 'error' slot is shared, already
 * created by the writable-side pass). Transform/PassThrough are
 * ASSUMED to share this same list (both construct atop the identical
 * duplex-shaped state per streamb/state.ts's WS_DUPLEX_SHAPED header) but this is UNMEASURED
 * against Node directly — named per the standing sibling-shapes rule,
 * not yet built (Transform/PassThrough construction itself is later
 * in this pass). */
export const DUPLEX_RESERVED: ReadonlyArray<{ name: string; err: boolean }> =
  WRITABLE_RESERVED.concat(READABLE_RESERVED.filter((r) => !r.err));
