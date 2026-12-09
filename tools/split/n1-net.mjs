#!/usr/bin/env node
/* Unit N1: backend/wasm/net.ts (7,438 lines, almost all of it class
 * NetBuilder, node:net's Server and Socket over WasmGC) is split into
 * parts under backend/wasm/netb/, the partial-class pattern of the
 * Assembler, DynBuilder, StreamBuilder, JsonBuilder and InspectBuilder
 * splits (assembler/install-part.ts). Two steps, each refusing before it
 * writes:
 *
 *   1. net.ts's top-level declarations other than the class move verbatim
 *      (lib/decls-to-modules.mjs): the NetDeps interface and its hooks to
 *      netb/deps.ts, netCall's ops and evPoll's kinds to netb/abi.ts, the
 *      Readable / Writable state bits to netb/bits.ts, the $sock / $srv /
 *      tick field indices to netb/layout.ts, the listener lists to
 *      netb/lists.ts, and the Fn builder to netb/fn.ts. A part cannot
 *      import a value from net.ts (net.ts imports the parts: a cycle), so
 *      the consts the methods read must live elsewhere first. Every
 *      importer of a moved name imports it from its new module.
 *   2. The methods, and the get-only accessors, move into parts
 *      (lib/method-move-unit.mjs with NetBuilder's host and `init`, its
 *      first unit): `private` comes off what stays, the parts are
 *      installed after the class and listed in wasm-install-part.test.ts,
 *      with the check that a real NetBuilder has no field hiding a part
 *      method.
 *
 * What stays in net.ts: its header (the design of the node:net port), the
 * fields, the constructor, and the installPart calls.
 *
 * Comments elsewhere that name net.ts for a moved method or declaration
 * are repointed to its new file (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/n1-net.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { PARTS, REPOINTS } from "./n1-net-parts.mjs";

const TAG = "n1";
const HOST = {
  src: join(WASM, "net.ts"),
  out: join(WASM, "netb"),
  className: "NetBuilder",
  listStart: "  const netParts: [string, object][] = [\n",
};

const DECLS = {
  deps: {
    header:
      "What net.ts's NetBuilder needs from the module it builds into:\n" +
      " * NetDeps (the emitter's strings, closures, errors, ticks and host\n" +
      " * imports) and the hooks an http, TLS or dgram module adds.",
    names: ["NetDeps", "NetTlsHooks", "NetDgramHooks", "NetHttpHooks"],
  },
  abi: {
    header:
      "node:net's host ABI (abi.ts): netCall's ops, evPoll's net kinds\n" +
      " * (the TLS kinds included), an event record's header and the poll\n" +
      " * buffer's first capacity.",
    names: [
      "OP_LISTEN", "OP_CONNECT", "OP_READ_START", "OP_READ_STOP", "OP_WRITE", "OP_SHUTDOWN", "OP_CLOSE", "OP_NODELAY",
      "OP_RESOLVE", "SRC_NET", "EV_ACCEPT", "EV_CONNECT", "EV_DATA", "EV_EOF", "EV_READ_ERROR", "EV_WRITE_DONE",
      "EV_RESOLVE_DONE", "EV_ACCEPT_ERROR", "EV_SECURE", "EV_TLS_ERROR", "EV_HEADER_BYTES", "EV_FIRST_CAPACITY",
      "HOST_FAILURE",
    ],
  },
  bits: {
    header:
      "A net.Socket's Readable and Writable state bits (Node's own names,\n" +
      " * from lib/internal/streams/readable.js and writable.js).",
    names: [
      "kFlowing", "kHasFlowing", "kPaused", "kHasPaused", "kReading", "kSync", "kEnded", "kEndEmitted", "kNeedReadable",
      "kEmittedReadable", "kReadingMore", "kResumeScheduled", "kDataListening", "kDestroyed", "kErrored",
      "kErrorEmitted", "kCloseEmitted", "kClosed", "wEnding", "wEnded", "wFinished", "wWriting", "wSync",
      "wExpectWriteCb", "wBuffered", "wNeedDrain", "wAfterWritePending", "wAfterWriteTickInfo", "wPrefinished",
      "wFinalCalled", "wOnFinished", "wBufferProcessing", "wAllNoop", "wCorked",
    ],
  },
  layout: {
    header:
      "The field indices of node:net's structs: $sock (a net.Socket, the\n" +
      " * http module's extra fields included), $srv (a net.Server) and the\n" +
      " * tick environment, the subsets http.ts reads, and the eq heap type.",
    names: [
      "EQ_HEAP", "EQ_REF",
      "S_H", "S_RS", "S_WS", "S_RLEN", "S_RBUF", "S_RHEAD", "S_RN", "S_WLEN", "S_WRITELEN", "S_WRITECB", "S_PENDINGCB",
      "S_WBUF", "S_WBUFIDX", "S_WBUFN", "S_ATI", "S_ONFIN", "S_ONFIN_N", "S_RERR", "S_WERR", "S_CONNECTING", "S_SERVER",
      "S_WAF", "S_PEND", "S_DISPATCHED", "S_NODELAY", "S_PEER_ADDR", "S_PEER_PORT", "S_PEER_FAMILY", "S_PEER_CACHED",
      "S_READING", "S_HOST", "S_PORT", "S_ADDRS", "S_FAMS", "S_ADDR_N", "S_ADDR_CUR", "S_ERR_FIRST", "S_ERR_N",
      "S_ATT_ADDR", "S_ATT_FAMILY", "S_WPEND", "S_SPEND", "S_HAS_HANDLE", "S_MULTI", "S_LDATA", "S_LDATA_N", "S_LEND",
      "S_LEND_N", "S_LCLOSE", "S_LCLOSE_N", "S_LERROR", "S_LERROR_N", "S_LCONNECT", "S_LCONNECT_N", "S_LFINISH",
      "S_LFINISH_N", "S_LOOKUP", "S_CORKED", "S_UNREF", "S_TMO", "S_TIMEOUT", "S_HTTPMSG", "S_PARSER", "S_CONSUMED",
      "S_HPAUSED", "S_HADERR", "S_HALFOPEN", "S_KEEPALIVE", "S_LWQS", "S_LDRAIN", "S_LDRAIN_N", "S_LTIMEOUT",
      "S_LTIMEOUT_N", "S_LPAUSE", "S_LPAUSE_N", "S_LRESUME", "S_LRESUME_N", "S_LFREE", "S_LFREE_N", "S_LAGENTRM",
      "S_LAGENTRM_N", "S_HCLI", "S_FREEGUARD", "NET_SOCK_HTTP",
      "V_H", "V_CONNS", "V_LID", "V_PORT", "V_FAMILY", "V_ADDR", "V_OVERRIDE", "V_LCONN", "V_LCONN_N", "V_LLISTENING",
      "V_LLISTENING_N", "V_LCLOSE", "V_LCLOSE_N", "V_LERROR", "V_LERROR_N", "V_LOOKUP_PORT", "V_LOOKUP_LID", "V_LOOKUP",
      "V_FLAGS", "V_HTTP", "V_HALFOPEN", "V_NODELAY", "NET_SRV_HTTP",
      "T_SOCK", "T_SRV", "T_ERR", "T_X", "T_N",
    ],
  },
  lists: {
    header:
      "The listener lists on a socket or server (their array and count\n" +
      " * fields and what one listener takes), and the set http.ts and the\n" +
      " * Assembler's net parts name.",
    names: [
      "ListSpec", "L_DATA", "L_END", "L_CLOSE", "L_ERROR", "L_CONNECT", "L_FINISH", "LV_CONN", "LV_LISTENING",
      "LV_CLOSE", "LV_ERROR", "L_DRAIN", "L_TIMEOUT", "L_PAUSE", "L_RESUME", "L_FREE", "L_AGENTRM", "NET_LISTS",
      "NetList",
    ],
  },
  fn: {
    header: "One wasm function under construction for NetBuilder (netb/plumbing.ts's\n * fn): its Code and its extra locals.",
    names: ["Fn"],
  },
};

const TEST_BLOCK = `describe("the NetBuilder's parts", () => {
  const netParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts net.ts installs", () => {
    const listed = netParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(NetBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on NetBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of netParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(NetBuilder.prototype, key);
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
  test("a NetBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof NetBuilder>[0];
    const deps = {} as ConstructorParameters<typeof NetBuilder>[1];
    const nb = new NetBuilder(mb, deps);
    const names = installedPartMethods(NetBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(nb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(nb, "fns")).toBe(true);
    expect(Object.hasOwn(nb, "globalsField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* NetBuilder's methods that live in part files (netb/, assembler/install-part.ts). */",
  testImports: ['import { NetBuilder } from "../src/backend/wasm/net.js";'],
  testBlock: TEST_BLOCK,
};

// The two steps; if the second refuses, the files the first wrote get
// their text back and the modules it created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}
