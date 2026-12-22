/* Property reads the lowering answers itself (lowerIntrinsicProperty). */
import { lowerFileHandleProperty } from "../lower-filehandle.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  ARRAYBUFFER_T,
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrType,
  JSVAL,
  NULL_T,
  SEARCH_PARAMS_T,
  STRING,
  UNDEFINED_T,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { ARRAY_METHODS, MAP_METHODS, SET_METHODS, STR_METHODS } from "../surfaces/methods.js";
import { ISLAND_SURFACE } from "../surfaces/island.js";
import { isChildSurfaceMember } from "../surfaces/provenance.js";
import { neverTaintedJsType } from "../binding-types.js";
import { own } from "../own.js";
import { typedCtorOfStatic } from "../typed-ctor-value.js";
import { lowerRegexMemberRead } from "../regex/members.js";
import { lowerBigIntStatsProperty } from "../lower-bigint.js";
import { undefRecvGuardFor } from "./undef-guards.js";
import { splitStreamText } from "../stream/text-buffer.js";

/** Property access on a string or array receiver: `.length` lowers to the
   * matching intrinsic; a bare method reference (`const f = s.slice` — a
   * function value) is rejected with a specific message. Returns null for
   * other receivers (the generic property-access rejection applies). Both
   * the receiver type AND the ambient-file provenance of the member are
   * verified — the name alone proves nothing. */
  export function lowerIntrinsicProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    if (L.chainBlocked(expr)) return null;
    // A never-tainted JS receiver type lowered checked-dynamic
    // (neverTaintedJsType — `cmd.length` on `const cmd = ['pwd', []]`):
    // stand down so the dyn keyed read below the chain answers, instead
    // of an array libCall over a dyn receiver hitting the boundary fence.
    let kind = neverTaintedJsType(L, expr.expression, L.typeOf(expr.expression))
      ? undefined
      : L.mapTypeOf(L.typeOf(expr.expression))?.kind;
    // A checker-`any[]` receiver (the readonly-array Array.isArray quirk)
    // whose VALUE lowers to a real static array (maybeNarrow's isArray
    // bridge): `.length` and friends ride the array path on the lowered
    // value (re-lowering is pure IR construction).
    if (kind === undefined && L.checkerAnyArray(expr.expression)) {
      const probe = L.lowerExpr(expr.expression);
      if (probe.type.kind === "array") kind = "array";
    }
    if (kind === "fileHandle") return ts.isCallExpression(expr.parent) && expr.parent.expression === expr ? null : lowerFileHandleProperty(L, expr);
    if (kind !== "string" && kind !== "array" && kind !== "map" && kind !== "set" && kind !== "f64" && kind !== "regex" && kind !== "url" && kind !== "searchParams" && kind !== "stats" && kind !== "spawnRes" && kind !== "child" && kind !== "bytes" && kind !== "arraybuffer" && kind !== "symbol") {
      return null;
    }
    // child receivers also admit the user's own child-shaped interface
    // members (the NgrokChildProcess duck rule — see isChildSurfaceMember).
    // The EMPTY tuple `[]` rides the array REPRESENTATION (types.ts), but
    // its `length` member is the tuple's own synthesized property, not
    // Array.prototype's — provenance alone would refuse it. It reads the
    // runtime length (always 0) through the array intrinsic like any other
    // array; non-empty tuples never reach here (they map to records and
    // fold their arity constant on the record path).
    const tupleLengthOnArray =
      kind === "array" &&
      expr.name.text === "length" &&
      L.checker.isTupleType(L.checker.getBaseTypeOfLiteralType(L.typeOf(expr.expression)));
    if (kind === "child" ? !isChildSurfaceMember(L, expr) : !tupleLengthOnArray && !L.isStdlibMember(expr)) return null;
    const name = expr.name.text;
    if (kind === "child") {
      const loc = locOf(expr);
      // The lifecycle reads, Node's exact shapes (SEMANTICS.md pins the
      // matrix): pid is `number | undefined` (undefined = spawn failure),
      // exitCode `number | null` (null while running and after a signal
      // death; -errno once a spawn failure settled), killed the
      // sent-a-signal flag. The unions build type-directedly in the
      // backend (the spawnRes.status pattern); a checker-narrowed read
      // extracts through maybeNarrow like any union member.
      if (name === "pid") {
        const receiver = L.lowerExpr(expr.expression);
        const type: IrType = { kind: "union", unionId: L.unions.intern([F64, UNDEFINED_T]) };
        return { kind: "libCall", fn: "child.pid", args: [receiver], type, loc };
      }
      if (name === "exitCode") {
        const receiver = L.lowerExpr(expr.expression);
        const type: IrType = { kind: "union", unionId: L.unions.intern([F64, NULL_T]) };
        return { kind: "libCall", fn: "child.exitCode", args: [receiver], type, loc };
      }
      if (name === "killed") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: "child.killed", args: [receiver], type: BOOL, loc };
      }
      // signalCode: the terminating signal's name (`Signals | null`, a
      // string | null union here) once a signal death was delivered.
      if (name === "signalCode") {
        const receiver = L.lowerExpr(expr.expression);
        const type: IrType = { kind: "union", unionId: L.unions.intern([STRING, NULL_T]) };
        return L.maybeNarrow({ kind: "libCall", fn: "child.signalCode", args: [receiver], type, loc }, expr);
      }
      if (name === "on" || name === "once" || name === "kill" || name === "unref") {
        L.unsupported("SC1090", expr, `child methods as values (call '${name}' directly)`);
      }
      L.noLowering(
        `ChildProcess.${name}`,
        expr,
        "on(\"exit\" | \"error\", cb), once(\"exit\", cb), pid, exitCode, signalCode, killed, kill(signal?), and unref() are the supported ChildProcess members",
        L.checker.getSymbolAtLocation(expr.name),
      );
    }
    if (kind === "spawnRes") {
      // The spawnSync-result reads. status is the interned `number | null`
      // union (null = signal death or spawn failure); stdout/stderr are
      // the captured utf8 strings — under @types/node WITHOUT the
      // {encoding: "utf8"} options argument the checker types them Buffer,
      // which is re-fenced here (the call site already said so).
      const loc = locOf(expr);
      if (name === "status") {
        // Always the interned `number | null` union; a checker-NARROWED
        // read (`missing.status === null ? ... : ${missing.status}`)
        // bridges through maybeNarrow like any union read.
        const receiver = L.lowerExpr(expr.expression);
        const type: IrType = { kind: "union", unionId: L.unions.intern([F64, NULL_T]) };
        const read: IrExpr = { kind: "libCall", fn: "spawnRes.status", args: [receiver], type, loc };
        return L.maybeNarrow(read, expr);
      }
      if (name === "stdout" || name === "stderr") {
        if (L.mapTypeOf(L.typeOf(expr))?.kind !== "string") {
          L.noLowering(
            `spawnSync's ${name} without the "utf8" encoding`,
            expr,
            'Buffer captures are not representable — call spawnSync(cmd, args, { encoding: "utf8" }) so the outputs are strings',
          );
        }
        const receiver = L.lowerExpr(expr.expression);
        const fn = name === "stdout" ? "spawnRes.stdout" : "spawnRes.stderr";
        return { kind: "libCall", fn, args: [receiver], type: STRING, loc };
      }
      if (name === "error") {
        // Node's spawn-failure carrier: `Error | undefined` — a fresh
        // %Error ("spawnSync <file> ENOENT", `code` stamped) when the
        // spawn itself failed, the undefined arm otherwise. The libCall
        // always carries the interned union (the declared `error?: Error`),
        // and a checker-NARROWED read (`if (r.error) r.error.message`)
        // bridges through maybeNarrow like any union read.
        const receiver = L.lowerExpr(expr.expression);
        const type = L.withUndefinedArmOf({ kind: "object", className: "%Error" });
        if (!type) L.badType(expr, L.typeOf(expr));
        const read: IrExpr = { kind: "libCall", fn: "spawnRes.error", args: [receiver], type, loc };
        return L.maybeNarrow(read, expr);
      }
      L.noLowering(
        `SpawnSyncReturns.${name}`,
        expr,
        "status, stdout, stderr, and error are the supported spawnSync-result members",
        L.checker.getSymbolAtLocation(expr.name),
      );
    }
    if (kind === "stats") {
      const full = lowerBigIntStatsProperty(L, expr);
      if (full !== null) return full;
      if (name === "size") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: "stats.size", args: [receiver], type: F64, loc: locOf(expr) };
      }
      if (name === "isFile" || name === "isDirectory") {
        L.unsupported("SC1090", expr, `Stats methods as values (call '${name}' directly)`);
      }
      L.noLowering(
        `Stats.${name}`,
        expr,
        "isFile(), isDirectory(), and size are the supported Stats members",
        L.checker.getSymbolAtLocation(expr.name),
      );
    }
    if (kind === "symbol") {
      const loc = locOf(expr);
      // `.description`: the checker's `string | undefined` — undefined
      // exactly for the description-less Symbol()/Symbol(undefined) forms
      // (Symbol("") answers the EMPTY STRING arm, like Node). The interned
      // union builds in the backend from the runtime's +1-or-NULL answer
      // (the child.stdout pattern); a checker-narrowed read extracts
      // through maybeNarrow like any union member.
      if (name === "description") {
        const receiver = L.lowerExpr(expr.expression);
        const type: IrType = { kind: "union", unionId: L.unions.intern([STRING, UNDEFINED_T]) };
        return { kind: "libCall", fn: "sym.desc", args: [receiver], type, loc };
      }
      if (name === "toString" || name === "valueOf") {
        L.unsupported("SC1090", expr, `symbol methods as values (call '${name}' directly)`);
      }
      L.noLowering(
        `Symbol.prototype.${name}`,
        expr,
        "description and toString() are the supported symbol members",
        L.checker.getSymbolAtLocation(expr.name),
      );
    }
    if (kind === "url") {
      // The supported URL getters. Everything else the lib declares
      // (searchParams, setters-as-reads, ...) fences with the
      // member-qualified name and the supported list. `host` is the WHATWG
      // serialization: lowercased hostname, `:port` appended exactly when
      // a non-default port is present (scr_url_host — Node-exact,
      // opaque-path URLs answer ""); `hostname` is the stored port-less
      // host field verbatim (Node would keep IPv6 brackets here, but the
      // parser rejects IPv6 hosts — documented divergence — so the getter
      // never sees one).
      if (name === "username" || name === "password") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: name === "username" ? "url.username" : "url.password", args: [receiver], type: STRING, loc: locOf(expr) };
      }
      // port and origin (paperclip's stdlib batch 3; WasmGC lanes)
      if ((name === "port" || name === "origin") && L.sharedDynamic) {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: name === "port" ? "url.port" : "url.origin", args: [receiver], type: STRING, loc: locOf(expr) };
      }
      if (name === "protocol" || name === "pathname" || name === "href" || name === "host" || name === "hostname" || name === "search" || name === "hash") {
        const receiver = L.lowerExpr(expr.expression);
        const fn =
          name === "protocol"
            ? "url.protocol"
            : name === "pathname"
              ? "url.pathname"
              : name === "host"
                ? "url.host"
                : name === "hostname"
                  ? "url.hostname"
                  : name === "search"
                    ? "url.search"
                    : name === "hash"
                      ? "url.hash"
                      : "url.href";
        return { kind: "libCall", fn, args: [receiver], type: STRING, loc: locOf(expr) };
      }
      // `u.searchParams`: the LIVE cached view (one identity per URL —
      // mutations through it re-serialize into the URL's query, so href
      // reflects immediately; Node's binding exactly).
      if (name === "searchParams") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: "url.searchParams", args: [receiver], type: SEARCH_PARAMS_T, loc: locOf(expr) };
      }
      if (name === "toString" || name === "toJSON") {
        L.unsupported("SC1090", expr, `URL methods as values (call '${name}' directly)`);
      }
      L.noLowering(
        `URL.${name}`,
        expr,
        "protocol, pathname, href, host, hostname, username, password, search, hash, searchParams, and toString() are the supported URL members",
        L.checker.getSymbolAtLocation(expr.name),
      );
    }
    if (kind === "searchParams") {
      const SEARCH_PARAMS_METHODS = new Set(["get", "getAll", "set", "append", "delete", "has", "sort", "toString", "forEach", "keys", "values", "entries"]);
      // The one data property; every method lowers at its CALL
      // (lowerSearchParamsMethodCall) — bare method references fence.
      if (name === "size") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: "sp.size", args: [receiver], type: F64, loc: locOf(expr) };
      }
      if (SEARCH_PARAMS_METHODS.has(name)) {
        L.unsupported("SC1090", expr, `URLSearchParams methods as values (call '${name}' directly)`);
      }
      L.noLowering(
        `URLSearchParams.${name}`,
        expr,
        "get, getAll, set, append, delete, has, sort, size, toString(), forEach, and for-of iteration are the supported URLSearchParams members",
        L.checker.getSymbolAtLocation(expr.name),
      );
    }
    if (kind === "regex") {
      if (name === "source" || name === "flags") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "regexIntrinsic", method: name, receiver, args: [], type: STRING, loc: locOf(expr) };
      }
      if (name === "test") {
        L.unsupported("SC1090", expr, "regex methods as values (call 'test' directly)");
      }
      // Board #301: lastIndex and the flag accessors.
      return lowerRegexMemberRead(L, expr);
    }
    if (kind === "f64") {
      // The only ambient members on numbers are island-backed methods; a
      // bare reference has no value form regardless of --dynamic.
      if (own(ISLAND_SURFACE.number, name) !== undefined) {
        L.unsupported("SC1090", expr, `number methods as values (call '${name}' directly)`);
      }
      return null;
    }
    if (kind === "arraybuffer") {
      // ArrayBuffer members (docs/design/arraybuffer.md): byteLength reads;
      // slice is a call (containers/bytes-methods.ts). resizable/maxByteLength/detached
      // answer the fixed-length buffer's constants; resize/transfer keep
      // the member fence.
      const loc = locOf(expr);
      if (name === "byteLength") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: "ab.byteLength", args: [receiver], type: F64, loc };
      }
      if (name === "maxByteLength") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: "ab.byteLength", args: [receiver], type: F64, loc };
      }
      if (name === "resizable" || name === "detached") {
        const receiver = L.lowerExpr(expr.expression);
        return {
          kind: "seqExpr",
          stmts: [{ kind: "exprStmt", expr: receiver, loc }],
          result: { kind: "boolLit", value: false, type: BOOL, loc },
          type: BOOL,
          loc,
        };
      }
      if (name === "slice") L.unsupported("SC1090", expr, "ArrayBuffer methods as values (call 'slice' directly)");
      return null;
    }
    if (kind === "bytes") {
      const loc = locOf(expr);
      if (name === "length" || name === "byteLength") {
        const receiver = L.lowerExpr(expr.expression);
        // An island handle behind a typed-array .d.ts surface: the engine
        // property read, exiting at the declared number type (the array
        // .length rule). Chain-handled reads stay jsval.
        if (receiver.type.kind === "jsval") {
          const read: IrExpr = { kind: "jsOp", op: "getProp", name, args: [receiver], type: JSVAL, loc };
          if (expr.questionDotToken) return read;
          return { kind: "jsExit", value: read, type: F64, loc };
        }
        const ofBytes = (r: IrExpr): IrExpr => ({ kind: "bytesIntrinsic", method: name, receiver: r, args: [], type: F64, loc });
        if (name === "byteLength") return ofBytes(receiver);
        return splitStreamText(L, receiver, loc, (s) => ({ kind: "strIntrinsic", method: "length", receiver: s, args: [], type: F64, loc }), ofBytes);
      }
      if (name === "byteOffset") {
        // 0 for owners (scriptc typed arrays own their whole storage —
        // SEMANTICS.md notes the divergence from Node's Buffer pooling),
        // the view's real offset for a DataView. A runtime read, so the
        // receiver's evaluation is never discarded.
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "bytesIntrinsic", method: "byteOffset", receiver, args: [], type: F64, loc };
      }
      if (name === "buffer" && L.sharedDynamic) {
        // The WasmGC lanes: the view's whole storage as an ArrayBuffer
        // value (docs/design/arraybuffer.md).
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "bytesIntrinsic", method: "buffer", receiver, args: [], type: ARRAYBUFFER_T, loc: locOf(expr) };
      }
      if (name === "buffer") {
        // No ArrayBuffer VALUE exists on the C lanes — `.buffer` compiles
        // only in the one composed position that consumes it, the DataView
        // constructor's first argument (lowerDataViewNew peels it).
        L.unsupported(
          "SC1090",
          expr,
          "'.buffer' outside new DataView(x.buffer, ...) / Buffer.from(x.buffer, ...) " +
            "(no free-standing ArrayBuffer value exists; subarray() answers an aliasing view directly)",
        );
      }
      if (name === "slice" || name === "subarray" || name === "set" || name === "toString") {
        L.unsupported("SC1090", expr, `typed-array methods as values (call '${name}' directly)`);
      }
      // Items 10 and 11: a non-u8 typed array's `constructor` (typed-ctor-value.ts).
      if (name === "constructor") return typedCtorOfStatic(L, expr);
      return null; // fill, reverse, ... → the SC2020 member fence
    }
    if (kind === "map") {
      if (name === "size") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "mapIntrinsic", method: "size", receiver, args: [], type: F64, loc: locOf(expr) };
      }
      if (MAP_METHODS.has(name) || name === "forEach") {
        L.unsupported("SC1090", expr, `Map methods as values (call '${name}' directly)`);
      }
      return null;
    }
    if (kind === "set") {
      if (name === "size") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "setIntrinsic", method: "size", receiver, args: [], type: F64, loc: locOf(expr) };
      }
      if (SET_METHODS.has(name)) {
        L.unsupported("SC1090", expr, `Set methods as values (call '${name}' directly)`);
      }
      return null;
    }
    if (name === "length") {
      const receiver = L.lowerExpr(expr.expression);
      // An island handle behind an array-typed .d.ts surface
      // (`parts().length` on a declared `string[]` return — arrays never
      // exit eagerly, so the value stays jsval): an engine property read,
      // exiting at the declared number type. Chain-handled reads stay
      // jsval (the island chain's body must be a handle).
      if (receiver.type.kind === "jsval") {
        const read: IrExpr = { kind: "jsOp", op: "getProp", name: "length", args: [receiver], type: JSVAL, loc: locOf(expr) };
        if (expr.questionDotToken) return read;
        return { kind: "jsExit", value: read, type: F64, loc: locOf(expr) };
      }
      // A CHECKED-DYNAMIC value behind an array-typed checker spelling
      // (`Object.keys(u).length` — the dyn walk answers a dyn array while
      // tsc spells string[]): the runtime-world dispatch — a dyn keyed
      // read validated into the declared number (a lying length throws
      // the catchable TypeError, the dynCheck stance).
      if (receiver.type.kind === "dyn") {
        const read: IrExpr = {
          kind: "dynKeyGet",
          key: { kind: "strLit", value: "length", type: STRING, loc: locOf(expr) },
          ...(expr.questionDotToken ? { optional: true as const } : {}),
          value: receiver,
          type: DYN,
          loc: locOf(expr),
        };
        if (expr.questionDotToken) return read;
        return { kind: "dynCheck", value: read, type: F64, loc: locOf(expr) };
      }
      const guarded = expr.questionDotToken ? receiver : undefRecvGuardFor(L, expr, receiver);
      return kind === "string"
        ? { kind: "strIntrinsic", method: "length", receiver: guarded, args: [], type: F64, loc: locOf(expr) }
        : { kind: "arrIntrinsic", method: "length", receiver: guarded, args: [], type: F64, loc: locOf(expr) };
    }
    if (
      kind === "string"
        ? own(STR_METHODS, name) !== undefined || own(ISLAND_SURFACE.string, name) !== undefined
        : ARRAY_METHODS.has(name)
    ) {
      L.unsupported("SC1090", expr, `${kind} methods as values (call '${name}' directly)`);
    }
    return null;
  }
