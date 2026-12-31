/* The interned helpers that make a record (or another keyed value) from a
 * record, and what each does with the keys a checked conversion kept beside
 * the source's type (carried-keys.ts, GH #1428). The list is closed:
 * packages/compiler/test/carried-keys.test.ts fails on a helper family of the
 * lowering that is neither here nor in its own list of the ones that make no
 * record from a record.
 *
 *   carries  the result has them: it asks first, or answers its argument
 *   fields   the result has the declared fields only, as before there were
 *            such keys (SEMANTICS.md S115 (d) says so)
 *
 * A build that meets a family missing here is safe without a stop: a value
 * that carries keys is of a subtype, so a helper that knows nothing of them
 * reads its fields and answers what it always did. */
export const RECORD_COPIES: Readonly<Record<string, "carries" | "fields">> = {
  // into dynamic code
  "jsin.rec": "carries",
  view: "carries",
  "util.insp": "carries",
  // width copies: a record or class instance in a slot of another shape
  "cls.width": "fields",
  "obj.width": "fields",
  "rec.width": "fields",
  "rec.capture": "fields",
  // spread, Object.assign and rest (step 1b of the issue)
  "obj.assign": "fields",
  "rec.declmerge": "fields",
  "rec.merge": "fields",
  // the plain record JSON.stringify writes for one with accessors
  accjson: "fields",
};
