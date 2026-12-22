/* Node's argument validators that throw ERR_OUT_OF_RANGE: a Buffer size, a
 * file mode and an exit code, with errors.js's "Received" rendering. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc } from "../../../ir/nodes.js";
import { holdOperands } from "../exprs/operand-hold.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";

/** The validated size: Node's validateNumber(size, "size", 0, kMaxLength)
 * range clause — NaN fails it too — throwing ERR_OUT_OF_RANGE with the
 * "Received" rendering of lib/internal/errors.js (bufferReceivedHelper).
 * `size` is a pure read (re-emitted). Where the argument it holds
 * (`given`) may be its slot's undefined, that is ERR_INVALID_ARG_TYPE: it
 * fails the range test, so it is told apart only on the way to a throw. */
export function checkedBufferSize(L: Lowerer, size: IrExpr, loc: SrcLoc, given: IrExpr): IrExpr {
  const n = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const inRange: IrExpr = {
    kind: "logical",
    op: "&&",
    left: { kind: "bin", op: ">=", left: size, right: n(0), type: BOOL, loc },
    right: { kind: "bin", op: "<=", left: size, right: n(Number.MAX_SAFE_INTEGER), type: BOOL, loc },
    type: BOOL,
    loc,
  };
  const message: IrExpr = {
    kind: "strConcat",
    left: {
      kind: "strLit",
      value: `The value of "size" is out of range. It must be >= 0 && <= ${Number.MAX_SAFE_INTEGER}. Received `,
      type: STRING,
      loc,
    },
    right: { kind: "call", callee: bufferReceivedHelper(L, loc), args: [size], type: STRING, loc },
    type: STRING,
    loc,
  };
  const outOfRange: IrExpr = {
    kind: "libCall",
    fn: "error.nodeThrow",
    args: [n(2), { kind: "strLit", value: "ERR_OUT_OF_RANGE", type: STRING, loc }, message],
    type: F64,
    loc,
  };
  const fail: IrExpr = !mayHoldSlotUndef(given) ? outOfRange : {
    kind: "ternary",
    cond: isUndefExpr(size, false, loc),
    then: {
      kind: "libCall",
      fn: "error.nodeThrow",
      args: [
        n(1),
        { kind: "strLit", value: "ERR_INVALID_ARG_TYPE", type: STRING, loc },
        { kind: "strLit", value: 'The "size" argument must be of type number. Received undefined', type: STRING, loc },
      ],
      type: F64,
      loc,
    },
    else_: outOfRange,
    type: F64,
    loc,
  };
  return { kind: "ternary", cond: inRange, then: size, else_: fail, type: F64, loc };
}

/** Node's parseFileMode over a NUMBER mode (fs's `mode` options):
 * validateUint32 — a non-integer (NaN, Infinity, a fraction) is
 * ERR_OUT_OF_RANGE "It must be an integer", one outside [0, 2^32 - 1]
 * "It must be >= 0 && <= 4294967295", both with errors.js's "Received"
 * rendering. `name` is the option's spelling in the message: "mode" for
 * writeFile and fs.promises.mkdir, "options.mode" for mkdirSync. An
 * interned `%fs.modeMsg(m) -> string`, "" for a valid mode. */
