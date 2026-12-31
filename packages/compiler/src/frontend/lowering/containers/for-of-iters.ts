/* for-of over iterator projections: URLSearchParams and an array's keys,
 * values and entries. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, typeEquals } from "../../../ir/nodes.js";
import { forOfVarTarget } from "../stmts/hoisting.js";
import { locOf } from "../../program.js";

/** `for (const [k, v] of m)` / `for (const e of m)` — for-of over a Map,
   * desugared IN PLACE (the body is user code, so no helper function) over
   * the same iteration primitives as the forEach desugar, with the same
   * Node-exact live-iteration contract: iterCount re-read every pass
   * (entries appended by the body are visited), tombstones skipped
   * (deleted entries are not). Shape:
   *
   *   %m = <iterable>; %m.iterEnter();
   *   try {
   *     for (%i = 0; %i < %m.iterCount; %i++) {
   *       if (%m.iterLive(%i)) { <bindings>; <body> }
   *     }
   *   } catch (%c) { %m.iterExit(); rethrow %c; }
   *   %m.iterExit();
   *
   * catch-and-rethrow instead of a finally because break/continue/return
   * may not cross a finally (the emitter's documented contract) and a
   * for-of body legitimately contains all three: break/continue bind to
   * the desugared loop INSIDE the plain try (jumps out of plain try need
   * nothing), and every `return` in the body gets an iterExit inserted
   * before it (exitBeforeReturns) so the depth count stays exact on that
   * path too. A `[k, v]` head of plain identifiers binds straight from
   * iterKey/iterValue — the tuple record never materializes; an identifier
   * head binds the checker's own [K, V] tuple built per iteration. */
  /** The iterator-method projections a for-of can ride directly:
   * `for (const k of m.keys())`, `.values()`, `.entries()` — the SAME
   * live-iteration walk as `for..of m` (JS's container iterators are live
   * views, not snapshots), just yielding the key, the value, or the pair. */
  export type ForOfIterProjection = "keys" | "values" | "entries";

/** for-of over a URLSearchParams (and its keys()/values()/entries()
   * projections consumed directly by the head): the LIVE index walk —
   * sp.size re-reads every pass, so entries appended mid-walk are visited
   * and deletes shift, the spec's index-based iterator exactly. No
   * enter/exit bracketing: the pair list compacts immediately (no
   * tombstones), so there is no iteration depth to keep exact. */
  export function lowerForOfSearchParams(L: Lowerer, stmt: ts.ForOfStatement,
    iterable: IrExpr,
    proj?: ForOfIterProjection,): IrStmt {
    const loc = locOf(stmt);
    const SP: IrType = iterable.type;
    const yieldsPair = proj === undefined || proj === "entries";
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      L.unsupported(
        "SC1090",
        stmt.initializer,
        "for-of over a pre-declared variable (declare the loop variable in the loop: for (const x of ...))",
      );
    }
    const list = stmt.initializer;
    if ((list.flags & ts.NodeFlags.Using) !== 0) {
      L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
    }
    const isVar = (list.flags & ts.NodeFlags.BlockScoped) === 0;
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || isVar;
    const decl = list.declarations[0]!; // the grammar allows exactly one
    L.scopes.push(new Map());
    try {
      const sp = L.declareHiddenLocal("%spof", SP);
      const i = L.declareHiddenLocal("%iterof", F64);
      i.mutable = true;
      const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const read = (fn: "sp.size" | "sp.keyAt" | "sp.valAt", idx: boolean): IrExpr => ({
        kind: "libCall",
        fn,
        args: [{ kind: "varRef", localId: sp.id, known: true, type: SP, loc }, ...(idx ? [ref(i.id, F64)] : [])],
        type: idx ? STRING : F64,
        loc,
      });
      const keyRead = (): IrExpr => read("sp.keyAt", true);
      const valRead = (): IrExpr => read("sp.valAt", true);
      const singleRead = (): IrExpr => (proj === "values" ? valRead() : keyRead());

      const binds: IrStmt[] = [];
      const isPlainIdent = (el: ts.ArrayBindingElement): el is ts.BindingElement & { name: ts.Identifier } =>
        ts.isBindingElement(el) && el.name !== undefined && ts.isIdentifier(el.name) && !el.initializer && !el.dotDotDotToken;
      if (
        yieldsPair &&
        !isVar && // var pattern names assign hoisted slots — the generic desugar below owns them
        ts.isArrayBindingPattern(decl.name) &&
        decl.name.elements.length >= 1 && decl.name.elements.length <= 2 &&
        decl.name.elements.every(isPlainIdent)
      ) {
        // `for (const [k, v] of sp)` — bind straight from the reads; the
        // tuple never exists. `[k]` alone reads only the key.
        const els = decl.name.elements as readonly (ts.BindingElement & { name: ts.Identifier })[];
        const kLocal = L.declareLocal(els[0]!.name, els[0]!.name.text, STRING, isLet);
        binds.push({ kind: "varDecl", localId: kLocal.id, init: keyRead(), loc });
        if (els[1]) {
          const vLocal = L.declareLocal(els[1].name, els[1].name.text, STRING, isLet);
          binds.push({ kind: "varDecl", localId: vLocal.id, init: valRead(), loc });
        }
      } else {
        // Identifier heads and the remaining patterns bind through the
        // checker's own element type — [string, string] for pair yields,
        // string otherwise — the Map desugar's exact shape.
        const elemT = L.mapTypeOf(L.checker.getTypeAtLocation(decl.name));
        if (yieldsPair) {
          const shape = elemT?.kind === "record" ? L.shapes.get(elemT.shapeId) : null;
          if (
            elemT?.kind !== "record" || !shape?.tuple || shape.fields.length !== 2 ||
            shape.fields.some((f) => f.type.kind !== "string")
          ) {
            L.badType(decl.name, L.checker.getTypeAtLocation(decl.name)); // defensive: the lib declares [string, string]
          }
        } else if (elemT?.kind !== "string") {
          L.badType(decl.name, L.checker.getTypeAtLocation(decl.name)); // defensive: the lib declares string
        }
        const elemInit: IrExpr = yieldsPair
          ? {
              kind: "recordLit",
              fields: [
                { name: "0", value: keyRead() },
                { name: "1", value: valRead() },
              ],
              type: elemT!,
              loc,
            }
          : singleRead();
        if (ts.isIdentifier(decl.name)) {
          const varTarget = forOfVarTarget(L, decl);
          if (varTarget) {
            // `for (var x of ...)`: one function-scoped binding, assigned
            // per pass — closures made in the loop share it, and the value
            // persists after the loop (both Node-exact for var).
            const tmp = L.declareHiddenLocal("%vof", elemT!);
            binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit, loc });
            binds.push({
              kind: "assign",
              localId: varTarget.id,
              value: L.coerceInto(decl.name, { kind: "varRef", localId: tmp.id, type: elemT!, loc }, varTarget.type),
              loc,
            });
          } else {
            const local = L.declareLocal(decl.name, decl.name.text, elemT!, isLet);
            binds.push({ kind: "varDecl", localId: local.id, init: elemInit, loc });
          }
        } else {
          const tmp = L.declareHiddenLocal("%destr", elemT!);
          binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit, loc });
          L.lowerBindingPattern(
            decl.name,
            () => ({ kind: "varRef", localId: tmp.id, type: elemT!, loc }),
            elemT!,
            isLet,
            binds,
          );
        }
      }

      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement));
      const loop: IrStmt = {
        kind: "for",
        init: { kind: "varDecl", localId: i.id, init: num(0), loc },
        cond: { kind: "bin", op: "<", left: ref(i.id, F64), right: read("sp.size", false), type: BOOL, loc },
        update: {
          kind: "assign",
          localId: i.id,
          value: { kind: "bin", op: "+", left: ref(i.id, F64), right: num(1), type: F64, loc },
          loc,
        },
        body: [...binds, ...body],
        loc,
      };
      return {
        kind: "block",
        body: [{ kind: "varDecl", localId: sp.id, init: iterable, loc }, loop],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }

