/* assert.throws / rejects / doesNotReject: the call lowerings and the
 * interned try/catch helper they call (assertThrowsHelper). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  CAUGHT,
  DYN,
  F64,
  IrExpr,
  IrLibFn,
  IrStmt,
  IrType,
  REGEX,
  STRING,
  SrcLoc,
  VOID,
  typeKey,
} from "../../../ir/nodes.js";
import { requireStatementPosition } from "./common.js";
import { type ThrowsExpected, throwsArguments, expectedArgs } from "./throws-expected.js";

/** assert.throws(fn[, expected][, message]): the zero-parameter callback
 * runs inside a synthesized try/catch helper. Bare form: any throw
 * passes, a normal return throws "Missing expected exception." — a
 * STRING second argument is Node's message form. An error-CLASS second
 * argument checks `instanceof` (a non-matching Error throws Node's
 * mismatch AssertionError); a REGEX tests String(error); an object
 * LITERAL compares its name/message/code keys (strings deep, regex
 * values by test) with Node's byte-exact Comparison-diff message. A
 * non-Error thrown value under any expectation propagates
 * (SEMANTICS.md 104 — Node builds an AssertionError from its
 * inspection). */
export function lowerAssertThrows(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  requireStatementPosition(L, expr, "assert.throws");
  if (expr.arguments.length < 1 || expr.arguments.length > 3) {
    L.noLowering(
      `assert.throws with ${expr.arguments.length} arguments`,
      expr,
      "the supported forms are throws(fn), throws(fn, expected), and throws(fn, expected, message)",
    );
  }
  const fn = L.lowerExpr(expr.arguments[0]!);
  if (fn.type.kind !== "func" || fn.type.params.length !== 0) {
    L.noLowering(
      "assert.throws with this callback shape",
      expr.arguments[0]!,
      "the callback must be a zero-parameter function",
    );
  }
  const { expected, msg, hasMsg } = throwsArguments(L, "assert.throws", expr, loc);
  const helper = assertThrowsHelper(L, "throws", fn.type, false, expected, loc);
  return { kind: "call", callee: helper, args: [fn, msg, hasMsg, ...expectedArgs(expected, loc)], type: VOID, loc };
}

/** assert.rejects / assert.doesNotReject: the async twins. The first
 * argument is a zero-parameter promise-returning function (an async
 * function value — a synchronous throw from a non-async one propagates
 * RAW through the helper's own promise, Node's waitForActual) or a
 * promise value. The call answers Promise<void>: `await` it like Node;
 * an un-awaited failing call enters the unhandled-rejection ledger,
 * also like Node. rejects shares assert.throws's expected forms;
 * doesNotReject rethrows a NON-matching rejection and throws Node's
 * "Got unwanted rejection" AssertionError on a match (regex
 * expectations fence — the runtime predicate is throw-shaped). */
export function lowerAssertRejects(
  L: Lowerer,
  expr: ts.CallExpression,
  loc: SrcLoc,
  doesNot: boolean,
): IrExpr {
  const surface = doesNot ? "assert.doesNotReject" : "assert.rejects";
  if (expr.arguments.length < 1 || expr.arguments.length > 3) {
    L.noLowering(
      `${surface} with ${expr.arguments.length} arguments`,
      expr,
      `the supported forms are ${doesNot ? "doesNotReject" : "rejects"}(fn), (fn, expected), and (fn, expected, message)`,
    );
  }
  const recv = L.lowerExpr(expr.arguments[0]!);
  const recvIsPromise = recv.type.kind === "promise";
  if (
    !recvIsPromise &&
    (recv.type.kind !== "func" || recv.type.params.length !== 0 || recv.type.ret.kind !== "promise")
  ) {
    L.noLowering(
      `${surface} with this first argument`,
      expr.arguments[0]!,
      "an async (promise-returning) zero-parameter function or a promise are the lowered forms " +
        "(a bare thenable — an object with a then method — has no lowering: wrap it, e.g. Promise.resolve().then(() => thenable))",
    );
  }
  const { expected, msg, hasMsg } = throwsArguments(L, surface, expr, loc);
  if (doesNot && (expected.form === "shape" || expected.form === "errValue")) {
    // Node itself rejects this form (ERR_INVALID_ARG_TYPE: "expected"
    // must be a function or RegExp) — the fence is the compile-time
    // statement of the same rule.
    L.noLowering(
      `${surface} with an object-shape expectation`,
      expr.arguments[1]!,
      "Node rejects this form (doesNotReject takes a class or RegExp) — use a class, a regex, or a bare call",
    );
  }
  const helper = assertThrowsHelper(L, doesNot ? "dnr" : "rejects", recv.type, recvIsPromise, expected, loc);
  return {
    kind: "call",
    callee: helper,
    args: [recv, msg, hasMsg, ...expectedArgs(expected, loc)],
    type: { kind: "promise", inner: VOID },
    loc,
  };
}