function fileModeMessage(L: Lowerer, name: string, loc: SrcLoc): string {
  const key = `fs:modeMsg:${name}`;
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  const fn = `%fs.modeMsg.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, fn);
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const m: IrExpr = { kind: "varRef", localId: "m.0", type: F64, loc };
  const fail = (rule: string): IrStmt => ({
    kind: "return",
    value: {
      kind: "strConcat",
      left: { kind: "strLit", value: `The value of "${name}" is out of range. ${rule}. Received `, type: STRING, loc },
      right: { kind: "call", callee: bufferReceivedHelper(L, loc), args: [m], type: STRING, loc },
      type: STRING,
      loc,
    },
    loc,
  });
  const notInteger: IrExpr = {
    kind: "logical",
    op: "||",
    left: { kind: "bin", op: "!==", left: { kind: "libCall", fn: "math.trunc", args: [m], type: F64, loc }, right: m, type: BOOL, loc },
    right: { kind: "bin", op: "!==", left: { kind: "bin", op: "-", left: m, right: m, type: F64, loc }, right: num(0), type: BOOL, loc },
    type: BOOL,
    loc,
  };
  const outOfRange: IrExpr = {
    kind: "logical",
    op: "||",
    left: { kind: "bin", op: "<", left: m, right: num(0), type: BOOL, loc },
    right: { kind: "bin", op: ">", left: m, right: num(4294967295), type: BOOL, loc },
    type: BOOL,
    loc,
  };
  L.liftedFns.push({
    name: fn,
    params: [{ localId: "m.0", name: "m", type: F64 }],
    returnType: STRING,
    locals: [{ id: "m.0", name: "m", type: F64, mutable: false }],
    body: [
      { kind: "if", cond: notInteger, then: [fail("It must be an integer")], else_: null, loc },
      { kind: "if", cond: outOfRange, then: [fail("It must be >= 0 && <= 4294967295")], else_: null, loc },
      { kind: "return", value: { kind: "strLit", value: "", type: STRING, loc }, loc },
    ],
    loc,
  });
  return fn;
}

/** A synchronous fs call's mode: `%fs.modeChk(m) -> m`, throwing Node's
 * ERR_OUT_OF_RANGE RangeError (fileModeMessage) for an invalid one. */
export function checkedFileMode(L: Lowerer, mode: IrExpr, loc: SrcLoc, name = "mode"): IrExpr {
  const key = `fs:modeChk:${name}`;
  let fn = L.inspectHelpers.get(key);
  if (!fn) {
    fn = `%fs.modeChk.${L.inspectHelpers.size}`;
    L.inspectHelpers.set(key, fn);
    const m: IrExpr = { kind: "varRef", localId: "m.0", type: F64, loc };
    const msg: IrExpr = { kind: "varRef", localId: "msg.0", type: STRING, loc };
    L.liftedFns.push({
      name: fn,
      params: [{ localId: "m.0", name: "m", type: F64 }],
      returnType: F64,
      locals: [
        { id: "m.0", name: "m", type: F64, mutable: false },
        { id: "msg.0", name: "msg", type: STRING, mutable: false },
      ],
      body: [
        { kind: "varDecl", localId: "msg.0", init: { kind: "call", callee: fileModeMessage(L, name, loc), args: [m], type: STRING, loc }, loc },
        {
          kind: "if",
          cond: { kind: "bin", op: "!==", left: { kind: "strIntrinsic", method: "length", receiver: msg, args: [], type: F64, loc }, right: { kind: "numLit", value: 0, type: F64, loc }, type: BOOL, loc },
          then: [{
            kind: "exprStmt",
            expr: { kind: "libCall", fn: "error.nodeThrow", args: [{ kind: "numLit", value: 2, type: F64, loc }, { kind: "strLit", value: "ERR_OUT_OF_RANGE", type: STRING, loc }, msg], type: F64, loc },
            loc,
          }],
          else_: null,
          loc,
        },
        { kind: "return", value: m, loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: fn, args: [mode], type: F64, loc };
}

/** An fs.promises call's mode: Node validates inside the async function,
 * so an invalid mode REJECTS the returned promise with the same
 * ERR_OUT_OF_RANGE RangeError rather than throwing. `args` are the call's
 * operands before the mode: they evaluate first, then the mode, and only
 * then is it validated (holdOperands). `build` makes the call from those
 * values; the result is
 * `msg === "" ? build(args, m) : Promise.reject(RangeError(msg))`. */
export function fspCheckedFileMode(L: Lowerer, args: readonly IrExpr[], mode: IrExpr, loc: SrcLoc, name: string, build: (args: IrExpr[], mode: IrExpr) => IrExpr): IrExpr {
  const { stmts, values } = holdOperands(L, [...args, mode], "%fsp.arg", loc);
  const m = values.pop()!;
  const t = L.declareHiddenLocal("%fsp.modeMsg", STRING);
  stmts.push({ kind: "varDecl", localId: t.id, init: { kind: "call", callee: fileModeMessage(L, name, loc), args: [m], type: STRING, loc }, loc });
  const msg: IrExpr = { kind: "varRef", localId: t.id, type: STRING, loc };
  const ok = build(values, m);
  const err: IrExpr = {
    kind: "libCall",
    fn: "error.newCoded",
    args: [msg, { kind: "strLit", value: "ERR_OUT_OF_RANGE", type: STRING, loc }],
    type: { kind: "object", className: "%RangeError" },
    loc,
  };
  const result: IrExpr = {
    kind: "ternary",
    cond: { kind: "bin", op: "===", left: { kind: "strIntrinsic", method: "length", receiver: msg, args: [], type: F64, loc }, right: { kind: "numLit", value: 0, type: F64, loc }, type: BOOL, loc },
    then: ok,
    else_: { kind: "intrinsic", name: "promise.reject", args: [err], type: ok.type, loc },
    type: ok.type,
    loc,
  };
  return { kind: "seqExpr", stmts, result, type: ok.type, loc };
}

/** `%errors.received(n): string` — ERR_OUT_OF_RANGE's "Received" text for
 * a number: an integer past 2 ** 32 in magnitude gets
 * addNumericalSeparator over String(n) ("9_007_199_254_740_992"; the
 * underscore walk runs over the STRING, quirks included), everything else
 * is inspect's formatNumber (NaN, Infinity, -0). Interned once per module. */
/** `process.exitCode = n`'s check -- Node's validateInteger(n, "code")
 * at its default bounds: a non-integer (NaN, Infinity, a fraction) is
 * ERR_OUT_OF_RANGE "It must be an integer", one past the safe-integer
 * range "It must be >= -9007199254740991 && <= 9007199254740991", both
 * with errors.js's "Received" rendering. An interned
 * `%proc.exitCodeMsg(m) -> string`, "" for a valid code. */
export function exitCodeMessage(L: Lowerer, loc: SrcLoc): string {
  const key = "proc:exitCodeMsg";
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  const fn = `%proc.exitCodeMsg.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, fn);
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const m: IrExpr = { kind: "varRef", localId: "m.0", type: F64, loc };
  const fail = (rule: string): IrStmt => ({
    kind: "return",
    value: {
      kind: "strConcat",
      left: { kind: "strLit", value: `The value of "code" is out of range. ${rule}. Received `, type: STRING, loc },
      right: { kind: "call", callee: bufferReceivedHelper(L, loc), args: [m], type: STRING, loc },
      type: STRING,
      loc,
    },
    loc,
  });
  const notInteger: IrExpr = {
    kind: "logical",
    op: "||",
    left: { kind: "bin", op: "!==", left: { kind: "libCall", fn: "math.trunc", args: [m], type: F64, loc }, right: m, type: BOOL, loc },
    right: { kind: "bin", op: "!==", left: { kind: "bin", op: "-", left: m, right: m, type: F64, loc }, right: num(0), type: BOOL, loc },
    type: BOOL,
    loc,
  };
  const outOfRange: IrExpr = {
    kind: "logical",
    op: "||",
    left: { kind: "bin", op: "<", left: m, right: num(Number.MIN_SAFE_INTEGER), type: BOOL, loc },
    right: { kind: "bin", op: ">", left: m, right: num(Number.MAX_SAFE_INTEGER), type: BOOL, loc },
    type: BOOL,
    loc,
  };
  L.liftedFns.push({
    name: fn,
    params: [{ localId: "m.0", name: "m", type: F64 }],
    returnType: STRING,
    locals: [{ id: "m.0", name: "m", type: F64, mutable: false }],
    body: [
      { kind: "if", cond: notInteger, then: [fail("It must be an integer")], else_: null, loc },
      { kind: "if", cond: outOfRange, then: [fail(`It must be >= ${Number.MIN_SAFE_INTEGER} && <= ${Number.MAX_SAFE_INTEGER}`)], else_: null, loc },
      { kind: "return", value: { kind: "strLit", value: "", type: STRING, loc }, loc },
    ],
    loc,
  });
  return fn;
}

