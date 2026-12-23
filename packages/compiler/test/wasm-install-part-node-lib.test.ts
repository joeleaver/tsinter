/* The parts of the split builders of Node library modules, as each
 * class's file installs them, and a real instance of each, whose fields
 * must not hide them: StreamBuilder (stream.ts, parts under streamb/),
 * JsonBuilder (json.ts, parts under jsonb/), InspectBuilder (inspect.ts,
 * parts under inspb/), NetBuilder (net.ts, parts under netb/),
 * PathBuilder (path.ts, parts under pathb/), HttpBuilder (http.ts, parts
 * under httpb/), FsBuilder (fs.ts, parts under fsb/) and HostEvBuilder
 * (hostev.ts, parts under hostevb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/partial-class/install-part.js";
import { StreamBuilder } from "../src/backend/wasm/stream.js";
import { sbTypesPart } from "../src/backend/wasm/streamb/types.js";
import { sbTickPart } from "../src/backend/wasm/streamb/tick.js";
import { sbEncodingPart } from "../src/backend/wasm/streamb/encoding.js";
import { sbPushPart } from "../src/backend/wasm/streamb/push.js";
import { sbReadPart } from "../src/backend/wasm/streamb/read.js";
import { sbFlowPart } from "../src/backend/wasm/streamb/flow.js";
import { sbLoopListPart } from "../src/backend/wasm/streamb/loop-list.js";
import { sbForAwaitPart } from "../src/backend/wasm/streamb/for-await.js";
import { sbLoopFailPart } from "../src/backend/wasm/streamb/loop-fail.js";
import { sbConsumersPart } from "../src/backend/wasm/streamb/consumers.js";
import { sbFromArrayPart } from "../src/backend/wasm/streamb/from-array.js";
import { sbPipePart } from "../src/backend/wasm/streamb/pipe.js";
import { sbDestroyPart } from "../src/backend/wasm/streamb/destroy.js";
import { sbReadableOpsPart } from "../src/backend/wasm/streamb/readable-ops.js";
import { sbFinishedPart } from "../src/backend/wasm/streamb/finished.js";
import { sbPipelinePart } from "../src/backend/wasm/streamb/pipeline.js";
import { sbPropsPart } from "../src/backend/wasm/streamb/props.js";
import { sbWritePart } from "../src/backend/wasm/streamb/write.js";
import { sbAfterWritePart } from "../src/backend/wasm/streamb/after-write.js";
import { sbWriteCompletionPart } from "../src/backend/wasm/streamb/write-completion.js";
import { sbTransformPart } from "../src/backend/wasm/streamb/transform.js";
import { sbWritableOpsPart } from "../src/backend/wasm/streamb/writable-ops.js";
import { sbOverridesPart } from "../src/backend/wasm/streamb/overrides.js";
import { JsonBuilder } from "../src/backend/wasm/json.js";
import { jbCursorPart } from "../src/backend/wasm/jsonb/cursor.js";
import { jbErrorsPart } from "../src/backend/wasm/jsonb/errors.js";
import { jbStringPart } from "../src/backend/wasm/jsonb/string.js";
import { jbNumberPart } from "../src/backend/wasm/jsonb/number.js";
import { jbValuePart } from "../src/backend/wasm/jsonb/value.js";
import { jbSdcShiftPart } from "../src/backend/wasm/jsonb/sdc-shift.js";
import { jbSdcRoundPart } from "../src/backend/wasm/jsonb/sdc-round.js";
import { jbSdcPart } from "../src/backend/wasm/jsonb/sdc.js";
import { jbFixedPart } from "../src/backend/wasm/jsonb/fixed.js";
import { jbPrecisionPart } from "../src/backend/wasm/jsonb/precision.js";
import { jbBufferPart } from "../src/backend/wasm/jsonb/buffer.js";
import { jbIndentPart } from "../src/backend/wasm/jsonb/indent.js";
import { jbCircularPart } from "../src/backend/wasm/jsonb/circular.js";
import { jbDynEntryPart } from "../src/backend/wasm/jsonb/dyn-entry.js";
import { jbPutDynPart } from "../src/backend/wasm/jsonb/put-dyn.js";
import { jbToJsonPart } from "../src/backend/wasm/jsonb/to-json.js";
import { InspectBuilder } from "../src/backend/wasm/inspect.js";
import { inspBufferPart } from "../src/backend/wasm/inspb/buffer.js";
import { inspWidthPart } from "../src/backend/wasm/inspb/width.js";
import { inspQuotePart } from "../src/backend/wasm/inspb/quote.js";
import { inspLeavesPart } from "../src/backend/wasm/inspb/leaves.js";
import { inspStackPart } from "../src/backend/wasm/inspb/stack.js";
import { inspFramesPart } from "../src/backend/wasm/inspb/frames.js";
import { inspGroupPart } from "../src/backend/wasm/inspb/group.js";
import { inspEndPart } from "../src/backend/wasm/inspb/end.js";
import { inspCircularPart } from "../src/backend/wasm/inspb/circular.js";
import { inspErrorsPart } from "../src/backend/wasm/inspb/errors.js";
import { inspDynPart } from "../src/backend/wasm/inspb/dyn.js";
import { inspDynWalkPart } from "../src/backend/wasm/inspb/dyn-walk.js";
import { inspAssertRenderPart } from "../src/backend/wasm/inspb/assert-render.js";
import { inspCfValuePart } from "../src/backend/wasm/inspb/cf-value.js";
import { inspMyersForwardPart } from "../src/backend/wasm/inspb/myers-forward.js";
import { inspMyersBacktrackPart } from "../src/backend/wasm/inspb/myers-backtrack.js";
import { inspDiffPrintPart } from "../src/backend/wasm/inspb/diff-print.js";
import { NetBuilder } from "../src/backend/wasm/net.js";
import { netbPlumbingPart } from "../src/backend/wasm/netb/plumbing.js";
import { netbTypeAccessorsPart } from "../src/backend/wasm/netb/type-accessors.js";
import { netbTypesPart } from "../src/backend/wasm/netb/types.js";
import { netbFieldsPart } from "../src/backend/wasm/netb/fields.js";
import { netbRecordsPart } from "../src/backend/wasm/netb/records.js";
import { netbListenersPart } from "../src/backend/wasm/netb/listeners.js";
import { netbErrorsPart } from "../src/backend/wasm/netb/errors.js";
import { netbIpPart } from "../src/backend/wasm/netb/ip.js";
import { netbReadablePushPart } from "../src/backend/wasm/netb/readable-push.js";
import { netbReadableReadPart } from "../src/backend/wasm/netb/readable-read.js";
import { netbReadableFlowPart } from "../src/backend/wasm/netb/readable-flow.js";
import { netbWritableWritePart } from "../src/backend/wasm/netb/writable-write.js";
import { netbWritableOnwritePart } from "../src/backend/wasm/netb/writable-onwrite.js";
import { netbHttpSocketPart } from "../src/backend/wasm/netb/http-socket.js";
import { netbFinishPart } from "../src/backend/wasm/netb/finish.js";
import { netbDestroyPart } from "../src/backend/wasm/netb/destroy.js";
import { netbSocketPart } from "../src/backend/wasm/netb/socket.js";
import { netbHostRequestsPart } from "../src/backend/wasm/netb/host-requests.js";
import { netbServerPart } from "../src/backend/wasm/netb/server.js";
import { netbConnectPart } from "../src/backend/wasm/netb/connect.js";
import { netbLookupPart } from "../src/backend/wasm/netb/lookup.js";
import { netbEventsPart } from "../src/backend/wasm/netb/events.js";
import { netbLoopPart } from "../src/backend/wasm/netb/loop.js";
import { PathBuilder } from "../src/backend/wasm/path.js";
import { pathInternalsPart } from "../src/backend/wasm/pathb/internals.js";
import { pathPosixComponentsPart } from "../src/backend/wasm/pathb/posix-components.js";
import { pathPosixNormalizeJoinPart } from "../src/backend/wasm/pathb/posix-normalize-join.js";
import { pathPosixResolvePart } from "../src/backend/wasm/pathb/posix-resolve.js";
import { pathPosixRelativePart } from "../src/backend/wasm/pathb/posix-relative.js";
import { pathWin32PredicatesPart } from "../src/backend/wasm/pathb/win32-predicates.js";
import { pathWin32DirnameExtnamePart } from "../src/backend/wasm/pathb/win32-dirname-extname.js";
import { pathWin32BasenamePart } from "../src/backend/wasm/pathb/win32-basename.js";
import { pathWin32NormalizeRawPart } from "../src/backend/wasm/pathb/win32-normalize-raw.js";
import { pathWin32JoinPart } from "../src/backend/wasm/pathb/win32-join.js";
import { pathWin32ResolvePart } from "../src/backend/wasm/pathb/win32-resolve.js";
import { pathWin32RelativePart } from "../src/backend/wasm/pathb/win32-relative.js";
import { HttpBuilder } from "../src/backend/wasm/http.js";
import { httpbPlumbingPart } from "../src/backend/wasm/httpb/plumbing.js";
import { httpbTypeAccessorsPart } from "../src/backend/wasm/httpb/type-accessors.js";
import { httpbTypesPart } from "../src/backend/wasm/httpb/types.js";
import { httpbListenersPart } from "../src/backend/wasm/httpb/listeners.js";
import { httpbStringsPart } from "../src/backend/wasm/httpb/strings.js";
import { httpbParserCallbacksPart } from "../src/backend/wasm/httpb/parser-callbacks.js";
import { httpbParserPart } from "../src/backend/wasm/httpb/parser.js";
import { httpbCommonPart } from "../src/backend/wasm/httpb/common.js";
import { httpbIncomingReadPart } from "../src/backend/wasm/httpb/incoming-read.js";
import { httpbIncomingEndPart } from "../src/backend/wasm/httpb/incoming-end.js";
import { httpbPipePart } from "../src/backend/wasm/httpb/pipe.js";
import { httpbOutgoingHeadersPart } from "../src/backend/wasm/httpb/outgoing-headers.js";
import { httpbOutgoingWritePart } from "../src/backend/wasm/httpb/outgoing-write.js";
import { httpbOutgoingStoreHeaderPart } from "../src/backend/wasm/httpb/outgoing-store-header.js";
import { httpbOutgoingEndPart } from "../src/backend/wasm/httpb/outgoing-end.js";
import { httpbIncomingHeadersPart } from "../src/backend/wasm/httpb/incoming-headers.js";
import { httpbServerResponsePart } from "../src/backend/wasm/httpb/server-response.js";
import { httpbServerPart } from "../src/backend/wasm/httpb/server.js";
import { httpbServerConnectionPart } from "../src/backend/wasm/httpb/server-connection.js";
import { httpbClientRequestPart } from "../src/backend/wasm/httpb/client-request.js";
import { httpbClientSocketPart } from "../src/backend/wasm/httpb/client-socket.js";
import { httpbAgentPart } from "../src/backend/wasm/httpb/agent.js";
import { httpbAgentSocketsPart } from "../src/backend/wasm/httpb/agent-sockets.js";
import { httpbSurfacePart } from "../src/backend/wasm/httpb/surface.js";
import { FsBuilder } from "../src/backend/wasm/fs.js";
import { fsStagingPart } from "../src/backend/wasm/fsb/staging.js";
import { fsThrowStatusPart } from "../src/backend/wasm/fsb/throw-status.js";
import { fsReadOpsPart } from "../src/backend/wasm/fsb/read-ops.js";
import { fsWatchPart } from "../src/backend/wasm/fsb/watch.js";
import { fsWriteOpsPart } from "../src/backend/wasm/fsb/write-ops.js";
import { fsSimpleOpsPart } from "../src/backend/wasm/fsb/simple-ops.js";
import { fsRmPart } from "../src/backend/wasm/fsb/rm.js";
import { fsAccessModePart } from "../src/backend/wasm/fsb/access-mode.js";
import { fsTwoPathPart } from "../src/backend/wasm/fsb/two-path.js";
import { fsFdSyncPart } from "../src/backend/wasm/fsb/fd-sync.js";
import { fsFileHandlePart } from "../src/backend/wasm/fsb/filehandle.js";
import { fsStatPart } from "../src/backend/wasm/fsb/stat.js";
import { fsRealpathPart } from "../src/backend/wasm/fsb/realpath.js";
import { HostEvBuilder } from "../src/backend/wasm/hostev.js";
import { hevPlumbingPart } from "../src/backend/wasm/hostevb/plumbing.js";
import { hevTypeAccessorsPart } from "../src/backend/wasm/hostevb/type-accessors.js";
import { hevSignalsPart } from "../src/backend/wasm/hostevb/signals.js";
import { hevWatchPart } from "../src/backend/wasm/hostevb/watch.js";
import { hevStdinListsPart } from "../src/backend/wasm/hostevb/stdin-lists.js";
import { hevStdinFlowPart } from "../src/backend/wasm/hostevb/stdin-flow.js";
import { hevReadlinePart } from "../src/backend/wasm/hostevb/readline.js";
import { hevReadlineLinesPart } from "../src/backend/wasm/hostevb/readline-lines.js";
import { hevStdinEventsPart } from "../src/backend/wasm/hostevb/stdin-events.js";
import { hevLoopPart } from "../src/backend/wasm/hostevb/loop.js";

describe("the StreamBuilder's parts", () => {
  const streamParts: [string, object][] = [
    ["sbTypesPart", sbTypesPart],
    ["sbTickPart", sbTickPart],
    ["sbEncodingPart", sbEncodingPart],
    ["sbPushPart", sbPushPart],
    ["sbReadPart", sbReadPart],
    ["sbFlowPart", sbFlowPart],
    ["sbLoopListPart", sbLoopListPart],
    ["sbForAwaitPart", sbForAwaitPart],
    ["sbLoopFailPart", sbLoopFailPart],
    ["sbConsumersPart", sbConsumersPart],
    ["sbFromArrayPart", sbFromArrayPart],
    ["sbPipePart", sbPipePart],
    ["sbDestroyPart", sbDestroyPart],
    ["sbReadableOpsPart", sbReadableOpsPart],
    ["sbFinishedPart", sbFinishedPart],
    ["sbPipelinePart", sbPipelinePart],
    ["sbPropsPart", sbPropsPart],
    ["sbWritePart", sbWritePart],
    ["sbAfterWritePart", sbAfterWritePart],
    ["sbWriteCompletionPart", sbWriteCompletionPart],
    ["sbTransformPart", sbTransformPart],
    ["sbWritableOpsPart", sbWritableOpsPart],
    ["sbOverridesPart", sbOverridesPart],
  ];

  test("the parts listed here are exactly the parts stream.ts installs", () => {
    const listed = streamParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(StreamBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on StreamBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of streamParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(StreamBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a StreamBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof StreamBuilder>[0];
    const deps = {} as ConstructorParameters<typeof StreamBuilder>[1];
    const sb = new StreamBuilder(mb, deps);
    const names = installedPartMethods(StreamBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(sb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(sb, "fns")).toBe(true);
    expect(Object.hasOwn(sb, "finCleanupStructField")).toBe(true);
  });
});

describe("the JsonBuilder's parts", () => {
  const jsonParts: [string, object][] = [
    ["jbCursorPart", jbCursorPart],
    ["jbErrorsPart", jbErrorsPart],
    ["jbStringPart", jbStringPart],
    ["jbNumberPart", jbNumberPart],
    ["jbValuePart", jbValuePart],
    ["jbSdcShiftPart", jbSdcShiftPart],
    ["jbSdcRoundPart", jbSdcRoundPart],
    ["jbSdcPart", jbSdcPart],
    ["jbFixedPart", jbFixedPart],
    ["jbPrecisionPart", jbPrecisionPart],
    ["jbBufferPart", jbBufferPart],
    ["jbIndentPart", jbIndentPart],
    ["jbCircularPart", jbCircularPart],
    ["jbDynEntryPart", jbDynEntryPart],
    ["jbPutDynPart", jbPutDynPart],
    ["jbToJsonPart", jbToJsonPart],
  ];

  test("the parts listed here are exactly the parts json.ts installs", () => {
    const listed = jsonParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(JsonBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on JsonBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of jsonParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(JsonBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a JsonBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof JsonBuilder>[0];
    const deps = {} as ConstructorParameters<typeof JsonBuilder>[1];
    const jb = new JsonBuilder(mb, deps);
    const names = installedPartMethods(JsonBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(jb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(jb, "fns")).toBe(true);
    expect(Object.hasOwn(jb, "jbDepthG")).toBe(true);
  });
});

describe("the InspectBuilder's parts", () => {
  const inspParts: [string, object][] = [
    ["inspBufferPart", inspBufferPart],
    ["inspWidthPart", inspWidthPart],
    ["inspQuotePart", inspQuotePart],
    ["inspLeavesPart", inspLeavesPart],
    ["inspStackPart", inspStackPart],
    ["inspFramesPart", inspFramesPart],
    ["inspGroupPart", inspGroupPart],
    ["inspEndPart", inspEndPart],
    ["inspCircularPart", inspCircularPart],
    ["inspErrorsPart", inspErrorsPart],
    ["inspDynPart", inspDynPart],
    ["inspDynWalkPart", inspDynWalkPart],
    ["inspAssertRenderPart", inspAssertRenderPart],
    ["inspCfValuePart", inspCfValuePart],
    ["inspMyersForwardPart", inspMyersForwardPart],
    ["inspMyersBacktrackPart", inspMyersBacktrackPart],
    ["inspDiffPrintPart", inspDiffPrintPart],
  ];

  test("the parts listed here are exactly the parts inspect.ts installs", () => {
    const listed = inspParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(InspectBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on InspectBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of inspParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(InspectBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an InspectBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof InspectBuilder>[0];
    const deps = {} as ConstructorParameters<typeof InspectBuilder>[1];
    const ib = new InspectBuilder(mb, deps);
    const names = installedPartMethods(InspectBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ib, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ib, "fns")).toBe(true);
    expect(Object.hasOwn(ib, "ibField")).toBe(true);
  });
});

describe("the NetBuilder's parts", () => {
  const netParts: [string, object][] = [
    ["netbPlumbingPart", netbPlumbingPart],
    ["netbTypeAccessorsPart", netbTypeAccessorsPart],
    ["netbTypesPart", netbTypesPart],
    ["netbFieldsPart", netbFieldsPart],
    ["netbRecordsPart", netbRecordsPart],
    ["netbListenersPart", netbListenersPart],
    ["netbErrorsPart", netbErrorsPart],
    ["netbIpPart", netbIpPart],
    ["netbReadablePushPart", netbReadablePushPart],
    ["netbReadableReadPart", netbReadableReadPart],
    ["netbReadableFlowPart", netbReadableFlowPart],
    ["netbWritableWritePart", netbWritableWritePart],
    ["netbWritableOnwritePart", netbWritableOnwritePart],
    ["netbHttpSocketPart", netbHttpSocketPart],
    ["netbFinishPart", netbFinishPart],
    ["netbDestroyPart", netbDestroyPart],
    ["netbSocketPart", netbSocketPart],
    ["netbHostRequestsPart", netbHostRequestsPart],
    ["netbServerPart", netbServerPart],
    ["netbConnectPart", netbConnectPart],
    ["netbLookupPart", netbLookupPart],
    ["netbEventsPart", netbEventsPart],
    ["netbLoopPart", netbLoopPart],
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
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(NetBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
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

describe("the PathBuilder's parts", () => {
  const pathParts: [string, object][] = [
    ["pathInternalsPart", pathInternalsPart],
    ["pathPosixComponentsPart", pathPosixComponentsPart],
    ["pathPosixNormalizeJoinPart", pathPosixNormalizeJoinPart],
    ["pathPosixResolvePart", pathPosixResolvePart],
    ["pathPosixRelativePart", pathPosixRelativePart],
    ["pathWin32PredicatesPart", pathWin32PredicatesPart],
    ["pathWin32DirnameExtnamePart", pathWin32DirnameExtnamePart],
    ["pathWin32BasenamePart", pathWin32BasenamePart],
    ["pathWin32NormalizeRawPart", pathWin32NormalizeRawPart],
    ["pathWin32JoinPart", pathWin32JoinPart],
    ["pathWin32ResolvePart", pathWin32ResolvePart],
    ["pathWin32RelativePart", pathWin32RelativePart],
  ];

  test("the parts listed here are exactly the parts path.ts installs", () => {
    const listed = pathParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(PathBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on PathBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of pathParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(PathBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a PathBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof PathBuilder>[0];
    const deps = {} as ConstructorParameters<typeof PathBuilder>[1];
    const pb = new PathBuilder(mb, deps);
    const names = installedPartMethods(PathBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(pb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(pb, "fns")).toBe(true);
    expect(Object.hasOwn(pb, "cwdGlobal")).toBe(true);
  });
});

describe("the HttpBuilder's parts", () => {
  const httpParts: [string, object][] = [
    ["httpbPlumbingPart", httpbPlumbingPart],
    ["httpbTypeAccessorsPart", httpbTypeAccessorsPart],
    ["httpbTypesPart", httpbTypesPart],
    ["httpbListenersPart", httpbListenersPart],
    ["httpbStringsPart", httpbStringsPart],
    ["httpbParserCallbacksPart", httpbParserCallbacksPart],
    ["httpbParserPart", httpbParserPart],
    ["httpbCommonPart", httpbCommonPart],
    ["httpbIncomingReadPart", httpbIncomingReadPart],
    ["httpbIncomingEndPart", httpbIncomingEndPart],
    ["httpbPipePart", httpbPipePart],
    ["httpbOutgoingHeadersPart", httpbOutgoingHeadersPart],
    ["httpbOutgoingWritePart", httpbOutgoingWritePart],
    ["httpbOutgoingStoreHeaderPart", httpbOutgoingStoreHeaderPart],
    ["httpbOutgoingEndPart", httpbOutgoingEndPart],
    ["httpbIncomingHeadersPart", httpbIncomingHeadersPart],
    ["httpbServerResponsePart", httpbServerResponsePart],
    ["httpbServerPart", httpbServerPart],
    ["httpbServerConnectionPart", httpbServerConnectionPart],
    ["httpbClientRequestPart", httpbClientRequestPart],
    ["httpbClientSocketPart", httpbClientSocketPart],
    ["httpbAgentPart", httpbAgentPart],
    ["httpbAgentSocketsPart", httpbAgentSocketsPart],
    ["httpbSurfacePart", httpbSurfacePart],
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
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(HttpBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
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

describe("the FsBuilder's parts", () => {
  const fsbParts: [string, object][] = [
    ["fsStagingPart", fsStagingPart],
    ["fsThrowStatusPart", fsThrowStatusPart],
    ["fsReadOpsPart", fsReadOpsPart],
    ["fsWatchPart", fsWatchPart],
    ["fsWriteOpsPart", fsWriteOpsPart],
    ["fsSimpleOpsPart", fsSimpleOpsPart],
    ["fsRmPart", fsRmPart],
    ["fsAccessModePart", fsAccessModePart],
    ["fsTwoPathPart", fsTwoPathPart],
    ["fsFdSyncPart", fsFdSyncPart],
    ["fsFileHandlePart", fsFileHandlePart],
    ["fsStatPart", fsStatPart],
    ["fsRealpathPart", fsRealpathPart],
  ];

  test("the parts listed here are exactly the parts fs.ts installs", () => {
    const listed = fsbParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FsBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FsBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fsbParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FsBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a FsBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof FsBuilder>[0];
    const deps = {} as ConstructorParameters<typeof FsBuilder>[1];
    const fb = new FsBuilder(mb, deps);
    const names = installedPartMethods(FsBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fb, "fns")).toBe(true);
    expect(Object.hasOwn(fb, "deps")).toBe(true);
  });
});

describe("the HostEvBuilder's parts", () => {
  const hevParts: [string, object][] = [
    ["hevPlumbingPart", hevPlumbingPart],
    ["hevTypeAccessorsPart", hevTypeAccessorsPart],
    ["hevSignalsPart", hevSignalsPart],
    ["hevWatchPart", hevWatchPart],
    ["hevStdinListsPart", hevStdinListsPart],
    ["hevStdinFlowPart", hevStdinFlowPart],
    ["hevReadlinePart", hevReadlinePart],
    ["hevReadlineLinesPart", hevReadlineLinesPart],
    ["hevStdinEventsPart", hevStdinEventsPart],
    ["hevLoopPart", hevLoopPart],
  ];

  test("the parts listed here are exactly the parts hostev.ts installs", () => {
    const listed = hevParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(HostEvBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on HostEvBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of hevParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(HostEvBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a HostEvBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof HostEvBuilder>[0];
    const deps = {} as ConstructorParameters<typeof HostEvBuilder>[1];
    const hb = new HostEvBuilder(mb, deps);
    const names = installedPartMethods(HostEvBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(hb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(hb, "fns")).toBe(true);
    expect(Object.hasOwn(hb, "deps")).toBe(true);
  });
});
