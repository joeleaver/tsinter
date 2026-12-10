/* Which of url-tables.ts's tables IdnaBuilder unpacks, and how each is packed. */
import {
  URL_CCC_BLOCK,
  URL_CCC_INDEX,
  URL_COMBINING,
  URL_COMP_BLOCK,
  URL_COMP_DATA,
  URL_COMP_INDEX,
  URL_DECOMP_BLOCK,
  URL_DECOMP_DATA,
  URL_DECOMP_INDEX,
  URL_DIR_DIR,
  URL_DIR_FINAL,
  URL_DIR_START,
  URL_IDNA_DESC,
  URL_IDNA_MAPPINGS,
  URL_IDNA_START,
} from "../url-tables.js";

/** How a table is packed in url-tables.ts (see its header). */
export type Pack = "u8" | "u24" | "u32" | "rowdelta";
export const TABLES: Record<string, { b64: string; pack: Pack }> = {
  mapStart: { b64: URL_IDNA_START, pack: "u24" },
  mapDesc: { b64: URL_IDNA_DESC, pack: "u32" },
  mappings: { b64: URL_IDNA_MAPPINGS, pack: "u24" },
  decompIndex: { b64: URL_DECOMP_INDEX, pack: "u8" },
  decompBlock: { b64: URL_DECOMP_BLOCK, pack: "rowdelta" },
  decompData: { b64: URL_DECOMP_DATA, pack: "u24" },
  cccIndex: { b64: URL_CCC_INDEX, pack: "u8" },
  cccBlock: { b64: URL_CCC_BLOCK, pack: "u8" },
  compIndex: { b64: URL_COMP_INDEX, pack: "u8" },
  compBlock: { b64: URL_COMP_BLOCK, pack: "rowdelta" },
  compData: { b64: URL_COMP_DATA, pack: "u24" },
  dirStart: { b64: URL_DIR_START, pack: "u24" },
  dirFinal: { b64: URL_DIR_FINAL, pack: "u24" },
  dirDir: { b64: URL_DIR_DIR, pack: "u8" },
  combining: { b64: URL_COMBINING, pack: "u24" },
};
