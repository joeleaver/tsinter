/* mapTypeInner's Node module mappers (map-type.ts): handles and records of
 * fs/net/tls/child_process, then streams, http and Promise. */
import * as ts from "../ts7/adapter.js";
import {
  type IrType,
  bytesOf,
  DYN,
  PROCSTREAM_T,
  RUNTIME_STREAM_CLASSES,
  STRING,
  VOID,
} from "../../ir/nodes.js";
import { isNodeTypesPath } from "../program.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { READABLE_OF_STRINGS, isDeclaredInAmbientModule, isDeclaredInAmbientNamespace } from "./provenance.js";
import { canFulfilThenable, thenableSlot } from "./thenable-slot.js";
import { withUndefinedArm } from "./type-queries.js";
import { mapType } from "./map-type.js";

/** Node module types held as handles or records: Buffer, URL and
 * URLSearchParams, fs, child_process, net, tls, FSWatcher, FileHandle and the
 * piped child-output stream. */
export function mapNodeHandleType(
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  psym: ts.Symbol | undefined,
): IrType | null | undefined {
  // Node's Buffer IS a Uint8Array subclass — ONE runtime representation
  // (the u8 bytes kind). Declared `interface Buffer` by the shipped
  // fallback and by @types/node (whose NonSharedBuffer alias resolves to
  // the same symbol); provenance-checked like URL.
  if (
    psym?.name === "Buffer" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return bytesOf("u8");
  }
  // URL: the WHATWG URL instance type — declared as a global `interface
  // URL` (the shipped fallback, and @types/node's globals) AND as `class
  // URL` in @types/node's "url" module (`new URL(x)` types as the class's
  // instance type). Provenance, not the name: a user's own URL maps as a
  // record/class like any other.
  if (
    psym?.name === "URL" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "url" };
  }
  // URLSearchParams: the WHATWG live query view — declared as a global
  // interface by the shipped fallback and by @types/node (plus `class
  // URLSearchParams` in the "url" module). Provenance-checked like URL.
  if (
    psym?.name === "URLSearchParams" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "searchParams" };
  }
  // fs.Stats: @types/node's `class Stats` (module "fs") or the fallback
  // declarations' interface. Provenance-checked like URL.
  if (
    (psym?.name === "Stats" || psym?.name === "BigIntStats") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "stats" };
  }
  // child_process.SpawnSyncReturns: @types/node's generic interface (the
  // Buffer/string split is re-checked at the stdout/stderr READ — status
  // reads work either way) or the fallback declarations' plain interface.
  // Provenance-checked like Stats.
  if (
    psym?.name === "SpawnSyncReturns" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "spawnRes" };
  }
  // child_process.ChildProcess: @types/node's class or the fallback
  // declarations' interface. Provenance-checked like Stats.
  if (
    psym?.name === "ChildProcess" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "child" };
  }
  // net.Server / net.Socket: @types/node's classes or the fallback
  // declarations' interfaces. The NAME is ambiguous across builtin
  // modules (http.Server, tls.Socket share it), so the provenance check
  // adds the ENCLOSING AMBIENT MODULE: both @types/node and the fallback
  // declare these inside `declare module "net"` — a declaration outside
  // that module (http's Server) stays unmapped and fences at its use
  // site.
  if (
    (psym?.name === "Server" || psym?.name === "Socket" || psym?.name === "TLSSocket") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        (isDeclaredInAmbientModule(d, "net") ||
          // http.Server extends net.Server in @types/node — and tls.Server
          // / https.Server extend it transitively: same lowered surface
          // (listen/close/address/'error'), same handle kind. tls.TLSSocket
          // extends net.Socket the same way: post-handshake it IS a net
          // socket to every lowered member.
          (psym.name === "Server" &&
            (isDeclaredInAmbientModule(d, "http") ||
              isDeclaredInAmbientModule(d, "tls") ||
              isDeclaredInAmbientModule(d, "https"))) ||
          (psym.name === "TLSSocket" && isDeclaredInAmbientModule(d, "tls"))),
    )
  ) {
    return psym.name === "Server" ? { kind: "netServer" } : { kind: "netSocket" };
  }
  // tls.SecureContext: the opaque parsed-cert/key handle SNI callbacks
  // answer with (tls.createSecureContext({ cert, key }) mints it; the TLS
  // server's handshake consumes it). Module-checked like net.Server —
  // @types/node declares `interface SecureContext` inside `declare module
  // "tls"`, and the shipped fallback mirrors it.
  if (
    psym?.name === "SecureContext" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "tls"),
    )
  ) {
    return { kind: "secureCtx" };
  }
  // fs.FSWatcher: the fs.watch handle. Module-checked like
  // net.Server — @types/node declares `interface FSWatcher extends
  // EventEmitter` inside `declare module "fs"`, and the shipped fallback
  // mirrors it.
  if (
    psym?.name === "FSWatcher" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "fs"),
    )
  ) {
    return { kind: "fsWatcher" };
  }
  // fs/promises FileHandle: @types/node's interface (module "fs/promises")
  // or the fallback declarations'. Provenance-checked like Stats.
  if (
    psym?.name === "FileHandle" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "fileHandle" };
  }
  // The piped child-output stream, under BOTH spellings @types/node uses
  // for it: stream.Readable (ChildProcess.stdout's declared type — the
  // class inside `declare module "stream"`) and NodeJS.ReadableStream
  // (the global-namespace interface real code writes in its own
  // signatures — the portless prefixStream/NgrokChildProcess idiom). In
  // a static program every value of either type ARISES from
  // child.stdout/stderr — anything else producing one fences at its
  // producing site. The NodeJS namespace check keeps the web
  // ReadableStream (undici-types' whatwg stream, generic, no ambient
  // namespace) unmapped.
  // The process output streams as first-class VALUES, under the two
  // spellings @types/node uses: tty.WriteStream (process.stdout's own
  // intersection base — `WriteStream & { fd: 1 }` resolves through the
  // handle-refinement path below) and NodeJS.WritableStream (the
  // global-namespace interface real code writes in its own signatures —
  // prefixStream's `output` param). The representation is the raw fd
  // scalar; the lowered surface is write(string).
  if (
    (psym?.name === "WriteStream" &&
      checker.declarationsOf(psym).some(
        (d) =>
          (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientModule(d, "tty"),
      )) ||
    (psym?.name === "WritableStream" &&
      checker.declarationsOf(psym).some(
        (d) =>
          ts.isInterfaceDeclaration(d) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientNamespace(d, "NodeJS"),
      ))
  ) {
    return PROCSTREAM_T;
  }
  return undefined;
}

