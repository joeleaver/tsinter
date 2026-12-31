/* The interned width-copy helpers' names (SEMANTICS.md S125): written by the
 * frontend, which judges the copies, and read by the backend, which decides
 * when an argument's copy is made. */

/** The interned width helpers: each builds a NEW value of its return type
 * from its one argument. */
const COPY_HELPER = /^%(rec\.width|obj\.width|cls\.width|arr\.width|tup\.arr|arr\.empty|rec\.capture)\.\d+$/;

export const isCopyHelper = (name: string): boolean => COPY_HELPER.test(name);
