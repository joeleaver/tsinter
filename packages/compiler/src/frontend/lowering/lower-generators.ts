/* Generator lowering: yield / yield* expressions, the consumer surface
 * (.next/.return/.throw → genResume), and the for-of-over-generator
 * desugar. The design: a generator body is an ordinary
 * compiled function on a fiber created suspended; the consumer resumes it
 * synchronously and every resume answers the interned IteratorResult
 * record genResultRecord builds — one shape per channel pair, shared with
 * mapType's IteratorResult alias mapping so unannotated `const r =
 * g.next()` binds and reads flow. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, IrType, SrcLoc, UNDEFINED_T, VOID, isUnitType, typeEquals } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { genResultRecord } from "../types/generators.js";
import { noteThrownLift, thrownArgument } from "./stmts/throw-value.js";
import { dropReadOf } from "./gen-dropped-returns.js";
import { presentGenerator, presentIterable } from "./exprs/present.js";
import { stripErased } from "./calls/v8-fold.js";
import { genIterableOpenCall, lowerYieldStarArray, lowerYieldStarDyn, protocolForOfHead, returnArgGlobal } from "./lower-iterables.js";

type GenType = IrType & { kind: "generator" };

/** The interned IteratorResult record of a generator type (never null for
 * a MAPPED generator — mapType required it to intern). */
export function resultRecordOf(L: Lowerer, genT: GenType): IrType & { kind: "record" } {
  const rec = genResultRecord(genT.yieldT, genT.retT, L.shapes, L.unions);
  if (!rec) throw new Error("lowerer bug: mapped generator without a result record");
  return rec;
}

/** The undefined value coerced into a yield/return channel — `yield;`,
 * `.return()`'s absent argument evaluated as a value. Null when the
 * channel cannot hold undefined. */
function channelUndefined(L: Lowerer, channel: IrType, loc: SrcLoc): IrExpr | null {
  if (channel.kind === "dyn") {
    return {
      kind: "dynFrom",
      value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
      type: DYN,
      loc,
    };
  }
  if (channel.kind === "union") return L.wrappedUndefined(channel, loc);
  return null;
}

/** `yield e` / `yield;` — only inside a generator body the signature
 * collection accepted (L.ctx.generator carries the channels). `yield*`
 * lowers in STATEMENT position only (lowerYieldStarStatement — the value
 * of a delegation needs the whole forwarding loop in expression position,
 * which has no lowering yet). */
export function lowerYield(L: Lowerer, expr: ts.YieldExpression): IrExpr {
  const loc = locOf(expr);
  const gen = L.ctx.generator;
  if (!gen) {
    // A yield in a body this compiler did not lower as a generator (an
    // async generator's, a comptime callback's) — the blanket fence.
    L.unsupported("SC1071", expr);
  }
  if (expr.asteriskToken) {
    L.unsupported(
      "SC1071",
      expr,
      "the value of 'yield*' (statement-position delegation compiles: 'yield* inner();' — bind the delegate's return value through its .next() protocol instead)",
    );
  }
  let value: IrExpr;
  if (expr.expression) {
    value = L.lowerExprExpecting(expr.expression, gen.yieldT);
  } else {
    const u = channelUndefined(L, gen.yieldT, loc);
    if (!u) {
      L.unsupported(
        "SC1071",
        expr,
        `a bare 'yield;' on a '${L.fmt(gen.yieldT)}' yield channel (it would yield undefined — yield a value)`,
      );
    }
    value = u;
  }
  // An undefined next-channel means the resumed value is always undefined:
  // the expression is void (statement position; the checker types reads of
  // it undefined, whose uses fence downstream).
  const type = gen.nextT.kind === "undefinedT" ? VOID : gen.nextT;
  return { kind: "yieldExpr", value, type, loc };
}

/** `g.next(v)` / `g.return(v)` / `g.throw(e)` on a generator-typed
 * receiver → genResume. Null when this is not that call (the dispatch
 * chain moves on). */
