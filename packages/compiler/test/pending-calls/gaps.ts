/* GH #1051: the known gaps: what a kind of node leaves untested on some path,
 * by where the exception comes from. `raises` holds the function that raises,
 * with the one that calls it, and before a colon the node that calls into the
 * runtime, when that stands in another function of the program. A gap that is
 * not here fails pending-calls.test.ts, and so does one that is here and no
 * more in the modules: the list gets shorter.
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
      "bytesNew",
    ],
    raises: [
      "bytes.new:u8",
    ],
    then: "its node ends", afterSwitch: true,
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
      "caughtToDyn", "dynFrom",
    ],
    raises: [
      "dyn.fromError > %errv.get", "dyn.fromError > %errv.keys", "dyn.viewCall0 > (through a reference)",
      "dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "console.receiver", "dyn.keySet", "dynInvoke", "insp.dynS", "jsOp callFn", "jsOp callMethod", "jsOp div",
      "jsOp ge", "jsOp getIdx", "jsOp gt", "jsOp le", "jsOp lt", "jsOp mod", "jsOp mul", "jsOp pow", "jsOp setIdx",
      "jsOp sub", "process.emitWarning",
    ],
    raises: [
      "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "dyn.arrAt", "jsOp callFn",
    ],
    raises: [
      "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
    ],
    then: "another node begins", afterSwitch: true,
  },
  {
    kinds: [
      "dynHasKey",
    ],
    raises: [
      "dyn.bytesProtoHas > dyn.hasKey", "dyn.bytesProtoHas > dyn.om.getProto", "dyn.fnHas > dyn.hasOwn",
      "dyn.hasKey > dyn.hasOwn", "dyn.hasOwn", "dyn.hasOwn > dyn.hasOwn", "dyn.inheritsStatic > dyn.hasOwn",
      "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "dynHasKey",
    ],
    raises: [
      "dyn.fnHas > dyn.hasOwn", "dyn.hasOwn > dyn.hasOwn", "dyn.viewCall0 > (through a reference)",
      "dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "dynTest", "jsExit", "jsFits", "jsOp ge", "jsOp getIdx", "jsOp gt", "jsOp le", "jsOp lt", "jsOp mul",
      "jsOp setIdx", "jsOp sub",
    ],
    raises: [
      "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "fieldSet",
    ],
    raises: [
      "dyn.errFieldSync > %errv.get", "dyn.fromError > %errv.get", "dyn.fromError > %errv.keys",
      "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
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
      "jsonStringify",
    ],
    raises: [
      "json.write:bigint",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp add",
    ],
    raises: [
      "dyn.errLiveMember > %errv.get", "dyn.viewCall0 > (through a reference)",
      "dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp add",
    ],
    raises: [
      "dyn.errLiveMember > %errv.get", "dyn.viewCall0 > (through a reference)",
      "dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: true,
  },
  {
    kinds: [
      "jsOp neg",
    ],
    raises: [
      "big.dyn:neg", "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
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
      "typedIntegrity",
    ],
    raises: [
      "dyn.om.integrity > dyn.om.typedIntegrity", "dyn.viewCall0 > (through a reference)",
      "dyn.viewCall1 > (through a reference)", "dyn.viewCall2 > (through a reference)",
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
      "console.swapped", "dyn.arrLen", "dyn.errInstanceof", "error.newDom", "error.toString", "process.emitWarning",
    ],
    raises: [
      "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends", afterSwitch: false,
  },
  {
    kinds: [
      "dyn.arrAt",
    ],
    raises: [
      "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
      "dyn.viewCall2 > (through a reference)",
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
