/* process.chdir's own error codes: the host's -1..-8 statuses with
 * Node's code names and texts. */

/** `process.chdir`'s OWN eight-code enumeration (design §0.5 W5,
 * DECISIONS.md delta A-4): the host answers -1..-8 for these, in this
 * order; the text is `util.getSystemErrorMessage`'s own NEGATIVE-errno
 * text (measured, rev-chdir-eloop-p3.out 2351e4b6, carried verbatim
 * from the sealed brief rather than re-measured this session). A
 * SEPARATE namespace from kill's -1/-2/-3 — never merged. */
export const CHDIR_CODES: readonly (readonly [number, string, string])[] = [
  [-1, "ENOENT", "no such file or directory"],
  [-2, "ENOTDIR", "not a directory"],
  [-3, "EACCES", "permission denied"],
  [-4, "ENAMETOOLONG", "name too long"],
  [-5, "ELOOP", "too many symbolic links encountered"],
  [-6, "EIO", "i/o error"],
  [-7, "ENOMEM", "not enough memory"],
  [-8, "EPERM", "operation not permitted"],
];
