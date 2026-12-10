/* The field indices of x509Info's struct (XI_*). */

/* x509Info's fields. */
export const XI_SAN = 0; // string, null = no subjectAltName extension
export const XI_DNS = 1; // string array
export const XI_DNS_N = 2;
export const XI_IPS = 3; // string array (canonicalized)
export const XI_IPS_N = 4;
export const XI_CN = 5; // string array
export const XI_CN_N = 6;
export const XI_BAD = 7; // i32: 0 ok, else a construct this tier does not read (a named fence)