export function lowerGenMethodCall(
  L: Lowerer,
  call: ts.CallExpression,
  access: ts.PropertyAccessExpression,
): IrExpr | null {
  if (L.chainBlocked(access, call)) return null;
  const name = access.name.text;
  if (name !== "next" && name !== "return" && name !== "throw") return null;
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "generator") return null;
  if (call.arguments.some(ts.isSpreadElement)) {
    L.unsupported("SC1090", call, "spread arguments");
  }
  const loc = locOf(call);
  const gen = L.lowerExpr(access.expression);
  if (gen.type.kind !== "generator") return null;
  const genT = gen.type;
  const recT = resultRecordOf(L, genT);
  const argNode = call.arguments[0];
  let arg: IrExpr | null = null;
  if (name === "next") {
    if (argNode === undefined) {
      if (genT.nextT.kind !== "undefinedT" && genT.nextT.kind !== "dyn") {
        L.unsupported(
          "SC1071",
          call,
          `a valueless .next() on a '${L.fmt(genT.nextT)}' next channel (it would deliver undefined into a typed yield — pass .next(value))`,
        );
      }
      arg = null; // the runtime sends undefined
    } else if (genT.nextT.kind === "undefinedT") {
      // `.next(undefined)` on a valueless channel: the literal is a no-op;
      // anything effectful has no evaluate-then-drop slot here.
      const lowered = L.lowerExpr(argNode);
      if (lowered.kind !== "unitLit") {
        L.unsupported(
          "SC1071",
          call,
          ".next(value) on a generator that never reads resumed values (call .next() with no argument)",
        );
      }
      arg = null;
    } else {
      arg = L.lowerExprExpecting(argNode, genT.nextT);
    }
  } else if (name === "return") {
    if (argNode === undefined) {
      arg = null; // undefined done-value
    } else if (genT.retT.kind === "void") {
      L.unsupported(
        "SC1071",
        call,
        ".return(value) on a generator whose return type carries no value (call .return() with no argument)",
      );
    } else {
      arg = L.lowerExprExpecting(argNode, genT.retT);
      // A value that may not be undefined becomes the parked return value
      // (returnArgGlobal says why a dynamic `yield*` must know).
      if (genT.retT.kind === "dyn" && (L.typeOf(argNode).flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) === 0) {
        arg = {
          kind: "seqExpr",
          stmts: [{ kind: "assign", localId: returnArgGlobal(L).id, value: { kind: "numLit", value: 1, type: F64, loc }, loc }],
          result: arg,
          type: arg.type,
          loc,
        };
      }
    }
  } else {
    if (argNode === undefined) {
      L.unsupported(
        "SC1071",
        call,
        ".throw() with no argument (Node would throw undefined into the generator — pass the error)",
      );
    }
    arg = L.lowerExpr(argNode);
    if (arg.type.kind === "void" || arg.type.kind === "dyn" || arg.type.kind === "caught" || isUnitType(arg.type)) {
      L.unsupported(
        "SC1090",
        argNode,
        `.throw() of a '${L.fmt(arg.type)}' value (throw numbers, strings, booleans, or Error instances)`,
      );
    }
    const thrown = thrownArgument(L, arg);
    if (thrown.lift !== undefined) return writtenResume(L, genT, { kind: "genResume", mode: name, gen, arg: thrown.arg, lift: thrown.lift, type: recT, loc }, true);
    arg = thrown.arg;
  }
  return writtenResume(L, genT, { kind: "genResume", mode: name, gen, arg, type: recT, loc }, false);
}

/** A resume the program wrote: one on a VOID return channel answers with
 * a value its body parked (gen-dropped-returns.ts), reading `gen` twice —
 * so `gen` is first held in a local of its own. */
function writtenResume(L: Lowerer, genT: GenType, node: IrExpr & { kind: "genResume" }, lifted: boolean): IrExpr {
  const recT = node.type as IrType & { kind: "record" };
  const valueT = L.shapes.get(recT.shapeId)!.fields.find((f) => f.name === "value")!.type;
  const dropRead = dropReadOf(genT, valueT, node.mode, node.loc);
  let out: IrExpr & { kind: "genResume" } = node;
  let hold: IrStmt[] = [];
  if (dropRead !== null) {
    const g = L.declareHiddenLocal("%genrd", genT);
    hold = [{ kind: "varDecl", localId: g.id, init: node.gen, loc: node.loc }];
    out = { ...node, gen: { kind: "varRef", localId: g.id, type: genT, loc: node.loc }, dropRead };
  }
  const resume: IrExpr = lifted ? noteThrownLift<IrExpr & { kind: "genResume" }>(L, out) : out;
  return hold.length === 0 ? resume : { kind: "seqExpr", stmts: hold, result: resume, type: resume.type, loc: node.loc };
}

/** Extraction of a suspended resume's yield value out of the result
 * record's V slot, typed back to the yield channel: V IS the channel for
 * dyn (and for a union channel already equal to V); a non-union channel
 * narrows to its arm (sound by construction — done was just tested
 * false, so the slot holds a yield-channel value); a union channel
 * re-tags through the retag helper with the non-channel arms marked
 * trappable (the same proved-away contract, proved here by the desugar's
 * own done test). Null when no extraction exists. */
