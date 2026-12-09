/* The URL parser's states (ada::state). */

/* parser states (ada::state) */
export const ST_FILE = 1;
export const ST_FILE_SLASH = 2;
export const ST_FILE_HOST = 3;
export const ST_SAS = 4; // SPECIAL_AUTHORITY_SLASHES
export const ST_SAIS = 5; // SPECIAL_AUTHORITY_IGNORE_SLASHES
export const ST_POA = 6; // PATH_OR_AUTHORITY
export const ST_AUTHORITY = 7;
export const ST_HOST = 8;
export const ST_PORT = 9;
export const ST_PATH_START = 10;
export const ST_PATH = 11;
export const ST_OPAQUE = 12;
export const ST_QUERY = 13;
/* the states only a base reaches */
export const ST_NO_SCHEME = 14;
export const ST_SROA = 15; // SPECIAL_RELATIVE_OR_AUTHORITY
export const ST_REL = 16; // RELATIVE_SCHEME
export const ST_REL_SLASH = 17; // RELATIVE_SLASH
