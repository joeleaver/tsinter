/* Unit TX1's modules of tls-x509.ts's top-level declarations
 * (tls-x509b/deps.ts, tls-x509b/codes.ts, tls-x509b/layout.ts,
 * tls-x509b/tables.ts), X509Builder's parts (tls-x509b/) and its
 * bookkeeping repoints; tools/split/tx1-tls-x509.mjs runs them. */
export const DECLS = {
  deps: {
    header: "What tls-x509.ts's X509Builder needs from the module it builds into:\n * X509Deps.",
    names: ["X509Deps"],
  },
  codes: {
    header: "pemRead's outcome codes (PEM_*), the values of X509Builder's error\n * global.",
    names: [
      "PEM_OK", "PEM_BAD_BASE64", "PEM_ASN1", "PEM_BAD_END_LINE", "PEM_UNSUPPORTED", "PEM_NONCANON", "PEM_TRAILING",
      "PEM_ASN1_HEADER", "PEM_ASN1_TOO_LONG", "PEM_ASN1_WRONG_TAG", "PEM_ASN1_FIELD_MISSING",
    ],
  },
  layout: {
    header: "The field indices of x509Info's struct (XI_*).",
    names: ["XI_SAN", "XI_DNS", "XI_DNS_N", "XI_IPS", "XI_IPS_N", "XI_CN", "XI_CN_N", "XI_BAD"],
  },
  tables: {
    header:
      "The base64 tables of PEM writing and reading: the alphabet and\n" +
      " * encode.c's data_ascii2bin, with its error and end-of-data codes.",
    names: ["B64", "ASCII2BIN", "B64_ERROR", "B64_EOF"],
  },
};

export const PARTS = {
  "pem-write": {
    header:
      "X509Builder part: PEM writing (OpenSSL's PEM_write_bio_X509 text and\n" +
      " * Node's bundled-root text) and the unsigned divisions it uses.",
    exportName: "x509PemWritePart",
    methods: ["pemFn", "divU3Fn", "divUFn"],
  },
  sha1: {
    header: "X509Builder part: SHA-1 and the comparison of two digests\n * (X509_cmp's order).",
    exportName: "x509Sha1Part",
    methods: ["sha1Fn", "sha1CmpFn"],
  },
  "pem-read": {
    header:
      "X509Builder part: PEM reading, OpenSSL's PEM_read_bio_X509 loop as\n" +
      " * Node's LoadCertsFromBIO drives it (pem_lib.c), with the base64\n" +
      " * decoder it runs (encode.c's EVP_DecodeUpdate / EVP_DecodeFinal).",
    exportName: "x509PemReadPart",
    methods: [
      "pemReadFn", "asn1ReasonFn", "lowFn", "nameEndFn", "isCertNameFn", "decodeFn", "a2bFn", "isB64Fn", "blockFn",
    ],
  },
  der: {
    header:
      "X509Builder part: DER: a TLV's header, a slice of bytes, and\n" +
      " * d2i_X509's reading at a certificate's outer structure.",
    exportName: "x509DerPart",
    methods: ["tlvFn", "sliceFn", "certTlvFn"],
  },
  info: {
    header:
      "X509Builder part: the fields tls.checkServerIdentity reads (the\n" +
      " * subject's CN values and the subjectAltName text and names).",
    exportName: "x509InfoPart",
    methods: ["x509InfoFn", "safeAltFn", "asn1StrFn"],
  },
  inet: {
    header:
      "X509Builder part: IP addresses as text: IPv4 and PrintGeneralName's\n" +
      " * IPv6 groups, and libuv's inet_ntop6 / inet_pton6 (canonicalizeIP).",
    exportName: "x509InetPart",
    methods: ["ntop4Fn", "groupsFn", "ntop6Fn", "pton6Fn"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-tls.test.ts";

export const REPOINTS = [
  // tls-x509.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/tls-x509.ts",\n', ""],
  // The test file's header names the classes it checks.
  [
    TEST_FILE,
    "/* The parts of the split node:tls builder, as its file installs them,\n * and a real instance, whose fields must not hide them: TlsBuilder\n * (tls.ts, parts under tlsb/). installPart itself:\n * wasm-install-part.test.ts. */",
    "/* The parts of the split node:tls builders, as their files install them,\n * and a real instance, whose fields must not hide them: TlsBuilder\n * (tls.ts, parts under tlsb/) and X509Builder (tls-x509.ts, parts under\n * tls-x509b/). installPart itself: wasm-install-part.test.ts. */",
  ],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-tls.test.ts (the node:tls builder) and\n",
    " * wasm-install-part-tls.test.ts (the node:tls builders) and\n",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`TlsBuilder` (`backend/wasm/tls.ts`, parts under `backend/wasm/tlsb/`) and\n",
    "`TlsBuilder` (`backend/wasm/tls.ts`, parts under `backend/wasm/tlsb/`),\n`X509Builder` (`backend/wasm/tls-x509.ts`, parts under `backend/wasm/tls-x509b/`) and\n",
  ],
];
