/* Statements: the IrStmt union. */
import type { IrExpr } from "./expr.js";
import type { SrcLoc } from "./types.js";

/* ── statements ────────────────────────────────────────────────────────── */

export type IrStmt =
  /** First initialization of a local at its source position. `init: null`
   * means "declared, uninitialized" (`let x: number;`) — the local must be
   * `mutable`. tsc's definite-assignment analysis (TS2454 "used before
   * being assigned") rejects most reads before the first `assign`, but not
   * one through `let x!: T`, `x!` or a closure: such a read answers the
   * slot kind's undefined (SEMANTICS.md S119). Null is that undefined for
   * most reference kinds; a union that may be read first is given its own
   * by backend/wasm/unassigned-unions.ts. */
  /** `held`: lowering only, the local of a `lengthHeld`. */
  | { kind: "varDecl"; localId: string; init: IrExpr | null; held?: true; loc: SrcLoc }
  | { kind: "assign"; localId: string; value: IrExpr; loc: SrcLoc }
  /** `gives`: the function ends here and `expr` is what it returned, though
   * its type is void (`() => p`, `return p`, an adapter's call). The value
   * is dropped, and only the void-results pass reads the mark
   * (frontend/lowering/thenables/void-results.ts). `resolves`: JavaScript
   * resolves a promise with the dropped value here, one of nothing in the
   * types (thenables/settle-points.ts). `checked`: `expr` is dynamic, and
   * anything but undefined in it ends the program by name (SEMANTICS.md
   * S172; only in a module with IrModule.checksVoid). `drops`: `expr` is a
   * thenable's `then`, called by the job that resolves a promise with it,
   * and JavaScript throws its result away (thenables/settle.ts sets it, and
   * only the void check reads it). */
  | { kind: "exprStmt"; expr: IrExpr; gives?: true; resolves?: true; checked?: true; drops?: "job"; loc: SrcLoc }
  | { kind: "if"; cond: IrExpr; then: IrStmt[]; else_: IrStmt[] | null; loc: SrcLoc }
  /** `labels` (here and on doWhile/for/forOf/switch/block): the JS label
   * names of the enclosing `lbl:` statements, outermost first — the targets
   * a labeled `break lbl`/`continue lbl` names. A statement without labels
   * omits the field. The frontend attaches labels only to constructs a
   * labeled jump can bind to (loops, switch, and the block wrapper it puts
   * around every other labeled statement form); label RESOLUTION is done by
   * matching a jump's `label` against the innermost enclosing statement
   * whose `labels` contains it (names are unique per nesting chain — tsc
   * rejects duplicate labels). */
  | { kind: "while"; cond: IrExpr; body: IrStmt[]; labels?: string[]; loc: SrcLoc }
  /** `do { body } while (cond)`: body executes at least once; the condition
   * (bool-typed, truthiness pre-wrapped like while) evaluates after each
   * pass. `continue` jumps to the CONDITION, not the top of the body. */
  | { kind: "doWhile"; body: IrStmt[]; cond: IrExpr; labels?: string[]; loc: SrcLoc }
  /** JS-exact switch. The discriminant evaluates exactly once; case `test`
   * expressions evaluate lazily IN SOURCE ORDER (a test after the matching
   * one never evaluates), compared against the discriminant with strict
   * equality (f64/bool: `===`; string: content equality). `test: null` is
   * the default clause — it may appear in any position: it is entered only
   * after every test misses, but execution FALLS THROUGH case bodies in
   * source order (default's included) until a `break` or the end. The whole
   * case-body sequence is ONE lexical scope (a `let` in one case is visible
   * in later cases). `break` inside binds to the switch; `continue` binds to
   * the enclosing loop. Discriminant and tests share one IR kind:
   * f64, string, or bool. */
  | {
      kind: "switch";
      disc: IrExpr;
      cases: { test: IrExpr | null; body: IrStmt[] }[];
      labels?: string[];
      loc: SrcLoc;
    }
  | {
      kind: "for";
      init: IrStmt | null; // varDecl or assign
      cond: IrExpr | null;
      update: IrStmt | null; // assign or exprStmt
      body: IrStmt[];
      labels?: string[];
      loc: SrcLoc;
    }
  /** Element write `a[i] = v` — statement-only, like `assign`. Valid indices
   * are [0, length]; i == length appends (JS would create a hole past that —
   * scriptc traps instead, see SEMANTICS.md; in an `undefSlots` module the
   * array grows and the gap holds the element's undefined, S119). Ownership
   * of a refcounted value MOVES into the array; the replaced element is
   * released. */
  | { kind: "arraySet"; arr: IrExpr; index: IrExpr; value: IrExpr; loc: SrcLoc }
  /** Typed-array element write `b[i] = v` — arraySet's sibling for bytes
   * receivers: statement-only, receiver and index like bytesIntrinsic
   * `get` (any invalid index TRAPS — JS would ignore the write, a
   * documented divergence), value an f64 coerced per the element kind
   * (ToUint8/ToUint32 modular truncation, double→float rounding). Unlike
   * arraySet there is NO append at i == len: typed arrays are
   * fixed-length. `sure`: the value is an element a sort read from the
   * array it sorts, so a float store needn't look for an empty slot. */
  | { kind: "bytesSet"; arr: IrExpr; index: IrExpr; value: IrExpr; sure?: true; loc: SrcLoc }
  /** `for (const x of arr)`: iterates by ascending index, re-reading the
   * length each iteration (JS-exact for arrays). `localId` is a fresh const
   * binding per iteration holding the element (for refcounted elements: an
   * owned +1 reference, released when the iteration's scope exits). */
  | { kind: "forOf"; localId: string; iterable: IrExpr; body: IrStmt[]; labels?: string[]; loc: SrcLoc }
  /** `park`, only in a generator body whose return channel is VOID (GH
   * #677): before completing, write the generator object's parked return
   * value — the value itself (a local read: the result record's value
   * type, or dyn), "self" for one no arm of that type carries, or null to
   * clear it. A written resume that finishes the generator answers with
   * it (genResume `dropRead`); the internal drivers ignore it. */
  | { kind: "return"; value: IrExpr | null; park?: IrExpr | "self" | null; loc: SrcLoc }
  /** Field write `obj.f = v` — statement-only, like `assign`/`arraySet`.
   * Evaluation order: obj, then value. The old value is released; ownership
   * of a refcounted new value MOVES into the object. */
  | { kind: "fieldSet"; obj: IrExpr; className: string; field: string; value: IrExpr;
      /** SEMANTICS.md S156: a class field's initializer DEFINES the property
       * (on a non-extensible receiver Node throws "Cannot define property",
       * in sloppy code too): "add" for a new field, "redefine" for a field a
       * base already has. With `seedOnly`, the define of a field that has no
       * initializer: the integrity pass (frontend/lowering/integrity-writes.ts)
       * turns it into its check or drops it, so no backend sees one. */
      define?: "add" | "redefine"; seedOnly?: true; loc: SrcLoc }
  /** Record field write `r.f = v` — mirrors `fieldSet` exactly (evaluation
   * order obj then value; old value released; refcounted new value moved
   * in), with a shape id in place of a class name. */
  | { kind: "recordSet"; obj: IrExpr; shapeId: string; field: string; value: IrExpr;
      /** SEMANTICS.md S156: the undefined-arm write that `delete r.f` of an
       * optional field lowers to; a sealed or frozen receiver refuses it. */
      delete?: true; loc: SrcLoc }
  /** Dynamic-keyed record write `r[k] = v` — index-signature shapes only.
   * `value` has the index signature's value type (dyn included). Declared
   * keys write THROUGH to the struct slot: a dyn value validates against
   * the field's type first (the dynCheck walker — a mismatched write
   * throws the catchable TypeError instead of corrupting the slot; JS
   * would store anything, a documented divergence), non-dyn values store
   * directly (their type equals the field's by the index-signature
   * consistency rule). Undeclared keys insert/replace in the overflow map
   * (insertion order preserved, exactly Map). Evaluation order: obj, key,
   * value. Ownership of a refcounted value MOVES in; replaced values are
   * released. MAY THROW when the shape has dyn-valued declared fields to
   * validate (the emitted helper is in the may-throw seed set then).
   * `overflowOnly` (a LITERAL key naming no declared field): a pure
   * overflow insert — no declared collision exists, so no validation, no
   * throw, and declared fields need not take the index-value type. */
  | { kind: "recordKeySet"; obj: IrExpr; shapeId: string; key: IrExpr; value: IrExpr; overflowOnly?: true; loc: SrcLoc }
  /** Statement-position `delete obj[k]` on a PURE index-signature shape
   * (no declared fields — the frontend fences hybrids: a struct slot
   * cannot be removed): drop the overflow entry, releasing its key and
   * value — exactly a Map delete, insertion order of survivors kept.
   * Deleting an absent key is a no-op, like JS. Evaluation order: obj,
   * key; both borrowed. Never throws. `overflowOnly`: the shape may have
   * declared fields, and the key is none of them. */
  | { kind: "recordKeyDelete"; obj: IrExpr; shapeId: string; key: IrExpr; overflowOnly?: true; loc: SrcLoc }
  /** GH #132: store a record's own-key ORDER vector (see recordOrder), or
   * with `hi` its fast-path high-water mark (an f64). `undefSlots` modules
   * only; a shape the backend gives no order slot (no optional field)
   * evaluates and drops the value. Borrowed operands; never throws. */
  | { kind: "recordOrderSet"; obj: IrExpr; shapeId: string; value: IrExpr; hi?: true; loc: SrcLoc }
  /** Unlabeled: `break` binds to the innermost enclosing loop OR switch
   * (labeled BLOCK targets are skipped); `continue` to the innermost
   * enclosing loop, skipping any switches in between (validated). With
   * `label`: the jump binds to the innermost enclosing statement whose
   * `labels` contains it — any labeled loop/switch/block for `break`, a
   * labeled loop for `continue` (`continue` re-enters at the loop's own
   * continue point: the condition for while/doWhile, the update for
   * for/forOf). The frontend guarantees the label resolves (tsc validates
   * label targets); the validator re-checks. */
  | { kind: "break"; label?: string; loc: SrcLoc }
  | { kind: "continue"; label?: string; loc: SrcLoc }
  /** A bare lexical block `{ ... }` — its own scope. `labels` makes it a
   * labeled-break target (`lbl: { ... break lbl; ... }` and the wrapper
   * the frontend puts around labeled non-loop statements). `writePrefix`
   * (SEMANTICS.md S156) marks the block as ONE record field write or
   * delete with its GH #132 order note: that many leading operand
   * declarations, then the note and the write, which the integrity pass
   * (frontend/lowering/integrity-writes.ts) guards together so a refused
   * write leaves the note unwritten too. `otherKeyWrite` (S162) marks the
   * store of a key its type did not name, with the record shape stored
   * into, until the frontend's settleOtherKeys decides whether it may run;
   * `perInstance`: in a body that is lowered once per instance. */
  | { kind: "block"; body: IrStmt[]; labels?: string[]; writePrefix?: number; otherKeyWrite?: string; perInstance?: true; loc: SrcLoc }
  /** `throw v`. Any non-void value type can be thrown; ownership of a
   * refcounted value MOVES into the runtime's exception cell. Terminates
   * the path like `return`: control unwinds to the innermost enclosing
   * tryCatch handler, or out of the function (backends release the frames
   * and scopes the unwind exits — exactly the release-on-jump discipline). */
  /** `lift` (GH #683) names the interned `%thrown.lift.<n>(value): jsval`
   * that makes a typed value's dynamic form when a reader of the caught
   * value needs one (frontend/lowering/stmts/throw-value.ts); absent for a
   * value the exception cell keeps by its own kind.
   *
   * `throws` says what the statement can throw where the type of `value`
   * doesn't: "error", a dynamic value that was tested to be an Error;
   * "nothing", it can't be reached. Absent: whatever the type allows. No code
   * depends on it, only what ir/shared-checks.ts counts. */
  | { kind: "throw"; value: IrExpr; lift?: string; throws?: "error" | "nothing"; loc: SrcLoc }
  /** A DEFERRED compile fence (JavaScript sources only): the statement's
   * construct has no static lowering, and JS carries no annotations to
   * change that — so the fence fires when the statement RUNS instead of
   * failing the build (the JS-input design: inference gaps land where
   * `any` lands — honest fences, never silent misbehavior). Executing it
   * throws a catchable Error whose message names the construct and whose
   * `code` carries the SC diagnostic code; unwinds exactly like `throw`.
   * TypeScript sources produce it only as the tsc-unreachable fallthrough
   * trap (appendImplicitUndefinedReturn's SC9002) — their construct fences
   * stay compile errors. */
  | { kind: "runtimeFence"; code: string; message: string;
      /** It ends every call of the function whose body it is in, whatever
       * value comes. For the choice of a lowering only
       * (lowering/opened-choice.ts): the backend does not read it. */
      always?: true;
      /** The line the fence names, when only the run knows it (an f64):
       * a helper shared by several sites is passed its caller's line
       * (SEMANTICS.md S162). The text is then `<message> [<code> at
       * <loc's file>:<line>]`, made by the backend (locateRuntimeFences
       * leaves the message alone). */
      line?: IrExpr;
      /** With `line` only: the message in pieces, whose concatenation is
       * `message`. The backend keeps each distinct list of pieces once per
       * program and each piece's text once (GH #751), so a piece many
       * fences share (S162's tail, the file) costs its bytes once. At
       * most one piece is `held`: a string the program holds when the
       * fence runs, always equal to its `text` there (the key a helper's
       * field arm compared with the field's name), so that fences that
       * differ only in it share one list. Without `parts` the message is
       * one piece. */
      parts?: readonly (string | { held: IrExpr; text: string })[];
      /** What runs instead in a program that uses class unions (GH #171,
       * class-unions.ts): there a box sits under its most derived arm, so a
       * value this fence ruled out by its static type may be the slot's. */
      underClassUnions?: IrStmt[];
      /** The fence says arm `from` of the union `value` is not what its slot
       * takes. Where one object can be under `from` and under another arm
       * (tuple-pairs.ts sharedArms), and the value is one of that arm's too,
       * that arm's `then`, which returns, runs instead (SEMANTICS.md S164). */
      underSharedArm?: { unionId: string; value: IrExpr; from: number; ways: { tag: number; then: IrStmt[] }[] };
      loc: SrcLoc }
  /** Rethrow of a catch binding (`throw e` where e is the binding):
   * re-raises the SAVED exception exactly — kind and payload preserved,
   * payload retained (the binding stays live until its scope exits).
   * Terminates the path like `throw`. */
  | { kind: "rethrow"; localId: string; loc: SrcLoc }
  /** `try { } catch (e)? { } finally { }`. At least one of
   * catchBody/finallyBody is present. `catchBody` runs iff the try body
   * raised; entering it TAKES the exception (the pending flag clears).
   * With `catchLocalId` null (bindingless `catch { }`) the payload is
   * discarded; with a binding, the payload MOVES into a fresh caught
   * snapshot box bound to that local (declared in `locals` with the
   * `caught` type), scoped to the catch body. `finallyBody` runs on normal
   * completion AND on the exception path (after catch, or with the
   * exception still pending when there is no catch — it keeps propagating
   * after the finally completes; a throw inside the finally replaces it).
   * A `return` inside tryBody/catchBody additionally runs the finally on
   * its way out (the backend's PENDING-RETURN path: the value is computed
   * and snapshotted FIRST, every crossed finally runs inner-to-outer, then
   * the function returns — finally mutations of returned locals are
   * invisible, Node-exact; a throw inside such a finally replaces the
   * pending return, releasing the snapshot). The frontend still rejects
   * break/continue crossing a try-with-finally and ANY jump out of a
   * finally body, so normal, exception, and pending-return are the only
   * completions a finally sees; plain try/catch has no such restriction
   * (jumps out release the try scopes like any other jump). Each body is
   * its own lexical scope. */
  | {
      kind: "tryCatch";
      tryBody: IrStmt[];
      catchBody: IrStmt[] | null;
      catchLocalId: string | null;
      finallyBody: IrStmt[] | null;
      loc: SrcLoc;
    };
