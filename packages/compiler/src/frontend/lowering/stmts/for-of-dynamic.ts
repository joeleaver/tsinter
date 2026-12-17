/* for-of over dynamic values and island (JS engine) iterables. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, JSVAL, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { lowerDestructuringAssign } from "./destructuring-assign.js";
import { forOfVarTarget } from "./hoisting.js";

  /** for-of over an ISLAND value (see lowerForOf's jsval arm): the
   * engine's iterator protocol desugared over jsOps —
   *
   *   it = iterNew(v);            // GetIterator (prelude; may throw)
   *   while (true) {
   *     r = it.next();            // callMethod
   *     if (truthy(r.done)) break;
   *     <bind loop var(s) from r.value>  // getProp
   *     ...body
   *   }
   *
   * The loop variable's ELEMENT is an island handle (jsval — exactly what
   * the checker's package-typed element maps to); identifier heads bind
   * it per iteration, destructuring heads run the jsval pattern desugar,
   * pre-declared and var heads keep their fences (the array path's
   * stories don't carry over mechanically). IteratorClose on early exit
   * (break/return out of a partial iteration calling it.return()) is NOT
   * run — a divergence only a custom island iterator with a return()
   * method can observe. */
  /** For-of over a CHECKED-DYNAMIC iterable: a dyn ARRAY is walked
   * itself (dyn.iterLive, GH #119) — the hidden index loop re-reads its
   * length every step and each element live, Node's ArrayIterator walk,
   * so body pushes extend the loop and pops end it early. Every other
   * source packs ONCE through the spread walk (dyn.iterPack — strings by
   * code point, bytes by byte; a WRAPPED engine value drains through the
   * ENGINE's own iterator protocol via the iter_drain arm, so
   * generators/Maps/Sets step exactly once like Node; every other kind
   * throws V8's not-iterable TypeError, the identifier spelling when the
   * head has one), and the loop binds each element as a dyn value. */
  /** V8's for-of CallPrinter spellings: named sources (identifiers and
   * plain property chains) read "<src> is not iterable", call heads with a
   * nameable callee "<callee> is not a function or its return value is not
   * iterable"; everything else keeps the runtime kind wording (""). The
   * runtime uses the spelling VERBATIM when non-empty. */
  function forOfSpelling(head: ts.Expression): string {
    const headText = (e: ts.Expression): string | null => {
      if (ts.isIdentifier(e)) return e.text;
      if (ts.isPropertyAccessExpression(e) && !e.questionDotToken && ts.isIdentifier(e.name)) {
        const base = headText(e.expression);
        return base !== null ? `${base}.${e.name.text}` : null;
      }
      return null;
    };
    const headName = headText(head);
    const calleeName = ts.isCallExpression(head) ? headText(head.expression) : null;
    return headName !== null
      ? `${headName} is not iterable`
      : calleeName !== null
        ? `${calleeName} is not a function or its return value is not iterable`
        : "";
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
   * `idx` is a mutable local; `body` reads the element from `raw`. */
  export function dynWalk(
    ids: { pack: string; idx: string; raw: string },
    source: IrExpr,
    body: IrStmt[],
    loc: SrcLoc,
    labels?: string[],
  ): IrStmt[] {
    const packRef = (): IrExpr => ({ kind: "varRef", localId: ids.pack, type: DYN, loc });
    const iRef = (): IrExpr => ({ kind: "varRef", localId: ids.idx, type: F64, loc });
    return [
      { kind: "varDecl", localId: ids.pack, init: source, loc },
      {
        kind: "for",
        init: { kind: "varDecl", localId: ids.idx, init: { kind: "numLit", value: 0, type: F64, loc }, loc },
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
          value: { kind: "bin", op: "+", left: iRef(), right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc },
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
      },
      { kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.iterDone", args: [packRef()], type: VOID, loc }, loc },
    ];
  }

  export function lowerForOfDyn(L: Lowerer, stmt: ts.ForOfStatement, iterable: IrExpr, labels?: string[], arrayEntries = false): IrStmt {
    const loc = locOf(stmt);
    const head = stmt.expression;
    // V8's for-of CallPrinter spellings (forOfSpelling).
    const headText = (e: ts.Expression): string | null => {
      if (ts.isIdentifier(e)) return e.text;
      if (ts.isPropertyAccessExpression(e) && !e.questionDotToken && ts.isIdentifier(e.name)) {
        const base = headText(e.expression);
        return base !== null ? `${base}.${e.name.text}` : null;
      }
      return null;
    };
    const headName = headText(head);
    const calleeName = ts.isCallExpression(head) ? headText(head.expression) : null;
    const spell =
      headName !== null
        ? `${headName} is not iterable`
        : calleeName !== null
          ? `${calleeName} is not a function or its return value is not iterable`
          : "";
    const pack = L.declareHiddenLocal("%dofpack", DYN);
    const idx = L.declareHiddenLocal("%dofi", F64);
    idx.mutable = true;
    const iRef = (): IrExpr => ({ kind: "varRef", localId: idx.id, type: F64, loc });
    // GH #183/#185: an untyped Map is walked LIVE (dyn.iterLive answers the
    // Map itself; arrLen/arrAt read its table each step, a deleted slot
    // answering the hole the loop skips), as is `m.keys()` / `m.values()` /
    // `m.entries()` — the Map with the pair's half to bind.
    let half: 0 | 1 | null = null;
    if (iterable.kind === "dynInvoke" && /^%(keys|values|entries)$/.test(iterable.method)) {
      half = iterable.method === "%keys" ? 0 : iterable.method === "%values" ? 1 : null;
      iterable = iterable.recv;
    }
    const rawLocal = L.declareHiddenLocal("%dofraw", DYN);
    const rawRef = (): IrExpr => ({ kind: "varRef", localId: rawLocal.id, type: DYN, loc });
    // S125 (paperclip's superRefine loops): `for (const [i, x] of d.entries())`
    // over a dynamic ARRAY binds Array.prototype.entries' [index, element]
    // pairs; any other receiver (an untyped Map: GH #183's live walk of
    // its [key, value] pairs) walks as `d.entries()` always did.
    const isArrL = arrayEntries ? L.declareHiddenLocal("%dofarr", BOOL) : null;
    const elemInit = (): IrExpr =>
      isArrL !== null
        ? {
            kind: "ternary",
            cond: { kind: "varRef", localId: isArrL.id, type: BOOL, loc },
            then: { kind: "dynArrLit", elems: [{ kind: "dynFrom", value: iRef(), type: DYN, loc } as IrExpr, rawRef()], type: DYN, loc },
            else_: rawRef(),
            type: DYN,
            loc,
          }
        : half === null ? rawRef() : { kind: "libCall", fn: "dyn.arrAt", args: [rawRef(), { kind: "numLit", value: half, type: F64, loc }], type: DYN, loc };
    L.scopes.push(new Map());
    try {
      const binds: IrStmt[] = [];
      if (!ts.isVariableDeclarationList(stmt.initializer)) {
        // Pre-declared heads: identifier targets assign the existing
        // binding once per pass (JS's shared-binding rule); literal
        // patterns run the destructuring-assignment machinery over the
        // dyn element; member targets keep the fence.
        let target: ts.Node = stmt.initializer;
        while (ts.isParenthesizedExpression(target)) target = target.expression;
        const tmp = L.declareHiddenLocal("%vof", DYN);
        binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit(), loc });
        const elemRef: IrExpr = { kind: "varRef", localId: tmp.id, type: DYN, loc };
        if (ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target)) {
          binds.push(lowerDestructuringAssign(L, target, elemRef, target, loc));
        } else if (ts.isIdentifier(target) && L.resolveWritable(target)) {
          const writable = L.resolveWritable(target)!;
          binds.push({
            kind: "assign",
            localId: writable.id,
            value: L.coerceInto(target, elemRef, writable.type),
            loc,
          });
        } else {
          L.unsupported(
            "SC1090",
            stmt.initializer,
            "for-of over a pre-declared variable (declare the loop variable in the loop: for (const x of ...))",
          );
        }
      } else {
        const list = stmt.initializer;
        if ((list.flags & ts.NodeFlags.Using) !== 0) {
          L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
        }
        const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || (list.flags & ts.NodeFlags.BlockScoped) === 0;
        const decl = list.declarations[0]!;
        if (ts.isArrayBindingPattern(decl.name) || ts.isObjectBindingPattern(decl.name)) {
          const tmp = L.declareHiddenLocal("%destr", DYN);
          binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit(), loc });
          L.lowerBindingPattern(
            decl.name,
            () => ({ kind: "varRef", localId: tmp.id, type: DYN, loc }),
            DYN,
            isLet,
            binds,
          );
        } else if (ts.isIdentifier(decl.name)) {
          const varTarget = forOfVarTarget(L, decl);
          if (varTarget) {
            // `for (var x of d)`: the element mechanics stay on a hidden
            // per-iteration local; the body opens by assigning the ONE
            // hoisted var binding (the array head's rule).
            const tmp = L.declareHiddenLocal("%vof", DYN);
            binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit(), loc });
            binds.push({
              kind: "assign",
              localId: varTarget.id,
              value: L.coerceInto(decl.name, { kind: "varRef", localId: tmp.id, type: DYN, loc }, varTarget.type),
              loc,
            });
          } else {
            const local = L.declareLocal(decl.name, decl.name.text, DYN, isLet);
            binds.push({ kind: "varDecl", localId: local.id, init: elemInit(), loc });
          }
        } else {
          L.unsupported("SC1031", decl.name);
        }
      }
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      const entriesGuard: IrStmt[] = [];
      if (isArrL !== null) {
        const recvL = L.declareHiddenLocal("%dofrecv", DYN);
        entriesGuard.push({ kind: "varDecl", localId: recvL.id, init: iterable, loc });
        iterable = { kind: "varRef", localId: recvL.id, type: DYN, loc };
        entriesGuard.push({ kind: "varDecl", localId: isArrL.id, init: { kind: "dynTest", test: "array", value: iterable, type: BOOL, loc } as IrExpr, loc });
      }
      return {
        kind: "block",
        body: [
          ...entriesGuard,
          ...dynWalk(
            { pack: pack.id, idx: idx.id, raw: rawLocal.id },
            { kind: "libCall", fn: "dyn.iterLive", args: [iterable, { kind: "strLit", value: spell, type: STRING, loc }], type: DYN, loc },
            [...binds, ...body],
            loc,
            labels,
          ),
        ],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }

  export function lowerForOfIsland(L: Lowerer, stmt: ts.ForOfStatement, iterable: IrExpr, labels?: string[]): IrStmt {
    const loc = locOf(stmt);
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      L.unsupported(
        "SC1090",
        stmt.initializer,
        "for-of over a package ('any') iterable with a pre-declared loop variable (declare it in the loop: for (const x of ...))",
      );
    }
    const list = stmt.initializer;
    if ((list.flags & ts.NodeFlags.Using) !== 0) {
      L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
    }
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || (list.flags & ts.NodeFlags.BlockScoped) === 0;
    const decl = list.declarations[0]!;
    const itLocal = L.declareHiddenLocal("%vofit", JSVAL);
    const rLocal = L.declareHiddenLocal("%vofr", JSVAL);
    const itRef: IrExpr = { kind: "varRef", localId: itLocal.id, type: JSVAL, loc };
    const rRef: IrExpr = { kind: "varRef", localId: rLocal.id, type: JSVAL, loc };
    // An island value the checker types as an ARRAY (`any[]` IS the
    // island array — SEMANTICS.md S014's unit-H amendment): an engine
    // Array iterates as ArrayIterator does — the LIVE length and element
    // read per step, so a body push extends the walk exactly as in Node —
    // with no iterator object on any lane; a value that is not an Array
    // at run time (the type lied) drains through the checked-dynamic
    // pack (the engine's own protocol on the native lanes).
    // The one-world lanes have no engine iterator: every island source
    // takes this walk (a non-Array drains through the checked-dynamic pack,
    // the for-of the default build ran for these values).
    const arrayMode = L.sharedDynamic || L.checker.isArrayType(L.typeOf(stmt.expression)) || L.checker.isTupleType(L.typeOf(stmt.expression));
    const valueOf: IrExpr = arrayMode ? rRef : { kind: "jsOp", op: "getProp", name: "value", args: [rRef], type: JSVAL, loc };
    L.scopes.push(new Map());
    try {
      const binds: IrStmt[] = [];
      if (ts.isArrayBindingPattern(decl.name) || ts.isObjectBindingPattern(decl.name)) {
        const tmp = L.declareHiddenLocal("%destr", JSVAL);
        binds.push({ kind: "varDecl", localId: tmp.id, init: valueOf, loc });
        L.lowerBindingPattern(
          decl.name,
          () => ({ kind: "varRef", localId: tmp.id, type: JSVAL, loc }),
          JSVAL,
          isLet,
          binds,
        );
      } else if (ts.isIdentifier(decl.name)) {
        if (forOfVarTarget(L, decl)) {
          L.unsupported("SC1090", decl.name, "for (var x of ...) over a package ('any') iterable (use const or let)");
        }
        const local = L.declareLocal(decl.name, decl.name.text, JSVAL, isLet);
        binds.push({ kind: "varDecl", localId: local.id, init: valueOf, loc });
      } else {
        L.unsupported("SC1031", decl.name);
      }
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      if (arrayMode) {
        const srcL = L.declareHiddenLocal("%vofsrc", JSVAL);
        const isArrL = L.declareHiddenLocal("%vofarr", BOOL);
        const packL = L.declareHiddenLocal("%vofpack", DYN);
        const iL = L.declareHiddenLocal("%vofi", F64);
        iL.mutable = true;
        const src: IrExpr = { kind: "varRef", localId: srcL.id, type: JSVAL, loc };
        const isArr: IrExpr = { kind: "varRef", localId: isArrL.id, type: BOOL, loc };
        const pack: IrExpr = { kind: "varRef", localId: packL.id, type: DYN, loc };
        const i: IrExpr = { kind: "varRef", localId: iL.id, type: F64, loc };
        const asDyn: IrExpr = { kind: "dynFromJsval", value: src, type: DYN, loc };
        return {
          kind: "block",
          body: [
            { kind: "varDecl", localId: srcL.id, init: iterable, loc },
            { kind: "varDecl", localId: isArrL.id, init: { kind: "dynTest", test: "array", value: asDyn, type: BOOL, loc }, loc },
            {
              kind: "varDecl",
              localId: packL.id,
              init: {
                kind: "ternary",
                cond: isArr,
                then: dynUndefinedExpr(loc),
                else_: { kind: "libCall", fn: "dyn.iterPack", args: [asDyn, { kind: "strLit", value: forOfSpelling(stmt.expression), type: STRING, loc }], type: DYN, loc },
                type: DYN,
                loc,
              },
              loc,
            },
            {
              kind: "for",
              init: { kind: "varDecl", localId: iL.id, init: { kind: "numLit", value: 0, type: F64, loc }, loc },
              cond: {
                kind: "bin",
                op: "<",
                left: i,
                right: {
                  kind: "ternary",
                  cond: isArr,
                  then: {
                    kind: "jsExit",
                    value: { kind: "jsOp", op: "getProp", name: "length", args: [src], type: JSVAL, loc },
                    type: F64,
                    loc,
                  },
                  else_: { kind: "libCall", fn: "dyn.arrLen", args: [pack], type: F64, loc },
                  type: F64,
                  loc,
                },
                type: BOOL,
                loc,
              },
              update: {
                kind: "assign",
                localId: iL.id,
                value: { kind: "bin", op: "+", left: i, right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc },
                loc,
              },
              body: [
                {
                  kind: "varDecl",
                  localId: rLocal.id,
                  init: {
                    kind: "ternary",
                    cond: isArr,
                    then: { kind: "jsOp", op: "getIdx", args: [src, { kind: "jsMarshal", value: i, type: JSVAL, loc }], type: JSVAL, loc },
                    else_: {
                      kind: "jsMarshal",
                      value: { kind: "libCall", fn: "dyn.arrAt", args: [pack, i], type: DYN, loc },
                      type: JSVAL,
                      loc,
                    },
                    type: JSVAL,
                    loc,
                  },
                  loc,
                },
                ...binds,
                ...body,
              ],
              ...(labels && { labels }),
              loc,
            },
          ],
          loc,
        };
      }
      return {
        kind: "block",
        body: [
          { kind: "varDecl", localId: itLocal.id, init: { kind: "jsOp", op: "iterNew", args: [iterable], type: JSVAL, loc }, loc },
          {
            kind: "while",
            cond: { kind: "boolLit", value: true, type: BOOL, loc },
            body: [
              { kind: "varDecl", localId: rLocal.id, init: { kind: "jsOp", op: "callMethod", name: "next", args: [itRef], type: JSVAL, loc }, loc },
              {
                kind: "if",
                cond: { kind: "jsOp", op: "truthy", args: [{ kind: "jsOp", op: "getProp", name: "done", args: [rRef], type: JSVAL, loc }], type: BOOL, loc },
                then: [{ kind: "break", loc }],
                else_: null,
                loc,
              },
              ...binds,
              ...body,
            ],
            ...(labels && { labels }),
            loc,
          },
        ],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }
