/* for-in: the entry, over record keys, and over arrays. */
import { accessorEnumBlocker } from "../accessor-members.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, IrType, JSVAL, STRING, arrayOf, shapeHasAccessorSlots } from "../../../ir/nodes.js";
import { isGlobalBox } from "../objmodel/builtin-box.js";
import { lowerObjModelForInKeysOf, lowerObjModelForInReceiver } from "../objmodel/operators.js";
import { locOf } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { objectIterOverIndexShape } from "../containers/object-iter.js";
import { recordForInLiveHelper } from "../calls/has-own.js";
import { markDynamicSlot, writesGenericMember } from "../exprs/object-literal-generic.js";
import { recordKeysArrayCall } from "../calls/object-static-helpers.js";
import { fenceNodeClassKeyWalk } from "../node-class-fence.js";
import { protoMissCall } from "../exprs/in-proto.js";
import { emptyArrayOf, undefElse } from "../exprs/undef-values.js";
import { holeFencedArray } from "../exprs/holes.js";
import { forOfVarTarget } from "./hoisting.js";
import { arrayExtrasForIn } from "../array-extras/keys.js";
import { fenceProtoForIn } from "../proto-literal/reads.js";

/** for-in loops. The key set is Node's own-enumerable-keys walk, lowered
   * per receiver kind:
   * - RECORDS (fixed shapes): iteration over exactly the keys Object.keys
   *   answers — the shared interned keys helper (recordKeysArrayCall):
   *   declaration order, fields holding the undefined arm of their union
   *   skipped at runtime (Node's missing-key behavior: an unset optional
   *   never entered the object). The key list
   *   snapshots at loop entry, which IS Node's for-in contract for keys
   *   ADDED during the walk (never visited); an optional field's key can
   *   be deleted mid-loop, so such shapes re-check each key before its
   *   visit (GH #247, recordForInLiveHelper) — Node's HasProperty.
   * - INDEX-SIGNATURE shapes: the same Object.keys hybrid/pure walk
   *   (declared fields first, then the overflow in JS own-key order —
   *   objectIterOverIndexShape's "keys" arm, same intern key). Adds during
   *   the loop are correctly NOT visited (the snapshot); PURE shapes —
   *   the one record kind where `delete obj[k]` is lowered — additionally
   *   guard every visit with a live presence test, Node's HasProperty
   *   re-check, so keys deleted before their turn are skipped exactly
   *   like Node.
   * - ARRAYS: Node's canonical ascending index strings. The key set
   *   snapshots at entry (pushes during the body are NOT visited — V8's
   *   own-keys snapshot, verified against Node) while each visit re-checks
   *   presence (i < live length), so pops during the body skip exactly
   *   like Node. Sparse arrays cannot exist here (hole creation traps).
   * - globalThis: the harness's leaked-globals sweep — a compiled binary's
   *   global bindings are compile-time names, never enumerable runtime
   *   properties, so the enumeration is honestly EMPTY (zero iterations;
   *   the body typechecked but never evaluates — SEMANTICS.md documents
   *   the divergence).
   * - class instances fence: which keys exist on one depends on runtime
   *   property creation (unset declared fields, useDefineForClassFields)
   *   that the struct model does not track — named, not guessed.
   * Bindings mirror for-of's: const/let declare the per-iteration string
   * local, `var` assigns the hoisted shared slot, a pre-declared
   * identifier target assigns per pass; destructuring heads are tsc
   * errors. */
  export function lowerForIn(L: Lowerer, stmt: ts.ForInStatement): IrStmt {
    const labels = L.takeLabels();
    const loc = locOf(stmt);
    // SEMANTICS.md S161: P's enumerable methods would be listed too.
    fenceProtoForIn(L, stmt);
    // The keys are read off the object: a literal's generic functions too,
    // which its static type leaves out (GH #870).
    if (writesGenericMember(L, stmt.expression)) markDynamicSlot(L, stmt.expression);
    // (where globalThis is the object model's box, its for-in stops by
    // name in forInKeys: the box's keys are a stand-in)
    if (stdlibGlobalNameOf(L, stmt.expression) === "globalThis" && !isGlobalBox(L, stmt.expression)) {
      return { kind: "block", body: [], loc };
    }
    // Units U3 + U4: for-in over a dynamic value walks own and inherited
    // enumerable keys (om/keys.ts forInKeys).
    // GH #247: the receiver binds once, and each visit re-checks the key
    // is still `in` it (Node's HasProperty, prototype chain included): a
    // key deleted before its turn is skipped. A string receiver's index
    // keys cannot disappear (and `in` on a string throws), so it skips
    // the test.
    {
      const omRecv = lowerObjModelForInReceiver(L, stmt.expression);
      if (omRecv !== null) {
        const recv = L.declareHiddenLocal("%inobj", JSVAL);
        const recvDyn = (): IrExpr => ({ kind: "dynFromJsval", value: { kind: "varRef", localId: recv.id, type: JSVAL, loc }, type: DYN, loc } as IrExpr);
        const keys: IrExpr = {
          kind: "dynCheck",
          value: { kind: "dynFromJsval", value: lowerObjModelForInKeysOf({ kind: "varRef", localId: recv.id, type: JSVAL, loc }, loc), type: DYN, loc },
          type: arrayOf(STRING),
          loc,
        } as IrExpr;
        const guard = (kRef: IrExpr): IrExpr => ({
          kind: "logical",
          op: "||",
          left: { kind: "dynTest", test: "string", value: recvDyn(), type: BOOL, loc },
          right: {
            kind: "logical",
            op: "||",
            left: { kind: "libCall", fn: "dyn.hasKey", args: [recvDyn(), kRef], type: BOOL, loc },
            // an inherited Object.prototype name `in` reads as absent
            // (SEMANTICS.md S015): Node would visit it — stop by name
            right: protoMissCall(L, kRef, loc),
            type: BOOL,
            loc,
          },
          type: BOOL,
          loc,
        } as IrExpr);
        const loop = lowerForInOverKeys(L, stmt, keys, labels, guard);
        return { kind: "block", body: [{ kind: "varDecl", localId: recv.id, init: omRecv, loc }, loop], loc };
      }
    }
    // An array-extending interface: indices, then its named members.
    {
      const x = arrayExtrasForIn(L, stmt);
      if (x !== null) return { kind: "block", body: [x.decl, lowerForInOverKeys(L, stmt, x.keys, labels, x.guard)], loc };
    }
    const recvT = L.mapTypeOf(L.typeOf(stmt.expression));
    if (recvT?.kind === "array") return lowerForInArray(L, stmt, labels);
    if (recvT?.kind === "record") {
      const shape = L.shapes.get(recvT.shapeId);
      if (shape && !shape.tuple) {
        const receiver = L.lowerExpr(stmt.expression);
        if (receiver.type.kind !== "record") L.badType(stmt.expression, L.typeOf(stmt.expression));
        const rShape = L.shapes.get(receiver.type.shapeId);
        if (!rShape) throw new Error(`lowerer bug: unknown shape ${receiver.type.shapeId}`);
        fenceNodeClassKeyWalk(L, receiver.type, stmt.expression, "for-in");
        // Accessor-carrying shapes: the keys walk lists the members
        // (accessor-members.ts) where every key is always present.
        const accessorWhy = shapeHasAccessorSlots(rShape) ? accessorEnumBlocker(rShape) : null;
        if (accessorWhy !== null) L.unsupported("SC1090", stmt.expression, `for-in over ${accessorWhy} (read the properties explicitly)`);
        const keysT: IrType & { kind: "array" } = { kind: "array", elem: STRING };
        if (rShape.indexValue && rShape.fields.length === 0) {
          // PURE index-signature shape — the one record kind whose keys
          // can DISAPPEAR mid-walk (`delete obj[k]` is lowered for it):
          // bind the receiver once and guard every visit with live
          // presence, Node's HasProperty re-check (a key deleted before
          // its turn is skipped; the snapshot still bounds adds).
          const recv = L.declareHiddenLocal("%inrec", receiver.type);
          const shapeId = receiver.type.shapeId;
          const recvRef = (): IrExpr => ({ kind: "varRef", localId: recv.id, type: receiver.type, loc });
          // GH #101 (SEMANTICS.md S119): for-in over a slot holding
          // undefined visits nothing.
          const keys = undefElse(L, recvRef(), loc, emptyArrayOf(loc), (read) => objectIterOverIndexShape(L, stmt.expression, "keys", read.type as IrType & { kind: "record" }, rShape, read, keysT, loc));
          const guard = (kRef: IrExpr): IrExpr => ({
            kind: "arrIntrinsic",
            method: "includes",
            receiver: { kind: "recordOvfKeys", obj: recvRef(), shapeId, type: keysT, loc },
            args: [kRef],
            type: BOOL,
            loc,
          });
          const loop = lowerForInOverKeys(L, stmt, keys, labels, guard);
          return {
            kind: "block",
            body: [{ kind: "varDecl", localId: recv.id, init: receiver, loc }, loop],
            loc,
          };
        }
        const keysOf = (r: IrExpr): IrExpr => undefElse(L, r, loc, emptyArrayOf(loc), (read) =>
          rShape.indexValue
            ? objectIterOverIndexShape(L, stmt.expression, "keys", read.type as IrType & { kind: "record" }, rShape, read, keysT, loc)
            : recordKeysArrayCall(L, read, read.type as IrType & { kind: "record" }, rShape, loc),
        );
        // GH #247: a shape with an optional (or undefined-armed) field can
        // lose that key mid-walk (`delete r.f`, also through an alias or a
        // call): bind the receiver once and re-check each visit's key, as
        // Node's HasProperty does — a key deleted before its turn is
        // skipped, one deleted and re-added is visited. Keys added during
        // the walk stay unvisited (the snapshot).
        const live = recordForInLiveHelper(L, receiver.type.shapeId, loc);
        if (live !== null) {
          const recv = L.declareHiddenLocal("%inrec", receiver.type);
          const recvRef = (): IrExpr => ({ kind: "varRef", localId: recv.id, type: receiver.type, loc });
          const guard = (kRef: IrExpr): IrExpr => ({ kind: "call", callee: live, args: [recvRef(), kRef], type: BOOL, loc });
          const loop = lowerForInOverKeys(L, stmt, keysOf(recvRef()), labels, guard);
          return { kind: "block", body: [{ kind: "varDecl", localId: recv.id, init: receiver, loc }, loop], loc };
        }
        // Shapes whose every key is always present cannot lose one, so
        // the snapshot alone is exact.
        return lowerForInOverKeys(L, stmt, keysOf(receiver), labels);
      }
      L.unsupported(
        "SC1052",
        stmt.expression,
        "for-in over tuples (the positions are fixed — a for loop over indices reads them)",
      );
    }
    if (recvT?.kind === "object") {
      L.unsupported(
        "SC1052",
        stmt.expression,
        "for-in over class instances (which keys exist on an instance depends on runtime property creation the class model does not track — for-in over records and arrays compiles)",
      );
    }
    L.unsupported(
      "SC1052",
      stmt.expression,
      `for-in over '${L.checker.typeToString(L.typeOf(stmt.expression))}' receivers (records, index-signature shapes, arrays, and globalThis enumerate)`,
    );
  }

