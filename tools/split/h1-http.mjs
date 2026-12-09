#!/usr/bin/env node
/* Unit H1: backend/wasm/http.ts (7,208 lines, almost all of it class
 * HttpBuilder, node:http's Server, ServerResponse, IncomingMessage,
 * ClientRequest and Agent over WasmGC) is split into parts under
 * backend/wasm/httpb/, the partial-class pattern of the Assembler,
 * DynBuilder, StreamBuilder, JsonBuilder, InspectBuilder and NetBuilder
 * splits (assembler/install-part.ts). Two steps, each refusing before it
 * writes:
 *
 *   1. http.ts's top-level declarations other than the class move verbatim
 *      (lib/decls-to-modules.mjs): the HttpDeps interfaces to
 *      httpb/deps.ts, the Readable state bits to httpb/bits.ts, the
 *      structs' field indices (and llhttp's) to httpb/layout.ts, the
 *      encodings to httpb/encodings.ts, Node's status and method tables to
 *      httpb/tables.ts, the listener lists to httpb/lists.ts, and the
 *      internal closures' environment to httpb/env.ts. A part cannot
 *      import a value from http.ts (http.ts imports the parts: a cycle), so
 *      the consts the methods read must live elsewhere first. Every
 *      importer of a moved name imports it from its new module.
 *   2. The methods, and the get-only accessors, move into parts
 *      (lib/method-move-unit.mjs with HttpBuilder's host and `init`, its
 *      first unit): `private` comes off what stays, the parts are
 *      installed after the class and listed in wasm-install-part.test.ts,
 *      with the check that a real HttpBuilder has no field hiding a part
 *      method. A section header that leads a getter goes with the first
 *      method of its section (DETACHED_DOCS).
 *
 * What stays in http.ts: its header (the design of the node:http port),
 * the fields (with their comments), the constructor, and the installPart
 * calls.
 *
 * Comments elsewhere that name http.ts for a moved method are repointed to
 * its new file (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/h1-http.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DETACHED_DOCS, PARTS, REPOINTS } from "./h1-http-parts.mjs";

const TAG = "h1";
const HOST = {
  src: join(WASM, "http.ts"),
  out: join(WASM, "httpb"),
  className: "HttpBuilder",
  listStart: "  const httpParts: [string, object][] = [\n",
};

const DECLS = {
  deps: {
    header:
      "What http.ts's HttpBuilder needs from the module it builds into:\n" +
      " * HttpDeps (the emitter's strings, closures, errors, ticks and the\n" +
      " * net builder) and the hooks a TLS module adds.",
    names: ["HttpDeps", "HttpTlsHooks"],
  },
  bits: {
    header:
      "An IncomingMessage's Readable state bits (Node's own names, from\n" +
      " * lib/internal/streams/readable.js; the same values netb/bits.ts\n" +
      " * holds).",
    names: [
      "kFlowing", "kHasFlowing", "kPaused", "kHasPaused", "kReading", "kSync", "kEnded", "kEndEmitted", "kNeedReadable",
      "kEmittedReadable", "kReadingMore", "kResumeScheduled", "kDataListening", "kDestroyed", "kErrored",
      "kErrorEmitted", "kCloseEmitted", "kClosed", "kMultiAwaitDrain",
    ],
  },
  layout: {
    header:
      "The field indices of node:http's structs: $inc (IncomingMessage),\n" +
      " * $out and the $res / $creq that extend it, $hsrv, $conn, $parser (its\n" +
      " * llhttp fields included), $agent, $amap, $od, $hent and $hv, and the\n" +
      " * eq heap type.",
    names: [
      "EQ_HEAP", "EQ_REF", "I_RS", "I_RLEN", "I_RBUF", "I_RHEAD", "I_RN", "I_RERR", "I_SOCK", "I_MAJOR", "I_MINOR",
      "I_COMPLETE", "I_RAWH", "I_HCOUNT", "I_RAWH_N", "I_RAWT", "I_TCOUNT", "I_RAWT_N", "I_URL", "I_METHOD", "I_STATUS",
      "I_STATUSMSG", "I_ABORTED", "I_UPGRADE", "I_CONSUMING", "I_DUMPED", "I_SKIP", "I_JOINDUP", "I_REQ", "I_HEADERS",
      "I_SERVER", "I_LDATA", "I_LDATA_N", "I_LEND", "I_LEND_N", "I_LCLOSE", "I_LCLOSE_N", "I_LERROR", "I_LERROR_N",
      "I_LABORTED", "I_LABORTED_N", "I_PIPE", "I_AWAIT", "I_PIPEDATA", "I_PIPEEND", "I_PIPEUNPIPE", "I_PIPECLOSE",
      "I_PIPEFINISH", "I_PIPEERROR", "I_PIPEDRAIN", "I_PIPEUNPIPESRC", "I_RAWDYN", "I_RAWVEC", "O_OD", "O_OD_N",
      "O_OUTSIZE", "O_DESTROYED", "O_LAST", "O_CHUNKED", "O_KEEPALIVE", "O_MAXREQREACHED", "O_DEFKEEPALIVE",
      "O_CHUNKDEFAULT", "O_SENDDATE", "O_RMCONN", "O_RMCLEN", "O_RMTE", "O_CONTLEN", "O_HASCONTLEN", "O_HASBODY",
      "O_TRAILER", "O_NEEDDRAIN", "O_FINISHED", "O_HEADERSENT", "O_CORKED", "O_CB", "O_CB_N", "O_CBLEN", "O_CLOSED",
      "O_SOCKET", "O_HEADER", "O_HDRS", "O_HDRS_N", "O_KATIMEOUT", "O_ERRORED", "O_HWM", "O_MAXREQPERSOCK", "O_LFINISH",
      "O_LFINISH_N", "O_LCLOSE", "O_LCLOSE_N", "O_LPREFINISH", "O_LPREFINISH_N", "O_LDRAIN", "O_LDRAIN_N", "O_LERROR",
      "O_LERROR_N", "O_LUNPIPE", "O_LUNPIPE_N", "O_LTIMEOUT", "O_LTIMEOUT_N", "O_FIELDS", "R_REQ", "R_STATUS",
      "R_STATUSMSG", "R_SENT100", "R_EXPECTCONT", "R_CONN", "R_PENDCB", "R_PENDREASON", "C_AGENT", "C_METHOD", "C_PATH",
      "C_HOST", "C_PROTOCOL", "C_ENDED", "C_RES", "C_ABORTED", "C_TIMEOUTCB", "C_UPGRADEORCONNECT", "C_PARSER",
      "C_MAXHEADERS", "C_REUSED", "C_TIMEOUT", "C_ERROR", "C_PORT", "C_LRESPONSE", "C_LRESPONSE_N", "C_TLSO", "H_LREQ",
      "H_LREQ_N", "H_TIMEOUT", "H_KATIMEOUT", "H_KABUFFER", "H_REQTIMEOUT", "H_HDRTIMEOUT", "H_CHECKINTERVAL",
      "H_CHECKID", "H_REQUIREHOST", "H_JOINDUP", "H_MAXHEADERS", "H_MAXREQPERSOCK", "H_HALFOPEN", "H_CONNS",
      "H_CONNS_N", "K_SRV", "K_SOCK", "K_PARSER", "K_ONDATA", "K_ONEND", "K_ONCLOSE", "K_ONDRAIN", "K_OUT", "K_OUT_N",
      "K_IN", "K_IN_N", "K_OUTDATA", "K_KASET", "K_ONERROR", "K_ONTIMEOUT", "K_ONRESUME", "K_ONPAUSE", "K_RESCLOSE",
      "LL", "P_URL", "P_STATUSMSG", "P_FIELDS", "P_VALUES", "P_NFIELDS", "P_NVALUES", "P_HNREAD", "P_HPAIRS",
      "P_MAXHDR", "P_HDRSDONE", "P_FLUSHED", "P_LASTSTART", "P_GOTEXC", "P_CHUNKEXT", "P_CONNS", "P_INALL",
      "P_INACTIVE", "P_JSHDRS", "P_JSHDRS_N", "P_JSURL", "P_SOCK", "P_INCOMING", "P_OUTGOING", "P_MAXPAIRS",
      "P_CONSUMED", "P_CONN", "P_JOINDUP", "P_FREED", "P_SEQ", "P_CURBUF", "P_ONEXECUTE", "P_DRAINS", "P_FIELDS_COUNT",
      "A_KEEPALIVE", "A_KAMSECS", "A_MAXSOCKETS", "A_MAXFREE", "A_MAXTOTAL", "A_TOTAL", "A_FIFO", "A_TIMEOUT",
      "A_DEFPORT", "A_PROTOCOL", "A_NODELAY", "A_KABUFFER", "A_REQUESTS", "A_REQUESTS_N", "A_SOCKETS", "A_FREE",
      "A_FREE_N", "A_OPTPORT", "A_SECURE", "A_HASOPTPORT", "M_NAME", "M_ARR", "M_N", "D_STR", "D_BYTES", "D_ENC",
      "D_CB", "E_KEY", "E_NAME", "E_VAL", "V_KIND", "V_STR", "V_NUM", "V_ARR", "V_ARR_N",
    ],
  },
  encodings: {
    header: "The encodings node:http's writes take (Buffer's names; ENC_NONE =\n * undefined / null) and their names.",
    names: ["ENC_NONE", "ENC_UTF8", "ENC_LATIN1", "ENC_ASCII", "ENC_HEX", "ENC_BASE64", "ENC_BASE64URL", "ENC_UCS2", "ENC_NAMES"],
  },
  tables: {
    header: "Node's http tables: http.STATUS_CODES and llhttp's method names.",
    names: ["STATUS_CODES", "ALL_METHODS"],
  },
  lists: {
    header:
      "The listener lists on an http object (its owner struct, array and\n" +
      " * count fields, and what one listener takes).",
    names: ["HList", "HL"],
  },
  env: {
    header: "The internal closures' environment: its field indices and the\n * shapes of its fields and values.",
    names: ["T_A", "T_B", "T_C", "T_D", "T_N", "T_X", "Env", "Parts"],
  },
};

const TEST_BLOCK = `describe("the HttpBuilder's parts", () => {
  const httpParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts http.ts installs", () => {
    const listed = httpParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(HttpBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on HttpBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of httpParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(HttpBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, \`\${name}.\${key}\`).toBe(own.get);
          expect(d?.set, \`\${name}.\${key}\`).toBeUndefined();
        } else expect(d?.value, \`\${name}.\${key}\`).toBe(own?.value);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an HttpBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof HttpBuilder>[0];
    const deps = {} as ConstructorParameters<typeof HttpBuilder>[1];
    const hb = new HttpBuilder(mb, deps);
    const names = installedPartMethods(HttpBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(hb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(hb, "fns")).toBe(true);
    expect(Object.hasOwn(hb, "globalsField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* HttpBuilder's methods that live in part files (httpb/, assembler/install-part.ts). */",
  testImports: ['import { HttpBuilder } from "../src/backend/wasm/http.js";'],
  testBlock: TEST_BLOCK,
};

// The two steps; if the second refuses, the files the first wrote get
// their text back and the modules it created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, detachedDocs: DETACHED_DOCS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}
