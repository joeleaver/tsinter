/* for-of over specific iterables: bytes, stored numeric iterators,
 * matchAll, class iterators and strings. */
import { typedWalkEnd, typedWalkStart } from "../regex/match-iterator.js";
import * as ts from "../../ts7/adapter.js";
import { closeIterator, dropAnswer, mayHaveReturn } from "../classes/iterator-close.js";
import { closingLoop } from "./for-of-close.js";
import type { Lowerer } from "../lowerer.js";
import { protocolForOfHead } from "../lower-iterables.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, arrayOf } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import type { ClassIteratorInfo } from "../classes/iterators.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { lowerDestructuringAssign } from "./destructuring-assign.js";
import { notIterableCheck } from "./for-of.js";
import { forOfVarTarget } from "./hoisting.js";
import { withMatchExtras } from "../regex/match-extras.js";

/** Direct for-of over a represented typed array. The implicit iterator is
   * unobservable, so instantiate its source/cursor/done state as ordinary
   * hidden locals and share the retained numeric-iterator driver. */
  export function lowerForOfBytes(
    L: Lowerer,
    stmt: ts.ForOfStatement,
    iterable: IrExpr & { type: IrType & { kind: "bytes" } },
    labels?: string[],
  ): IrStmt {
    const loc = locOf(stmt);
    const source = L.declareHiddenLocal("%numiterSource", iterable.type);
    const index = L.declareHiddenLocal("%numiterIndex", F64);
    const done = L.declareHiddenLocal("%numiterDone", BOOL);
    index.mutable = true;
    done.mutable = true;
    const loop = lowerForOfStoredNumericIterator(
      L,
      stmt,
      {
        sourceLocalId: source.id,
        sourceType: iterable.type,
        indexLocalId: index.id,
        doneLocalId: done.id,
      },
      labels,
    );
    return {
      kind: "block",
      body: [
        { kind: "varDecl", localId: source.id, init: iterable, loc },
        { kind: "varDecl", localId: index.id, init: { kind: "numLit", value: 0, type: F64, loc }, loc },
        { kind: "varDecl", localId: done.id, init: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
        loop,
      ],
      loc,
    };
  }

/** Drive a stored built-in numeric value iterator through its retained
   * protocol state. Unlike the ordinary array for-of IR, the cursor
   * advances BEFORE the source body: breaking or returning from the body
   * leaves the iterator positioned at the next element. Natural
   * exhaustion sets the sticky done bit; breaking early does not.
   *
   *   while (true) {
   *     if (%done) break;
   *     if (%index >= %source.length) { %done = true; break; }
   *     const value = %source[%index];
   *     %index += 1;
   *     <assign/bind head>; <body>
   *   }
   */
  export function lowerForOfStoredNumericIterator(
    L: Lowerer,
    stmt: ts.ForOfStatement,
    state: {
      sourceLocalId: string;
      sourceType: IrType;
      indexLocalId: string;
      doneLocalId: string;
    },
    labels?: string[],
  ): IrStmt {
    let exprTarget: { id: string; type: IrType } | null = null;
    let exprTargetNode: ts.Identifier | null = null;
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      let target: ts.Node = stmt.initializer;
      while (ts.isParenthesizedExpression(target)) target = target.expression;
      if (ts.isIdentifier(target)) {
        exprTarget = L.resolveWritable(target);
        exprTargetNode = target;
      }
      if (!exprTarget) {
        L.unsupported(
          "SC1090",
          stmt.initializer,
          "for-of over a stored numeric iterator assigning anything but a pre-declared identifier",
        );
      }
    }
    const list = ts.isVariableDeclarationList(stmt.initializer) ? stmt.initializer : null;
    if (list && (list.flags & ts.NodeFlags.Using) !== 0) {
      L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
    }
    const isLet = list !== null && (list.flags & ts.NodeFlags.Let) !== 0;
    const decl = list ? list.declarations[0]! : null;
    if (decl && !ts.isIdentifier(decl.name)) L.unsupported("SC1031", decl.name);

    const loc = locOf(stmt);
    const sourceT = state.sourceType;
    if (
      !(
        (sourceT.kind === "array" && sourceT.elem.kind === "f64") ||
        sourceT.kind === "bytes"
      )
    ) {
      throw new Error("internal: retained numeric iterator has a non-numeric source");
    }
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const indexRef = (): IrExpr => ref(state.indexLocalId, F64);
    const doneRef = (): IrExpr => ref(state.doneLocalId, BOOL);
    const sourceRef = (): IrExpr => ref(state.sourceLocalId, sourceT);
    const sourceLength = (): IrExpr => sourceT.kind === "array"
      ? {
          kind: "arrIntrinsic",
          method: "length",
          receiver: sourceRef(),
          args: [],
          type: F64,
          loc,
        }
      : {
          kind: "bytesIntrinsic",
          method: "length",
          receiver: sourceRef(),
          args: [],
          type: F64,
          loc,
        };
    const sourceValue = (): IrExpr => sourceT.kind === "array"
      ? { kind: "arrayGet", arr: sourceRef(), index: indexRef(), type: F64, loc }
      : {
          kind: "bytesIntrinsic",
          method: "get",
          receiver: sourceRef(),
          args: [indexRef()],
          type: F64,
          loc,
        };
    const one: IrExpr = { kind: "numLit", value: 1, type: F64, loc };

    L.scopes.push(new Map());
    try {
      const varTarget = exprTarget ?? (decl ? forOfVarTarget(L, decl) : null);
      const value = varTarget
        ? L.declareHiddenLocal("%numiterValue", F64)
        : L.declareLocal(decl!.name as ts.Identifier, (decl!.name as ts.Identifier).text, F64, isLet);
      const valueRef: IrExpr = ref(value.id, F64);
      const blame: ts.Node = decl?.name ?? exprTargetNode ?? stmt.initializer;
      const head: IrStmt[] = [
        {
          kind: "if",
          cond: doneRef(),
          then: [{ kind: "break", loc }],
          else_: null,
          loc,
        },
        {
          kind: "if",
          cond: {
            kind: "bin",
            op: ">=",
            left: indexRef(),
            right: sourceLength(),
            type: BOOL,
            loc,
          },
          then: [
            {
              kind: "assign",
              localId: state.doneLocalId,
              value: { kind: "boolLit", value: true, type: BOOL, loc },
              loc,
            },
            { kind: "break", loc },
          ],
          else_: null,
          loc,
        },
        {
          kind: "varDecl",
          localId: value.id,
          init: sourceValue(),
          loc,
        },
        {
          kind: "assign",
          localId: state.indexLocalId,
          value: { kind: "bin", op: "+", left: indexRef(), right: one, type: F64, loc },
          loc,
        },
        ...(varTarget
          ? [
              {
                kind: "assign",
                localId: varTarget.id,
                value: L.coerceInto(blame, valueRef, varTarget.type),
                loc,
              } satisfies IrStmt,
            ]
          : []),
      ];
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      return {
        kind: "while",
        cond: { kind: "boolLit", value: true, type: BOOL, loc },
        body: [...head, ...body],
        ...(labels && { labels }),
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }

/** A DIRECT `s.matchAll(re)` call: a stdlib matchAll property call on a
   * string-typed receiver with one regex-typed argument (parens stripped).
   * The shape the companion-index machinery serves. */
  export function directMatchAllCallOf(L: Lowerer, e: ts.Expression): ts.CallExpression | null {
    let src = e;
    while (ts.isParenthesizedExpression(src)) src = src.expression;
    if (
      ts.isCallExpression(src) &&
      !src.questionDotToken &&
      src.arguments.length === 1 &&
      ts.isPropertyAccessExpression(src.expression) &&
      !src.expression.questionDotToken &&
      src.expression.name.text === "matchAll" &&
      L.isStdlibMember(src.expression) &&
      L.mapTypeOf(L.typeOf(src.expression.expression))?.kind === "string" &&
      L.mapTypeOf(L.typeOf(src.arguments[0]!))?.kind === "regex"
    ) {
      return src;
    }
    return null;
  }

/** `for (const m of s.matchAll(re))` — the companion-index desugar. The
   * eager drain (matchAllInto) fills the rows AND a number[] of each
   * match's UTF-16 start index in the same scan (a STORED drain arrives
   * with both already materialized — lowerVarStatement's interception);
   * the loop walks the rows by a hidden cursor, snapshotting the cursor
   * into a per-iteration local BEFORE it advances, so `continue` never
   * skips the advance. The body's `m.index` reads idxs[cursor-snapshot]
   * (registered by SYMBOL while the body lowers — shadowing declarations
   * have their own symbols and read normally; the companion is touched
   * only at an actual .index read). `.index` on a drain row is always a
   * number: every row matched, so `m.index ?? 0` folds to the number.
   *
   *   { const %midxs: number[] = []; const %mrows = matchAllInto(s, re, %midxs);
   *     let %miter = 0;
   *     while (%miter < %mrows.length) {
   *       const m = %mrows[%miter]; const %mcur = %miter; %miter += 1;
   *       <body — m.index reads %midxs[%mcur]> } }
   */
  export function lowerForOfMatchAll(
    L: Lowerer,
    stmt: ts.ForOfStatement,
    call: ts.CallExpression | null,
    stored: { rows: IrExpr; idxsLocalId: string } | null,
  ): IrStmt {
    const list = stmt.initializer as ts.VariableDeclarationList;
    const decl = list.declarations[0]!;
    const name = decl.name as ts.Identifier;
    const loc = locOf(stmt);
    const rowT = arrayOf(STRING);
    const rowsT = arrayOf(rowT);
    const idxsT = arrayOf(F64);
    // Lower the drain OUTSIDE the loop's scope frame (its receiver/regex
    // belong to the enclosing scope).
    let rowsInit: IrExpr;
    let idxsLocalId: string;
    const prelude: IrStmt[] = [];
    if (call !== null) {
      const access = call.expression as ts.PropertyAccessExpression;
      const receiver = L.lowerExpr(access.expression);
      const re = L.lowerExpr(call.arguments[0]!);
      const idxs = L.declareHiddenLocal("%midxs", idxsT);
      idxsLocalId = idxs.id;
      prelude.push({
        kind: "varDecl",
        localId: idxs.id,
        init: { kind: "arrayLit", elems: [], type: idxsT, loc },
        loc,
      });
      rowsInit = withMatchExtras(L, {
        kind: "regexIntrinsic",
        method: "matchAllInto",
        receiver,
        args: [re, { kind: "varRef", localId: idxs.id, type: idxsT, loc }],
        type: rowsT,
        loc,
      }, false);
    } else {
      rowsInit = stored!.rows;
      idxsLocalId = stored!.idxsLocalId;
    }
    L.scopes.push(new Map());
    try {
      const rows = L.declareHiddenLocal("%mrows", rowsT);
      const i = L.declareHiddenLocal("%miter", F64);
      i.mutable = true; // the cursor reassigns (hidden locals default const)
      const m = L.declareLocal(name, name.text, rowT, false);
      const cur = L.declareHiddenLocal("%mcur", F64);
      const iRef = (): IrExpr => ({ kind: "varRef", localId: i.id, type: F64, loc });
      const rowsRef = (): IrExpr => ({ kind: "varRef", localId: rows.id, type: rowsT, loc });
      const head: IrStmt[] = [
        {
          kind: "varDecl",
          localId: m.id,
          init: { kind: "arrayGet", arr: rowsRef(), index: iRef(), type: rowT, loc },
          loc,
        },
        { kind: "varDecl", localId: cur.id, init: iRef(), loc },
        {
          kind: "assign",
          localId: i.id,
          value: { kind: "bin", op: "+", left: iRef(), right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc },
          loc,
        },
      ];
      const sym = L.checker.getSymbolAtLocation(name);
      if (sym) L.matchAllIndexBindings.set(sym, { idxsLocalId, curLocalId: cur.id });
      let body: IrStmt[];
      try {
        body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement));
      } finally {
        if (sym) L.matchAllIndexBindings.delete(sym);
      }
      return {
        kind: "block",
        body: [
          ...prelude,
          { kind: "varDecl", localId: rows.id, init: rowsInit, loc },
          {
            kind: "varDecl",
            localId: i.id,
            init: stored !== null && L.matchRows && L.sharedDynamic ? typedWalkStart(L, rowsRef(), loc) : { kind: "numLit", value: 0, type: F64, loc },
            loc,
          },
          {
            kind: "while",
            cond: {
              kind: "bin",
              op: "<",
              left: iRef(),
              right: { kind: "arrIntrinsic", method: "length", receiver: rowsRef(), args: [], type: F64, loc },
              type: BOOL,
              loc,
            },
            body: [...head, ...body],
            loc,
          },
          // (matchRows mode: a stored drain shared with dynamic code as
          // the iterator stands where this walk left it.)
          ...(stored !== null && L.matchRows && L.sharedDynamic ? [typedWalkEnd(L, rowsRef(), iRef(), loc)] : []),
        ],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }

/** `for (const ch of s)` over a STRING: JS's string iterator, which walks
   * code POINTS — each pass binds the whole character (a two-unit string
   * for astral chars, where charAt/slice would truncate the halves to
   * U+FFFD). Desugars over the UTF-16 cursor machinery: a hidden unit
   * index reads the character with the cpAt intrinsic and advances by ITS
   * length before the body runs (so `continue` never skips the advance):
   *
   *   { const %s = <expr>; let %i = 0;
   *     while (%i < %s.length) { const ch = cpAt(%s, %i); %i += ch.length; <body> } }
   *
   * Strings are immutable, so the length is stable and there is no
   * iterator state to unwind on throw; lone surrogates cannot occur in
   * storage (canonicalized to U+FFFD at creation — the documented
   * divergence), so every step lands on a character start. */
  /** for-of over a CLASS ITERABLE (classIteratorOf's shape) — the
   * iterator protocol as ordinary method calls:
   *
   *   { const %cit = <recv>; const %cii = %cit[Symbol.iterator]();
   *     while (true) {
   *       const %cir = %cii.next();
   *       if (%cir.done) break;          // when a done field exists
   *       const x = %cir.value;
   *       <body>
   *     } }
   *
   * A result record with NO done field never terminates — exactly JS
   * (undefined is falsy forever; Node loops forever too). classIteratorOf
   * refused iterator classes declaring return()/throw(), so there is
   * nothing to close, unless a subclass declares a return() or a field
   * holds one: then closingLoop calls it, never when next() threw.
   * `done: true` results bind nothing (the loop breaks before the value
   * read), matching JS's ignore-the-final-value rule. */
  export function lowerForOfClassIterator(L: Lowerer, stmt: ts.ForOfStatement, iterable: IrExpr,
    cit: ClassIteratorInfo,
    labels?: string[],): IrStmt {
    const loc = locOf(stmt);
    L.scopes.push(new Map());
    try {
      const recv = L.declareHiddenLocal("%cit", iterable.type);
      const it = L.declareHiddenLocal("%cii", cit.iterT);
      const r = L.declareHiddenLocal("%cir", cit.resultT);
      const recvRef: IrExpr = { kind: "varRef", localId: recv.id, type: iterable.type, loc };
      const itRef = (): IrExpr => ({ kind: "varRef", localId: it.id, type: cit.iterT, loc });
      const rRef = (): IrExpr => ({ kind: "varRef", localId: r.id, type: cit.resultT, loc });
      // The head (loop variable, var/pre-declared target, or destructuring
      // pattern) binds from each step's value — the generator path's rule.
      const { valueLocal: x, binds } = protocolForOfHead(L, stmt, cit.valueT);
      const itInfo = L.classes.get(cit.iterT.className)!;
      const done = mayHaveReturn(L, itInfo) ? L.declareHiddenLocal("%cdone", BOOL) : null;
      if (done !== null) done.mutable = true;
      const setDone = (value: boolean): IrStmt[] =>
        done === null ? [] : [{ kind: "assign", localId: done.id, value: { kind: "boolLit", value, type: BOOL, loc }, loc }];
      const head: IrStmt[] = [
        ...setDone(true),
        { kind: "varDecl", localId: r.id, init: L.classIteratorNextCall(cit, itRef(), loc), loc },
        ...(cit.hasDone
          ? [
              {
                kind: "if",
                cond: { kind: "recordGet", obj: rRef(), shapeId: cit.resultT.shapeId, field: "done", type: BOOL, loc },
                then: [{ kind: "break", loc }],
                else_: null,
                loc,
              } satisfies IrStmt,
            ]
          : []),
        {
          kind: "varDecl",
          localId: x.id,
          init: { kind: "recordGet", obj: rRef(), shapeId: cit.resultT.shapeId, field: "value", type: cit.valueT, loc },
          loc,
        },
        ...setDone(false),
        ...binds,
      ];
      const lowerBody = (): IrStmt[] => L.lowerScopedBlock(stmt.statement);
      const loop = (body: IrStmt[], loopLabels: string[] | undefined): IrStmt => ({
        kind: "while",
        cond: { kind: "boolLit", value: true, type: BOOL, loc },
        body: [...head, ...body],
        ...(loopLabels && { labels: loopLabels }),
        loc,
      });
      const close = (): IrStmt => ({
        kind: "block",
        body: closeIterator(L, itInfo, itRef, (call) => [dropAnswer(L, call, loc)], loc),
        loc,
      });
      return {
        kind: "block",
        body: [
          { kind: "varDecl", localId: recv.id, init: iterable, loc },
          { kind: "varDecl", localId: it.id, init: L.classIteratorOpenCall(cit, recvRef, loc), loc },
          ...(done === null
            ? [loop(L.inCtl("loop", lowerBody, labels), labels)]
            : [
                { kind: "varDecl", localId: done.id, init: { kind: "boolLit", value: true, type: BOOL, loc }, loc } satisfies IrStmt,
                ...closingLoop(L, lowerBody, labels, done.id, close, loop, binds, loc, true),
              ]),
        ],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }

  export function lowerForOfString(L: Lowerer, stmt: ts.ForOfStatement, iterable: IrExpr, labels?: string[]): IrStmt {
    let exprTarget: { id: string; type: IrType } | null = null;
    let exprTargetNode: ts.Identifier | null = null;
    let exprPattern: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression | null = null;
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      // `for (v of "hello")` over a PRE-DECLARED identifier: assign the
      // existing binding per pass (the array head's rule). PATTERN heads
      // (`for ([a] of "xy")`) destructure the per-iteration code point
      // through the string-source assignment lowerings; member targets
      // keep the fence.
      let target: ts.Node = stmt.initializer;
      while (ts.isParenthesizedExpression(target)) target = target.expression;
      if (ts.isIdentifier(target)) {
        exprTarget = L.resolveWritable(target);
        exprTargetNode = target;
      } else if (ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target)) {
        exprPattern = target;
      }
      if (!exprTarget && !exprPattern) {
        L.unsupported(
          "SC1090",
          stmt.initializer,
          "for-of over a pre-declared variable (declare the loop variable in the loop: for (const x of ...))",
        );
      }
    }
    const list = ts.isVariableDeclarationList(stmt.initializer) ? stmt.initializer : null;
    if (list && (list.flags & ts.NodeFlags.Using) !== 0) {
      L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
    }
    const isLet = list !== null && (list.flags & ts.NodeFlags.Let) !== 0;
    const decl = list ? list.declarations[0]! : null; // the grammar allows exactly one
    const loc = locOf(stmt);
    L.scopes.push(new Map());
    try {
      const s = L.declareHiddenLocal("%strof", STRING);
      const i = L.declareHiddenLocal("%iterof", F64);
      i.mutable = true; // the unit index reassigns (hidden locals default const)
      const sRef = (): IrExpr => ({ kind: "varRef", localId: s.id, type: STRING, loc });
      const iRef = (): IrExpr => ({ kind: "varRef", localId: i.id, type: F64, loc });
      // `for (var c of str)`: the character mechanics stay on a hidden
      // per-iteration local; the body opens by assigning it into the ONE
      // hoisted var binding (see forOfVarTarget). Pre-declared expression
      // heads assign their existing binding the same way. PATTERN heads
      // (`for (const [half] of "😀x")`) destructure the per-iteration
      // code point through the string-source pattern lowerings — each
      // element is a genuine one-code-point string.
      const declPattern =
        decl !== null && !ts.isIdentifier(decl.name)
          ? (decl.name as ts.ArrayBindingPattern | ts.ObjectBindingPattern)
          : null;
      const varTarget = exprTarget ?? (decl && !declPattern ? forOfVarTarget(L, decl) : null);
      const ch = varTarget || declPattern || exprPattern
        ? L.declareHiddenLocal("%vof", STRING)
        : L.declareLocal(decl!.name as ts.Identifier, (decl!.name as ts.Identifier).text, STRING, isLet);
      const chRef: IrExpr = { kind: "varRef", localId: ch.id, type: STRING, loc };
      const head: IrStmt[] = [
        {
          kind: "varDecl",
          localId: ch.id,
          init: { kind: "strIntrinsic", method: "cpAt", receiver: sRef(), args: [iRef()], type: STRING, loc },
          loc,
        },
        ...(varTarget
          ? [{ kind: "assign", localId: varTarget.id, value: L.coerceInto(decl?.name ?? exprTargetNode!, chRef, varTarget.type), loc } satisfies IrStmt]
          : []),
        {
          kind: "assign",
          localId: i.id,
          value: {
            kind: "bin",
            op: "+",
            left: iRef(),
            right: { kind: "strIntrinsic", method: "length", receiver: chRef, args: [], type: F64, loc },
            type: F64,
            loc,
          },
          loc,
        },
      ];
      if (declPattern) {
        L.lowerBindingPattern(declPattern, () => chRef, STRING, isLet, head);
      }
      if (exprPattern) {
        head.push(lowerDestructuringAssign(L, exprPattern, chRef, exprPattern, loc));
      }
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      return {
        kind: "block",
        body: [
          { kind: "varDecl", localId: s.id, init: iterable, loc },
          // Unit U (SEMANTICS.md S119 (a)): a string slot holding undefined
          // is not iterable — V8's TypeError, spelled from the source
          // (a named fence where V8's spelling is not modelled).
          ...(mayHoldSlotUndef(iterable) ? [notIterableCheck(sRef(), stmt.expression, loc)] : []),
          { kind: "varDecl", localId: i.id, init: { kind: "numLit", value: 0, type: F64, loc }, loc },
          {
            kind: "while",
            cond: {
              kind: "bin",
              op: "<",
              left: iRef(),
              right: { kind: "strIntrinsic", method: "length", receiver: sRef(), args: [], type: F64, loc },
              type: BOOL,
              loc,
            },
            body: [...head, ...body],
            // The labels ride the WHILE (continue re-enters at its
            // condition — the cursor already advanced in head, so a
            // labeled continue never re-reads a character).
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