/** for-of over an ARRAY/typed-array keys()/entries() projection consumed directly
   * by the head (`for (const [index, line] of lines.entries())` — the
   * dominant formatter idiom): the LIVE index walk — the length re-reads
   * every pass, exactly the array iterator's contract (elements appended
   * mid-walk are visited; a shrink ends the loop early) — yielding the
   * index (`keys`, a number) or the [index, element] pair (`entries`).
   * `values` never lands here: lowerForOf's receiver unwrap owns it. A
   * `[i, v]` head of plain identifiers binds straight from the reads (the
   * tuple never materializes); identifier heads and the remaining
   * patterns bind through the checker's own element type — the interned
   * [number, T] tuple record. Stored iterator OBJECTS keep their fence
   * (only the direct for-of position unwraps). */
  export function lowerForOfArrayIter(L: Lowerer, stmt: ts.ForOfStatement,
    iterable: IrExpr & {
      type:
        | (IrType & { kind: "array" })
        | (IrType & { kind: "bytes" });
    },
    proj: "keys" | "entries",): IrStmt {
    const loc = locOf(stmt);
    const arrT = iterable.type;
    const elemT = arrT.kind === "array" ? arrT.elem : F64;
    const yieldsPair = proj === "entries";
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      L.unsupported(
        "SC1090",
        stmt.initializer,
        "for-of over a pre-declared variable (declare the loop variable in the loop: for (const x of ...))",
      );
    }
    const list = stmt.initializer;
    if ((list.flags & ts.NodeFlags.Using) !== 0) {
      L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
    }
    const isVar = (list.flags & ts.NodeFlags.BlockScoped) === 0;
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || isVar;
    const decl = list.declarations[0]!; // the grammar allows exactly one
    L.scopes.push(new Map());
    try {
      const arr = L.declareHiddenLocal("%arof", arrT);
      const i = L.declareHiddenLocal("%iterof", F64);
      i.mutable = true;
      const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const keyRead = (): IrExpr => ref(i.id, F64);
      const valRead = (): IrExpr =>
        arrT.kind === "array"
          ? {
              kind: "arrayGet",
              arr: ref(arr.id, arrT),
              index: ref(i.id, F64),
              type: elemT,
              loc,
            }
          : {
              kind: "bytesIntrinsic",
              method: "get",
              receiver: ref(arr.id, arrT),
              args: [ref(i.id, F64)],
              type: F64,
              loc,
            };

      const binds: IrStmt[] = [];
      const isPlainIdent = (el: ts.ArrayBindingElement): el is ts.BindingElement & { name: ts.Identifier } =>
        ts.isBindingElement(el) && el.name !== undefined && ts.isIdentifier(el.name) && !el.initializer && !el.dotDotDotToken;
      if (
        yieldsPair &&
        !isVar && // var pattern names assign hoisted slots — the generic desugar below owns them
        ts.isArrayBindingPattern(decl.name) &&
        decl.name.elements.length >= 1 && decl.name.elements.length <= 2 &&
        decl.name.elements.every(isPlainIdent)
      ) {
        // `for (const [i, v] of xs.entries())` — bind straight from the
        // reads; the tuple never exists. `[i]` alone reads only the index.
        const els = decl.name.elements as readonly (ts.BindingElement & { name: ts.Identifier })[];
        const kLocal = L.declareLocal(els[0]!.name, els[0]!.name.text, F64, isLet);
        binds.push({ kind: "varDecl", localId: kLocal.id, init: keyRead(), loc });
        if (els[1]) {
          const vLocal = L.declareLocal(els[1].name, els[1].name.text, elemT, isLet);
          binds.push({ kind: "varDecl", localId: vLocal.id, init: valRead(), loc });
        }
      } else {
        // Identifier heads and the remaining patterns bind through the
        // checker's own element type — [number, T] for pair yields,
        // number otherwise — the Map desugar's exact shape.
        const declT = L.mapTypeOf(L.checker.getTypeAtLocation(decl.name));
        if (yieldsPair) {
          const shape = declT?.kind === "record" ? L.shapes.get(declT.shapeId) : null;
          if (
            declT?.kind !== "record" || !shape?.tuple || shape.fields.length !== 2 ||
            shape.fields.find((f) => f.name === "0")?.type.kind !== "f64" ||
            !typeEquals(shape.fields.find((f) => f.name === "1")?.type ?? F64, elemT)
          ) {
            L.badType(decl.name, L.checker.getTypeAtLocation(decl.name)); // defensive: the lib declares [number, T]
          }
        } else if (declT?.kind !== "f64") {
          L.badType(decl.name, L.checker.getTypeAtLocation(decl.name)); // defensive: the lib declares number
        }
        const elemInit: IrExpr = yieldsPair
          ? {
              kind: "recordLit",
              fields: [
                { name: "0", value: keyRead() },
                { name: "1", value: valRead() },
              ],
              type: declT!,
              loc,
            }
          : keyRead();
        if (ts.isIdentifier(decl.name)) {
          const varTarget = forOfVarTarget(L, decl);
          if (varTarget) {
            // `for (var x of ...)`: one function-scoped binding, assigned
            // per pass — closures made in the loop share it, and the value
            // persists after the loop (both Node-exact for var).
            const tmp = L.declareHiddenLocal("%vof", declT!);
            binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit, loc });
            binds.push({
              kind: "assign",
              localId: varTarget.id,
              value: L.coerceInto(decl.name, { kind: "varRef", localId: tmp.id, type: declT!, loc }, varTarget.type),
              loc,
            });
          } else {
            const local = L.declareLocal(decl.name, decl.name.text, declT!, isLet);
            binds.push({ kind: "varDecl", localId: local.id, init: elemInit, loc });
          }
        } else {
          const tmp = L.declareHiddenLocal("%destr", declT!);
          binds.push({ kind: "varDecl", localId: tmp.id, init: elemInit, loc });
          L.lowerBindingPattern(
            decl.name,
            () => ({ kind: "varRef", localId: tmp.id, type: declT!, loc }),
            declT!,
            isLet,
            binds,
          );
        }
      }

      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement));
      const loop: IrStmt = {
        kind: "for",
        init: { kind: "varDecl", localId: i.id, init: num(0), loc },
        cond: {
          kind: "bin",
          op: "<",
          left: ref(i.id, F64),
          right:
            arrT.kind === "array"
              ? {
                  kind: "arrIntrinsic",
                  method: "length",
                  receiver: ref(arr.id, arrT),
                  args: [],
                  type: F64,
                  loc,
                }
              : {
                  kind: "bytesIntrinsic",
                  method: "length",
                  receiver: ref(arr.id, arrT),
                  args: [],
                  type: F64,
                  loc,
                },
          type: BOOL,
          loc,
        },
        update: {
          kind: "assign",
          localId: i.id,
          value: { kind: "bin", op: "+", left: ref(i.id, F64), right: num(1), type: F64, loc },
          loc,
        },
        body: [...binds, ...body],
        loc,
      };
      return {
        kind: "block",
        body: [{ kind: "varDecl", localId: arr.id, init: iterable, loc }, loop],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }
