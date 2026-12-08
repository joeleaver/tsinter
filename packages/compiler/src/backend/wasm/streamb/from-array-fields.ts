/* Readable.from(array)'s closure (`$w.rs.fromArrClos`) field indices,
 * which StreamBuilder's from-array part (streamb/from-array.ts) reads. */

// %w.rs.fromArrClos's field indices — one per element-kind struct
// (interned separately per `strings`, since the vec type itself
// differs), same two fields either way.
export const FAC_VEC = 0;
export const FAC_IDX = 1;