export function extractYieldValue(
  L: Lowerer,
  genT: GenType,
  valueT: IrType,
  read: IrExpr,
  loc: SrcLoc,
): IrExpr | null {
  const yt = genT.yieldT;
  if (valueT.kind === "dyn") return read; // the dyn channel: V IS the value
  if (valueT.kind !== "union") return null;
  if (typeEquals(valueT, yt)) return read;
  if (yt.kind !== "union") {
    const tag = L.armTag(valueT.unionId, yt);
    if (tag < 0) return null;
    return { kind: "unionNarrow", unionId: valueT.unionId, tag, value: read, type: yt, loc };
  }
  const vDef = L.unions.get(valueT.unionId);
  if (!vDef) return null;
  const trappable = new Set<number>();
  vDef.arms.forEach((arm, i) => {
    if (L.armTag(yt.unionId, arm) < 0) trappable.add(i);
  });
  const helper = L.unionRetagHelper(valueT.unionId, yt.unionId, loc, trappable);
  if (!helper) return null;
  return { kind: "call", callee: helper, args: [read], type: yt, loc };
}

/** `for (const x of gen)` — the desugared drive:
 *
 *   { const %gof = <iterable>; let %gdone = false;
 *     while (true) {
 *       const %gr = %gof.next();            // genResume
 *       if (%gr.done) { %gdone = true; break; }
 *       const x = <extract %gr.value>;
 *       <body>
 *     }
 *     if (!%gdone) %gof.return();           // IteratorClose
 *   }
 *
 * `break` exits the while and lands on the close check (probed: break
 * closes the generator — finallys run, the return value is discarded);
 * `continue` stays in the loop; exhaustion skips the close. A consumer
 * `return`/`throw` abandoning the loop, or a labeled break/continue
 * whose target lies outside it, does NOT close (SEMANTICS.md S040 — the
 * desugar cannot ride a finally, whose regions reject the loop's own
 * break; class iterables refuse the labeled exits instead,
 * refuseLabeledExitFromClassIterable). */