function bufferReceivedHelper(L: Lowerer, loc: SrcLoc): string {
  const key = "errors:received";
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  const name = `%errors.received.${L.inspectHelpers.size}`;
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const ref = (id: string, type: IrType): IrExpr => ({ kind: "varRef", localId: id, type, loc });
  const nv = ref("n.0", F64);
  const sv = ref("s.0", STRING);
  const iv = ref("i.0", F64);
  const rv = ref("r.0", STRING);
  const bin = (op: "+" | "-" | ">" | ">=" | "===", l: IrExpr, r: IrExpr): IrExpr => ({
    kind: "bin",
    op,
    left: l,
    right: r,
    type: op === "+" || op === "-" ? F64 : BOOL,
    loc,
  });
  const and = (l: IrExpr, r: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left: l, right: r, type: BOOL, loc });
  const slice = (args: IrExpr[]): IrExpr => ({ kind: "strIntrinsic", method: "slice", receiver: sv, args, type: STRING, loc });
  const cat = (l: IrExpr, r: IrExpr): IrExpr => ({ kind: "strConcat", left: l, right: r, type: STRING, loc });
  const isBigInteger = and(
    and(
      bin("===", { kind: "libCall", fn: "math.trunc", args: [nv], type: F64, loc }, nv),
      bin("===", bin("-", nv, nv), num(0)), // finite
    ),
    bin(">", { kind: "libCall", fn: "math.abs", args: [nv], type: F64, loc }, num(2 ** 32)),
  );
  const body: IrStmt[] = [
    {
      kind: "if",
      cond: isBigInteger,
      then: [
        { kind: "varDecl", localId: "s.0", init: { kind: "toString", operand: nv, type: STRING, loc }, loc },
        { kind: "varDecl", localId: "r.0", init: { kind: "strLit", value: "", type: STRING, loc }, loc },
        { kind: "varDecl", localId: "i.0", init: { kind: "strIntrinsic", method: "length", receiver: sv, args: [], type: F64, loc }, loc },
        {
          kind: "varDecl",
          localId: "st.0",
          init: {
            kind: "ternary",
            cond: bin("===", { kind: "strIntrinsic", method: "charCodeAt", receiver: sv, args: [num(0)], type: F64, loc }, num(45)),
            then: num(1),
            else_: num(0),
            type: F64,
            loc,
          },
          loc,
        },
        {
          kind: "while",
          cond: bin(">=", iv, bin("+", ref("st.0", F64), num(4))),
          body: [
            { kind: "assign", localId: "r.0", value: cat(cat({ kind: "strLit", value: "_", type: STRING, loc }, slice([bin("-", iv, num(3)), iv])), rv), loc },
            { kind: "assign", localId: "i.0", value: bin("-", iv, num(3)), loc },
          ],
          loc,
        },
        { kind: "return", value: cat(slice([num(0), iv]), rv), loc },
      ],
      else_: null,
      loc,
    },
    { kind: "return", value: { kind: "libCall", fn: "insp.f64", args: [nv], type: STRING, loc }, loc },
  ];
  L.inspectHelpers.set(key, name);
  L.liftedFns.push({
    name,
    params: [{ localId: "n.0", name: "n", type: F64 }],
    returnType: STRING,
    locals: [
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "s.0", name: "s", type: STRING, mutable: false },
      { id: "r.0", name: "r", type: STRING, mutable: true },
      { id: "i.0", name: "i", type: F64, mutable: true },
      { id: "st.0", name: "st", type: F64, mutable: false },
    ],
    body,
    loc,
  });
  return name;
}
