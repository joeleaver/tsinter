/* The per-function lowering context (FnCtx) and its constructor, the
 * binding key for `this`, a function's lexical-receiver entry read, and
 * the identifiers a binding name binds. */
import * as ts from "../ts7/adapter.js";
import type { IrFunction, IrLocal, IrParam, IrStmt, IrType, SrcLoc } from "../../ir/nodes.js";

/** Sentinel binding key for `this` (which has no ts.Symbol): a stable
 * object identity used in the same scope/capture maps as real symbols, so
 * arrows capturing `this` ride the ordinary capture machinery. */
export const THIS_BINDING = { escapedName: "%this" } as unknown as ts.Symbol;

/** Per-function lowering context. A stack of these models nested functions:
 * identifier resolution walks outward, and a hit in an enclosing context
 * turns into a capture (boxing the binding at its origin and threading it
 * through every function in between). */
export interface FnCtx {
  locals: IrLocal[];
  scopes: Map<ts.Symbol, IrLocal>[];
  localCounters: Map<string, number>;
  /** Lifted functions only: capture entries (also present in `locals`,
   * boxed), in closure caps[] order. undefined ⇔ plain declared function. */
  captures: IrParam[] | null;
  /** Parent-function localIds feeding each capture, parallel to captures. */
  captureSources: string[];
  captureBySymbol: Map<ts.Symbol, IrLocal>;
  /** Named function expressions/declarations: the function's own name
   * symbol. Self-references become `selfRef` (NOT a capture — a box holding
   * its own closure would be an RC cycle and leak). */
  selfSymbol: ts.Symbol | null;
  selfType: IrType | null;
  /** Await is legal here (async function body). */
  isAsync?: boolean;
  /** Yield is legal here (generator function body): the yield/next value
   * channels the yield lowering types itself against. */
  generator?: { yieldT: IrType; nextT: IrType } | null;
  /** VARIADIC `arguments` form (rest-marked func type with no declared
   * rest param): the synthetic trailing dyn-array param `arguments`
   * reads resolve to. */
  argumentsLocal?: IrLocal | null;
  /** Declared return type — lets `return` detect record-shape mismatches
   * (SC2002) before the validator would ICE on them. */
  returnType: IrType;
  /** Implicit-any instance RETURN INFERENCE (resolveInferredReturn):
   * present ⇔ `return` statements lower their values BARE (no coercion)
   * and record themselves here; the post-pass unifies the types and wraps
   * each return onto the settled one. `returnType` holds the DYN pin. */
  inferReturn?: { entries: { stmt: IrStmt; node: ts.Expression | null }[] } | null;
  /** Enclosing control constructs, innermost last: loops/switches/labeled
   * blocks (jump targets — `labels` carries their JS label names so labeled
   * break/continue resolve), try-with-finally regions ("tryFinally" — a
   * try/catch body guarded by a finally: `return` crosses them now via the
   * backend's pending-return path; break/continue still reject), and
   * finally BLOCKS themselves ("finallyBlock" — jumps out stay rejected: a
   * return there would REPLACE a pending completion, a model the emitter
   * doesn't implement; see rejectJumpCrossingFinally). Per function: a
   * nested function's jumps never bind to enclosing constructs. A "walk" is
   * the guard around a for-of that closes an iterator (stmts/dynamic-walk.ts
   * over a dynamic value, stmts/for-of-close.ts): return crosses it, and a labeled jump past it
   * leaves through `exits` — the jumps it takes on, numbered from 1 in the
   * local `codeId`, and the loop's hidden label. */
  ctl: {
    kind: "loop" | "switch" | "block" | "tryFinally" | "finallyBlock" | "walk";
    labels?: string[];
    exits?: { codeId: string; label: string; jumps: ts.BreakOrContinueStatement[] };
  }[];
  /** `var` bindings hoisted to this function's root (hoistVarBinding,
   * predeclareForwardVar), keyed by the checker's merged symbol — every
   * same-name `var` in one function is one symbol, so one slot. PER
   * CONTEXT, never per Lowerer: one source function lowers more than once
   * (implicit-any instances, generic instantiations), and each lowering
   * declares its own slot (GH #107: a Lowerer-wide map handed the second
   * instance the FIRST instance's local). Module-scope vars live in
   * globalsBySymbol instead. */
  hoistedVars: Map<ts.Symbol, IrLocal>;
  /** Nested function DECLARATIONS this function lowered eagerly by the
   * forward-hoisting machinery (predeclareForwardFnDecl, the switch-clause
   * hoist): the statement loop skips the source statement when it arrives.
   * Per context for the same reason as hoistedVars. */
  hoistedFnDecls: Set<ts.FunctionDeclaration>;
  /** GH #133 review: a JavaScript function (or module init) whose arrows
   * read `this` — `lexThis` is the hidden local holding its own receiver,
   * read once at entry (the body's first statement, `lexThisEntry`), which
   * the arrows capture. `lexThisOk` marks the contexts whose body assembly
   * prepends that statement. */
  lexThisOk?: true;
  lexThis?: IrLocal;
}

/** GH #133 review: the entry read of a function's lexical receiver (see
 * FnCtx.lexThis) — `varDecl %lexthis.<n> = dyn.this`. */
export function lexThisEntry(local: IrLocal, loc: SrcLoc): IrStmt {
  return { kind: "varDecl", localId: local.id, init: { kind: "libCall", fn: "dyn.this", args: [], type: local.type, loc }, loc };
}

export function newFnCtx(
  lifted: boolean,
  selfSymbol: ts.Symbol | null,
  selfType: IrType | null,
  returnType: IrType,
): FnCtx {
  return {
    locals: [],
    scopes: [new Map()],
    localCounters: new Map(),
    captures: lifted ? [] : null,
    captureSources: [],
    captureBySymbol: new Map(),
    selfSymbol,
    selfType,
    returnType,
    ctl: [],
    hoistedVars: new Map(),
    hoistedFnDecls: new Set(),
  };
}

/** The context of a function already lowered, for a pass over the finished
 * function list that declares hidden locals in it: the locals land in the
 * function's own list, under ids none of them has yet. It binds no symbol
 * (the body's scopes are gone), so only hidden locals can be declared. */
export function finishedFnCtx(fn: IrFunction): FnCtx {
  const ctx = newFnCtx(false, null, null, fn.returnType);
  ctx.locals = fn.locals;
  for (const l of fn.locals) {
    const m = /^(.*)\.(\d+)$/s.exec(l.id);
    if (m) ctx.localCounters.set(m[1]!, Math.max(ctx.localCounters.get(m[1]!) ?? 0, Number(m[2]) + 1));
  }
  return ctx;
}

/** Every identifier a binding name binds: the identifier itself, or all
 * identifiers of a (possibly nested) destructuring pattern in source
 * order. */
export function boundIdentifiersOf(name: ts.BindingName): ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  const out: ts.Identifier[] = [];
  for (const el of name.elements) {
    // Elisions: OmittedExpression in 5.9.3, a NAMELESS BindingElement in 7
    // (the parity battery's pinned finding 2) — both spell "no binding".
    if (ts.isOmittedExpression(el) || el.name === undefined) continue;
    out.push(...boundIdentifiersOf(el.name));
  }
  return out;
}
