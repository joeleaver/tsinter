/* The Simple Decimal Conversion's bounds: its digit buffer's size and
 * the per-step shift, which JsonBuilder's sdc parts (jsonb/sdc*.ts)
 * and the formatters read. */

/** Digits a double can ever need to round correctly is ~767; 800 gives
 * headroom and matches the reference implementation's choice. */
export const SDC_DIGITS = 800;
/** Per-step shift bound. rightShift's accumulator reaches ~10 * 2^k and
 * leftShift's ~10 * 2^k too, so k <= 56 keeps both inside u64. */
export const SDC_MAX_SHIFT = 56;
