/* `fs.watch` and its watcher's methods, and `readdir` with file types (Dirent methods). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { FS_READDIR_DOCUMENTED_OPTIONS, FS_WATCH_DOCUMENTED_OPTIONS, fenceOrDropOptionKey } from "../surfaces/options.js";
import { BOOL, F64, FSWATCHER_T, IrExpr, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";
import { optionMember } from "./args.js";
import { CallGuards, argProven, utf8Proven } from "./option-guards.js";

/** `fs.watch(path[, options][, listener])` → the fs.watch libCall
   * (wasm-native's host is wn_watch.c; an unopenable
   * path THROWS Node's fs error synchronously, the polling-fallback catch
   * shape). The listener fires with "rename"/"change" and takes zero
   * parameters or the eventType string — the filename parameter has no
   * lowering (kqueue watches the inode, not the directory entry; you
   * watched one path). The options record follows the options-record
   * stance: persistent: true, recursive: false, and encoding: "utf8"
   * state the lowered behavior and are accepted; persistent: false
   * (a watcher that does NOT hold the loop), recursive: true (kqueue
   * watches one inode), signal, and non-utf8 encodings fence by name;
   * undocumented keys drop like Node. An open watcher keeps the loop
   * alive until watcher.close(). */
  export function lowerFsWatchCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
    if (expr.arguments.length < 1 || expr.arguments.length > 3 || expr.arguments.some(ts.isSpreadElement)) {
      L.noLowering(
        "fs.watch with this argument shape",
        expr,
        "the supported forms are watch(path[, options][, listener])",
      );
    }
    const hasOptions = expr.arguments.length >= 2 && ts.isObjectLiteralExpression(expr.arguments[1]!);
    if (expr.arguments.length === 3 && !hasOptions) {
      L.noLowering(
        "fs.watch with a non-literal options argument",
        expr.arguments[1]!,
        "pass the options as an object literal: watch(path, { recursive?, persistent?, encoding? }, listener)",
      );
    }
    if (hasOptions) {
      for (const prop of (expr.arguments[1] as ts.ObjectLiteralExpression).properties) {
        if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
          L.noLowering(
            "fs.watch options with computed keys or spreads",
            prop,
            "each option must be a plain `name: value` entry with a literal key",
          );
        }
        if (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name)) {
          L.noLowering(
            "fs.watch options with computed keys",
            prop,
            "each option must be a plain `name: value` entry with a literal key",
          );
        }
        const key = prop.name.text;
        const init = ts.isPropertyAssignment(prop) ? prop.initializer : null;
        if (key === "persistent") {
          // true IS the lowering (an open watcher holds the loop) —
          // stating the default is a no-op; false has no lowering.
          if (init !== null && init.kind === ts.SyntaxKind.TrueKeyword) continue;
          L.noLowering(
            "fs.watch with persistent disabled",
            prop,
            "an open watcher keeps the loop alive until close() — that IS the lowering; " +
              "persistent: false (a watcher the process does not wait for) has no lowering",
          );
        }
        if (key === "recursive") {
          if (init !== null && init.kind === ts.SyntaxKind.FalseKeyword) continue;
          L.noLowering(
            "fs.watch with the recursive option",
            prop,
            "recursive watching has no lowering yet — kqueue watches the one opened path; watch each path",
          );
        }
        if (key === "encoding") {
          const enc = init !== null && ts.isStringLiteralLike(init) ? init.text : null;
          if (enc === "utf8" || enc === "utf-8") continue;
          L.noLowering(
            "fs.watch with a non-utf8 encoding",
            prop,
            "the encoding applies to the filename argument, which has no lowering — utf8 (the default) is accepted",
          );
        }
        if (key === "signal") {
          L.noLowering(
            "fs.watch with an abort signal",
            prop,
            "abortable watchers have no lowering — call watcher.close() instead",
          );
        }
        fenceOrDropOptionKey(
          L, prop, key, "fs.watch", FS_WATCH_DOCUMENTED_OPTIONS,
          "persistent: true, recursive: false, and encoding: \"utf8\" are the accepted options",
        );
        // An undocumented key, dropped like Node drops it.
      }
    }
    const path = L.lowerExprExpecting(expr.arguments[0]!, STRING);
    const args: IrExpr[] = [path];
    const listenerArg = hasOptions
      ? (expr.arguments.length === 3 ? expr.arguments[2]! : null)
      : (expr.arguments.length === 2 ? expr.arguments[1]! : null);
    if (listenerArg !== null) {
      const cb = L.lowerExpr(listenerArg);
      if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" || cb.type.params.length > 1) {
        L.noLowering(
          "fs.watch with this listener shape",
          listenerArg,
          "the listener takes () or (eventType: string) — the filename parameter has no lowering (you watched one path)",
        );
      }
      const param = cb.type.params[0];
      if (param !== undefined && param.kind !== "string") {
        L.unsupported(
          "SC1090",
          listenerArg,
          `watch listeners whose parameter is not the eventType string (got '${L.fmt(param)}')`,
        );
      }
      args.push(cb);
    }
    return { kind: "libCall", fn: args.length === 2 ? "fs.watchCb" : "fs.watch", args, type: FSWATCHER_T, loc };
  }

