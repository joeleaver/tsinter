/* Walking a dynamic value: the loop every for-of and `yield*` over an
 * `any` shares (dynWalk), and what it takes to close the iterator of a
 * class instance such a value may hold (GH #655) when the walk ends early.
 *
 * The close is needed only in a program with an iterable class
 * (dynamicWalkMayClose); elsewhere no value a walk meets has a return()
 * and the loop stands alone. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { FnCtx } from "../fn-ctx.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { dynamicWalkMayClose } from "../class-view-iter.js";
import { BOOL, CAUGHT, DYN, F64, ITER_CURSOR, STRING, VOID, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });

/** One of a walk's closing operations (ITER_CURSOR) on its pack; nothing
 * when the pack is no class instance's iterator. */
export function iterClose(pack: IrExpr, op: number, value: IrExpr, loc: SrcLoc): IrStmt {
  return { kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.iterClose", args: [pack, num(op, loc), value], type: VOID, loc }, loc };
}

/** The live walk over a dynamic source (dyn.iterLive, dyn.delegateSrc):
 *
 *   pack = <source>;
 *   for (idx = 0; idx < arrLen(pack); idx++) {
 *     raw = arrAt(pack, idx);
 *     if (!iterHole(raw)) { <body> }
 *   }
 *   iterDone(pack);
 *
 * `idx` is a mutable local; `body` reads the element from `raw`. The pack
 * of an iterable class instance is the cursor over its iterator: arrLen
 * calls next(), and is past any index while there is a value. `guard` wraps
 * the loop and what ends it. */
export function dynWalk(
  ids: { pack: string; idx: string; raw: string },
  source: IrExpr,
  body: IrStmt[],
  loc: SrcLoc,
  labels?: string[],
  guard?: (loop: IrStmt, done: IrStmt, pack: () => IrExpr) => IrStmt[],
): IrStmt[] {
  const packRef = (): IrExpr => ({ kind: "varRef", localId: ids.pack, type: DYN, loc });
  const iRef = (): IrExpr => ({ kind: "varRef", localId: ids.idx, type: F64, loc });
  const loop: IrStmt = {
    kind: "for",
    init: { kind: "varDecl", localId: ids.idx, init: num(0, loc), loc },
    cond: {
      kind: "bin",
      op: "<",
      left: iRef(),
      right: { kind: "libCall", fn: "dyn.arrLen", args: [packRef()], type: F64, loc },
      type: BOOL,
      loc,
    },
    update: {
      kind: "assign",
      localId: ids.idx,
      value: { kind: "bin", op: "+", left: iRef(), right: num(1, loc), type: F64, loc },
      loc,
    },
    body: [
      { kind: "varDecl", localId: ids.raw, init: { kind: "libCall", fn: "dyn.arrAt", args: [packRef(), iRef()], type: DYN, loc }, loc },
      {
        kind: "if",
        cond: { kind: "libCall", fn: "dyn.iterHole", args: [{ kind: "varRef", localId: ids.raw, type: DYN, loc }], type: BOOL, loc },
        then: [],
        else_: body,
        loc,
      },
    ],
    ...(labels && { labels }),
    loc,
  };
  const done: IrStmt = { kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.iterDone", args: [packRef()], type: VOID, loc }, loc };
  return [
    { kind: "varDecl", localId: ids.pack, init: source, loc },
    ...(guard ? guard(loop, done, packRef) : [loop, done]),
  ];
}

/** `body`, closing the pack's iterator when it throws: the thrown value
 * wins over anything return() throws or answers. */
function closingOnThrow(L: Lowerer, body: IrStmt[], pack: () => IrExpr, finallyBody: IrStmt[] | null, loc: SrcLoc): IrStmt {
  const caught = L.declareHiddenLocal("%walkerr", CAUGHT);
  return {
    kind: "tryCatch",
    tryBody: body,
    catchBody: [
      {
        kind: "tryCatch",
        tryBody: [iterClose(pack(), ITER_CURSOR.close, dynUndefinedExpr(loc), loc)],
        catchBody: [],
        catchLocalId: null,
        finallyBody: null,
        loc,
      },
      { kind: "rethrow", localId: caught.id, loc },
    ],
    catchLocalId: caught.id,
    finallyBody,
    loc,
  };
}

/** A for-of over a dynamic value, its body lowered by `lowerBody` as a
 * loop body carrying `labels`. `assemble` gets that body with the labels
 * and the guard to hand dynWalk.
 *
 * Where the walk may have an iterator to close, the loop runs in
 *
 *   try { <loop> }
 *   catch (e) { <close quietly>; throw e; }
 *   finally { iterDone(pack); <close> }
 *
 * which a break or a return out of the body reaches as in Node (a finished
 * iterator's close does nothing). A labeled jump past the loop cannot
 * cross the finally in the IR, so it leaves the loop with a code and
 * jumps after it. */
export function lowerGuardedWalk(
  L: Lowerer,
  lowerBody: () => IrStmt[],
  labels: string[] | undefined,
  loc: SrcLoc,
  assemble: (body: IrStmt[], labels: string[] | undefined, guard: Parameters<typeof dynWalk>[5]) => IrStmt[],
): IrStmt[] {
  if (!dynamicWalkMayClose(L)) return assemble(L.inCtl("loop", lowerBody, labels), labels, undefined);
  const code = L.declareHiddenLocal("%walkexit", F64);
  code.mutable = true;
  const exits: WalkExits = { codeId: code.id, label: `%walk:${code.id}`, jumps: [] };
  L.ctx.ctl.push({ kind: "walk", exits });
  let body: IrStmt[];
  try {
    body = L.inCtl("loop", lowerBody, labels);
  } finally {
    L.ctx.ctl.pop();
  }
  const guard = (loop: IrStmt, done: IrStmt, pack: () => IrExpr): IrStmt[] => [
    { kind: "varDecl", localId: code.id, init: num(0, loc), loc },
    closingOnThrow(L, [loop], pack, [done, iterClose(pack(), ITER_CURSOR.close, dynUndefinedExpr(loc), loc)], loc),
    ...exitJumps(L, exits, loc),
  ];
  return assemble(body, exits.jumps.length > 0 ? [...(labels ?? []), exits.label] : labels, guard);
}

type WalkExits = NonNullable<FnCtx["ctl"][number]["exits"]>;

/** What follows a loop left with the code `n`. */
export function onExit(exits: WalkExits, n: number, then: IrStmt[], loc: SrcLoc): IrStmt {
  const code: IrExpr = { kind: "varRef", localId: exits.codeId, type: F64, loc };
  return { kind: "if", cond: { kind: "bin", op: "===", left: code, right: num(n, loc), type: BOOL, loc }, then, else_: null, loc };
}

/** The labeled jumps a guarded loop took on, made after it. */
export function exitJumps(L: Lowerer, exits: WalkExits, loc: SrcLoc): IrStmt[] {
  return exits.jumps.map((jump, i) => {
    const then = L.lowerStmt(jump);
    return onExit(exits, i + 1, then === null ? [] : Array.isArray(then) ? then : [then], loc);
  });
}

/** A labeled break or continue to a target outside a guarded walk
 * (lowerGuardedWalk, closingLoop): leaves the innermost such walk, which jumps on from
 * there. Null when the jump crosses none. */
export function jumpThroughWalk(L: Lowerer, jump: ts.BreakOrContinueStatement, label: string, loc: SrcLoc): IrStmt | null {
  for (let i = L.ctx.ctl.length - 1; i >= 0; i--) {
    const c = L.ctx.ctl[i]!;
    if (c.labels?.includes(label)) return null;
    if (c.exits === undefined) continue;
    c.exits.jumps.push(jump);
    return {
      kind: "block",
      body: [
        { kind: "assign", localId: c.exits.codeId, value: num(c.exits.jumps.length, loc), loc },
        { kind: "break", label: c.exits.label, loc },
      ],
      loc,
    };
  }
  return null;
}

/** The iterator of an array pattern over a dynamic value, stepped one
 * position at a time. */
export interface PatternWalk {
  /** The value at position `i`: undefined once the iterator is done. */
  step: (i: number, out: IrStmt[], loc: SrcLoc) => IrExpr;
  /** Everything left from position `i`, as a fresh array. */
  rest: (i: number, out: IrStmt[], loc: SrcLoc) => IrExpr;
}

/** An array pattern over a dynamic value in a program where that value may
 * be an instance of an iterable class: next() runs at each position, after
 * the defaults and nested patterns of the ones before it, and the iterator
 * closes after the last one or when `bind` throws. Any other source is
 * drained once, as without such a class. `quiet`: nothing `bind` emits can
 * throw. */
export function lowerPatternWalk(
  L: Lowerer,
  source: IrExpr,
  spell: string,
  quiet: boolean,
  out: IrStmt[],
  loc: SrcLoc,
  bind: (walk: PatternWalk, out: IrStmt[]) => void,
): void {
  const packL = L.declareHiddenLocal("%dpack", DYN);
  const pack = (): IrExpr => ({ kind: "varRef", localId: packL.id, type: DYN, loc });
  out.push({
    kind: "varDecl",
    localId: packL.id,
    init: { kind: "libCall", fn: "dyn.iterOpen", args: [source, { kind: "strLit", value: spell, type: STRING, loc }], type: DYN, loc },
    loc,
  });
  const within = (index: IrExpr, at: SrcLoc): IrExpr => ({
    kind: "bin",
    op: "<",
    left: index,
    right: { kind: "libCall", fn: "dyn.arrLen", args: [pack()], type: F64, loc: at },
    type: BOOL,
    loc: at,
  });
  const at = (index: IrExpr, loc_: SrcLoc): IrExpr => ({ kind: "libCall", fn: "dyn.arrAt", args: [pack(), index], type: DYN, loc: loc_ });
  const body: IrStmt[] = [];
  bind({
    step: (i, into, stepLoc) => {
      const v = L.declareHiddenLocal("%dstep", DYN);
      into.push({
        kind: "varDecl",
        localId: v.id,
        init: {
          kind: "ternary",
          cond: within(num(i, stepLoc), stepLoc),
          then: at(num(i, stepLoc), stepLoc),
          else_: dynUndefinedExpr(stepLoc),
          type: DYN,
          loc: stepLoc,
        },
        loc: stepLoc,
      });
      return { kind: "varRef", localId: v.id, type: DYN, loc: stepLoc };
    },
    rest: (i, into, restLoc) => {
      const restL = L.declareHiddenLocal("%drest", DYN);
      const idx = L.declareHiddenLocal("%dresti", F64);
      idx.mutable = true;
      const iRef = (): IrExpr => ({ kind: "varRef", localId: idx.id, type: F64, loc: restLoc });
      const restRef: IrExpr = { kind: "varRef", localId: restL.id, type: DYN, loc: restLoc };
      into.push(
        { kind: "varDecl", localId: restL.id, init: { kind: "dynArrLit", elems: [], type: DYN, loc: restLoc }, loc: restLoc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: idx.id, init: num(i, restLoc), loc: restLoc },
          cond: within(iRef(), restLoc),
          update: { kind: "assign", localId: idx.id, value: { kind: "bin", op: "+", left: iRef(), right: num(1, restLoc), type: F64, loc: restLoc }, loc: restLoc },
          body: [{ kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.packPush", args: [restRef, at(iRef(), restLoc)], type: VOID, loc: restLoc }, loc: restLoc }],
          loc: restLoc,
        },
      );
      return restRef;
    },
  }, body);
  if (quiet) out.push(...body);
  else out.push(closingOnThrow(L, body, pack, null, loc));
  out.push(iterClose(pack(), ITER_CURSOR.close, dynUndefinedExpr(loc), loc));
}
