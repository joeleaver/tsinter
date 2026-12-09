/* Unit SV1's comment repoints (tools/split/sv1-lower-server.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-server.ts names the module now holding the code it
 * means (`server/<module>.ts` from inside frontend/lowering/,
 * `lowering/server/<module>.ts` from elsewhere), or the `server/`
 * directory when it means the whole spoke. Dated design docs,
 * SEMANTICS.md's site lists and earlier units' codemods are left as
 * written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const BACKEND = "packages/compiler/src/backend/wasm";

export const REPOINTS = [
  [`${BACKEND}/assembler/expr/libcall/errors-regex.ts`, "reachable here; lower-server.ts's two call sites",
    "reachable here; lowering/server/net-module.ts's two call sites"],
  [`${BACKEND}/assembler/expr/libcall/errors-regex.ts`, "compiler-resolved by lower-server.ts's",
    "compiler-resolved by lowering/server/'s"],
  [`${LOWERING}/builtins/exec-file.ts`, "(lower-server.ts's registry)", "(server/client-fn.ts's registry)"],
  [`${LOWERING}/calls/call-inner.ts`, "per-member fence in lower-server.ts instead)",
    "per-member fence in server/property.ts instead)"],
  [`${LOWERING}/calls/call-inner.ts`, "The server-surface spoke (lower-server.ts) owns",
    "The server-surface spoke (server/net-module.ts) owns"],
  [`${LOWERING}/classes/new.ts`, "routed to lower-server ahead", "routed to server/http-server.ts ahead"],
  [`${LOWERING}/classes/new.ts`, "handle (lower-server):", "handle (server/http-server.ts):"],
  [`${LOWERING}/exprs/instanceof.ts`, "narrowing (lower-server.ts):", "narrowing (server/http-req.ts):"],
  [`${LOWERING}/lower-dgram.ts`, " * like lower-server.ts): module-function", " * like server/): module-function"],
  [`${LOWERING}/lower-dgram.ts`, "the lower-server stance.", "the server/ stance."],
  [`${LOWERING}/lower-dgram.ts`, "The lower-server helper's shape,", "The server/shared.ts helper's shape,"],
  [`${LOWERING}/lower-dgram.ts`, "the lower-server listen-callback precedent.",
    "the server/net-server.ts listen-callback precedent."],
  [`${LOWERING}/lower-emitter.ts`, " * lower-server.ts): every", " * server/): every"],
  [`${LOWERING}/lowerer.ts`, "The server-surface spoke (lower-server.ts): net",
    "The server-surface spoke (server/): net"],
  [`${LOWERING}/stmts/expr-statement.ts`, "(routed to lower-server;", "(routed to server/net-server.ts;"],
  [`${LOWERING}/surfaces.ts`, "(lower-server.ts — every call shape", "(server/ — every call shape"],
  [`${LOWERING}/surfaces.ts`, "  // in lower-server.ts).", "  // in server/)."],
  ["packages/compiler/src/frontend/types.ts", "use sites (lower-server.ts).",
    "use sites (lowering/server/property.ts)."],
];
