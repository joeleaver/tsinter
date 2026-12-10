/* The trie's slot count, where Han and the implicit weights sit among
 * the runtime primaries, and the common (secondary, tertiary) pair. */
import { COLL_COMMON_S, COLL_COMMON_T } from "../collation-tables.js";

export const TRIE_SLOTS = 0x110000 >> 7;
/** Where Han and the implicit weights sit among the runtime primaries (see
 * prim, in elements.ts): every explicit rank is below 0x40000. */
export const HAN_BASE = 0x40000;
export const MID_BASE = 0x70000;
export const IMPLICIT_BASE = 0x80000;
export const HIGH_BASE = 0x200000;
export const COMMON_ST = (COLL_COMMON_S << 5) | COLL_COMMON_T;