/** The node:stream classes, dgram, node:test's context, ErrnoException, http,
 * http2, ProcessEnv and Promise. */
export function mapNodeStreamType(
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  widened: ts.Type,
  psym: ts.Symbol | undefined,
  isStdlibInterface: (name: string) => boolean,
): IrType | null | undefined {
  // The static node:stream classes (the shipped fallback declarations —
  // NOT @types/node, whose stream.Readable also types child stdio; under
  // @types/node the childStream mapping below keeps priority and the
  // static stream classes stand down). Checked BEFORE the childStream
  // branch: the fallback's Readable must map to the runtime class, and
  // under the fallback child.stdout is NodeJS.ReadableStream (its own
  // branch below), so the two never collide.
  for (const [irName, rec] of RUNTIME_STREAM_CLASSES) {
    if (
      psym?.name === rec.lib &&
      checker.declarationsOf(psym).some(
        (d) =>
          ts.isClassDeclaration(d) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          !isNodeTypesPath(d.getSourceFile().fileName) &&
          isDeclaredInAmbientModule(d, "stream"),
      )
    ) {
      return { kind: "object", className: irName };
    }
  }
  // Readable.from over strings: the same class, its read() typed for them.
  if (
    psym?.name === READABLE_OF_STRINGS &&
    checker.declarationsOf(psym).some(
      (d) =>
        ts.isInterfaceDeclaration(d) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        !isNodeTypesPath(d.getSourceFile().fileName) &&
        isDeclaredInAmbientModule(d, "stream"),
    )
  ) {
    return { kind: "object", className: "%Readable" };
  }
  if (
    (psym?.name === "Readable" &&
      checker.declarationsOf(psym).some(
        (d) =>
          (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientModule(d, "stream"),
      )) ||
    (psym?.name === "ReadableStream" &&
      checker.declarationsOf(psym).some(
        (d) =>
          ts.isInterfaceDeclaration(d) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientNamespace(d, "NodeJS"),
      ))
  ) {
    return { kind: "childStream" };
  }
  // dgram.Socket: the same ambiguous "Socket" name disambiguated by its
  // enclosing ambient module — @types/node's `class Socket extends
  // EventEmitter` and the fallback declarations' interface both live
  // inside `declare module "dgram"`.
  if (
    psym?.name === "Socket" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "dgram"),
    )
  ) {
    return { kind: "dgramSocket" };
  }
  // node:test's TestContext — the test-body parameter (`test('x', (t) =>
  // ...)`). @types/node's `class TestContext` and the fallback
  // declarations' interface both live inside `declare module "node:test"`
  // (isDeclaredInAmbientModule answers for both spellings).
  if (
    psym?.name === "TestContext" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "test"),
    )
  ) {
    return { kind: "testCtx" };
  }
  // NodeJS.ErrnoException: @types/node's `interface ErrnoException extends
  // Error` (dns/fs callback error types). It IS an Error at runtime — map
  // it to the runtime %Error hierarchy like the lib Error interfaces
  // (mapRuntimeClassType); the optional errno/code/path/syscall extras fence per member
  // (the .stack stance). Provenance-checked like the rest.
  if (
    psym?.name === "ErrnoException" &&
    checker.declarationsOf(psym).some(
      (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "object", className: "%Error" };
  }
  // http.Agent / https.Agent — the Agent VALUE is a checked-dynamic
  // handle (new http.Agent lowers to the dyn handle whose members
  // dispatch through the handle ops), so the TYPE maps to dyn: a typed
  // binding, parameter, or field carrying an Agent stays usable instead
  // of fencing at the declaration. Module-checked like the rest (https'
  // Agent extends http's; both live in their ambient modules).
  if (
    psym?.name === "Agent" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        (isDeclaredInAmbientModule(d, "http") || isDeclaredInAmbientModule(d, "https")),
    )
  ) {
    return { kind: "dyn" };
  }
  // http.IncomingMessage / http.ServerResponse — module-checked like
  // net.Server (the names repeat nowhere today, but provenance stays the
  // rule).
  if (
    (psym?.name === "IncomingMessage" || psym?.name === "ServerResponse") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "http"),
    )
  ) {
    return psym.name === "IncomingMessage" ? { kind: "httpReq" } : { kind: "httpRes" };
  }
  // http2's compatibility surface (the allowHTTP1 lowering): the secure
  // server IS a net server (listen/close/address/emit ride the same
  // handle), and Http2ServerRequest/Response ARE the http req/res kinds —
  // every connection the lowering accepts is HTTP/1.1, exactly the case
  // where Node hands the compatibility objects the http.IncomingMessage /
  // ServerResponse surface. h2-only members (stream, session) fence per
  // member at their use sites (lowering/server/property.ts). Module-checked like the
  // rest.
  if (
    (psym?.name === "Http2SecureServer" ||
      psym?.name === "Http2ServerRequest" ||
      psym?.name === "Http2ServerResponse") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "http2"),
    )
  ) {
    return psym.name === "Http2SecureServer"
      ? { kind: "netServer" }
      : psym.name === "Http2ServerRequest"
        ? { kind: "httpReq" }
        : { kind: "httpRes" };
  }
  // The REAL h2 surface (scr_http2.c): the h2c server is a net server
  // like the secure one; sessions and streams are first-class handle
  // kinds (client and server flavors share a kind — the runtime handle
  // carries the role). Module-checked like the rest.
  if (
    (psym?.name === "Http2Server" || psym?.name === "Http2Session" ||
      psym?.name === "ClientHttp2Session" || psym?.name === "ServerHttp2Session" ||
      psym?.name === "ClientHttp2Stream" || psym?.name === "ServerHttp2Stream") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "http2"),
    )
  ) {
    return psym.name === "Http2Server"
      ? { kind: "netServer" }
      : psym.name === "ClientHttp2Stream" || psym.name === "ServerHttp2Stream"
        ? { kind: "http2Stream" }
        : { kind: "http2Session" };
  }
  // http.ClientRequest (http.request/http.get results) — module-checked
  // like IncomingMessage.
  if (
    psym?.name === "ClientRequest" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "http"),
    )
  ) {
    return { kind: "httpClientReq" };
  }
  // NodeJS.ProcessEnv: @types/node's interface (Dict<string> plus a TZ?
  // member) maps to the PURE index-signature shape it structurally is —
  // `{ [k: string]: string | undefined }` (TZ is just another
  // string-or-undefined key and reads through the overflow like the rest).
  // What makes `process.env` as a VALUE representable (the snapshot
  // record) and ProcessEnv-typed parameters mappable. The fallback
  // declarations' anonymous env type takes the pureIndexShape path of the record mapping
  // and interns the SAME shape.
  if (
    psym?.name === "ProcessEnv" &&
    checker.declarationsOf(psym).some(
      (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    const value = withUndefinedArm(STRING, ctx.unions);
    if (!value) return null;
    return { kind: "record", shapeId: ctx.shapes.intern([], false, value, []) };
  }
  // Promise<T>: a reference to the lib Promise interface. The inner type
  // maps recursively; promise-of-unmappable stays unmappable.
  // child_process.PromiseWithChild<T> (the promisified exec family's
  // result) is the same promise: its extra `child` member has no lowering
  // and fences where it is read.
  if (
    isStdlibInterface("Promise") ||
    (psym?.name === "PromiseWithChild" &&
      checker.declarationsOf(psym).some(
        (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()) && isDeclaredInAmbientModule(d, "child_process"),
      ))
  ) {
    const arg = checker.getTypeArguments(widened as ts.TypeReference)[0];
    if (!arg) return null;
    // Promise<never> — a throw-only async function's inference. Like sync
    // `never` in return position (declaredReturnType), the honest reading
    // is "void with a stronger guarantee": the promise only ever rejects,
    // so no await can observe a fulfillment value. `never` VALUES outside
    // a promise stay unmapped.
    if (arg.flags & ts.TypeFlags.Never) return { kind: "promise", inner: VOID };
    // Promise<any> in a STATIC build (untyped JS entries: `new
    // Promise((resolve) => ...)` infers any): the settled value rides the
    // dyn arm exactly like Promise<unknown> — every use of the awaited
    // value is checked-dynamic, the same honesty `unknown` gets. Dynamic
    // builds keep the jsval mapping below (an engine promise is one
    // handle).
    if (arg.flags & ts.TypeFlags.Any && !ctx.dynamic) return { kind: "promise", inner: DYN };
    const inner = mapType(arg, ctx);
    if (!inner) return null;
    return { kind: "promise", inner };
  }
  // PromiseLike<T>: a promise or a hand-written thenable (thenable-slot.ts).
  if (isStdlibInterface("PromiseLike")) {
    const arg = checker.getTypeArguments(widened as ts.TypeReference)[0];
    const inner = arg === undefined ? null : mapType(arg, ctx);
    if (inner === null || !canFulfilThenable(inner)) return null;
    return thenableSlot(ctx, inner).union;
  }
  return undefined;
}
