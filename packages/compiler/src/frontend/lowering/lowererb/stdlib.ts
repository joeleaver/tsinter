/* Lowerer part: the standard library: the built-in modules' calls and properties
 * (fs, child_process, json, crypto, url, net, assert, util, dgram, dns,
 * node:test, diagnostics_channel, process, timers, Date, Number, String,
 * Promise and the text codecs), and the island-backed ambient surface
 * (ISLAND_SURFACE).
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrType, SrcLoc } from "../../../ir/nodes.js";
import { IslandFnEntry } from "../surfaces/island.js";
import { BuiltinModuleFn } from "../surfaces/module-fns.js";
import { lowerPromiseMethodCall } from "../calls/promise-methods.js";
import { lowerFilterNarrowCall } from "../calls/filter-narrow.js";
import { lowerEnvToPairsHelper } from "../containers/index-merge.js";
import { fencedBuiltinImportOf } from "../builtins/imports.js";
import { lowerBuiltinModuleCall } from "../builtins/module-call.js";
import { lowerFsToUnixTimestampCall, lowerFsLadderCall } from "../builtins/fs-ladder.js";
import { lowerChildArgsArg, lowerSpawnSyncCall, lowerSpawnCall } from "../builtins/spawn.js";
import { lowerExecSyncCall } from "../builtins/exec-sync.js";
import {
  envRecord,
  promisifiedExecFileDecl,
  lowerExecFileAsyncCall,
  execFileAsyncHelper,
} from "../builtins/exec-file.js";
import { lowerJsonMethodCall, lowerJsonProperty } from "../builtins/json.js";
import { lowerCryptoComposedCall, lowerCryptoModuleCall } from "../builtins/crypto.js";
import { lowerUrlMethodCall, lowerSearchParamsMethodCall } from "../builtins/url.js";
import { lowerStatsMethodCall, lowerAtomicsCall } from "../builtins/stats-atomics.js";
import { lowerChildMethodCall } from "../builtins/child-methods.js";
import { lowerErrorCodeProperty } from "../builtins/extra-properties.js";
import { lowerStringDecoderMethodCall, strdecHelper, lowerReadlineMethodCall } from "../builtins/readline-decoder.js";
import {
  lowerDcChannelMethodCall,
  lowerDcChannelProperty,
  lowerAlsMethodCall,
  lowerDcTracingChannelMethodCall,
  lowerDcTracingChannelProperty,
} from "../builtins/diagnostics-channel.js";
import {
  lowerProcessProperty,
  lowerProcessOptionalMethodCall,
  lowerProcessStreamProperty,
} from "../builtins/process-properties.js";
import { isProcessEnv, envValueType, lowerProcessEnvGet, envSnapshotHelper } from "../builtins/process-env.js";
import { lowerProcessMethodCall } from "../builtins/process-methods.js";
import { lowerTimeoutMethodCall } from "../builtins/timers-console.js";
import { lowerNumberStaticCall, lowerNumberStaticProperty, lowerDateCall } from "../builtins/number-date.js";
import { lowerTextCodecCall, checkTextCodecCtor } from "../builtins/text-codec.js";
import {
  lowerFsConstantsProperty,
  lowerBuiltinConstantsProperty,
  builtinConstantBindingOf,
  builtinConstantsDestructureDecl,
} from "../builtins/constants.js";
import { lowerStringStaticCall, lowerStringLastIndexOfCall } from "../builtins/string-statics.js";
import { lowerPromiseStaticCall } from "../builtins/promise-statics.js";
import { requireDynamicApi, islandGlobalFnOf } from "../island/detect.js";
import { lowerIslandMethodCall, lowerMathProperty } from "../island/method-calls.js";
import { lowerHttpHeadersElement } from "../server/http-req.js";
import { lowerNetModuleCall } from "../server/net-module.js";
import { lowerServerMethodCall } from "../server/net-server.js";
import { lowerServerProperty } from "../server/property.js";
import { lowerDgramDnsModuleCall, lowerDgramMethodCall } from "../lower-dgram.js";
import {
  lowerNodeTestModuleCall,
  lowerTestDirectCall,
  lowerTestMethodCall,
  lowerTestCtxProperty,
} from "../lower-test.js";
import { lowerAssertModuleCall, lowerAssertDirectCall } from "../lower-assert.js";
import { lowerUtilModuleCall } from "../inspect/util-module.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwStdlibPart = {
  lowerBuiltinModuleCall(expr: ts.CallExpression,
    bi: { module: string; member: string },
    fn: BuiltinModuleFn,
    loc: SrcLoc,): IrExpr {
    return lowerBuiltinModuleCall(this, expr, bi, fn, loc);
  },

  lowerFsToUnixTimestampCall(expr: ts.CallExpression,
    bi: { module: string; member: string },
    loc: SrcLoc,): IrExpr | null {
    return lowerFsToUnixTimestampCall(this, expr, bi, loc);
  },

  lowerFsLadderCall(expr: ts.CallExpression,
    bi: { module: string; member: string },
    loc: SrcLoc,): IrExpr | null {
    return lowerFsLadderCall(this, expr, bi, loc);
  },

  lowerChildArgsArg(node: ts.Expression | undefined, loc: SrcLoc): IrExpr {
    return lowerChildArgsArg(this, node, loc);
  },

  lowerSpawnSyncCall(expr: ts.CallExpression, loc: SrcLoc): IrExpr {
    return lowerSpawnSyncCall(this, expr, loc);
  },

  lowerSpawnCall(expr: ts.CallExpression, loc: SrcLoc): IrExpr {
    return lowerSpawnCall(this, expr, loc);
  },

  lowerExecSyncCall(expr: ts.CallExpression, shell: boolean, loc: SrcLoc): IrExpr {
    return lowerExecSyncCall(this, expr, shell, loc);
  },

  envRecord(node: ts.Expression): ReturnType<typeof envRecord> {
    return envRecord(this, node);
  },

  envToPairsHelper(shapeId: string, loc: SrcLoc): string | null {
    return lowerEnvToPairsHelper(this, shapeId, loc, "env");
  },

  headersToPairsHelper(shapeId: string, loc: SrcLoc): string | null {
    return lowerEnvToPairsHelper(this, shapeId, loc, "headers");
  },

  lowerJsonMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerJsonMethodCall(this, call, access);
  },

  fencedBuiltinImportOf(ident: ts.Identifier): string | null {
    return fencedBuiltinImportOf(this, ident);
  },

  lowerCryptoComposedCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerCryptoComposedCall(this, call, access);
  },

  lowerUrlMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerUrlMethodCall(this, call, access);
  },

  lowerSearchParamsMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerSearchParamsMethodCall(this, call, access);
  },

  lowerStatsMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerStatsMethodCall(this, call, access);
  },

  lowerChildMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerChildMethodCall(this, call, access);
  },

  lowerAtomicsCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerAtomicsCall(this, call, access);
  },

  // The server-surface spoke (server/): net module calls, the
  // netServer/netSocket method surface, and the composed address().port.
  lowerNetModuleCall(expr: ts.CallExpression,
    bi: { module: string; member: string },
    loc: SrcLoc,): IrExpr | null {
    return lowerNetModuleCall(this, expr, bi, loc);
  },

  lowerServerMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerServerMethodCall(this, call, access);
  },

  lowerServerProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerServerProperty(this, expr);
  },

  // The dgram/dns spoke (lower-dgram.ts): dgram/dns module calls and the
  // dgramSocket method surface.
  lowerAssertModuleCall(expr: ts.CallExpression,
    bi: { module: string; member: string },
    loc: SrcLoc,): IrExpr | null {
    return lowerAssertModuleCall(this, expr, bi, loc);
  },

  lowerAssertDirectCall(expr: ts.CallExpression, loc: SrcLoc): IrExpr | null {
    return lowerAssertDirectCall(this, expr, loc);
  },

  // The util spoke (inspect/): inspect/format/formatWithOptions.
  lowerUtilModuleCall(expr: ts.CallExpression,
    bi: { module: string; member: string },
    loc: SrcLoc,): IrExpr | null {
    return lowerUtilModuleCall(this, expr, bi, loc);
  },

  lowerDgramDnsModuleCall(expr: ts.CallExpression,
    bi: { module: string; member: string },
    loc: SrcLoc,): IrExpr | null {
    return lowerDgramDnsModuleCall(this, expr, bi, loc);
  },

  lowerDgramMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerDgramMethodCall(this, call, access);
  },

  // The node:test spoke (lower-test.ts): registrations, suites, hooks,
  // and the TestContext surface.
  lowerNodeTestModuleCall(expr: ts.CallExpression,
    bi: { module: string; member: string },
    loc: SrcLoc,): IrExpr | null {
    return lowerNodeTestModuleCall(this, expr, bi, loc);
  },

  lowerTestDirectCall(expr: ts.CallExpression, loc: SrcLoc): IrExpr | null {
    return lowerTestDirectCall(this, expr, loc);
  },

  lowerTestMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerTestMethodCall(this, call, access);
  },

  lowerTestCtxProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerTestCtxProperty(this, expr);
  },

  lowerHttpHeadersElement(expr: ts.ElementAccessExpression): IrExpr | null {
    return lowerHttpHeadersElement(this, expr);
  },

  lowerJsonProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerJsonProperty(this, expr);
  },

  lowerErrorCodeProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerErrorCodeProperty(this, expr);
  },

  lowerStringDecoderMethodCall(call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
    return lowerStringDecoderMethodCall(this, call, access);
  },

  lowerReadlineMethodCall(call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
    return lowerReadlineMethodCall(this, call, access);
  },

  lowerDcChannelMethodCall(call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
    return lowerDcChannelMethodCall(this, call, access);
  },

  lowerAlsMethodCall(call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
    return lowerAlsMethodCall(this, call, access);
  },

  lowerDcChannelProperty(access: ts.PropertyAccessExpression): IrExpr | null {
    return lowerDcChannelProperty(this, access);
  },

  lowerDcTracingChannelMethodCall(call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
    return lowerDcTracingChannelMethodCall(this, call, access);
  },

  lowerDcTracingChannelProperty(access: ts.PropertyAccessExpression): IrExpr | null {
    return lowerDcTracingChannelProperty(this, access);
  },

  strdecHelper(op: "write" | "end", shapeId: string, loc: SrcLoc): string {
    return strdecHelper(this, op, shapeId, loc);
  },

  lowerProcessProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerProcessProperty(this, expr);
  },

  lowerFsConstantsProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerFsConstantsProperty(this, expr);
  },

  lowerBuiltinConstantsProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerBuiltinConstantsProperty(this, expr);
  },

  builtinConstantBindingOf(ident: ts.Identifier): IrExpr | null {
    return builtinConstantBindingOf(this, ident);
  },

  builtinConstantsDestructureDecl(nameNode: ts.Node, init: ts.Expression | undefined): boolean {
    return builtinConstantsDestructureDecl(this, nameNode, init);
  },

  lowerCryptoModuleCall(expr: ts.CallExpression, bi: { module: string; member: string }, loc: SrcLoc): IrExpr | null {
    return lowerCryptoModuleCall(this, expr, bi, loc);
  },

  lowerProcessStreamProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerProcessStreamProperty(this, expr);
  },

  isProcessEnv(node: ts.Expression): boolean {
    return isProcessEnv(this, node);
  },

  envValueType(): IrType {
    return envValueType(this);
  },

  lowerProcessEnvGet(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerProcessEnvGet(this, expr);
  },

  lowerProcessMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerProcessMethodCall(this, call, access);
  },

  lowerProcessOptionalMethodCall(call: ts.CallExpression): IrExpr | null {
    return lowerProcessOptionalMethodCall(this, call);
  },

  lowerTimeoutMethodCall(call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
    return lowerTimeoutMethodCall(this, call, access);
  },

  promisifiedExecFileDecl(nameNode: ts.Node, init: ts.Expression | undefined): boolean {
    return promisifiedExecFileDecl(this, nameNode, init);
  },

  lowerExecFileAsyncCall(expr: ts.CallExpression, loc: SrcLoc): IrExpr {
    return lowerExecFileAsyncCall(this, expr, loc);
  },

  execFileAsyncHelper(loc: SrcLoc): { name: string; shapeId: string } {
    return execFileAsyncHelper(this, loc);
  },

  envSnapshotHelper(shapeId: string, loc: SrcLoc): string | null {
    return envSnapshotHelper(this, shapeId, loc);
  },

  lowerNumberStaticCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerNumberStaticCall(this, call, access);
  },

  lowerDateCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerDateCall(this, call, access);
  },

  checkTextCodecCtor(recv: ts.NewExpression, cls: string): number {
    return checkTextCodecCtor(this, recv, cls);
  },

  lowerTextCodecCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerTextCodecCall(this, call, access);
  },

  lowerStringStaticCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerStringStaticCall(this, call, access);
  },

  lowerStringLastIndexOfCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerStringLastIndexOfCall(this, call, access);
  },

  lowerFilterNarrowCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerFilterNarrowCall(this, call, access);
  },

  lowerPromiseMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerPromiseMethodCall(this, call, access);
  },

  lowerPromiseStaticCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerPromiseStaticCall(this, call, access);
  },

  lowerNumberStaticProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerNumberStaticProperty(this, expr);
  },

  /* ── the island-backed ambient surface (ISLAND_SURFACE) ───────────── */

  requireDynamicApi(feature: string, node: ts.Node): void {
    return requireDynamicApi(this, feature, node);
  },

  lowerMathProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerMathProperty(this, expr);
  },

  islandGlobalFnOf(ident: ts.Identifier): IslandFnEntry | null {
    return islandGlobalFnOf(this, ident);
  },

  lowerIslandMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerIslandMethodCall(this, call, access);
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    lowerBuiltinModuleCall: (typeof lwStdlibPart)["lowerBuiltinModuleCall"];
    lowerFsToUnixTimestampCall: (typeof lwStdlibPart)["lowerFsToUnixTimestampCall"];
    lowerFsLadderCall: (typeof lwStdlibPart)["lowerFsLadderCall"];
    lowerChildArgsArg: (typeof lwStdlibPart)["lowerChildArgsArg"];
    lowerSpawnSyncCall: (typeof lwStdlibPart)["lowerSpawnSyncCall"];
    lowerSpawnCall: (typeof lwStdlibPart)["lowerSpawnCall"];
    lowerExecSyncCall: (typeof lwStdlibPart)["lowerExecSyncCall"];
    envRecord: (typeof lwStdlibPart)["envRecord"];
    envToPairsHelper: (typeof lwStdlibPart)["envToPairsHelper"];
    headersToPairsHelper: (typeof lwStdlibPart)["headersToPairsHelper"];
    lowerJsonMethodCall: (typeof lwStdlibPart)["lowerJsonMethodCall"];
    fencedBuiltinImportOf: (typeof lwStdlibPart)["fencedBuiltinImportOf"];
    lowerCryptoComposedCall: (typeof lwStdlibPart)["lowerCryptoComposedCall"];
    lowerUrlMethodCall: (typeof lwStdlibPart)["lowerUrlMethodCall"];
    lowerSearchParamsMethodCall: (typeof lwStdlibPart)["lowerSearchParamsMethodCall"];
    lowerStatsMethodCall: (typeof lwStdlibPart)["lowerStatsMethodCall"];
    lowerChildMethodCall: (typeof lwStdlibPart)["lowerChildMethodCall"];
    lowerAtomicsCall: (typeof lwStdlibPart)["lowerAtomicsCall"];
    lowerNetModuleCall: (typeof lwStdlibPart)["lowerNetModuleCall"];
    lowerServerMethodCall: (typeof lwStdlibPart)["lowerServerMethodCall"];
    lowerServerProperty: (typeof lwStdlibPart)["lowerServerProperty"];
    lowerAssertModuleCall: (typeof lwStdlibPart)["lowerAssertModuleCall"];
    lowerAssertDirectCall: (typeof lwStdlibPart)["lowerAssertDirectCall"];
    lowerUtilModuleCall: (typeof lwStdlibPart)["lowerUtilModuleCall"];
    lowerDgramDnsModuleCall: (typeof lwStdlibPart)["lowerDgramDnsModuleCall"];
    lowerDgramMethodCall: (typeof lwStdlibPart)["lowerDgramMethodCall"];
    lowerNodeTestModuleCall: (typeof lwStdlibPart)["lowerNodeTestModuleCall"];
    lowerTestDirectCall: (typeof lwStdlibPart)["lowerTestDirectCall"];
    lowerTestMethodCall: (typeof lwStdlibPart)["lowerTestMethodCall"];
    lowerTestCtxProperty: (typeof lwStdlibPart)["lowerTestCtxProperty"];
    lowerHttpHeadersElement: (typeof lwStdlibPart)["lowerHttpHeadersElement"];
    lowerJsonProperty: (typeof lwStdlibPart)["lowerJsonProperty"];
    lowerErrorCodeProperty: (typeof lwStdlibPart)["lowerErrorCodeProperty"];
    lowerStringDecoderMethodCall: (typeof lwStdlibPart)["lowerStringDecoderMethodCall"];
    lowerReadlineMethodCall: (typeof lwStdlibPart)["lowerReadlineMethodCall"];
    lowerDcChannelMethodCall: (typeof lwStdlibPart)["lowerDcChannelMethodCall"];
    lowerAlsMethodCall: (typeof lwStdlibPart)["lowerAlsMethodCall"];
    lowerDcChannelProperty: (typeof lwStdlibPart)["lowerDcChannelProperty"];
    lowerDcTracingChannelMethodCall: (typeof lwStdlibPart)["lowerDcTracingChannelMethodCall"];
    lowerDcTracingChannelProperty: (typeof lwStdlibPart)["lowerDcTracingChannelProperty"];
    strdecHelper: (typeof lwStdlibPart)["strdecHelper"];
    lowerProcessProperty: (typeof lwStdlibPart)["lowerProcessProperty"];
    lowerFsConstantsProperty: (typeof lwStdlibPart)["lowerFsConstantsProperty"];
    lowerBuiltinConstantsProperty: (typeof lwStdlibPart)["lowerBuiltinConstantsProperty"];
    builtinConstantBindingOf: (typeof lwStdlibPart)["builtinConstantBindingOf"];
    builtinConstantsDestructureDecl: (typeof lwStdlibPart)["builtinConstantsDestructureDecl"];
    lowerCryptoModuleCall: (typeof lwStdlibPart)["lowerCryptoModuleCall"];
    lowerProcessStreamProperty: (typeof lwStdlibPart)["lowerProcessStreamProperty"];
    isProcessEnv: (typeof lwStdlibPart)["isProcessEnv"];
    envValueType: (typeof lwStdlibPart)["envValueType"];
    lowerProcessEnvGet: (typeof lwStdlibPart)["lowerProcessEnvGet"];
    lowerProcessMethodCall: (typeof lwStdlibPart)["lowerProcessMethodCall"];
    lowerProcessOptionalMethodCall: (typeof lwStdlibPart)["lowerProcessOptionalMethodCall"];
    lowerTimeoutMethodCall: (typeof lwStdlibPart)["lowerTimeoutMethodCall"];
    promisifiedExecFileDecl: (typeof lwStdlibPart)["promisifiedExecFileDecl"];
    lowerExecFileAsyncCall: (typeof lwStdlibPart)["lowerExecFileAsyncCall"];
    execFileAsyncHelper: (typeof lwStdlibPart)["execFileAsyncHelper"];
    envSnapshotHelper: (typeof lwStdlibPart)["envSnapshotHelper"];
    lowerNumberStaticCall: (typeof lwStdlibPart)["lowerNumberStaticCall"];
    lowerDateCall: (typeof lwStdlibPart)["lowerDateCall"];
    checkTextCodecCtor: (typeof lwStdlibPart)["checkTextCodecCtor"];
    lowerTextCodecCall: (typeof lwStdlibPart)["lowerTextCodecCall"];
    lowerStringStaticCall: (typeof lwStdlibPart)["lowerStringStaticCall"];
    lowerStringLastIndexOfCall: (typeof lwStdlibPart)["lowerStringLastIndexOfCall"];
    lowerFilterNarrowCall: (typeof lwStdlibPart)["lowerFilterNarrowCall"];
    lowerPromiseMethodCall: (typeof lwStdlibPart)["lowerPromiseMethodCall"];
    lowerPromiseStaticCall: (typeof lwStdlibPart)["lowerPromiseStaticCall"];
    lowerNumberStaticProperty: (typeof lwStdlibPart)["lowerNumberStaticProperty"];
    requireDynamicApi: (typeof lwStdlibPart)["requireDynamicApi"];
    lowerMathProperty: (typeof lwStdlibPart)["lowerMathProperty"];
    islandGlobalFnOf: (typeof lwStdlibPart)["islandGlobalFnOf"];
    lowerIslandMethodCall: (typeof lwStdlibPart)["lowerIslandMethodCall"];
  }
}
