/* The object model's constants: the well-known symbols' own-key prefix,
 * the attribute flags an entry carries (and the shift of a hidden
 * entry's position), the linked object's flags field, the descriptor
 * masks of `omDefine` and the eq heap type. What objmodel.ts's
 * ObjModel, its parts (om/) and the modules that read an object's
 * attributes directly share. */

/** The own-property key a well-known symbol's property is stored under
 * (a lone surrogate first: no string the program writes can be it; the
 * key walkers skip it). */
export const SYM_KEY_PREFIX = "\uD800@@";
export const SYM_HAS_INSTANCE = SYM_KEY_PREFIX + "hasInstance";

export const F_RO = 1;
export const F_NC = 2;
export const F_HID = 4;
export const MARK_SHIFT = 8;

/** Linked-object field indices beyond `$dynObj`'s three. */
export const OF_NONEXT = 1;

/** Descriptor field masks (`omDefine`'s mask operand). */
export const HAS_VALUE = 1;
export const HAS_GET = 2;
export const HAS_SET = 4;
export const HAS_WRITABLE = 8;
export const HAS_ENUM = 16;
export const HAS_CONF = 32;
export const A_W = 64;
export const A_E = 128;
export const A_C = 256;

export const EQ_HEAP = -0x13;