export function lowerForOfGenerator(
  L: Lowerer,
  stmt: ts.ForOfStatement,
  iterable: IrExpr & { type: GenType },
  labels?: string[],
): IrStmt {
  const genT = iterable.type;
  if (genT.yieldT.kind === "void") {
    L.unsupported(
      "SC1090",
      stmt.expression,
      "for-of over a generator that never yields (its element type is never)",
    );
  }
  if (genT.nextT.kind !== "undefinedT" && genT.nextT.kind !== "dyn") {
    L.unsupported(
      "SC1090",
      stmt.expression,
      `for-of over a generator whose yields expect .next(value) ('${L.fmt(genT.nextT)}' — drive it with .next() calls instead)`,
    );
  }
  const loc = locOf(stmt);
  const recT = resultRecordOf(L, genT);
  const shape = L.shapes.get(recT.shapeId)!;
  const valueT = shape.fields.find((f) => f.name === "value")!.type;
  L.scopes.push(new Map());
  try {
    const g = L.declareHiddenLocal("%gof", genT);
    const done = L.declareHiddenLocal("%gdone", BOOL);
    done.mutable = true;
    const r = L.declareHiddenLocal("%gres", recT);
    const gRef = (): IrExpr => ({ kind: "varRef", localId: g.id, type: genT, loc });
    const rRef = (): IrExpr => ({ kind: "varRef", localId: r.id, type: recT, loc });
    const valueRead: IrExpr = { kind: "recordGet", obj: rRef(), shapeId: recT.shapeId, field: "value", type: valueT, loc };
    const extracted = extractYieldValue(L, genT, valueT, valueRead, loc);
    if (!extracted) {
      L.unsupported(
        "SC1090",
        stmt.expression,
        `for-of over a generator yielding '${L.fmt(genT.yieldT)}' (no per-element extraction exists — drive it with .next() and narrow r.value)`,
      );
    }
    // The loop head (protocolForOfHead): an identifier receives each value
    // itself; var bindings, destructuring patterns and pre-declared
    // targets bind from a hidden per-pass local.
    const { valueLocal: x, binds } = protocolForOfHead(L, stmt, genT.yieldT);
    const head: IrStmt[] = [
      {
        kind: "varDecl",
        localId: r.id,
        init: { kind: "genResume", mode: "next", gen: gRef(), arg: null, type: recT, loc },
        loc,
      },
      {
        kind: "if",
        cond: {
          kind: "recordGet",
          obj: rRef(),
          shapeId: recT.shapeId,
          field: "done",
          type: BOOL,
          loc,
        },
        then: [
          { kind: "assign", localId: done.id, value: { kind: "boolLit", value: true, type: BOOL, loc }, loc },
          { kind: "break", loc },
        ],
        else_: null,
        loc,
      },
      { kind: "varDecl", localId: x.id, init: extracted, loc },
      ...binds,
    ];
    const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
    return {
      kind: "block",
      body: [
        { kind: "varDecl", localId: g.id, init: iterable, loc },
        { kind: "varDecl", localId: done.id, init: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
        {
          kind: "while",
          cond: { kind: "boolLit", value: true, type: BOOL, loc },
          body: [...head, ...body],
          ...(labels && { labels }),
          loc,
        },
        // IteratorClose: an early exit (break) closes the generator —
        // finallys run; the .return() result record is dropped.
        {
          kind: "if",
          cond: {
            kind: "unary",
            op: "!",
            operand: { kind: "varRef", localId: done.id, type: BOOL, loc },
            type: BOOL,
            loc,
          },
          then: [
            {
              kind: "exprStmt",
              expr: { kind: "genResume", mode: "return", gen: gRef(), arg: null, type: recT, loc },
              loc,
            },
          ],
          else_: null,
          loc,
        },
      ],
      loc,
    };
  } finally {
    L.scopes.pop();
  }
}

/** `a || b` of names, which V8 describes as it does a name. */
const isNamedOr = (e: ts.Expression): boolean => {
  const n = stripErased(e);
  return ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.BarBarToken && ts.isIdentifier(stripErased(n.left)) && ts.isIdentifier(stripErased(n.right));
};

/** Statement-position `yield* e;` — the forwarding loop:
 *
 *   { const %dele = <e>; let %dr = %dele.next();
 *     while (!%dr.done) { %dr = %dele.next(<yield %dr.value>); } }
 *
 * The inner yield value re-yields out of the OUTER generator (coerced
 * across the channels); the consumer's `.next(v)` argument forwards into
 * the delegate; the delegate's return value is this statement's dropped
 * result. Consumer `.return()`/`.throw()` while suspended here unwinds
 * the OUTER generator without forwarding to the delegate (SEMANTICS.md
 * S039). An ARRAY operand delegates to its ArrayIterator instead
 * (lowerYieldStarArray — exact, the iterator has no return()/throw() to
 * forward to), and a dynamic one to the same steps over the dynamic for-of
 * walk (lowerYieldStarDyn). Null when this is not a yield* statement. */
export function lowerYieldStarStatement(L: Lowerer, expr: ts.Expression): IrStmt | null {
  if (!ts.isYieldExpression(expr) || expr.asteriskToken === undefined) return null;
  const gen = L.ctx.generator;
  if (!gen) L.unsupported("SC1071", expr);
  if (!expr.expression) L.unsupported("SC1071", expr, "'yield*' with no operand");
  const loc = locOf(expr);
  // An array LITERAL operand (`yield* [a, b]`) builds at the yield
  // channel's element type: its contextual type is the delegate iterable
  // (a Generator, whose any-typed next channel has no static form).
  let operand: ts.Expression = expr.expression;
  while (ts.isParenthesizedExpression(operand)) operand = operand.expression;
  let delegate = ts.isArrayLiteralExpression(operand)
    ? L.lowerArrayLiteral(operand, { kind: "array", elem: gen.yieldT })
    : L.lowerExpr(expr.expression);
  // V8 describes a plain name's value; anything else it prints as so many
  // "(intermediate value)", which this tier doesn't count.
  const named = ts.isIdentifier(stripErased(operand)) || isNamedOr(operand);
  const message = named ? "undefined is not iterable (cannot read property Symbol(Symbol.iterator))" : null;
  if (delegate.type.kind === "array") delegate = presentIterable(L, delegate, message);
  // An array, or a dynamic value, delegates to its own iterator
  // (lower-iterables); a class
  // whose [Symbol.iterator]() answers a generator delegates to that
  // generator — GetIterator is the method call.
  const arrayDelegation = lowerYieldStarArray(L, expr, delegate) ?? lowerYieldStarDyn(L, expr, delegate);
  if (arrayDelegation) return arrayDelegation;
  const opened = genIterableOpenCall(L, delegate, loc, message);
  if (opened) delegate = presentGenerator(L, opened, { opened: true });
  else if (delegate.type.kind === "generator") delegate = presentGenerator(L, delegate, message);
  if (delegate.type.kind !== "generator") {
    L.unsupported(
      "SC1071",
      expr,
      `'yield*' over '${L.fmt(delegate.type)}' (only generator, array, and generator-backed class iterable delegates have a lowering — spell out the loop for other iterables)`,
    );
  }
  const dT = delegate.type;
  if (dT.nextT.kind !== "undefinedT" && dT.nextT.kind !== "dyn" && !typeEquals(dT.nextT, gen.nextT)) {
    L.unsupported(
      "SC1071",
      expr,
      `'yield*' into a '${L.fmt(dT.nextT)}' next channel from a '${gen.nextT.kind === "undefinedT" ? "undefined" : L.fmt(gen.nextT)}' one (the consumer's .next(v) cannot forward across these channels)`,
    );
  }
  const recT = resultRecordOf(L, dT);
  const shape = L.shapes.get(recT.shapeId)!;
  const valueT = shape.fields.find((f) => f.name === "value")!.type;
  L.scopes.push(new Map());
  try {
    const d = L.declareHiddenLocal("%dele", dT);
    const r = L.declareHiddenLocal("%dres", recT);
    r.mutable = true;
    const dRef = (): IrExpr => ({ kind: "varRef", localId: d.id, type: dT, loc });
    const rRef = (): IrExpr => ({ kind: "varRef", localId: r.id, type: recT, loc });
    const valueRead: IrExpr = { kind: "recordGet", obj: rRef(), shapeId: recT.shapeId, field: "value", type: valueT, loc };
    const inner = extractYieldValue(L, dT, valueT, valueRead, loc);
    if (!inner) {
      L.unsupported(
        "SC1071",
        expr,
        `'yield*' over a generator yielding '${L.fmt(dT.yieldT)}' (no per-element extraction exists)`,
      );
    }
    // The re-yield: the delegate's value coerced into the outer yield
    // channel; the resumed value (outer nextT) forwards into the
    // delegate's next slot (or drops on an undefined channel).
    const reYield: IrExpr = {
      kind: "yieldExpr",
      value: typeEquals(dT.yieldT, gen.yieldT) && typeEquals(inner.type, gen.yieldT)
        ? inner
        : L.coerceInto(expr.expression!, inner, gen.yieldT),
      type: gen.nextT.kind === "undefinedT" ? VOID : gen.nextT,
      loc,
    };
    let forwarded: IrExpr | null;
    if (dT.nextT.kind === "undefinedT") {
      forwarded = null; // reYield still evaluates as the arg? no — see below
    } else if (reYield.type.kind === "void") {
      forwarded = null;
    } else if (dT.nextT.kind === "dyn" && reYield.type.kind !== "dyn") {
      forwarded = { kind: "dynFrom", value: reYield, type: DYN, loc };
    } else {
      forwarded = reYield;
    }
    const resumeArg: IrExpr | null = forwarded;
    // When the yield's value cannot ride the resume argument (undefined
    // channels), it must still EXECUTE before the delegate resumes: the
    // loop body becomes [exprStmt(yield), assign(next)].
    const loopBody: IrStmt[] =
      resumeArg === null
        ? [
            { kind: "exprStmt", expr: reYield, loc } satisfies IrStmt,
            {
              kind: "assign",
              localId: r.id,
              value: { kind: "genResume", mode: "next", gen: dRef(), arg: null, type: recT, loc },
              loc,
            },
          ]
        : [
            {
              kind: "assign",
              localId: r.id,
              value: { kind: "genResume", mode: "next", gen: dRef(), arg: resumeArg, type: recT, loc },
              loc,
            },
          ];
    return {
      kind: "block",
      body: [
        { kind: "varDecl", localId: d.id, init: delegate, loc },
        {
          kind: "varDecl",
          localId: r.id,
          init: { kind: "genResume", mode: "next", gen: dRef(), arg: null, type: recT, loc },
          loc,
        },
        {
          kind: "while",
          cond: {
            kind: "unary",
            op: "!",
            operand: { kind: "recordGet", obj: rRef(), shapeId: recT.shapeId, field: "done", type: BOOL, loc },
            type: BOOL,
            loc,
          },
          body: loopBody,
          loc,
        },
      ],
      loc,
    };
  } finally {
    L.scopes.pop();
  }
}
