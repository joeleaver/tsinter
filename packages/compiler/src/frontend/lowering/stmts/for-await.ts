/* for-await over process.stdin and Readable streams. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, BYTES_U8, DYN, F64, IrExpr, IrStmt, IrType } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";

/** `for await (const chunk of process.stdin)` — the ONE lowered async
   * iteration: piped stdin, chunk by chunk. Desugars to a while-true
   * whose every pass awaits the runtime's next-chunk promise (the loop
   * fulfills it when fd 0 delivers) and exits on the EMPTY sentinel — a
   * POSIX read never yields an empty data chunk, so EOF is the only way
   * to see one. Awaiting parks the fiber like any await, so timers and
   * other fibers interleave with the reads exactly as in Node; the loop
   * variable is a fresh const Uint8Array binding per iteration. Async
   * function bodies and async module initializers can host it (the await
   * parks their fiber). */
  export function lowerForAwaitStdin(L: Lowerer, stmt: ts.ForOfStatement): IrStmt {
    if (!L.ctx.isAsync) {
      L.unsupported("SC1090", stmt, "top-level 'for await' (await outside async functions)");
    }
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      L.unsupported(
        "SC1090",
        stmt.initializer,
        "for-await over a pre-declared variable (declare the loop variable in the loop: for await (const chunk of ...))",
      );
    }
    const list = stmt.initializer;
    const isConst = (list.flags & ts.NodeFlags.Const) !== 0;
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0;
    // `for await (var chunk of ...)`: the chunk binding is per-await
    // machinery (a fresh value each pass, fiber-parked in between) —
    // threading it through a shared hoisted slot has no user yet.
    if (!isConst && !isLet) L.unsupported("SC1030", list, "'var' loop bindings in 'for await' (use const)");
    const decl = list.declarations[0]!; // the grammar allows exactly one
    if (!ts.isIdentifier(decl.name)) L.unsupported("SC1031", decl.name);
    const loc = locOf(stmt);
    const promiseT: IrType = { kind: "promise", inner: BYTES_U8 };
    L.scopes.push(new Map());
    try {
      const p = L.declareHiddenLocal("%stdinNext", promiseT);
      const chunk = L.declareLocal(decl.name, decl.name.text, BYTES_U8, isLet);
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement));
      const chunkRef: IrExpr = { kind: "varRef", localId: chunk.id, type: BYTES_U8, loc };
      const head: IrStmt[] = [
        {
          kind: "varDecl",
          localId: p.id,
          init: { kind: "libCall", fn: "stdin.nextChunk", args: [], type: promiseT, loc },
          loc,
        },
        {
          kind: "varDecl",
          localId: chunk.id,
          init: {
            kind: "awaitExpr",
            value: { kind: "varRef", localId: p.id, type: promiseT, loc },
            type: BYTES_U8,
            loc,
          },
          loc,
        },
        {
          kind: "if",
          cond: {
            kind: "bin",
            op: "===",
            left: { kind: "bytesIntrinsic", method: "length", receiver: chunkRef, args: [], type: F64, loc },
            right: { kind: "numLit", value: 0, type: F64, loc },
            type: BOOL,
            loc,
          },
          then: [{ kind: "break", loc }],
          else_: null,
          loc,
        },
      ];
      return {
        kind: "while",
        cond: { kind: "boolLit", value: true, type: BOOL, loc },
        body: [...head, ...body],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }

/** `for await (const chunk of readable)` — the stream async iterator
   * (the stdin desugar's sibling): every pass awaits the runtime's
   * next-chunk promise — buffered content, or a REJECTION carrying the
   * stream's error (the await rethrows it, Node's iterator contract) —
   * and exits on the EOF sentinel. Chunks are Buffers in typed code
   * (encoded streams fence at the runtime entry); in the JS lane the
   * chunk is checked-dynamic and boxes by runtime tag (dyn strings once
   * an encoding applies, dyn undefined as the sentinel — chunks are
   * never undefined).
   *
   * The loop sits in a synthetic try/finally whose finally is the one of
   * Node's iterator (the runtime's `loopCloseCore`): it runs at every end
   * of the loop, normal, by an error, or by break/return/throw in the
   * body, and destroys the stream. A `continue` stays inside the loop. */
  export function lowerForAwaitReadable(L: Lowerer, stmt: ts.ForOfStatement, recvT: IrType & { kind: "object" }): IrStmt {
    if (!L.ctx.isAsync) {
      L.unsupported("SC1090", stmt, "top-level 'for await' (await outside async functions)");
    }
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      L.unsupported(
        "SC1090",
        stmt.initializer,
        "for-await over a pre-declared variable (declare the loop variable in the loop: for await (const chunk of ...))",
      );
    }
    const list = stmt.initializer;
    const isConst = (list.flags & ts.NodeFlags.Const) !== 0;
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0;
    // `for await (var chunk of ...)`: the chunk binding is per-await
    // machinery (a fresh value each pass, fiber-parked in between) —
    // threading it through a shared hoisted slot has no user yet.
    if (!isConst && !isLet) L.unsupported("SC1030", list, "'var' loop bindings in 'for await' (use const)");
    const decl = list.declarations[0]!;
    if (!ts.isIdentifier(decl.name)) L.unsupported("SC1031", decl.name);
    const loc = locOf(stmt);
    // The chunk is CHECKED-DYNAMIC in both lanes (the shim types the
    // iterator's element as any): the runtime boxes by tag — Buffers
    // normally, strings once an encoding applies — and the dyn surface
    // carries the common consumptions (.length, [i], toString, +=,
    // typeof). A statically-typed chunk would have to pick one side of
    // the encoding question at compile time.
    const dynLane = true;
    const chunkT: IrType = DYN;
    const promiseT: IrType = { kind: "promise", inner: chunkT };
    L.scopes.push(new Map());
    try {
      // The receiver evaluates ONCE, before the loop.
      const recvLocal = L.declareHiddenLocal("%faStream", recvT);
      const recvDecl: IrStmt = {
        kind: "varDecl",
        localId: recvLocal.id,
        init: L.lowerExpr(stmt.expression),
        loc,
      };
      const recvRef: IrExpr = { kind: "varRef", localId: recvLocal.id, type: recvT, loc };
      // The loop's own iterator: several loops may read one stream.
      const loopLocal = L.declareHiddenLocal("%faLoop", F64);
      const loopRef: IrExpr = { kind: "varRef", localId: loopLocal.id, type: F64, loc };
      const loopDecl: IrStmt = {
        kind: "varDecl",
        localId: loopLocal.id,
        init: { kind: "libCall", fn: "readable.loopStart", args: [recvRef], type: F64, loc },
        loc,
      };
      const p = L.declareHiddenLocal("%streamNext", promiseT);
      const chunk = L.declareLocal(decl.name, decl.name.text, chunkT, isLet);
      // STAGE D P4: the body now lowers INSIDE a "tryFinally" ctl entry
      // (lowerTry's own pattern, `L.inCtl("tryFinally", ...)`), nested
      // around the existing "loop" entry — without this, a break/continue
      // lowered from the user's body never learns it is inside the
      // synthetic try/finally this function builds below, and
      // rejectJumpCrossingFinally never fires: the labeled-break-crossing
      // case would then reach the IR VALIDATOR undetected and ICE instead
      // of refusing cleanly with SC1090 (found via execution, not
      // review — p14's own probe hit exactly this).
      const body = L.inCtl("tryFinally", () => L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement)));
      const chunkRef: IrExpr = { kind: "varRef", localId: chunk.id, type: chunkT, loc };
      const eofCond: IrExpr = dynLane
        ? { kind: "dynTest", test: "undefined", value: chunkRef, type: BOOL, loc }
        : {
            kind: "bin",
            op: "===",
            left: { kind: "bytesIntrinsic", method: "length", receiver: chunkRef, args: [], type: F64, loc },
            right: { kind: "numLit", value: 0, type: F64, loc },
            type: BOOL,
            loc,
          };
      const head: IrStmt[] = [
        {
          kind: "varDecl",
          localId: p.id,
          init: {
            kind: "libCall",
            fn: dynLane ? "readable.nextChunkDyn" : "readable.nextChunk",
            args: dynLane ? [recvRef, loopRef] : [recvRef],
            type: promiseT,
            loc,
          },
          loc,
        },
        {
          kind: "varDecl",
          localId: chunk.id,
          init: {
            kind: "awaitExpr",
            value: { kind: "varRef", localId: p.id, type: promiseT, loc },
            type: chunkT,
            loc,
          },
          loc,
        },
        { kind: "if", cond: eofCond, then: [{ kind: "break", loc }], else_: null, loc },
      ];
      const forLoop: IrStmt = {
        kind: "for",
        init: null,
        cond: null,
        update: null,
        body: [...head, ...body],
        loc,
      };
      // `stream.destroyAborted(recv, loop)` — a for-await-only sibling of the
      // `stream.destroy` libCall a user-written bare `.destroy()` lowers
      // to (stream/methods.ts). NOT plain `stream.destroy`: Node's
      // iterator destroys a stream that has not ended with an AbortError
      // of its own (streamb/for-await.ts's loopCloseCore; SEMANTICS.md's
      // S048 amendment has the measured cells). A no-op on a stream that
      // is destroyed already.
      const destroyStmt: IrStmt = {
        kind: "exprStmt",
        expr: {
          kind: "libCall",
          fn: "stream.destroyAborted",
          args: [recvRef, loopRef],
          type: recvT,
          loc,
        },
        loc,
      };
      // NOTE (recorded, not a defect this pass introduces): the IR
      // validator forbids ANY break/continue from crossing a try-with-
      // finally region (pre-existing, general — verified directly: a
      // plain user-written `try {} finally {}` with a labeled break
      // crossing it already refuses today, SC1090). A LABELED break out
      // of THIS loop to a statement outside it will hit that same,
      // pre-existing refusal now that this lowering introduces a
      // try/finally where none existed before — a genuine but narrow
      // tier-shape change (zero corpus impact, verified: no corpus
      // program combines for-await with any labeled break/continue).
      // Plain unlabeled break/continue are unaffected (their target, this
      // "for" node, is contained within tryBody, not a crossing); `return`
      // from the enclosing function is unaffected too (the pending-return
      // path, not subject to the break/continue crossing rule).
      const guarded: IrStmt = {
        kind: "tryCatch",
        tryBody: [forLoop],
        catchBody: null,
        catchLocalId: null,
        finallyBody: [destroyStmt],
        loc,
      };
      return {
        kind: "block",
        body: [recvDecl, loopDecl, guarded],
        loc,
      };
    } finally {
      L.scopes.pop();
    }
  }
