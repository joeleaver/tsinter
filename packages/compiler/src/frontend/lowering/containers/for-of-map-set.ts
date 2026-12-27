/* for-of over a Map or a Set and their iterator projections. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  CAUGHT,
  F64,
  IrExpr,
  IrMapIntrinsicMethod,
  IrSetIntrinsicMethod,
  IrStmt,
  IrType,
  VOID,
  typeEquals,
} from "../../../ir/nodes.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { notIterableCheck } from "../stmts/for-of.js";
import { forOfVarTarget } from "../stmts/hoisting.js";
import { lowerDestructuringAssign } from "../stmts/destructuring-assign.js";
import { locOf } from "../../program.js";
import type { ForOfIterProjection } from "./for-of-iters.js";

  export function lowerForOfMap(L: Lowerer, stmt: ts.ForOfStatement,
    iterable: IrExpr,
    mapT: IrType & { kind: "map" },
    proj?: ForOfIterProjection,): IrStmt {
    return lowerForOfMapOrSet(L, stmt, iterable, mapT, proj);
  }

/** `for (const v of s)` — for-of over a Set: the Map desugar with iterKey
   * as the (single) element read; same live-iteration contract. */
  export function lowerForOfSet(L: Lowerer, stmt: ts.ForOfStatement,
    iterable: IrExpr,
    setT: IrType & { kind: "set" },
    proj?: ForOfIterProjection,): IrStmt {
    return lowerForOfMapOrSet(L, stmt, iterable, setT, proj);
  }

  function lowerForOfMapOrSet(L: Lowerer, stmt: ts.ForOfStatement,
    iterable: IrExpr,
    contT: (IrType & { kind: "map" }) | (IrType & { kind: "set" }),
    proj?: ForOfIterProjection,): IrStmt {
    const loc = locOf(stmt);
    const isMap = contT.kind === "map";
    // What each pass YIELDS: a [first, second] pair (the Map default and
    // `.entries()` — a Set's entries are [v, v], like JS), or one value
    // (the Set default/keys/values; a Map's `.keys()` or `.values()`).
    const yieldsPair = proj === "entries" || (isMap && proj === undefined);
    // Expression heads (`for ([k = "", v = false] of map)`): the pair (or
    // single value) builds into a hidden per-iteration local and the
    // destructuring-assignment machinery assigns the pre-declared
    // bindings — handled below where the reads exist. Identifier heads
    // ride the same shape.
    const exprHead = !ts.isVariableDeclarationList(stmt.initializer) ? stmt.initializer : null;
    let isVar = false;
    let isLet = false;
    let decl: ts.VariableDeclaration | null = null;
    if (!exprHead) {
      const list = stmt.initializer as ts.VariableDeclarationList;
      if ((list.flags & ts.NodeFlags.Using) !== 0) {
        L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
      }
      isVar = (list.flags & ts.NodeFlags.BlockScoped) === 0;
      isLet = (list.flags & ts.NodeFlags.Let) !== 0 || isVar;
      decl = list.declarations[0]!; // the grammar allows exactly one
    }
    L.scopes.push(new Map());
    try {
      const m = L.declareHiddenLocal(isMap ? "%mapof" : "%setof", contT);
      const i = L.declareHiddenLocal("%iterof", F64);
      i.mutable = true; // the loop counter reassigns (hidden locals default const)
      const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const iter = (method: string, args: IrExpr[], type: IrType): IrExpr =>
        isMap
          ? { kind: "mapIntrinsic", method: method as IrMapIntrinsicMethod, receiver: ref(m.id, contT), args, type, loc }
          : { kind: "setIntrinsic", method: method as IrSetIntrinsicMethod, receiver: ref(m.id, contT), args, type, loc };
      const keyT = isMap ? (contT as IrType & { kind: "map" }).key : (contT as IrType & { kind: "set" }).elem;
      const keyRead = (): IrExpr => iter("iterKey", [ref(i.id, F64)], keyT);
      const valRead = (): IrExpr =>
        iter("iterValue", [ref(i.id, F64)], (contT as IrType & { kind: "map" }).value);
      // The pair's second position (a Map's value; a Set entry repeats the
      // element — JS's [v, v]) and the single yield (a Map's `.values()`
      // reads the value; everything else reads the key/element).
      const secondT = isMap ? (contT as IrType & { kind: "map" }).value : keyT;
      const secondRead = (): IrExpr => (isMap ? valRead() : keyRead());
      const singleT = isMap && proj === "values" ? (contT as IrType & { kind: "map" }).value : keyT;
      const singleRead = (): IrExpr => (isMap && proj === "values" ? valRead() : keyRead());

      // The per-iteration bindings at the top of the loop body.
      const binds: IrStmt[] = [];
      if (exprHead) {
        // A PRE-DECLARED head: the element (the [K, V] pair or the single
        // value) lands in a hidden per-iteration local, then either the
        // plain assignment or the destructuring-assignment machinery
        // writes the existing bindings — the array for-of's exact rule.
        let target = exprHead as ts.Expression;
        while (ts.isParenthesizedExpression(target)) target = target.expression;
        const elemT: IrType = yieldsPair
          ? { kind: "record", shapeId: L.shapes.intern([{ name: "0", type: keyT }, { name: "1", type: secondT }], true) }
          : singleT;
        const elemInit: IrExpr = yieldsPair
          ? { kind: "recordLit", fields: [{ name: "0", value: keyRead() }, { name: "1", value: secondRead() }], type: elemT, loc }
          : singleRead();
        const tmp = L.declareHiddenLocal("%vof", elemT);
        binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit, loc });
        const elemRef: IrExpr = { kind: "varRef", localId: tmp.id, type: elemT, loc };
        if (ts.isIdentifier(target)) {
          const w = L.resolveWritable(target);
          if (!w) L.rejectUnresolved(target, `assignment to '${target.text}' (not a writable local or module global)`);
          binds.push({ kind: "assign", localId: w.id, value: L.coerceInto(target, elemRef, w.type), loc });
        } else if (ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target)) {
          binds.push(lowerDestructuringAssign(L, target, elemRef, target, loc));
        } else {
          L.unsupported("SC1090", exprHead, "for-of heads assigning member expressions (assign a variable, then write the member out)");
        }
      } else {
      const isPlainIdent = (el: ts.ArrayBindingElement): el is ts.BindingElement & { name: ts.Identifier } =>
        ts.isBindingElement(el) && el.name !== undefined && ts.isIdentifier(el.name) && !el.initializer && !el.dotDotDotToken;
      if (
        yieldsPair &&
        !isVar && // var pattern names assign hoisted slots — the generic desugar below owns them
        ts.isArrayBindingPattern(decl!.name) &&
        decl!.name.elements.length >= 1 && decl!.name.elements.length <= 2 &&
        decl!.name.elements.every(isPlainIdent)
      ) {
        // `for (const [k, v] of m)` — bind straight from the primitives;
        // the tuple never exists. `[k]` alone reads only the key.
        const els = decl!.name.elements as readonly (ts.BindingElement & { name: ts.Identifier })[];
        const kLocal = L.declareLocal(els[0]!.name, els[0]!.name.text, keyT, isLet);
        binds.push({ kind: "varDecl", localId: kLocal.id, init: keyRead(), loc });
        if (els[1]) {
          const vLocal = L.declareLocal(els[1].name, els[1].name.text, secondT, isLet);
          binds.push({ kind: "varDecl", localId: vLocal.id, init: secondRead(), loc });
        }
      } else {
        // Identifier heads and the remaining patterns bind through the
        // checker's own element type — the [K, V] tuple for pair yields,
        // T otherwise — built/read once into a hidden per-iteration
        // local, the array for-of's exact desugar.
        const elemT = L.mapTypeOf(L.checker.getTypeAtLocation(decl!.name));
        if (yieldsPair) {
          const shape = elemT?.kind === "record" ? L.shapes.get(elemT.shapeId) : null;
          if (
            elemT?.kind !== "record" || !shape?.tuple || shape.fields.length !== 2 ||
            !typeEquals(shape.fields.find((f) => f.name === "0")!.type, keyT) ||
            !typeEquals(shape.fields.find((f) => f.name === "1")!.type, secondT)
          ) {
            L.badType(decl!.name, L.checker.getTypeAtLocation(decl!.name)); // defensive: the lib declares [K, V]
          }
        } else if (!elemT || !typeEquals(elemT, singleT)) {
          L.badType(decl!.name, L.checker.getTypeAtLocation(decl!.name)); // defensive: the lib declares T
        }
        const elemInit: IrExpr = yieldsPair
          ? {
              kind: "recordLit",
              fields: [
                { name: "0", value: keyRead() },
                { name: "1", value: secondRead() },
              ],
              type: elemT!,
              loc,
            }
          : singleRead();
        if (ts.isIdentifier(decl!.name)) {
          const varTarget = forOfVarTarget(L, decl!);
          if (varTarget) {
            // `for (var x of ...)`: one function-scoped binding, assigned
            // per pass — closures made in the loop share it, and the value
            // persists after the loop (both Node-exact for var).
            const tmp = L.declareHiddenLocal("%vof", elemT!);
            binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit, loc });
            binds.push({
              kind: "assign",
              localId: varTarget.id,
              value: L.coerceInto(decl!.name, { kind: "varRef", localId: tmp.id, type: elemT!, loc }, varTarget.type),
              loc,
            });
          } else {
            const local = L.declareLocal(decl!.name, decl!.name.text, elemT!, isLet);
            binds.push({ kind: "varDecl", localId: local.id, init: elemInit, loc });
          }
        } else {
          const tmp = L.declareHiddenLocal("%destr", elemT!);
          binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit, loc });
          L.lowerBindingPattern(
            decl!.name,
            () => ({ kind: "varRef", localId: tmp.id, type: elemT!, loc }),
            elemT!,
            isLet,
            binds,
          );
        }
      }

      }
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement));
      const exitStmt = (): IrStmt => ({ kind: "exprStmt", expr: iter("iterExit", [], VOID), loc });
      const loop: IrStmt = {
        kind: "for",
        init: { kind: "varDecl", localId: i.id, init: num(0), loc },
        cond: { kind: "bin", op: "<", left: ref(i.id, F64), right: iter("iterCount", [], F64), type: BOOL, loc },
        update: {
          kind: "assign",
          localId: i.id,
          value: { kind: "bin", op: "+", left: ref(i.id, F64), right: num(1), type: F64, loc },
          loc,
        },
        body: [
          {
            kind: "if",
            cond: iter("iterLive", [ref(i.id, F64)], BOOL),
            then: [...binds, ...exitBeforeReturns(body, exitStmt)],
            else_: null,
            loc,
          },
        ],
        loc,
      };
      const caught = L.declareHiddenLocal("%iterexc", CAUGHT);
      // GH #1199 (SEMANTICS.md S119 (a)): the loop's own source is tested
      // here; the source of a `.keys()` was where the method was read.
      const check = proj === undefined && mayHoldSlotUndef(iterable) ? [notIterableCheck(ref(m.id, contT), stmt.expression, loc)] : [];
      return {
        kind: "block",
        body: [
          { kind: "varDecl", localId: m.id, init: iterable, loc },
          ...check,
          { kind: "exprStmt", expr: iter("iterEnter", [], VOID), loc },
          {
            kind: "tryCatch",
            tryBody: [loop],
            catchBody: [exitStmt(), { kind: "rethrow", localId: caught.id, loc }],
            catchLocalId: caught.id,
            finallyBody: null,
            loc,
          },
          exitStmt(),
        ],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }

/** Rewrites a lowered for-of-over-Map/Set body so every `return` runs the
   * loop's iterExit first (JS closes the live iterator before returning).
   * Recurses through every nested statement list; nested functions are
   * lifted elsewhere and never appear here, so every return found exits
   * THIS function through the active iteration. */
  function exitBeforeReturns(stmts: IrStmt[], make: () => IrStmt): IrStmt[] {
    const walk = (list: IrStmt[]): IrStmt[] =>
      list.flatMap((s): IrStmt[] => {
        switch (s.kind) {
          case "return":
            return [make(), s];
          case "if":
            return [{ ...s, then: walk(s.then), else_: s.else_ ? walk(s.else_) : null }];
          case "for":
            return [{ ...s, body: walk(s.body) }];
          case "while":
          case "doWhile":
          case "forOf":
          case "block":
            return [{ ...s, body: walk(s.body) }];
          case "switch":
            return [{ ...s, cases: s.cases.map((c) => ({ ...c, body: walk(c.body) })) }];
          case "tryCatch":
            return [
              {
                ...s,
                tryBody: walk(s.tryBody),
                catchBody: s.catchBody ? walk(s.catchBody) : null,
                finallyBody: s.finallyBody ? walk(s.finallyBody) : null,
              },
            ];
          default:
            return [s];
        }
      });
    return walk(stmts);
  }
