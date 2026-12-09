/* Unit TL1's modules of tls.ts's top-level declarations (tlsb/deps.ts,
 * tlsb/abi.ts, tlsb/verify.ts, tlsb/layout.ts), TlsBuilder's parts
 * (tlsb/) and its bookkeeping repoints; tools/split/tl1-tls.mjs runs
 * them. */
export const DECLS = {
  deps: {
    header: "What tls.ts's TlsBuilder needs from the module it builds into:\n * TlsDeps.",
    names: ["TlsDeps"],
  },
  abi: {
    header: "tlsCall's ops (abi.ts), the text of a host failure, and the reply\n * room every material op gets.",
    names: [
      "OP_CTX_NEW", "OP_CTX_ROOTS", "OP_CTX_ADD_CA", "OP_CTX_SET_CERT", "OP_CTX_SET_KEY", "OP_SECURE", "OP_CA_STORE",
      "OP_SYSTEM_CA", "HOST_FAILURE", "REPLY_ROOM",
    ],
  },
  verify: {
    header: "VERIFY: OpenSSL's X509_V_ERR_* codes with Node's code names and\n * OpenSSL's texts.",
    names: ["VERIFY"],
  },
  layout: {
    header:
      "The eqref type, the checked-dynamic kinds, and the field layouts of\n" +
      " * $tls (a TLSSocket's state), $tsrv (a tls.Server's), $tlso (an https\n" +
      " * request's TLS options) and the closure environments.",
    names: [
      "EQ_HEAP", "EQ_REF", "K_NULL", "K_BOOL", "K_NUM", "K_STR", "K_ARR", "K_OBJ", "K_UNDEF", "K_BYTES", "K_FUNC",
      "X_MODE", "X_CTX", "X_SECURE", "X_CTRL", "X_AUTH", "X_AUTHERR", "X_HOSTID", "X_SNI", "X_REJECT", "X_PEER",
      "X_HADERR", "X_SOCK", "X_SRV", "X_ENDCB", "X_REL", "X_HELD", "TS_CTX", "TO_REJECT", "TO_CA", "TO_CANAME", "E_A",
      "E_B", "E_N", "Env",
    ],
  },
};

export const PARTS = {
  host: {
    header:
      "TlsBuilder part: the tlsCall host import (its calls, the staging of\n" +
      " * blobs and runs, a host failure) and the host's secure contexts: a\n" +
      " * new one, Node's roots, a CA, certificate or key put into one.",
    exportName: "tlsHostPart",
    methods: [
      "tlsCall", "trap", "base", "loadU32", "storeU32", "runSize", "hostErrFn", "stageBlobFn", "stageRunFn", "ctxNewFn",
      "ctxPutFn", "ctxRootsFn", "serverCtxFn", "sctxNewFn",
    ],
  },
  "secure-context": {
    header:
      "TlsBuilder part: createSecureContext's option ladders (configSecureContext's\n" +
      " * order, Node's texts) and the tls.Server constructor's options.",
    exportName: "tlsSecureContextPart",
    methods: ["versionFn", "keyOrCert", "ctxFromDynFn", "int32CheckFn", "serverCtxFromDynFn"],
  },
  server: {
    header:
      "TlsBuilder part: the server side: a tls.Server's setup and connection\n" +
      " * listener, securing a socket, the handshake's events, and\n" +
      " * onServerSocketSecure.",
    exportName: "tlsServerPart",
    methods: ["serverSetupFn", "connGuardFn", "connListenerFn", "nopErrFn", "secureFn", "eventFn", "onServerSecureFn"],
  },
  client: {
    header:
      "TlsBuilder part: the client side: onConnectSecure, the held write and\n" +
      " * its release, onConnectEnd, _start, tls.connect and the https Agent's\n" +
      " * dial, and the TLSSocket members authorized and authorizationError.",
    exportName: "tlsClientPart",
    methods: [
      "onConnectSecureFn", "holdFn", "releaseFn", "onConnectEndFn", "startFn", "clientAttachFn", "xNew", "connectFn",
      "agentConnectFn", "tlsoNewFn", "authorizedFn", "authErrorFn",
    ],
  },
  identity: {
    header: "TlsBuilder part: tls.checkServerIdentity and the host name\n * matching it does.",
    exportName: "tlsIdentityPart",
    methods: ["checkIdentityFn", "domainToAsciiFn", "unfqdnFn", "wildcardFn", "lowerFn", "hasXnFn"],
  },
  "ca-store": {
    header:
      "TlsBuilder part: the CA store: tls.rootCertificates, getCACertificates\n" +
      " * and setDefaultCACertificates.",
    exportName: "tlsCaStorePart",
    methods: [
      "g", "rootsData", "newVec", "bundledFn", "hostStoreFn", "defaultFn", "getFn", "getDynFn", "setFn", "bytesCopyFn",
      "x509CmpFn", "pemDynFn",
    ],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-tls.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the TlsBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split node:tls builder, as its file installs them,\n" +
  " * and a real instance, whose fields must not hide them: TlsBuilder\n" +
  " * (tls.ts, parts under tlsb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // tls.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/tls.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * node:events registry), wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage) and\n * wasm-install-part-child.test.ts (the child_process builders). */",
    " * node:events registry), wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage),\n * wasm-install-part-child.test.ts (the child_process builders) and\n * wasm-install-part-tls.test.ts (the node:tls builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`) and\n`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`)\nare split the same way.\n",
    "`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`),\n`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`) and\n`TlsBuilder` (`backend/wasm/tls.ts`, parts under `backend/wasm/tlsb/`)\nare split the same way.\n",
  ],
];
