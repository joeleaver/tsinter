/* for-of: the entry, the not-iterable check, and the
 * main iterable dispatch (lowerForOfImpl0). */
import { countTypedForOf, walksItself, withoutTypedWalk } from "../regex/match-walks.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { lowerForOfGenerator } from "../lower-generators.js";
import { classGenIteratorOf, classGenIteratorOpenCall, genIterableOpenCall, refuseLabeledExitFromClassIterable } from "../lower-iterables.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { v8ForOfMessage } from "../calls/call-printer.js";
import { lowerArraySource } from "../isarray-narrowing.js";
import { ForOfIterProjection, lowerForOfArrayIter, lowerForOfSearchParams } from "../containers/for-of-iters.js";
import { present, presentGenerator, presentIterable, presentIterableObject, presentIterated, presentRecv } from "../exprs/present.js";
import { lowerForOfMap, lowerForOfSet } from "../containers/for-of-map-set.js";
import { streamSidesOf } from "../stream/shared.js";
import { asDynOperand } from "../exprs/unary.js";
import { mayRunGetter } from "../exprs/operands.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { probeLower } from "../exprs/probes.js";
import { undefDestrCheck, destructurePatternMessage } from "./destructure-nullish.js";
import { lowerDestructuringAssign } from "./destructuring-assign.js";
import { lowerForAwaitStdin, lowerForAwaitReadable } from "./for-await.js";
import { lowerForOfDyn, lowerForOfIsland } from "./for-of-dynamic.js";
import { lowerForOfStoredNumericIterator, directMatchAllCallOf, lowerForOfMatchAll, lowerForOfBytes, lowerForOfString, lowerForOfClassIterator } from "./for-of-iterators.js";
import { arrayUnionIterable } from "./for-of-array-union.js";
import { lowerForOfCollections } from "./for-of-collections.js";
import { forOfVarTarget } from "./hoisting.js";
import { finishLiveWalk, liveWalkPlaceholder } from "./live-walk.js";
import { numericIteratorSourceOf } from "./var-statement.js";

