/* lowerBuiltinModuleCall: calls of a supported builtin module's functions (fs, path, os, url, ...).
 * The dispatcher keeps each special case's guard in order; the larger
 * lowerings live in siblings: module-call-node.ts (timers/promises,
 * diagnostics_channel, readline), module-call-fs-read.ts,
 * module-call-fs-write.ts, module-call-fs-dirs.ts, module-call-fs-modes.ts,
 * and module-call-table.ts (the zlib check, the variadic pack and the generic
 * table completion). */
import { lowerStatCall } from "../lower-bigint.js";
import { lowerFspOpenCall } from "../lower-filehandle.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BuiltinModuleFn } from "../surfaces/module-fns.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { IrExpr, STRING, SrcLoc } from "../../../ir/nodes.js";
import { lowerArgLoose, lowerExistsProbe } from "./args.js";
import { lowerFsWatchCall, lowerFsReaddirTypesCall } from "./fs-watch-dirent.js";
import {
  lowerOsUserInfoCall,
  lowerQuerystringParseCall,
  lowerQuerystringStringifyCall,
  lowerOsNetworkInterfacesCall,
} from "./os-querystring.js";
import { lowerTimersPromisesCall, lowerDiagnosticsChannelCall, lowerReadlineCreateInterface } from "./module-call-node.js";
import {
  lowerFsReadFileSyncBytes,
  lowerFspReadFileBytes,
  lowerFsReadFdSync,
  lowerFsReadFileSyncDyn,
} from "./module-call-fs-read.js";
import { lowerFspWriteFile, lowerFsWriteFileSyncBytes, lowerFsWriteFileSyncOptions } from "./module-call-fs-write.js";
import { lowerFsMkdirSync, lowerFspMkdir, lowerFspRm, lowerFsRmSync } from "./module-call-fs-dirs.js";
import { lowerFsSymlinkSync, lowerFsModeLaneCall, lowerFsAccessSync } from "./module-call-fs-modes.js";
import { checkZlibDataArg, lowerVariadicPackCall, lowerModuleTableCall } from "./module-call-table.js";
import { fenceUnknownU8Text } from "../u8-view-text.js";

  export function lowerBuiltinModuleCall(L: Lowerer, expr: ts.CallExpression,
    bi: { module: string; member: string },
    fn: BuiltinModuleFn,
    loc: SrcLoc,): IrExpr {
    const name = expr.expression.getText();
    if (bi.module === "fs" && bi.member === "existsSync" && expr.arguments.length === 1) {
      const probe = lowerExistsProbe(L, expr.arguments[0]!, fn, loc);
      if (probe !== null) return probe;
    }
    // realpathSync ToStrings its argument: `p += ""`, as Node's own does.
    if (bi.module === "fs" && bi.member === "realpathSync" && expr.arguments.length === 1) {
      const raw = lowerArgLoose(L, expr.arguments[0]!);
      if (raw.type.kind === "dyn") fenceUnknownU8Text(L, expr.arguments[0]!, "fs.realpathSync", "strict", raw.type);
      if (raw.type.kind === "dyn") return { kind: "libCall", fn: fn.fn, args: [{ kind: "libCall", fn: "dyn.toStringCoerce", args: [raw], type: STRING, loc }], type: fn.result, loc };
      if (raw.type.kind === "string") return { kind: "libCall", fn: fn.fn, args: [undefinedAsText(raw, loc)], type: fn.result, loc };
    }
    if (bi.module === "child_process" && bi.member === "spawnSync") {
      return L.lowerSpawnSyncCall(expr, loc);
    }
    if (bi.module === "child_process" && bi.member === "spawn") {
      return L.lowerSpawnCall(expr, loc);
    }
    if (bi.module === "fs" && bi.member === "watch") {
      return lowerFsWatchCall(L, expr, loc);
    }
    if (
      bi.module === "child_process" &&
      (bi.member === "execFileSync" || bi.member === "execSync")
    ) {
      return L.lowerExecSyncCall(expr, bi.member === "execSync", loc);
    }
    if (bi.module === "os" && bi.member === "networkInterfaces") {
      return lowerOsNetworkInterfacesCall(L, expr, loc);
    }
    // fs.readdirSync(path, { withFileTypes: true }) — the Dirent form:
    // routed BEFORE the 1-arg table completion. The options must be an
    // object literal with withFileTypes: true (encoding "utf8"/"utf-8" is
    // accepted as the default it is; recursive and encoding:'buffer'
    // fence), and the call site's mapped type must be the interned Dirent
    // record array (types.ts) — the userInfo verification stance.
    if (bi.module === "fs" && bi.member === "readdirSync" && expr.arguments.length === 2) {
      return lowerFsReaddirTypesCall(L, expr, loc);
    }
    if (bi.module === "os" && bi.member === "userInfo") {
      return lowerOsUserInfoCall(L, expr, loc);
    }
    // node:querystring — parse/stringify are entirely special-cased (the
    // sep/eq/options completions, parse's call-site-shaped dictionary
    // result, stringify's dyn-crossing object argument); decode/encode
    // are Node's own aliases of the pair (`const decode = parse` in the
    // module source) and take the same lowerings. escape/unescape ride
    // the generic table tail below.
    if (bi.module === "querystring") {
      if (bi.member === "parse" || bi.member === "decode") {
        return lowerQuerystringParseCall(L, expr, loc);
      }
      if (bi.member === "stringify" || bi.member === "encode") {
        return lowerQuerystringStringifyCall(L, expr, loc);
      }
    }
    // node:timers/promises setTimeout/setImmediate (module-call-node.ts).
    if (bi.module === "timers/promises") {
      const tp = lowerTimersPromisesCall(L, expr, bi, loc);
      if (tp !== undefined) return tp;
    }
    // node:diagnostics_channel's module functions (module-call-node.ts).
    if (bi.module === "diagnostics_channel") {
      const dc = lowerDiagnosticsChannelCall(L, expr, bi, loc);
      if (dc !== undefined) return dc;
    }
    // readline.createInterface (module-call-node.ts).
    if (bi.module === "readline" && bi.member === "createInterface") {
      return lowerReadlineCreateInterface(L, expr, loc);
    }
    // readFileSync(path) with no encoding: bytes (module-call-fs-read.ts).
    if (
      bi.module === "fs" &&
      bi.member === "readFileSync" &&
      expr.arguments.length === 1 &&
      L.mapTypeOf(L.typeOf(expr.arguments[0]!))?.kind !== "f64"
    ) {
      return lowerFsReadFileSyncBytes(L, expr, bi, loc);
    }
    // fs/promises readFile(path): bytes (module-call-fs-read.ts).
    if (bi.module === "fs/promises" && bi.member === "readFile" && expr.arguments.length === 1) {
      return lowerFspReadFileBytes(L, expr, loc);
    }
    // readFileSync(fd[, "utf8"]) (module-call-fs-read.ts).
    if (
      bi.module === "fs" &&
      bi.member === "readFileSync" &&
      expr.arguments.length >= 1 &&
      L.mapTypeOf(L.typeOf(expr.arguments[0]!))?.kind === "f64"
    ) {
      return lowerFsReadFdSync(L, expr, loc);
    }
    // mkdirSync(p, options) (module-call-fs-dirs.ts).
    if (bi.module === "fs" && bi.member === "mkdirSync" && expr.arguments.length === 2) {
      return lowerFsMkdirSync(L, expr, bi, loc);
    }
    // fs.promises.writeFile(p, data, options) (module-call-fs-write.ts).
    if (bi.module === "fs/promises" && bi.member === "writeFile" && expr.arguments.length === 3) {
      return lowerFspWriteFile(L, expr, loc);
    }
    // fs.promises.mkdir(p, options) (module-call-fs-dirs.ts).
    if (bi.module === "fs/promises" && bi.member === "mkdir" && expr.arguments.length === 2) {
      return lowerFspMkdir(L, expr, bi, loc);
    }
    // fs/promises rm(path, options) (module-call-fs-dirs.ts).
    if (bi.module === "fs/promises" && bi.member === "rm" && expr.arguments.length === 2) {
      return lowerFspRm(L, expr, loc);
    }
    // rmSync(p, options) (module-call-fs-dirs.ts).
    if (bi.module === "fs" && bi.member === "rmSync" && expr.arguments.length === 2) {
      return lowerFsRmSync(L, expr, bi, loc);
    }
    // statSync/lstatSync/fstatSync and fs/promises stat/lstat with an
    // options bag, plain fstatSync, fs/promises lstat (lower-bigint.ts).
    {
      const st = lowerStatCall(L, expr, bi.module, bi.member);
      if (st !== null) return st;
    }
    // fs/promises open -> FileHandle (lower-filehandle.ts).
    {
      const fh = lowerFspOpenCall(L, expr, bi.module, bi.member);
      if (fh !== null) return fh;
    }
    // symlinkSync(target, path, type) (module-call-fs-modes.ts).
    if (bi.module === "fs" && bi.member === "symlinkSync" && expr.arguments.length === 3) {
      return lowerFsSymlinkSync(L, expr, loc);
    }
    // openSync / copyFileSync with a mode (module-call-fs-modes.ts).
    if (L.sharedDynamic && bi.module === "fs" && (bi.member === "openSync" || bi.member === "copyFileSync") && expr.arguments.length === 3 &&
        !expr.arguments.some((a) => ts.isSpreadElement(a))) {
      return lowerFsModeLaneCall(L, expr, bi, loc);
    }
    // accessSync(p, mode?) (module-call-fs-modes.ts).
    if (bi.module === "fs" && bi.member === "accessSync") {
      return lowerFsAccessSync(L, expr, bi, loc);
    }
    // writeFileSync(path, bytes) (module-call-fs-write.ts).
    if (bi.module === "fs" && bi.member === "writeFileSync" && expr.arguments.length === 2) {
      const wb = lowerFsWriteFileSyncBytes(L, expr, bi, loc);
      if (wb !== undefined) return wb;
    }
    // writeFileSync(p, data, options) (module-call-fs-write.ts).
    if (bi.module === "fs" && bi.member === "writeFileSync" && expr.arguments.length === 3) {
      return lowerFsWriteFileSyncOptions(L, expr, bi, loc);
    }
    // zlib's Buffer-only data check (module-call-table.ts).
    if (bi.module === "zlib" && expr.arguments.length >= 1) {
      checkZlibDataArg(L, expr, bi);
    }
    // path.join/resolve's variadic pack (module-call-table.ts).
    if (fn.variadicPack) {
      return lowerVariadicPackCall(L, expr, bi, fn, loc);
    }
    // readFileSync over an untyped path or encoding (module-call-fs-read.ts).
    if (bi.module === "fs" && bi.member === "readFileSync" &&
        expr.arguments.length >= 1 && expr.arguments.length <= 2 &&
        !expr.arguments.some(ts.isSpreadElement)) {
      const rd = lowerFsReadFileSyncDyn(L, expr, bi, loc);
      if (rd !== undefined) return rd;
    }
    // The generic table completion (module-call-table.ts).
    return lowerModuleTableCall(L, expr, bi, fn, loc, name);
  }
