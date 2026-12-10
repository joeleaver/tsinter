/* validity.cpp's direction ordinals, normalization.cpp's Hangul
 * syllable constants, and the field indices of a code-point buffer. */

/* validity.cpp's direction enum ordinals */
export const D_BN = 1;
export const D_CS = 2;
export const D_ES = 3;
export const D_ON = 4;
export const D_EN = 5;
export const D_L = 6;
export const D_R = 7;
export const D_NSM = 8;
export const D_AL = 9;
export const D_AN = 10;
export const D_ET = 11;

export const SBASE = 0xac00;
export const TBASE = 0x11a7;
export const VBASE = 0x1161;
export const LBASE = 0x1100;
export const LCOUNT = 19;
export const VCOUNT = 21;
export const TCOUNT = 28;
export const NCOUNT = VCOUNT * TCOUNT;
export const SCOUNT = LCOUNT * NCOUNT;

export const CB_A = 0;
export const CB_N = 1;
