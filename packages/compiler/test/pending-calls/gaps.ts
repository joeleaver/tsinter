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
    then: "another call that can raise",
  },
  {
    kinds: [
      "call",
    ],
    raises: [
      "the program's dynFrom: dyn.fromError > %errv.get", "the program's dynFrom: dyn.fromError > %errv.keys",
      "the program's dynFrom: dyn.viewCall0 > (through a reference)",
      "the program's dynFrom: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends",
  },
  {
    kinds: [
      "caughtToDyn",
    ],
    raises: [
      "dyn.fromError > %errv.get", "dyn.fromError > %errv.keys",
      "dyn.fromError: dyn.viewCall0 > (through a reference)", "dyn.fromError: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends",
  },
  {
    kinds: [
      "console.receiver",
    ],
    raises: [
      "dyn.objOf: dyn.viewCall0 > (through a reference)", "dyn.objOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
  },
  {
    kinds: [
      "jsOp callFn",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "another node begins",
  },
  {
    kinds: [
      "dyn.keySet",
    ],
    raises: [
      "dyn.toError: dyn.viewCall0 > (through a reference)", "dyn.toError: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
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
    then: "its node ends",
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
    then: "another call that can raise",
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
    then: "its node ends",
  },
  {
    kinds: [
      "dynInvoke", "jsOp callMethod",
    ],
    raises: [
      "dyn.icCallProbe:proto: dyn.viewCall0 > (through a reference)",
      "dyn.icCallProbe:proto: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
  },
  {
    kinds: [
      "dynTest",
    ],
    raises: [
      "dyn.isError: dyn.viewCall0 > (through a reference)", "dyn.isError: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends",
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
    then: "its node ends",
  },
  {
    kinds: [
      "http.requestUrlCb", "https.requestUrlCb",
    ],
    raises: [
      "url.httpAuth > uri.decodeUriComponent",
    ],
    then: "another call that can raise",
  },
  {
    kinds: [
      "insp.dynS",
    ],
    raises: [
      "dyn.fmtSUser: dyn.viewCall0 > (through a reference)", "dyn.fmtSUser: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
  },
  {
    kinds: [
      "jsExit",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
      "dyn.viewLen: dyn.viewCall0 > (through a reference)",
    ],
    then: "its node ends",
  },
  {
    kinds: [
      "jsFits",
    ],
    raises: [
      "dyn.fits:Erecord:r*: dyn.viewCall0 > (through a reference)",
      "dyn.fits:Erecord:r*: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends",
  },
  {
    kinds: [
      "jsOp add",
    ],
    raises: [
      "dyn.errLiveMember > %errv.get", "jsToNumber: dyn.viewCall0 > (through a reference)",
      "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
  },
  {
    kinds: [
      "jsOp add",
    ],
    raises: [
      "dyn.errLiveMember > %errv.get", "jsToNumber: dyn.viewCall0 > (through a reference)",
      "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends",
  },
  {
    kinds: [
      "jsOp callFn", "jsOp getIdx", "jsOp setIdx",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
      "dyn.toStr: dyn.viewCall0 > (through a reference)", "dyn.toStr: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
  },
  {
    kinds: [
      "jsOp div", "jsOp mod", "jsOp mul", "jsOp pow", "jsOp sub",
    ],
    raises: [
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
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
    then: "its node ends",
  },
  {
    kinds: [
      "jsOp ge", "jsOp gt", "jsOp le", "jsOp lt",
    ],
    raises: [
      "dyn.toStr: dyn.viewCall0 > (through a reference)", "dyn.toStr: dyn.viewCall1 > (through a reference)",
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
  },
  {
    kinds: [
      "jsOp getIdx", "jsOp setIdx",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends",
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
    then: "its node ends",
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
    then: "its node ends",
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
    then: "its node ends",
  },
  {
    kinds: [
      "jsOp mul", "jsOp sub",
    ],
    raises: [
      "jsToNumber: dyn.viewCall0 > (through a reference)", "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends",
  },
  {
    kinds: [
      "jsOp neg",
    ],
    raises: [
      "big.dyn:neg", "jsToNumber: dyn.viewCall0 > (through a reference)",
      "jsToNumber: dyn.viewCall1 > (through a reference)",
    ],
    then: "its node ends",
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
    then: "its node ends",
  },
  {
    kinds: [
      "process.emitWarning",
    ],
    raises: [
      "dyn.arrOf: dyn.viewCall0 > (through a reference)", "dyn.arrOf: dyn.viewCall1 > (through a reference)",
      "dyn.isError: dyn.viewCall0 > (through a reference)", "dyn.isError: dyn.viewCall1 > (through a reference)",
      "dyn.objOf: dyn.viewCall0 > (through a reference)", "dyn.objOf: dyn.viewCall1 > (through a reference)",
      "proc.warnTakesArgument: dyn.viewCall0 > (through a reference)",
      "proc.warnTakesArgument: dyn.viewCall1 > (through a reference)",
    ],
    then: "another call that can raise",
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
    then: "its node ends",
  },
];

export const KNOWN_GAPS: ReadonlySet<string> =
  new Set(GAPS.flatMap((g) => g.kinds.flatMap((kind) => g.raises.map((from) => `${kind}: ${from}; then ${g.then}`))));
