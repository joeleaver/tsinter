/* The interned helpers that make a record (or another keyed value) from a
 * record, or read a record's keys, and what each does with the keys a checked
 * conversion kept beside the source's type (carried-keys.ts, GH #1428). Both
 * lists are closed: packages/compiler/test/carried-keys.test.ts fails on a
 * helper family of the lowering that is in neither, nor in its own list of
 * the others.
 *
 *   carries  the result has them: it answers its argument, or a view of it
 *   copies   the pass adds the copy (carried-copies.ts)
 *   loses    the declared fields only: a program that gives it a value that
 *            can have such keys keeps none anywhere */
export const RECORD_COPIES: Readonly<Record<string, "carries" | "copies" | "loses">> = {
  // into dynamic code
  "jsin.rec": "carries",
  view: "carries",
  "util.insp": "carries",
  // width copies: a record or class instance in a slot of another shape
  "cls.width": "loses",
  "obj.width": "loses",
  "rec.width": "copies",
  "rec.capture": "copies",
  // spread and Object.assign
  "obj.assign": "copies",
  "rec.declmerge": "loses",
  "rec.merge": "copies",
  // the plain record JSON.stringify writes for one with accessors
  accjson: "loses",
};

/** The helpers that read a record's keys and make none from it. All ask first. */
export const RECORD_READERS = ["assert.deq", "obj.entries", "obj.hasOwn", "obj.keys", "obj.values", "rec.other"] as const;