/** Method calls on FSWatcher receivers: close() — idempotent, statement
   * position (Node returns void there too). Everything else @types/node
   * declares (ref/unref, the EventEmitter surface) fences member-
   * qualified. Null for non-watcher receivers. */
  export function lowerWatcherMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "fsWatcher") return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if (name === "close" && call.arguments.length === 0) {
      const receiver = L.lowerExpr(access.expression);
      return { kind: "libCall", fn: "watcher.close", args: [receiver], type: VOID, loc };
    }
    L.noLowering(
      `FSWatcher.${name}`,
      call,
      "close() is the supported FSWatcher member",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

/** `os.networkInterfaces()` — getifaddrs(3) behind Node's exact result
   * type. The libCall's type is the CALL SITE's mapped
   * `NodeJS.Dict<NetworkInterfaceInfo[]>`: a pure index-signature record
   * whose value is `Info[] | undefined`, Info the two-record union
   * @types/node declares (IPv4: `scopeid?: number` — the undefined-armed
   * union — and IPv6: `scopeid: number`; family literal types collapse to
   * string in both). The emitter derives every shape/union/tag from that
   * type, so the structure is verified HERE and anything else (an older
   * @types/node, a user alias reshaping the result) fences honestly. Key
   * and row order follow getifaddrs enumeration — Node itself guarantees
   * no order (compare structurally). */
/** `fs.readdirSync(path, { withFileTypes: true })` — Dirent rows: name +
   * parentPath (the path argument as given, Node's own rule) + the hidden
   * %dtype entry kind (libuv's UV_DIRENT encoding; DT_UNKNOWN falls back
   * to lstat, Node's getDirents rule). The options literal is checked
   * member-by-member; the result type must be the interned Dirent record
   * array from types.ts — anything else (encoding: 'buffer', a user alias
   * reshaping Dirent) fences honestly. */
  export function lowerFsReaddirTypesCall(L: Lowerer, call: ts.CallExpression, loc: SrcLoc): IrExpr {
    const optsNode = call.arguments[1]!;
    if (!ts.isObjectLiteralExpression(optsNode)) {
      L.noLowering(
        "readdirSync with a non-literal options argument",
        optsNode,
        "pass the options inline so each member can be checked: readdirSync(path, { withFileTypes: true })",
      );
    }
    let sawWithFileTypes = false;
    let active = false;
    for (const p of optsNode.properties) {
      const m = optionMember(p);
      if (!m) {
        L.noLowering(
          "readdirSync with this options shape",
          p,
          "spreads and computed keys have no lowering — write each member inline",
        );
      }
      if (m.name === "withFileTypes") {
        const t = L.typeOf(m.value);
        if (!(t.flags & ts.TypeFlags.BooleanLiteral) || L.checker.typeToString(t) !== "true") {
          L.noLowering(
            "readdirSync with a non-literal-true withFileTypes",
            m.value,
            "withFileTypes: true is the Dirent form; omit the options for plain names",
          );
        }
        sawWithFileTypes = true;
        active ||= !argProven(L, m.value, [true]);
      } else if (m.name === "encoding") {
        const t = L.typeOf(m.value);
        if (!t.isStringLiteralType() || (t.value !== "utf8" && t.value !== "utf-8")) {
          L.noLowering(
            "readdirSync with a non-utf8 encoding",
            m.value,
            "names decode as utf8 (the default); encoding: 'buffer' has no lowering",
          );
        }
        active ||= !utf8Proven(L, m.value, true);
      } else {
        // The options-record stance: recursive (a documented knob with
        // no lowering) fences by name; undocumented keys drop like Node.
        fenceOrDropOptionKey(
          L, p, m.name, "readdirSync", FS_READDIR_DOCUMENTED_OPTIONS,
          "withFileTypes: true (and the default encoding) is the supported options surface — recursive listings want an explicit walk",
        );
      }
    }
    if (!sawWithFileTypes) {
      L.noLowering(
        "readdirSync with 2 arguments",
        call,
        "readdirSync(path) lists names; readdirSync(path, { withFileTypes: true }) lists Dirents",
      );
    }
    const fence: () => never = () =>
      L.noLowering(
        "readdirSync(path, { withFileTypes: true }) where the result is not the Dirent array",
        call,
        "{ name, parentPath, isFile(), isDirectory(), isSymbolicLink() } rows are the supported result shape",
      );
    const result = L.mapTypeOf(L.typeOf(call));
    if (result?.kind !== "array" || result.elem.kind !== "record") fence();
    const shape = L.shapes.get(result.elem.shapeId);
    if (
      !shape ||
      shape.tuple ||
      shape.indexValue ||
      shape.fields.length !== 3 ||
      !shape.fields.some((f) => f.name === "%dtype" && f.internal === true)
    ) {
      fence();
    }
    // The members the lowering is built around (withFileTypes: true, a
    // UTF-8 encoding), where the text does not prove them: evaluated
    // after the path, in property order, and checked before the read.
    const g = new CallGuards(L, active);
    const path = g.hold(L.lowerExprExpecting(call.arguments[0]!, STRING));
    for (const p of optsNode.properties) {
      const m = optionMember(p)!;
      if (m.name === "withFileTypes") g.guard(m.value, [true], "a readdirSync withFileTypes", true);
      else if (m.name === "encoding") g.utf8(m.value, "a readdirSync encoding", true);
    }
    return g.wrap({ kind: "libCall", fn: "fs.readdirTypesSync", args: [path], type: result, loc });
  }

/** `d.isFile()` / `d.isDirectory()` / `d.isSymbolicLink()` on a Dirent-
   * typed receiver (the interned record — provenance via the checker's
   * Dirent symbol, the StringDecoder pattern): a read of the hidden
   * %dtype field compared against libuv's UV_DIRENT code. Node's other
   * type probes (isBlockDevice, ...) fence with the supported list. */
  export function lowerDirentMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!L.isStdlibMember(access)) return null;
    const recvSym = L.typeOf(access.expression).getSymbol();
    if (recvSym?.name !== "Dirent") return null;
    const receiver = L.lowerExpr(access.expression);
    if (receiver.type.kind !== "record") return null;
    const shape = L.shapes.get(receiver.type.shapeId);
    if (!shape?.fields.some((f) => f.name === "%dtype" && f.internal === true)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    // libuv's UV_DIRENT encoding (scr_fs_scandir answers it).
    const code = name === "isFile" ? 1 : name === "isDirectory" ? 2 : name === "isSymbolicLink" ? 3 : -1;
    if (code < 0) {
      L.noLowering(
        `Dirent.${name}`,
        call,
        "name, parentPath, isFile(), isDirectory(), and isSymbolicLink() are the supported Dirent members",
        L.checker.getSymbolAtLocation(access.name),
      );
    }
    if (call.arguments.length !== 0) L.noLowering(`Dirent.${name} with arguments`, call);
    const dtype: IrExpr = {
      kind: "recordGet",
      obj: receiver,
      shapeId: receiver.type.shapeId,
      field: "%dtype",
      type: F64,
      loc,
    };
    return {
      kind: "bin",
      op: "===",
      left: dtype,
      right: { kind: "numLit", value: code, type: F64, loc },
      type: BOOL,
      loc,
    };
  }
