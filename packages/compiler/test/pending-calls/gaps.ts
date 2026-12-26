/* GH #1051: the known gaps: what a kind of node leaves untested on some path,
 * by where the exception comes from. `raises` holds the function that raises,
 * with the one that calls it, and before a colon the node that calls into the
 * runtime, when that stands in another function of the program. Where a view's
 * accessor raises (dyn.viewCall*), the function that the node calls stands
 * before a colon too. A gap that is not here fails pending-calls.test.ts, and
 * so does one that is here and no more in the modules: the list gets shorter.
 *
 * A gap that only a call "through a reference" shows may be none: the analysis
 * takes every function of the type. */

interface Gaps {
  /** A runtime call by its name, another node by its kind (nodes.ts). */
  kinds: readonly string[];
  raises: readonly string[];
  /** What comes instead of the test (walk.ts, Lost). */
  then: string;
  /** Still open with the shared checks on (SHARED_CHECKS)? */
  afterSwitch: boolean;
}

const GAPS: readonly Gaps[] = [
  {
    kinds: [
      "assert.eqDyn",
    ],
    raises: [
      "dyn.call > (through a reference)", "dyn.call > json.toFixed", "dyn.call > json.toPrecision",
      "dyn.callGetter > dyn.call", "insp.cfValue > dyn.keyGet", "insp.cfValue > dyn.objWalk",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "call",
    ],
    raises: [
      "the program's dynFrom: dyn.fromError > %errv.get", "the program's dynFrom: dyn.fromError > %errv.keys",
      "the program's dynFrom: dyn.viewCall0 > (through a reference)",
      "the program's dynFrom: dyn.viewCall1 > (through a reference)",
      "the program's jsonStringify: json.write:bigint",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "caughtToDyn",
    ],
    raises: [
      "dyn.fromError > %errv.get", "dyn.fromError > %errv.keys",
      "dyn.fromError: dyn.viewCall0 > (through a reference)", "dyn.fromError: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "console.receiver",
    ],
    raises: [
      "dyn.objOf: dyn.viewCall0 > (through a reference)", "dyn.objOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "dyn.arrAt", "jsOp callFn",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "another node begins", afterSwitch: true,
  },
  {
    kinds: [
      "dyn.keySet",
    ],
    raises: [
      "dyn.toError: dyn.viewCall0 > (through a reference)", "dyn.toError: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "dynFrom",
    ],
    raises: [
      "dyn.from:object:%Error: dyn.viewCall0 > (through a reference)",
      "dyn.from:object:%Error: dyn.viewCall1 > (through a reference)", "dyn.fromError > %errv.get",
      "dyn.fromError > %errv.keys",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "dynHasKey",
    ],
    raises: [
      "dyn.chainGet: dyn.viewCall0 > (through a reference)", "dyn.chainGet: dyn.viewCall1 > (through a reference)",
      "dyn.fnHas > dyn.hasOwn", "dyn.fnHas: dyn.viewCall0 > (through a reference)",
      "dyn.fnHas: dyn.viewCall1 > (through a reference)", "dyn.hasOwn > dyn.hasOwn",
      "dyn.objOf: dyn.viewCall0 > (through a reference)", "dyn.objOf: dyn.viewCall1 > (through a reference)",
      "dyn.viewCall1: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "dynHasKey",
    ],
    raises: [
      "dyn.bytesProtoHas > dyn.hasKey", "dyn.bytesProtoHas > dyn.om.getProto",
      "dyn.bytesProtoHas: dyn.viewCall0 > (through a reference)",
      "dyn.bytesProtoHas: dyn.viewCall1 > (through a reference)",
      "dyn.chainGet: dyn.viewCall0 > (through a reference)", "dyn.chainGet: dyn.viewCall1 > (through a reference)",
      "dyn.fnHas > dyn.hasOwn", "dyn.fnHas: dyn.viewCall0 > (through a reference)",
      "dyn.fnHas: dyn.viewCall1 > (through a reference)", "dyn.hasKey > dyn.hasOwn", "dyn.hasOwn",
      "dyn.hasOwn > dyn.hasOwn", "dyn.hasOwn: dyn.viewCall0 > (through a reference)",
      "dyn.hasOwn: dyn.viewCall1 > (through a reference)", "dyn.inheritsStatic > dyn.hasOwn",
      "dyn.objOf: dyn.viewCall0 > (through a reference)", "dyn.objOf: dyn.viewCall1 > (through a reference)",
      "dyn.viewCall1: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "dynInvoke", "jsOp callMethod",
    ],
    raises: [
      "dyn.icCallProbe:proto: dyn.viewCall0 > (through a reference)",
      "dyn.icCallProbe:proto: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "dynTest",
    ],
    raises: [
      "dyn.isError: dyn.viewCall0 > (through a reference)", "dyn.isError: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "fieldSet",
    ],
    raises: [
      "dyn.errFieldSync > %errv.get", "dyn.errFieldSync: dyn.viewCall0 > (through a reference)",
      "dyn.errFieldSync: dyn.viewCall1 > (through a reference)",
      "dyn.errNameOwned: dyn.viewCall0 > (through a reference)",
      "dyn.errNameOwned: dyn.viewCall1 > (through a reference)", "dyn.fromError > %errv.get",
      "dyn.fromError > %errv.keys",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "http.request", "http.requestAgent", "http.requestAgentCb", "http.requestCb",
    ],
    raises: [
      "dyn.fnNameProp > dyn.keyGet",
    ],
    then: "another node begins", afterSwitch: true,
  },
  {
    kinds: [
      "http.requestUrlCb", "https.requestUrlCb",
    ],
    raises: [
      "url.httpAuth > uri.decodeUriComponent",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "https.requestCb",
    ],
    raises: [
      "dyn.fnNameProp > dyn.keyGet", "http.httpsGlobalAgent > http.agentNew",
    ],
    then: "another node begins", afterSwitch: true,
  },
  {
    kinds: [
      "insp.dynS",
    ],
    raises: [
      "dyn.fmtSUser: dyn.viewCall0 > (through a reference)", "dyn.fmtSUser: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "jsExit",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
      "dyn.viewLen: dyn.viewCall0 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsFits",
    ],
    raises: [
      "dyn.fits:Erecord:r*: dyn.viewCall0 > (through a reference)",
      "dyn.fits:Erecord:r*: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp add",
    ],
    raises: [
      "dyn.errLiveMember > %errv.get", "jsToNumber: dyn.viewCall0 > (through a reference)",
      "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp add",
    ],
    raises: [
      "dyn.errLiveMember > %errv.get", "jsToNumber: dyn.viewCall0 > (through a reference)",
      "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp callFn", "jsOp getIdx", "jsOp setIdx",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
      "dyn.toStr: dyn.viewCall0 > (through a reference)", "dyn.toStr: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp div", "jsOp mod", "jsOp mul", "jsOp pow", "jsOp sub",
    ],
    raises: [
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp ge",
    ],
    raises: [
      "big.dynCmp:ge: dyn.viewCall0 > (through a reference)", "big.dynCmp:ge: dyn.viewCall1 > (through a reference)",
      "dyn.toStr: dyn.viewCall0 > (through a reference)", "dyn.toStr: dyn.viewCall1 > (through a reference)",
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp ge", "jsOp gt", "jsOp le", "jsOp lt",
    ],
    raises: [
      "dyn.toStr: dyn.viewCall0 > (through a reference)", "dyn.toStr: dyn.viewCall1 > (through a reference)",
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp getIdx", "jsOp setIdx",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp gt",
    ],
    raises: [
      "big.dynCmp:gt: dyn.viewCall0 > (through a reference)", "big.dynCmp:gt: dyn.viewCall1 > (through a reference)",
      "dyn.toStr: dyn.viewCall0 > (through a reference)", "dyn.toStr: dyn.viewCall1 > (through a reference)",
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp le",
    ],
    raises: [
      "big.dynCmp:le: dyn.viewCall0 > (through a reference)", "big.dynCmp:le: dyn.viewCall1 > (through a reference)",
      "dyn.toStr: dyn.viewCall0 > (through a reference)", "dyn.toStr: dyn.viewCall1 > (through a reference)",
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp lt",
    ],
    raises: [
      "big.dynCmp:lt: dyn.viewCall0 > (through a reference)", "big.dynCmp:lt: dyn.viewCall1 > (through a reference)",
      "dyn.toStr: dyn.viewCall0 > (through a reference)", "dyn.toStr: dyn.viewCall1 > (through a reference)",
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp mul", "jsOp sub",
    ],
    raises: [
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp neg",
    ],
    raises: [
      "big.dyn:neg", "jsToNumber: dyn.viewCall0 > (through a reference)",
      "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsonStringify",
    ],
    raises: [
      "json.write:bigint",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "new",
    ],
    raises: [
      "the program's fieldSet: dyn.errFieldSync > %errv.get", "the program's fieldSet: dyn.fromError > %errv.get",
      "the program's fieldSet: dyn.fromError > %errv.keys",
      "the program's fieldSet: dyn.viewCall0 > (through a reference)",
      "the program's fieldSet: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "process.emitWarning",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
      "dyn.isError: dyn.viewCall0 > (through a reference)", "dyn.isError: dyn.viewCall1 > (through a reference)",
      "dyn.objOf: dyn.viewCall0 > (through a reference)", "dyn.objOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "typedIntegrity",
    ],
    raises: [
      "dyn.om.integrity > dyn.om.typedIntegrity", "dyn.om.integrity: dyn.viewCall0 > (through a reference)",
      "dyn.om.integrity: dyn.viewCall1 > (through a reference)",
      "dyn.om.integrity: dyn.viewCall2 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "buffer.concat",
    ],
    raises: [
      "bytes.concatLen > bytes.validateOff",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "call",
    ],
    raises: [
      "the program's process.emitWarning", "the program's process.emitWarning: dyn.keyGetV > dyn.keyGet",
      "the program's process.emitWarning: dyn.viewCall0 > (through a reference)",
      "the program's process.emitWarning: dyn.viewCall1 > (through a reference)",
      "the program's process.emitWarning: dyn.viewKeyGet > dyn.keyGet", "the program's setIntrinsic add",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "callValue", "virtualCall",
    ],
    raises: [
      "the program's setIntrinsic add",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "console.swapped",
    ],
    raises: [
      "console.swapped: dyn.viewCall0 > (through a reference)",
      "console.swapped: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "dyn.arrAt",
    ],
    raises: [
      "dyn.forOfAt: dyn.viewCall0 > (through a reference)", "dyn.forOfAt: dyn.viewCall1 > (through a reference)",
      "dyn.forOfAt: dyn.viewCall2 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "dyn.arrLen",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "dyn.errInstanceof",
    ],
    raises: [
      "dyn.toError: dyn.viewCall0 > (through a reference)", "dyn.toError: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "dyn.ownSymbols",
    ],
    raises: [
      "dyn.call > json.toFixed", "dyn.call > json.toPrecision", "dyn.callGetter > dyn.call",
      "dyn.ownSymbols > dyn.objWalk",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "error.newDom",
    ],
    raises: [
      "domex.new: dyn.viewCall0 > (through a reference)", "domex.new: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "error.toString",
    ],
    raises: [
      "err.toStrLive:typed: dyn.viewCall0 > (through a reference)",
      "err.toStrLive:typed: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "insp.error",
    ],
    raises: [
      "dyn.call > (through a reference)", "dyn.call > json.toFixed", "dyn.call > json.toPrecision",
      "dyn.callGetter > dyn.call", "insp.dynError > dyn.objWalk",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "process.emitWarning",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
      "dyn.isError: dyn.viewCall0 > (through a reference)", "dyn.isError: dyn.viewCall1 > (through a reference)",
      "dyn.objOf: dyn.viewCall0 > (through a reference)", "dyn.objOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "readable.nextChunkDyn", "readable.pushNull",
    ],
    raises: [
      "ee.emitDispatch > (through a reference)", "rs.callRead > (through a reference)",
      "rs.destroyErr > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "readable.pause", "readable.pipe", "readable.read", "readable.unpipe", "sp.pipeline", "stream.pipeline",
      "stream.pipelineDyn",
    ],
    raises: [
      "ee.emitDispatch > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "readable.push",
    ],
    raises: [
      "ee.emitDispatch > (through a reference)", "rs.callRead > (through a reference)",
      "rs.decodeUtf8Step > bytes.new:u8",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "readable.pushStr", "readable.pushU",
    ],
    raises: [
      "ee.emitDispatch > (through a reference)", "rs.callRead > (through a reference)",
      "rs.decodeUtf8Step > bytes.new:u8", "rs.destroyErr > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "readable.pushStrEnc", "readable.unshift", "readable.unshiftStr",
    ],
    raises: [
      "ee.emitDispatch > (through a reference)", "rs.decodeUtf8Step > bytes.new:u8",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "readable.setEncoding",
    ],
    raises: [
      "rs.decodeUtf8Step > bytes.new:u8",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "sc.buffer", "sc.json", "sc.text",
    ],
    raises: [
      "json.array > json.throwAt", "json.array > json.value", "json.hex4 > json.throwAt",
      "json.number > json.throwAt", "json.object > json.throwAt", "json.object > json.value",
      "json.parse > json.throwAtBare", "json.parse > json.throwEnd", "json.parse > json.value",
      "json.string > json.throwAt", "json.string > json.throwEnd", "json.value > json.throwEnd",
      "json.value > json.throwToken", "rs.settleConsumer > bytes.new:u8:Buffer",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "stream.destroy", "stream.destroyAborted", "stream.destroyErr",
    ],
    raises: [
      "rs.destroyErr > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "writable.end",
    ],
    raises: [
      "ee.emitDispatch > (through a reference)", "rs.destroyErr > (through a reference)",
      "ws.maybeFinish > (through a reference)", "ws.write > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "writable.write",
    ],
    raises: [
      "ws.write > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "writable.writeStr",
    ],
    raises: [
      "rs.destroyErr > (through a reference)", "ws.write > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
];

const flat = (gaps: readonly Gaps[]): ReadonlySet<string> =>
  new Set(gaps.flatMap((g) => g.kinds.flatMap((kind) => g.raises.map((from) => `${kind}: ${from}; then ${g.then}`))));

export const KNOWN_GAPS = flat(GAPS);
export const KNOWN_GAPS_SHARED = flat(GAPS.filter((g) => g.afterSwitch));