/** The interned per-(mode, receiver-type, expected-signature) helper:
 *
 *   %assert.throws.<n>(f, m, hm[, re | k0..kN]) {
 *     try { f(); } catch (e) { <per-form checks> }
 *     <"Missing expected exception" throw>
 *   }
 *
 * rejects/doesNotReject synthesize the ASYNC twin — the callback's
 * promise is created OUTSIDE the try (a sync throw from the callback
 * rejects the helper's own promise raw, Node's waitForActual), then
 * awaited inside it:
 *
 *   async %assert.rejects.<n>(f, m, hm, ...) {
 *     const pr = f();                    // or the promise param itself
 *     try { await pr; } catch (e) { <per-form checks, return> }
 *     <"Missing expected rejection" throw>
 *   }
 *
 * Per-form catch bodies (throws/rejects): bare returns; class returns on
 * instanceof, throws the mismatch AssertionError for other Errors;
 * regex/shape run their runtime checks (which throw on mismatch) and
 * return. doesNotReject inverts: a MATCHING Error throws "Got unwanted
 * rejection", everything else rethrows the original reason. A non-Error
 * thrown value under any expectation propagates (SEMANTICS.md 104). */
function assertThrowsHelper(
  L: Lowerer,
  mode: "throws" | "rejects" | "dnr",
  recvType: IrType,
  recvIsPromise: boolean,
  expected: ThrowsExpected,
  loc: SrcLoc,
): string {
  const sig =
    expected.form === "class"
      ? `class:${expected.className}`
      : expected.form === "regex"
        ? "regex"
        : expected.form === "shape"
          ? "shape:" + expected.keys.map((k) => `${k.id}${k.kind}:${k.enameBake ?? ""}`).join(",")
          : expected.form === "errValue"
            ? "errval"
            : "bare";
  const key = `assert.${mode}:${recvIsPromise ? "p" : "f"}:${typeKey(recvType)}:${sig}`;
  const existing = L.assertHelpers.get(key);
  if (existing) return existing;
  const name = `%assert.${mode}.${L.assertHelpers.size}`;
  L.assertHelpers.set(key, name);

  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const flag = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  const str = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const caughtRef = (): IrExpr => ref("e.0", CAUGHT);
  const errT: IrType = { kind: "object", className: "%Error" };
  const narrowed = (): IrExpr => ({ kind: "caughtNarrow", value: caughtRef(), type: errT, loc });
  const isInstance = (className: string): IrExpr => ({
    kind: "caughtTest", value: caughtRef(), test: "instanceof", className, type: BOOL, loc,
  });
  const lib = (fn: IrLibFn, args: IrExpr[]): IrStmt => ({
    kind: "exprStmt",
    expr: { kind: "libCall", fn, args, type: VOID, loc },
    loc,
  });
  const m = (): IrExpr => ref("m.0", STRING);
  const hm = (): IrExpr => ref("hm.0", BOOL);
  const doReturn: IrStmt = { kind: "return", value: null, loc };
  const rethrow: IrStmt = { kind: "rethrow", localId: "e.0", loc };
  const ifStmt = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc });

  const params: { localId: string; name: string; type: IrType }[] = [
    { localId: "f.0", name: recvIsPromise ? "p" : "f", type: recvType },
    { localId: "m.0", name: "m", type: STRING },
    { localId: "hm.0", name: "hm", type: BOOL },
  ];
  // reLitParamId: the "regex" form's own isLiteral flag (INC-24 P6),
  // paired with re.0 below the same way shapeLiteralParamIds pairs with
  // shapeParamIds for the shape form's own "re" keys.
  const reLitParamId = "reLit.0";
  const shapeParamIds: string[] = [];
  const shapeLiteralParamIds: (string | null)[] = [];
  if (expected.form === "regex") {
    params.push({ localId: "re.0", name: "re", type: REGEX });
    params.push({ localId: reLitParamId, name: "reLit", type: BOOL });
  }
  if (expected.form === "errValue") params.push({ localId: "ev.0", name: "ev", type: DYN });
  if (expected.form === "shape") {
    expected.keys.forEach((k, i) => {
      const localId = `k${i}.0`;
      shapeParamIds.push(localId);
      params.push({ localId, name: `k${i}`, type: k.kind === "str" ? STRING : REGEX });
      if (k.kind === "re") {
        const litId = `k${i}lit.0`;
        shapeLiteralParamIds.push(litId);
        params.push({ localId: litId, name: `k${i}lit`, type: BOOL });
      } else {
        shapeLiteralParamIds.push(null);
      }
    });
  }
  const locals: { id: string; name: string; type: IrType; mutable: boolean }[] = params.map(
    (p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false }),
  );
  locals.push({ id: "e.0", name: "e", type: CAUGHT, mutable: false });

  /** shapeBegin + one slot call per key (never throw; shapeEnd consumes
   * the accumulator). A "re" key's assert.shapeRe call carries its own
   * isLiteral flag as a third argument (INC-24 P6). */
  const shapeSlotStmts = (): IrStmt[] => {
    if (expected.form !== "shape") return [];
    const stmts: IrStmt[] = [lib("assert.shapeBegin", [narrowed()])];
    expected.keys.forEach((k, i) => {
      if (k.kind === "str") {
        stmts.push(lib("assert.shapeStr", [num(k.id), ref(shapeParamIds[i]!, STRING)]));
      } else {
        stmts.push(
          lib("assert.shapeRe", [
            num(k.id),
            ref(shapeParamIds[i]!, REGEX),
            ref(shapeLiteralParamIds[i]!, BOOL),
          ]),
        );
      }
    });
    return stmts;
  };

  // The ` (${expected.name})` detail of the missing-exception message: a
  // class's display name, a shape's name VALUE (its string param, or the
  // compile-time rendering of a regex-literal name); a non-literal regex
  // name drops the detail (a documented sliver).
  const ename = ((): { e: IrExpr; has: boolean } => {
    if (expected.form === "class") return { e: str(expected.displayName), has: true };
    if (expected.form === "shape") {
      const i = expected.keys.findIndex((k) => k.id === 2);
      if (i >= 0) {
        const k = expected.keys[i]!;
        if (k.kind === "str") return { e: ref(shapeParamIds[i]!, STRING), has: true };
        if (k.enameBake !== null) return { e: str(k.enameBake), has: true };
      }
    }
    return { e: str(""), has: false };
  })();

  let catchBody: IrStmt[];
  if (mode === "dnr") {
    switch (expected.form) {
      case "bare":
      case "message":
        catchBody = [
          ifStmt(isInstance("%Error"), [lib("assert.unwantedRejection", [narrowed(), m(), hm()])]),
          rethrow,
        ];
        break;
      case "class":
        catchBody = [
          ifStmt(isInstance(expected.className), [
            lib("assert.unwantedRejection", [narrowed(), m(), hm()]),
          ]),
          rethrow,
        ];
        break;
      case "regex":
        catchBody = [
          ifStmt(isInstance("%Error"), [
            ifStmt(
              {
                kind: "libCall",
                fn: "assert.regexErrTest",
                args: [ref("re.0", REGEX), narrowed(), ref(reLitParamId, BOOL)],
                type: BOOL,
                loc,
              },
              [lib("assert.unwantedRejection", [narrowed(), m(), hm()])],
            ),
          ]),
          rethrow,
        ];
        break;
      default:
        // Node itself rejects shape expectations here (ERR_INVALID_ARG_TYPE)
        // — the call site fences before reaching this helper.
        throw new Error("assert helper: doesNotReject shape forms fence at the call site");
    }
  } else {
    switch (expected.form) {
      case "bare":
      case "message":
        catchBody = [doReturn];
        break;
      case "class":
        catchBody = [
          ifStmt(isInstance(expected.className), [doReturn]),
          ifStmt(isInstance("%Error"), [
            lib("assert.throwsMismatch", [str(expected.displayName), narrowed(), m(), hm()]),
          ]),
          // A non-Error thrown value: propagate (SEMANTICS.md 104; the
          // mismatch throw above never falls through — its pending
          // exception unwinds first).
          rethrow,
        ];
        break;
      case "regex":
        catchBody = [
          ifStmt(isInstance("%Error"), [
            lib("assert.throwsRegex", [ref("re.0", REGEX), narrowed(), m(), hm(), ref(reLitParamId, BOOL)]),
            doReturn,
          ]),
          rethrow,
        ];
        break;
      case "shape":
        catchBody = [
          ifStmt(isInstance("%Error"), [
            ...shapeSlotStmts(),
            lib("assert.shapeEnd", [m(), hm()]),
            doReturn,
          ]),
          rethrow,
        ];
        break;
      case "errValue":
        // Node's expectsError over an error-instance expected: the
        // caught value crosses as a dyn value (identity-preserving) and
        // the runtime walks the expected's keys — a mismatch throws the
        // deep-equal AssertionError.
        catchBody = [
          lib("assert.expectsErrDyn", [
            { kind: "caughtToDyn", value: caughtRef(), type: DYN, loc },
            ref("ev.0", DYN),
            m(),
            hm(),
          ]),
          doReturn,
        ];
        break;
    }
  }

  const body: IrStmt[] = [];
  let tryBody: IrStmt[];
  if (mode === "throws") {
    const fnT = recvType as IrType & { kind: "func" };
    tryBody = [
      {
        kind: "exprStmt",
        expr: { kind: "callValue", callee: ref("f.0", fnT), args: [], type: fnT.ret, loc },
        loc,
      },
    ];
  } else {
    let awaited: IrExpr;
    if (recvIsPromise) {
      awaited = ref("f.0", recvType);
    } else {
      const fnT = recvType as IrType & { kind: "func" };
      const promT = fnT.ret;
      locals.push({ id: "pr.0", name: "pr", type: promT, mutable: false });
      body.push({
        kind: "varDecl",
        localId: "pr.0",
        init: { kind: "callValue", callee: ref("f.0", fnT), args: [], type: promT, loc },
        loc,
      });
      awaited = ref("pr.0", promT);
    }
    const inner = (awaited.type as IrType & { kind: "promise" }).inner;
    tryBody = [
      { kind: "exprStmt", expr: { kind: "awaitExpr", value: awaited, type: inner, loc }, loc },
    ];
  }
  body.push({ kind: "tryCatch", tryBody, catchBody, catchLocalId: "e.0", finallyBody: null, loc });
  if (mode !== "dnr") {
    body.push(lib("assert.throwsNone", [flag(mode === "rejects"), ename.e, flag(ename.has), m(), hm()]));
  }
  body.push(doReturn);

  L.liftedFns.push({
    name,
    params,
    returnType: VOID,
    locals,
    body,
    loc,
    ...(mode === "throws" ? {} : { async: true as const }),
  });
  return name;
}
