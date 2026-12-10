/* pemRead's outcome codes (PEM_*), the values of X509Builder's error
 * global. */

/* pemRead's outcome codes (the error global). */
export const PEM_OK = 0;
export const PEM_BAD_BASE64 = 1;
export const PEM_ASN1 = 2;
export const PEM_BAD_END_LINE = 3;
export const PEM_UNSUPPORTED = 4;
/** A certificate whose DER OpenSSL would re-encode (a non-minimal or
 * indefinite length below the outer SEQUENCE): fenced by name. */
export const PEM_NONCANON = 5;
/** First-only mode (crypto.ts's X509Certificate): bytes after the
 * certificate inside the PEM block, which d2i_X509_AUX would read as
 * X509_CERT_AUX trust data — fenced by name. */
export const PEM_TRAILING = 6;
/** First-only mode (GH #86 review): the OpenSSL reason a certificate's
 * OUTER header answers, Node's own error text (asn1ReasonFn). Clear of
 * crypto.ts's own X509_* codes, which share the error global. */
export const PEM_ASN1_HEADER = 17;
export const PEM_ASN1_TOO_LONG = 18;
export const PEM_ASN1_WRONG_TAG = 19;
export const PEM_ASN1_FIELD_MISSING = 20;
