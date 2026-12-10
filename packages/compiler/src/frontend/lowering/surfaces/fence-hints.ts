/* Member-specific fence hints for recognized builtin modules whose member
 * has no lowering (BUILTIN_MODULE_FENCE_HINTS, read through
 * module-lookup.ts's builtinFenceHintOf). */

/** Member-specific hints for RECOGNIZED builtin modules whose member has
 * no lowering. deflateSync/inflateSync lower now (Buffers are real);
 * the rest of the zlib surface points at the lowered pair. */
export const ZLIB_HINT =
  "deflateSync and inflateSync are the lowered zlib surface";

/** The loose-equality quartet's shared hint: == coercion has no lowering
 * anywhere in this compiler, and Node itself points at the strict forms. */
const ASSERT_LOOSE_HINT =
  "loose == equality has no lowering — the strict forms compare with " +
  "Object.is/structural equality like Node's assert/strict module, where " +
  "equal IS strictEqual";

const ASSERT_MODULE_HINTS: Record<string, string | undefined> = {
  equal: ASSERT_LOOSE_HINT,
  notEqual: ASSERT_LOOSE_HINT,
  deepEqual: ASSERT_LOOSE_HINT,
  notDeepEqual: ASSERT_LOOSE_HINT,
  ifError:
    "test explicitly instead: assert.strictEqual(err, null) / " +
    "assert.strictEqual(err, undefined)",
  rejects:
    "await the promise inside assert.throws's callback story instead: " +
    "try { await p; assert.fail(\"expected rejection\") } catch { ... }",
  doesNotReject: "await the promise directly — an unexpected rejection already fails the test",
  doesNotThrow: "call the function directly — an unexpected throw already fails the test",
  AssertionError:
    "the class itself has no lowering — catch and test err.name === " +
    '"AssertionError" or err.code === "ERR_ASSERTION"',
};

export const BUILTIN_MODULE_FENCE_HINTS: Record<string, Record<string, string | undefined> | undefined> = {
  assert: ASSERT_MODULE_HINTS,
  // The strict module's equal/notEqual/deepEqual/notDeepEqual ARE the
  // strict comparisons (aliased in the spoke) — only the members with no
  // lowering in either module fence here.
  "assert/strict": {
    ifError: ASSERT_MODULE_HINTS["ifError"],
    rejects: ASSERT_MODULE_HINTS["rejects"],
    doesNotReject: ASSERT_MODULE_HINTS["doesNotReject"],
    doesNotThrow: ASSERT_MODULE_HINTS["doesNotThrow"],
    AssertionError: ASSERT_MODULE_HINTS["AssertionError"],
  },
  util: {
    promisify:
      "the one lowered shape is a const binding over child_process.execFile: " +
      "const execFileAsync = promisify(execFile), then call execFileAsync directly",
    // child_process.execFile itself exists to be promisified — the same
    // story from the other end.
  },
  "stream/consumers": {
    arrayBuffer:
      "no free-standing ArrayBuffer value exists here (typed arrays own their storage) — " +
      "buffer(stream) collects the same bytes as a Buffer",
    blob:
      "Blob values have no representation in a compiled binary — " +
      "buffer(stream) collects the same bytes as a Buffer, text(stream) the decoded text",
  },
  module: {
    createRequire:
      "the lowered shape is a const binding over createRequire(import.meta.url) (or __filename) " +
      "whose require calls take STATIC string literals — builtins, relative .json documents, " +
      "and installed npm packages (under --dynamic) resolve at build time; " +
      "dynamic specifiers cannot exist in a compiled binary's fixed module graph",
    isBuiltin:
      "builtinModules.includes(name) answers the same question over the baked list " +
      "(strip a node: prefix first; the prefix-only builtins appear with it, as node:test)",
    syncBuiltinESMExports:
      "a compiled program has no live builtin ESM namespace bindings to synchronize — " +
      "nothing a compiled surface can mutate makes the call observable; remove it",
  },
  child_process: {
    execFile:
      "the callback form has no lowering — promisify it: " +
      "const execFileAsync = promisify(execFile) (from node:util), or use execFileSync",
  },
  crypto: {
    createHash:
      "the one lowered shape is the composed chain " +
      'createHash("sha256").update(data).digest("hex") — the Hash handle itself has no lowering',
    hash:
      "the one-shot digest has no lowering — the composed chain " +
      'createHash("sha256").update(data).digest("hex") is the lowered hashing surface',
    createHmac:
      "HMAC has no lowering yet — the lowered crypto surface is randomUUID, randomBytes, " +
      'the createHash("sha256"|"sha1") chain, and the introspection statics',
    ...Object.fromEntries(
      [
        "generateKeyPair", "generateKeyPairSync", "generateKey", "generateKeySync",
        "createPrivateKey", "createPublicKey", "createSecretKey",
        "createSign", "createVerify", "sign", "verify",
        "createDiffieHellman", "createDiffieHellmanGroup", "getDiffieHellman",
        "createECDH", "diffieHellman",
        "publicEncrypt", "publicDecrypt", "privateEncrypt", "privateDecrypt",
      ].map((m) => [
        m,
        "asymmetric-key operations need a public-key stack (bignum, RSA/EC/EdDSA math) and a " +
          "KeyObject value model — neither exists in the static runtime, so no faithful lowering " +
          "can be small; the lowered crypto surface is hashing, randomness, and the introspection statics",
      ]),
    ),
    ...Object.fromEntries(
      ["createCipheriv", "createDecipheriv", "getCipherInfo"].map((m) => [
        m,
        "symmetric ciphers need a cipher stack the static runtime does not vendor — " +
          "the lowered crypto surface is hashing, randomness, and the introspection statics",
      ]),
    ),
    ...Object.fromEntries(
      ["pbkdf2", "pbkdf2Sync", "scrypt", "scryptSync", "hkdf", "hkdfSync"].map((m) => [
        m,
        "key-derivation functions have no lowering yet — the lowered crypto surface is " +
          "hashing, randomness, and the introspection statics",
      ]),
    ),
    setFips:
      "a compiled binary has no FIPS provider to enable, and Node itself throws on setFips(true) " +
      "in a non-FIPS build — getFips() answers 0 here",
    webcrypto:
      "the WebCrypto object has no lowering — the lowered crypto surface is randomUUID, " +
      "randomBytes, and the createHash chain",
  },
  zlib: {
    gzipSync: ZLIB_HINT,
    gunzipSync: ZLIB_HINT,
    unzipSync: ZLIB_HINT,
    brotliCompressSync: ZLIB_HINT,
    brotliDecompressSync: ZLIB_HINT,
  },
  http2: {
    connect:
      "HTTP/2 client sessions have no lowering — the lowered http2 surface is the SERVER side: " +
      "createSecureServer({ allowHTTP1: true, cert, key }), which serves HTTP/1.1 only " +
      "(ALPN never offers h2 — h2-capable clients negotiate down); an HTTP/1.1 client is https.request",
    createServer:
      "cleartext (h2c) servers have no lowering — the lowered http2 surface is " +
      "createSecureServer({ allowHTTP1: true, cert, key }), which serves HTTP/1.1 over TLS " +
      "(plain HTTP/1.1 is http.createServer)",
  },
  tls: {
    createSecureContext:
      "the lowered form is createSecureContext({ cert, key }) — an opaque SecureContext handle " +
      "for SNI callbacks (http2.createSecureServer accepts SNICallback); other options fence by name",
    connect:
      "the lowered TLS client is https.request({ hostname, port, path, method, ca?, rejectUnauthorized? }); " +
      "raw tls.connect sockets have no lowering yet",
  },
};