/** The record arms' shared tail: a for-of over the snapshotted keys array
   * with for-in's binding forms. `guard` (pure index shapes) wraps each
   * visit — writes to shared bindings and the body itself — in a live
   * presence test, so a skipped key never assigns the binding either
   * (Node: the loop variable only ever holds VISITED keys). */
  function lowerForInOverKeys(
    L: Lowerer,
    stmt: ts.ForInStatement,
    keys: IrExpr,
    labels: string[] | undefined,
    guard?: (kRef: IrExpr) => IrExpr,
  ): IrStmt {
    const loc = locOf(stmt);
    const visit = (keyLocalId: string, writes: IrStmt[], body: IrStmt[]): IrStmt[] => {
      if (!guard) return [...writes, ...body];
      const kRef: IrExpr = { kind: "varRef", localId: keyLocalId, type: STRING, loc };
      return [{ kind: "if", cond: guard(kRef), then: [...writes, ...body], else_: null, loc }];
    };
    if (!ts.isVariableDeclarationList(stmt.initializer)) {
      // `for (k in obj)` over a PRE-DECLARED writable binding: one shared
      // binding assigned once per pass, exactly for-of's rule.
      let target: ts.Node = stmt.initializer;
      while (ts.isParenthesizedExpression(target)) target = target.expression;
      if (ts.isIdentifier(target)) {
        const writable = L.resolveWritable(target);
        if (writable) {
          const tmp = L.declareHiddenLocal("%kin", STRING);
          const write: IrStmt = {
            kind: "assign",
            localId: writable.id,
            value: L.coerceInto(target, { kind: "varRef", localId: tmp.id, type: STRING, loc }, writable.type),
            loc,
          };
          const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
          return { kind: "forOf", localId: tmp.id, iterable: keys, body: visit(tmp.id, [write], body), ...(labels && { labels }), loc };
        }
      }
      L.unsupported(
        "SC1090",
        stmt.initializer,
        "for-in over this assignment target (declare the key in the head — for (const k in obj) — or assign a plain declared variable)",
      );
    }
    const list = stmt.initializer;
    const decl = list.declarations[0]!; // the grammar allows exactly one
    if (!ts.isIdentifier(decl.name)) L.unsupported("SC1031", decl.name);
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || (list.flags & ts.NodeFlags.BlockScoped) === 0;
    L.scopes.push(new Map());
    try {
      // `for (var k in obj)`: the key lands in a hidden per-iteration
      // local and the body opens by assigning the one hoisted binding.
      const varTarget = forOfVarTarget(L, decl);
      if (varTarget) {
        const tmp = L.declareHiddenLocal("%kin", STRING);
        const write: IrStmt = {
          kind: "assign",
          localId: varTarget.id,
          value: L.coerceInto(decl.name, { kind: "varRef", localId: tmp.id, type: STRING, loc }, varTarget.type),
          loc,
        };
        const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
        return { kind: "forOf", localId: tmp.id, iterable: keys, body: visit(tmp.id, [write], body), ...(labels && { labels }), loc };
      }
      const local = L.declareLocal(decl.name, decl.name.text, STRING, isLet);
      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      return { kind: "forOf", localId: local.id, iterable: keys, body: visit(local.id, [], body), ...(labels && { labels }), loc };
    } finally {
      L.scopes.pop();
    }
  }

/** for-in over an ARRAY: Node's canonical ascending index strings.
   *
   *   { const %inarr = <expr>; const %inlen = %inarr.length;
   *     for (let %ini = 0; %ini < %inlen; %ini += 1) {
   *       if (%ini < %inarr.length) { const k = String(%ini); <body> } } }
   *
   * The length SNAPSHOT bounds the walk (keys added during the body are
   * not visited — V8's own-keys snapshot, verified against Node) and the
   * live-length guard is the per-visit presence check (keys removed by
   * pops are skipped, exactly Node's HasProperty re-check; indices are
   * dense, so `i < length` IS presence). */
  function lowerForInArray(L: Lowerer, stmt: ts.ForInStatement, labels: string[] | undefined): IrStmt {
    const loc = locOf(stmt);
    // Unit U (SEMANTICS.md S119 (b)): for-in skips holes — fenced once the
    // program made a hole.
    // GH #101: an array slot holding undefined visits nothing.
    const arrExpr = undefElse(L, L.lowerExpr(stmt.expression), loc, emptyArrayOf(loc), (read) => holeFencedArray(L, read, "for-in", loc));
    if (arrExpr.type.kind !== "array") L.badType(stmt.expression, L.typeOf(stmt.expression));
    L.scopes.push(new Map());
    try {
      const arr = L.declareHiddenLocal("%inarr", arrExpr.type);
      const len = L.declareHiddenLocal("%inlen", F64);
      const i = L.declareHiddenLocal("%ini", F64);
      i.mutable = true;
      const arrRef = (): IrExpr => ({ kind: "varRef", localId: arr.id, type: arrExpr.type, loc });
      const iRef = (): IrExpr => ({ kind: "varRef", localId: i.id, type: F64, loc });
      const liveLen = (): IrExpr => ({
        kind: "arrIntrinsic",
        method: "length",
        receiver: arrRef(),
        args: [],
        type: F64,
        loc,
      });
      const keyInit: IrExpr = { kind: "toString", operand: iRef(), type: STRING, loc };

      // The three binding forms, sharing the per-visit key declaration.
      let keyDecl: IrStmt;
      let writes: IrStmt[] = [];
      if (!ts.isVariableDeclarationList(stmt.initializer)) {
        let target: ts.Node = stmt.initializer;
        while (ts.isParenthesizedExpression(target)) target = target.expression;
        const writable = ts.isIdentifier(target) ? L.resolveWritable(target) : null;
        if (!writable) {
          L.unsupported(
            "SC1090",
            stmt.initializer,
            "for-in over this assignment target (declare the key in the head — for (const k in arr) — or assign a plain declared variable)",
          );
        }
        const tmp = L.declareHiddenLocal("%kin", STRING);
        keyDecl = { kind: "varDecl", localId: tmp.id, init: keyInit, loc };
        writes = [
          {
            kind: "assign",
            localId: writable.id,
            value: L.coerceInto(target as ts.Expression, { kind: "varRef", localId: tmp.id, type: STRING, loc }, writable.type),
            loc,
          },
        ];
      } else {
        const decl = stmt.initializer.declarations[0]!;
        if (!ts.isIdentifier(decl.name)) L.unsupported("SC1031", decl.name);
        const isLet =
          (stmt.initializer.flags & ts.NodeFlags.Let) !== 0 ||
          (stmt.initializer.flags & ts.NodeFlags.BlockScoped) === 0;
        const varTarget = forOfVarTarget(L, decl);
        if (varTarget) {
          const tmp = L.declareHiddenLocal("%kin", STRING);
          keyDecl = { kind: "varDecl", localId: tmp.id, init: keyInit, loc };
          writes = [
            {
              kind: "assign",
              localId: varTarget.id,
              value: L.coerceInto(decl.name, { kind: "varRef", localId: tmp.id, type: STRING, loc }, varTarget.type),
              loc,
            },
          ];
        } else {
          const local = L.declareLocal(decl.name, decl.name.text, STRING, isLet);
          keyDecl = { kind: "varDecl", localId: local.id, init: keyInit, loc };
        }
      }

      const body = L.inCtl("loop", () => L.lowerScopedBlock(stmt.statement), labels);
      return {
        kind: "block",
        body: [
          { kind: "varDecl", localId: arr.id, init: arrExpr, loc },
          { kind: "varDecl", localId: len.id, init: liveLen(), loc },
          {
            kind: "for",
            init: { kind: "varDecl", localId: i.id, init: { kind: "numLit", value: 0, type: F64, loc }, loc },
            cond: {
              kind: "bin",
              op: "<",
              left: iRef(),
              right: { kind: "varRef", localId: len.id, type: F64, loc },
              type: BOOL,
              loc,
            },
            update: {
              kind: "assign",
              localId: i.id,
              value: { kind: "bin", op: "+", left: iRef(), right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc },
              loc,
            },
            body: [
              {
                kind: "if",
                cond: { kind: "bin", op: "<", left: iRef(), right: liveLen(), type: BOOL, loc },
                then: [keyDecl, ...writes, ...body],
                else_: null,
                loc,
              },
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