/** `for (const x of arr)` — arrays only. The lib types strings and Maps
   * as iterable too, so those for-ofs typecheck and are fenced below with
   * specific diagnostics; other iterables fail on their types. The loop
   * variable is a fresh const binding per iteration (its own scope, like a
   * loop body). */
  /** Unit U (SEMANTICS.md S119 (a)): `for (… of xs)` over a string or
   * array slot that may hold its undefined throws Node's catchable
   * `TypeError: <xs> is not iterable` (V8's spelling of the iterable) ahead
   * of the loop. Checked when the iterable is a side-effect-free read
   * (a binding, a member, element or optional chain of one, keyed by
   * literals, bindings and arithmetic over them), lowered once more for the
   * test; anything else meets the backend's named fence. */
  export function lowerForOf(L: Lowerer, stmt: ts.ForOfStatement): IrStmt {
    if (stmt.awaitModifier) return countTypedForOf(L, lowerForOfImpl(L, stmt));
    const collections = lowerForOfCollections(L, stmt);
    if (collections !== null) return collections;
    const mapped = L.mapTypeOf(L.typeOf(stmt.expression));
    const k = mapped?.kind;
    // Arrays, and (Step 2B) tuples, whose positions the loop walks.
    const tuple = mapped?.kind === "record" && L.shapes.get(mapped.shapeId)?.tuple === true;
    if (k !== "array" && !tuple) return countTypedForOf(L, lowerForOfImpl(L, stmt)); // strings: the desugar checks (notIterableCheck)
    // Reads, optional ones included, keyed by literals, bindings and
    // arithmetic over them (`xs[i + 1]`): evaluating one twice is
    // evaluating it once.
    const pureSyntax = (n: ts.Expression): boolean => {
      while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n)) n = n.expression;
      if (ts.isIdentifier(n) || n.kind === ts.SyntaxKind.ThisKeyword) return true;
      if (ts.isPropertyAccessExpression(n)) return pureSyntax(n.expression);
      if (ts.isElementAccessExpression(n)) return pureSyntax(n.expression) && pureKey(n.argumentExpression);
      return false;
    };
    const pureKey = (n: ts.Expression): boolean => {
      while (ts.isParenthesizedExpression(n)) n = n.expression;
      if (ts.isNumericLiteral(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return true;
      if (ts.isBinaryExpression(n)) {
        const op = n.operatorToken.kind;
        const arith = op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.MinusToken || op === ts.SyntaxKind.AsteriskToken ||
          op === ts.SyntaxKind.SlashToken || op === ts.SyntaxKind.PercentToken;
        return arith && pureKey(n.left) && pureKey(n.right);
      }
      if (ts.isPrefixUnaryExpression(n)) return n.operator === ts.SyntaxKind.MinusToken && pureKey(n.operand);
      return pureSyntax(n);
    };
    if (!pureSyntax(stmt.expression) || v8ForOfMessage(stmt.expression) === null) return countTypedForOf(L, lowerForOfImpl(L, stmt));
    // (Only tested: a typed walk of matchAll's iterator is the loop's.)
    const probe = withoutTypedWalk(L.lowerExpr(stmt.expression));
    // (A getter's answer is read once: the loop's own read.)
    if (mayRunGetter(probe) || !mayHoldSlotUndef(probe) || (probe.type.kind !== "array" && probe.type.kind !== "record")) return countTypedForOf(L, lowerForOfImpl(L, stmt));
    const check = notIterableCheck(probe, stmt.expression, locOf(stmt.expression));
    const loop = countTypedForOf(L, lowerForOfImpl(L, stmt));
    return { kind: "block", body: [check, loop], loc: locOf(stmt) };
  }

  /** Unit U: `if (x === undefined) throw TypeError(<V8's for-of text>)` for
   * the evaluated iterable `x` of source `src` — V8's text for that head
   * (v8ForOfMessage: "<x> is not iterable", "<f> is not a function or its
   * return value is not iterable", or the value's own description where V8
   * prints no source), a named fence where the head is not rendered. */
  export function notIterableCheck(x: IrExpr, src: ts.Expression, loc: SrcLoc): IrStmt {
    return { kind: "if", cond: { kind: "isUndef", operand: x, type: BOOL, loc }, then: [notIterableThrow(src, loc, "undefined")], else_: null, loc };
  }

  /** V8's message for a `for...of` over `src`, whose value is `unit`; null
   * where its spelling of the source is not rendered. Where V8 describes the
   * value instead of naming the source, the description is the unit's
   * ("undefined", "object null"). */
  function notIterableText(src: ts.Expression, unit: "undefined" | "null"): string | null {
    const spelled = v8ForOfMessage(src);
    return spelled === "" ? `${unit === "null" ? "object null" : "undefined"} is not iterable (cannot read property Symbol(Symbol.iterator))` : spelled;
  }

  /** notIterableCheck's throw (or named fence) for the source `src`, whose
   * value is `unit`. */
  export function notIterableThrow(src: ts.Expression, loc: SrcLoc, unit: "undefined" | "null"): IrStmt {
    const text = notIterableText(src, unit);
    return text !== null
      ? {
          kind: "throw",
          value: {
            kind: "libCall",
            fn: "error.new",
            args: [{ kind: "strLit", value: text, type: STRING, loc }],
            type: { kind: "object", className: "%TypeError" },
            loc,
          },
          loc,
        }
      : {
          kind: "runtimeFence",
          code: "SC1090",
          message: "for...of over a value holding undefined (Node throws a catchable TypeError: <the iterable> is not iterable — SEMANTICS.md S119 (a))",
          loc,
        };
  }

  function lowerForOfImpl(L: Lowerer, stmt: ts.ForOfStatement): IrStmt {
    return finishLiveWalk(L, lowerForOfImpl0(L, stmt));
  }

  function lowerForOfImpl0(L: Lowerer, stmt: ts.ForOfStatement): IrStmt {
    // Labels consume HERE (nested statements must never see them). The
    // plain array/string paths carry them; the container/matchAll/stdin
    // desugars drop them — a labeled jump naming those loops fences at the
    // jump site (no label point exists in their desugared shape).
    const labels = L.takeLabels();
    // `for await` is ASYNC ITERATION, not the shipped async/await. ONE
    // async iterable has a lowering: process.stdin (the piped-input
    // pattern real CLIs use) — see lowerForAwaitStdin. Everything else is
    // named specifically (the bare SC1070 text would claim async/await
    // itself is missing).
    if (stmt.awaitModifier) {
      if (
        ts.isPropertyAccessExpression(stmt.expression) &&
        L.stdlibGlobalMember(stmt.expression, "process") === "stdin"
      ) {
        return lowerForAwaitStdin(L, stmt);
      }
      // Readable streams (the readableAsyncIterator surface): the mapped
      // receiver class roots at a readable-sided stream class.
      {
        const recvT = L.mapTypeOf(L.typeOf(stmt.expression));
        if (recvT?.kind === "object") {
          const info = L.classes.get(recvT.className);
          const sides = streamSidesOf(L, info);
          if (sides === "r" || sides === "rw") {
            return lowerForAwaitReadable(L, stmt, recvT);
          }
        }
      }
      L.unsupported("SC1070", stmt, "'for await' (async iteration over anything but process.stdin and readable streams)");
    }
    // A stored numeric value iterator declared in this function keeps its
    // built-in protocol state in hidden locals (lowerVarStatement). The
    // iterator's own [Symbol.iterator]() returns itself, so for-of resumes
    // that cursor rather than starting another indexed-source walk.
    {
      let src: ts.Expression = stmt.expression;
      while (ts.isParenthesizedExpression(src)) src = src.expression;
      if (ts.isIdentifier(src)) {
        const sym = L.resolveValueSymbol(src);
        const state = sym ? L.numericIterators.get(sym) : undefined;
        if (state?.ctx === L.ctx) {
          return lowerForOfStoredNumericIterator(L, stmt, state, labels);
        }
      }
    }
    // S125 (paperclip's superRefine loops): `for (const [i, x] of
    // d.entries())` over a DYNAMIC receiver (an `any`, or a value on the
    // dynamic arm) walks the array's [index, element] pairs.
    if (L.sharedDynamic && !L.engine && !stmt.awaitModifier) {
      let src: ts.Expression = stmt.expression;
      while (ts.isParenthesizedExpression(src)) src = src.expression;
      if (ts.isCallExpression(src) && src.arguments.length === 0 && !src.questionDotToken &&
          ts.isPropertyAccessExpression(src.expression) && !src.expression.questionDotToken && src.expression.name.text === "entries") {
        // (the typed containers keep their own projections below; a
        // JavaScript source's checker type need not say `any` for a value
        // the lowering keeps dynamic, so the receiver's lowering decides)
        const recvT = L.mapTypeOf(L.typeOf(src.expression.expression));
        const typedRecv = recvT !== null && ["map", "set", "array", "searchParams", "bytes", "record", "object", "string"].includes(recvT.kind);
        // (an implicit-any JavaScript function's rest parameter is `any[]`
        // to the checker but lowers dynamic: drizzle's sql tag walks
        // `for (const [i, p] of params.entries())`, so an array-typed
        // receiver is probed too — a typed array lowers as an array)
        const probe = typedRecv && recvT.kind !== "array" ? null : probeLower(L, src.expression.expression);
        if (probe !== null && (probe.type.kind === "jsval" || probe.type.kind === "dyn")) {
          const recv = L.lowerExpr(src.expression.expression);
          if (recv.type.kind === "jsval" || recv.type.kind === "dyn") return lowerForOfDyn(L, stmt, asDynOperand(recv), labels, true);
        }
      }
    }
    // `for (const k of m.keys())` / `.values()` / `.entries()`: the
    // iterator methods consumed DIRECTLY by a for-of head ride the
    // container's live walk — exactly `for..of m` with the projection
    // applied (JS's container iterators are live views, so the desugar's
    // add-visited/delete-skipped contract is the iterator's own). Stored
    // iterator OBJECTS still have no lowering — the drain-hint fence
    // stays for every other position.
    {
      let src: ts.Expression = stmt.expression;
      while (ts.isParenthesizedExpression(src)) src = src.expression;
      if (
        ts.isCallExpression(src) &&
        src.arguments.length === 0 &&
        !src.questionDotToken &&
        ts.isPropertyAccessExpression(src.expression) &&
        !src.expression.questionDotToken &&
        (src.expression.name.text === "keys" ||
          src.expression.name.text === "values" ||
          src.expression.name.text === "entries") &&
        L.isStdlibMember(src.expression)
      ) {
        const proj = src.expression.name.text as ForOfIterProjection;
        const recv = L.mapTypeOf(L.typeOf(src.expression.expression));
        if (recv?.kind === "map" || recv?.kind === "set") {
          const container = presentRecv(L, src.expression, L.lowerExpr(src.expression.expression));
          if (container.type.kind === "map") {
            return lowerForOfMap(L, stmt, container, container.type, proj);
          }
          if (container.type.kind === "set") {
            return lowerForOfSet(L, stmt, container, container.type, proj);
          }
        }
        // URLSearchParams projections ride the same head-consumed rule:
        // the live index walk with the projection applied.
        if (recv?.kind === "searchParams") {
          return lowerForOfSearchParams(L, stmt, present(L, L.lowerExpr(src.expression.expression), { read: src.expression.name.text }), proj);
        }
        // ARRAY keys()/entries() projections: the live index walk yielding
        // the index or the [index, element] pair (containers/for-of-iters.ts).
        // `values` falls through to the receiver unwrap below.
        if (recv?.kind === "array" && (proj === "keys" || proj === "entries")) {
          const container = presentIterated(L, src.expression.expression, L.lowerExpr(src.expression.expression));
          if (container.type.kind === "array") {
            return lowerForOfArrayIter(L, stmt, container as IrExpr & { type: IrType & { kind: "array" } }, proj);
          }
        }
        // Typed arrays expose the same live indexed iterator projections.
        // Their fixed length makes the walk simpler, but the yielded keys
        // and [key, numeric value] pairs are identical to Array's.
        if (recv?.kind === "bytes" && (proj === "keys" || proj === "entries")) {
          const container = presentIterated(L, src.expression.expression, L.lowerExpr(src.expression.expression));
          if (container.type.kind === "bytes") {
            return lowerForOfArrayIter(
              L,
              stmt,
              container as IrExpr & { type: IrType & { kind: "bytes" } },
              proj,
            );
          }
        }
      }
    }
    // `for (const m of s.matchAll(re))` — direct call or a stored-const
    // drain (`const rows = s.matchAll(re); for (const m of rows)`) — with
    // a plain const identifier binding: the drain records each match's
    // UTF-16 start index into a COMPANION array, and `m.index` in the
    // body reads the current row's entry — the one shape where
    // RegExpExecArray.index has a lowering (rows are honest string[]
    // slices everywhere else). const only: a reassigned `let` binding
    // would decouple the row from its index.
    {
      let src: ts.Expression = stmt.expression;
      while (ts.isParenthesizedExpression(src)) src = src.expression;
      const constIdentBinding =
        ts.isVariableDeclarationList(stmt.initializer) &&
        (stmt.initializer.flags & ts.NodeFlags.Const) !== 0 &&
        ts.isIdentifier(stmt.initializer.declarations[0]!.name);
      if (constIdentBinding) {
        const call = directMatchAllCallOf(L, src);
        if (call) return lowerForOfMatchAll(L, stmt, call, null);
        if (ts.isIdentifier(src)) {
          const sym = L.resolveValueSymbol(src);
          const drain = sym ? L.matchAllDrainIndexes.get(sym) : undefined;
          // Same-function walks only: hidden locals don't cross closure
          // boundaries — elsewhere the plain array walk (and the .index
          // fence) applies.
          if (drain && drain.ctx === L.ctx) {
            // (In matchRows mode the drain may be the iterator dynamic
            // code shares: the walk starts where it stands, typedWalkStart.)
            walksItself(src);
            return lowerForOfMatchAll(L, stmt, null, { rows: L.lowerExpr(src), idxsLocalId: drain.idxsLocalId });
          }
        }
      }
    }
    // A DIRECT built-in value-iterator expression needs no first-class
    // iterator object. The numeric recognizer covers number[] / typed
    // arrays and both values/default spellings; retain the established
    // generic Array.prototype.values() unwrap for every other T[] too.
    // Stored numeric values took the retained-state path above.
    let iterSrc = numericIteratorSourceOf(L, stmt.expression);
    if (iterSrc === null) {
      let e: ts.Expression = stmt.expression;
      while (ts.isParenthesizedExpression(e)) e = e.expression;
      if (
        ts.isCallExpression(e) &&
        !e.questionDotToken &&
        e.arguments.length === 0 &&
        ts.isPropertyAccessExpression(e.expression) &&
        !e.expression.questionDotToken &&
        e.expression.name.text === "values" &&
        L.isStdlibMember(e.expression) &&
        L.mapTypeOf(L.typeOf(e.expression.expression))?.kind === "array"
      ) {
        iterSrc = e.expression.expression;
      }
    }
    let iterable = iterSrc === null ? lowerArraySource(L, stmt.expression) : presentIterated(L, iterSrc, lowerArraySource(L, iterSrc));
    if (iterable.type.kind === "bytes") {
      return lowerForOfBytes(
        L,
        stmt,
        (iterSrc === null ? presentIterable(L, iterable, notIterableText(stmt.expression, "undefined")) : iterable) as IrExpr & { type: IrType & { kind: "bytes" } },
        labels,
      );
    }
    if (iterable.type.kind !== "array") {
      // The lib types strings as iterable too, so those for-ofs typecheck;
      // only arrays, Maps, and Sets have a lowering. Named specifically —
      // the blanket type fence would blame the TYPE, which is itself supported.
      if (iterable.type.kind === "string") {
        // JS's string iterator walks code POINTS, not units: each pass
        // yields the whole character (two UTF-16 units for astral chars,
        // where charAt would truncate to U+FFFD).
        return lowerForOfString(L, stmt, iterable, labels);
      }
      if (iterable.type.kind === "map") {
        // Maps iterate [key, value] entries with the forEach desugar's
        // live-iteration contract (containers/for-of-map-set.ts).
        return lowerForOfMap(L, stmt, presentIterable(L, iterable, notIterableText(stmt.expression, "undefined")), iterable.type);
      }
      if (iterable.type.kind === "set") {
        return lowerForOfSet(L, stmt, presentIterable(L, iterable, notIterableText(stmt.expression, "undefined")), iterable.type);
      }
      if (iterable.type.kind === "searchParams") {
        // URLSearchParams iterates [name, value] pairs with the live
        // index walk (containers/for-of-iters.ts).
        return lowerForOfSearchParams(L, stmt, presentIterable(L, iterable, notIterableText(stmt.expression, "undefined")));
      }
      if (iterable.type.kind === "generator") {
        // Generators drive through the .next()/.return() protocol — the
        // desugared while over genResume (lower-generators).
        return lowerForOfGenerator(L, stmt, presentGenerator(L, iterable as IrExpr & { type: IrType & { kind: "generator" } }, notIterableText(stmt.expression, "undefined")), labels);
      }
      if (iterable.type.kind === "object") {
        // Class iterables ([Symbol.iterator]() + next() — classIteratorOf)
        // drive the same protocol with ordinary method calls.
        const cit = L.classIteratorOf(iterable.type);
        if (cit) return lowerForOfClassIterator(L, stmt, presentIterableObject(L, iterable, notIterableText(stmt.expression, "undefined")), cit, labels);
        // A [Symbol.iterator]() answering a GENERATOR (a generator method,
        // or one declared IterableIterator<T>/Generator<T>): GetIterator is
        // the method call, then the generator protocol drives the loop.
        const cgi = classGenIteratorOf(L, iterable.type);
        if (cgi) {
          refuseLabeledExitFromClassIterable(L, stmt, labels);
          return lowerForOfGenerator(L, stmt, presentGenerator(L, classGenIteratorOpenCall(L, cgi, iterable, locOf(stmt.expression), notIterableText(stmt.expression, "undefined")), { opened: true }), labels);
        }
        // A declared [Symbol.iterator] whose shape neither recognizer took
        // (an `any`-typed iterator or result, a declared return()/throw()):
        // name the protocol, not the class.
        const info = L.classes.get(iterable.type.className);
        if (info && L.findMethodOn(info, "sym:iterator")) {
          L.unsupported(
            "SC1090",
            stmt.expression,
            `for-of over this [Symbol.iterator] shape (the method must take no parameters and answer a generator (write it as *[Symbol.iterator]() or declare it IterableIterator<T>), be declared Iterator<T> and return an iterator object or iterator-class instance, or return an instance of a class whose zero-parameter next() returns a { value, done? } record with a boolean done; an undeclared method returning an iterator class with a return()/throw() stays out — declare it Iterator<T> so the protocol adapter closes it)`,
          );
        }
      }
      if (iterable.type.kind === "union") {
        iterable = arrayUnionIterable(L, stmt, iterable) ?? iterable;
      }
      if (iterable.type.kind === "record") {
        // An iterable RECORD (`[Symbol.iterator]()` — types/iterator-slot.ts):
        // GetIterator calls its slot, then the generator protocol drives.
        const opened = genIterableOpenCall(L, iterable, locOf(stmt.expression), notIterableText(stmt.expression, "undefined"));
        if (opened) {
          refuseLabeledExitFromClassIterable(L, stmt, labels);
          return lowerForOfGenerator(L, stmt, presentGenerator(L, opened, { opened: true }), labels);
        }
      }
      if (
        iterable.type.kind === "record" &&
        L.shapes.get(iterable.type.shapeId)?.tuple
      ) {
        // A tuple read PURELY iterates: the positions snapshot into a
        // fresh array at loop entry and the ordinary array for-of runs
        // over it — the allowlist-iteration idiom. HOMOGENEOUS tuples
        // (`["a", "b"] as const`) snapshot at their one position type;
        // heterogeneous tuples ([string, boolean]) snapshot into the
        // positions' UNION when it interns, each read wrapping into its
        // arm — exactly the string|boolean the checker gives the loop
        // variable. Pure receivers only (the reads re-emit per position);
        // JS reads positions lazily, so a body that WRITES a later
        // position of a mutable tuple would observe its old value here —
        // readonly (as-const) tuples, the shape that actually occurs,
        // cannot be written at all.
        const shape = L.shapes.get(iterable.type.shapeId)!;
        const byIndex = [...shape.fields].sort((a, b) => Number(a.name) - Number(b.name));
        const first = byIndex[0]?.type;
        const homogeneous = first !== undefined && byIndex.every((f) => typeEquals(f.type, first));
        let elemT: IrType | null = homogeneous ? first : null;
        if (!homogeneous && byIndex.length > 0) {
          const arms: IrType[] = [];
          for (const f of byIndex) {
            const arm = f.type.kind === "union" ? null : f.type;
            if (arm === null) { elemT = null; break; }
            if (!arms.some((a) => typeEquals(a, arm))) arms.push(arm);
            elemT = { kind: "union", unionId: L.unions.intern(arms) };
          }
        }
        if (elemT !== null) {
          const loc = locOf(stmt.expression);
          const shapeId = iterable.type.shapeId;
          const liveElem = elemT;
          // GH #119: the receiver evaluates ONCE at loop entry (a call, the
          // `["a", "b"] as const` literal, a binding the body may
          // reassign), and each pass reads its position LIVE — a body
          // that writes a later position sees the write, as Node's
          // ArrayIterator does (live-walk.ts builds the loop).
          const readPos = (t: IrExpr, f: (typeof byIndex)[number]): IrExpr => {
            const read: IrExpr = { kind: "recordGet", obj: t, shapeId, field: f.name, type: f.type, loc };
            return typeEquals(f.type, liveElem) ? read : L.coerceInto(stmt.expression, read, liveElem);
          };
          // Where V8's text is not spelled here, the walk's own test answers.
          const text = notIterableText(stmt.expression, "undefined");
          iterable = liveWalkPlaceholder({
            source: text === null ? iterable : presentIterable(L, iterable, text),
            length: byIndex.length,
            readAt: (t, i) => {
              let acc = readPos(t, byIndex[byIndex.length - 1]!);
              for (let k = byIndex.length - 2; k >= 0; k--) {
                acc = {
                  kind: "ternary",
                  cond: { kind: "bin", op: "===", left: i, right: { kind: "numLit", value: k, type: F64, loc }, type: BOOL, loc },
                  then: readPos(t, byIndex[k]!),
                  else_: acc,
                  type: liveElem,
                  loc,
                };
              }
              return acc;
            },
          }, liveElem, loc);
        } else {
          L.noLowering("for-of over tuples", stmt.expression,
            "tuples with union-typed or unrepresentable positions are fixed-shape — read t[0], t[1], ... directly (plain-position tuples purely iterate)");
        }
      }
      // An ISLAND value (`for (const store of stores)` where stores is a
      // package-typed array — one engine handle): the engine's OWN
      // iterator protocol drives the loop — GetIterator through the
      // pinned prelude helper (V8's not-iterable TypeError on refusal),
      // next() through callMethod, done/value reads through getProp — so
      // engine arrays, Maps, Sets, generators, and Symbol.iterator
      // implementations all iterate exactly as Node runs them.
      // One world in JS sources (U1b): the island value is the $dyn value;
      // the checked-dynamic iteration below is the JS lane's own form.
      // (With the engine too when the loop variable is pre-declared: the
      // island loop has no form for it; the checked-dynamic one drains
      // the engine's own iterator through the by-reference wrap.)
      if (iterable.type.kind === "jsval" && L.sharedDynamic && isJsSourceFile(stmt.getSourceFile()) &&
          (!L.engine || !ts.isVariableDeclarationList(stmt.initializer) || (stmt.initializer.flags & ts.NodeFlags.BlockScoped) === 0)) {
        iterable = asDynOperand(iterable);
      }
      if (iterable.type.kind === "jsval") {
        return lowerForOfIsland(L, stmt, iterable, labels);
      }
      // A CHECKED-DYNAMIC iterable (`unknown[]`, the collapsed
      // `(string | object)[]`, JSON-parsed values, wrapped engine
      // values): the source packs ONCE through the spread walk and a
      // hidden index loop binds each element as a dyn value.
      if (iterable.type.kind === "dyn") {
        return lowerForOfDyn(L, stmt, iterable, labels);
      }
      if (iterable.type.kind !== "array") {
        L.badType(stmt.expression, L.typeOf(stmt.expression));
      }
    }
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      // `for (x of xs)` over a PRE-DECLARED writable binding: JS assigns
      // the existing binding once per pass — one shared binding across
      // iterations, exactly the `var` loop-variable story (and where such
      // heads usually come from). Identifier targets lower as the
      // per-iteration assign; destructuring heads run the destructuring-
      // assignment machinery on the element once per pass; member-write
      // targets keep the fence.
      let target: ts.Node = stmt.initializer;
      while (ts.isParenthesizedExpression(target)) target = target.expression;
      if (ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target)) {
        const elemType = iterable.type.elem;
        const loc = locOf(target);
        const tmp = L.declareHiddenLocal("%vof", elemType);
        const elemRef: IrExpr = { kind: "varRef", localId: tmp.id, type: elemType, loc };
        const assigns: IrStmt = lowerDestructuringAssign(L, target, elemRef, target, loc);
        const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
        return { kind: "forOf", localId: tmp.id, iterable, body: [assigns, ...body], ...(labels && { labels }), loc: locOf(stmt) };
      }
      if (ts.isIdentifier(target)) {
        const writable = L.resolveWritable(target);
        if (writable) {
          const elemType = iterable.type.elem;
          const loc = locOf(target);
          const tmp = L.declareHiddenLocal("%vof", elemType);
          const write: IrStmt = {
            kind: "assign",
            localId: writable.id,
            value: L.coerceInto(target, { kind: "varRef", localId: tmp.id, type: elemType, loc }, writable.type),
            loc,
          };
          const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
          return { kind: "forOf", localId: tmp.id, iterable, body: [write, ...body], ...(labels && { labels }), loc: locOf(stmt) };
        }
      }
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
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || (list.flags & ts.NodeFlags.BlockScoped) === 0;
    const decl = list.declarations[0]!; // the grammar allows exactly one
    // `for (const [k, v] of pairs)` — a destructuring loop variable: the
    // element binds to a hidden per-iteration local and the pattern
    // desugars to reads of it at the top of the body, exactly the
    // declaration desugar (`const [k, v] = elem`) run once per iteration.
    // `var` pattern names ride the same desugar: bindPatternTarget assigns
    // their hoisted function-scoped slots instead of declaring locals.
    if (ts.isArrayBindingPattern(decl.name) || ts.isObjectBindingPattern(decl.name)) {
      L.scopes.push(new Map());
      try {
        const elemType = iterable.type.elem;
        const loc = locOf(decl.name);
        const tmp = L.declareHiddenLocal("%destr", elemType);
        const binds: IrStmt[] = [];
        // Unit U: V8 names a for-of's source '.for'
        if (ts.isObjectBindingPattern(decl.name) && (elemType.kind === "record" || elemType.kind === "object" || elemType.kind === "union")) {
          binds.push(undefDestrCheck({ kind: "varRef", localId: tmp.id, type: elemType, loc }, destructurePatternMessage(decl.name, ".for", "undefined"), loc));
        }
        L.lowerBindingPattern(
          decl.name,
          () => ({ kind: "varRef", localId: tmp.id, type: elemType, loc }),
          elemType,
          isLet,
          binds,
        );
        const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
        return { kind: "forOf", localId: tmp.id, iterable, body: [...binds, ...body], ...(labels && { labels }), loc: locOf(stmt) };
      } finally {
        L.scopes.pop();
      }
    }
    if (!ts.isIdentifier(decl.name)) L.unsupported("SC1031", decl.name);

    L.scopes.push(new Map());
    try {
      // `for (var x of xs)`: the element lands in a hidden per-iteration
      // local and the body opens by ASSIGNING it into the one hoisted
      // binding — closures capture the shared slot, and the value persists
      // after the loop (both Node-exact for var).
      const varTarget = forOfVarTarget(L, decl);
      if (varTarget) {
        const elemType = iterable.type.elem;
        const loc = locOf(decl.name);
        const tmp = L.declareHiddenLocal("%vof", elemType);
        const write: IrStmt = {
          kind: "assign",
          localId: varTarget.id,
          value: L.coerceInto(decl.name, { kind: "varRef", localId: tmp.id, type: elemType, loc }, varTarget.type),
          loc,
        };
        const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
        return { kind: "forOf", localId: tmp.id, iterable, body: [write, ...body], ...(labels && { labels }), loc: locOf(stmt) };
      }
      const local = L.declareLocal(decl.name, decl.name.text, iterable.type.elem, isLet);
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      return { kind: "forOf", localId: local.id, iterable, body, ...(labels && { labels }), loc: locOf(stmt) };
    } finally {
      L.scopes.pop();
    }
  }
