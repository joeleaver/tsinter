/* FunctionLowering part: the body's boxes (planning them and rewriting
 * their declarations) and the hoisting rewrite that moves every
 * suspension to a statement's root.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import { type IrExpr, type IrStmt, type SrcLoc, BOOL, F64, keyedReadRecv } from "../../../ir/nodes.js";
import { callCacheableName } from "../ic-call.js";
import { anyNode, hasSuspension, hasModuleAwait } from "./predicates.js";
import { boxSites, declCount } from "./box-sites.js";
import { classifySuspension, isHopCall } from "./suspensions.js";
import { type HoistSlot, HOIST_SLOTS, STMT_HOIST_SLOTS, isStable } from "./hoist-slots.js";
import { isConditional } from "./conditional.js";
import { VOID_DONE, HOIST_PREFIX } from "./frame-names.js";
import { type SplitCallee, widenExpr } from "./wir.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** The method name a `jsOp` call looks up on its first operand, if it is a
 * method call by name: callMethod's, or that of callSpread's five-operand
 * method form (a marshaled literal, the validator's shape). */
function dynMethodName(call: Extract<IrExpr, { kind: "jsOp" }>): string | undefined {
  if (call.op === "callMethod") return call.name;
  if (call.op !== "callSpread" || call.args.length !== 5) return undefined;
  const m = call.args[3]!;
  return m.kind === "jsMarshal" && m.value.kind === "strLit" ? m.value.value : undefined;
}

export const smbHoistPart = {
  /** Decide which boxes the wrapper pre-creates, and refuse the shapes
   * pre-creation cannot serve (the header's BOXES THE BODY OWNS section
   * and the three `fn:async:boxed-*` refusals). Runs on the SOURCE body:
   * hoisting only splices expressions into temps, so it can neither move
   * a declaration across a loop boundary nor invent one. */
  planBoxes(this: FunctionLowering, captured: Set<string>): void {
    const fn = this.fn;
    const owned = fn.locals.filter((l) => (l.boxed === true || l.tdz === true) && !captured.has(l.id));
    if (owned.length === 0) return;
    // `tdz` is documented as always paired with `boxed`; without the box
    // there is no slot to pre-create and no through-box write to fill.
    if (owned.some((l) => l.boxed !== true)) this.decline("fn:async:boxed-local");
    const params = new Set(fn.params.map((p) => p.localId));
    const sites = boxSites(fn.body, new Set(owned.map((l) => l.id)));
    for (const l of owned) {
      if (params.has(l.id)) {
        // A boxed argument: the emitter's prologue boxes it, and a
        // parameter is bound exactly once per call by construction. That
        // prologue boxes by VALTYPE, not tdz-aware, so a tdz param's box
        // would disagree with the env field the closure packs — a
        // parameter arrives initialized, so the flag is a contradiction.
        if (l.tdz === true) this.decline("fn:async:boxed-local");
        this.bodyBoxed.push(l);
        continue;
      }
      const site = sites.get(l.id)!;
      if (site.inLoop) {
        // A closure built BEFORE the declaration inside the loop would
        // have to capture the binding of the iteration it runs in — a box
        // that does not exist until the declaration mints it. Refused by
        // name rather than aliased to the previous iteration's box.
        // A GENERATOR body refuses every loop box: nothing repacks the
        // resume closure at a yield, so the iteration's box would be lost
        // across it (see loopBoxIds; board #179).
        if (site.earlyCapture || this.genType !== null) this.decline("fn:async:boxed-in-loop");
        this.loopBoxIds.add(l.id);
      }
      // A for-of binding has no `varDecl` to count (its loop binds it).
      if (site.decls !== 1 || (declCount(fn.body, l.id) !== 1 && !site.forOfBinding)) this.decline("fn:async:boxed-local");
      // A tdz box is BUILT for the forward read — its empty slot answers
      // with Node's ReferenceError, so an early capture is the point.
      if (site.earlyCapture && l.tdz !== true) this.decline("fn:async:boxed-forward-capture");
      this.bodyBoxed.push(l);
      this.boxInits.push(l);
    }
    for (const l of this.bodyBoxed) this.bodyBoxedIds.add(l.id);
  },

  /** The declaration of a body box becomes the write that FILLS it: the
   * box already exists (the wrapper made it), and storeVar's boxed path
   * stores through the ref every closure captured — a tdz local's inner
   * indirection included, which is how it leaves the dead zone. An
   * initializer-free declaration disappears outright: `%async.boxInit`
   * already left the box in exactly the state that `varDecl` would. */
  rewriteBoxDecls(body: IrStmt[]): IrStmt[] {
    if (this.bodyBoxedIds.size === 0) return body;
    const list = (stmts: IrStmt[]): IrStmt[] => stmts.flatMap((s) => one(s));
    const one = (s: IrStmt): IrStmt[] => {
      switch (s.kind) {
        case "varDecl":
          if (!this.bodyBoxedIds.has(s.localId) || this.loopBoxIds.has(s.localId)) return [s];
          return s.init === null ? [] : [{ kind: "assign", localId: s.localId, value: s.init, loc: s.loc }];
        case "if":
          return [{ ...s, then: list(s.then), else_: s.else_ === null ? null : list(s.else_) }];
        case "block":
        case "while":
        case "doWhile":
        case "forOf":
          return [{ ...s, body: list(s.body) }];
        case "for":
          return [{ ...s, body: list(s.body) }];
        case "switch":
          return [{ ...s, cases: s.cases.map((c) => ({ ...c, body: list(c.body) })) }];
        case "tryCatch":
          return [
            {
              ...s,
              tryBody: list(s.tryBody),
              catchBody: s.catchBody === null ? null : list(s.catchBody),
              finallyBody: s.finallyBody === null ? null : list(s.finallyBody),
            },
          ];
        default:
          return [s];
      }
    };
    return list(body);
  },

  /** Rewrite a statement list, splicing each statement's hoist prelude in
   * ahead of it. */
  hoistList(body: IrStmt[]): IrStmt[] {
    if (!hasSuspension(body)) return body;
    return body.flatMap((s) => this.hoistStmt(s));
  },

  /** One statement in, its order-preserving sequence out (see the header).
   * Statement kinds that CAN host a split keep their root suspension where
   * it is — the splitter wants it there — and hoist only what surrounds
   * it; the rest hoist every suspended operand into a temp ahead of
   * themselves. A kind this does not rewrite comes back untouched and
   * meets checkPositions instead. */
  hoistStmt(s: IrStmt): IrStmt[] {
    if (!hasSuspension(s)) return [s];
    const out: IrStmt[] = [];
    const slots = STMT_HOIST_SLOTS[s.kind];
    if (slots !== undefined) {
      const rewritten = this.hoistParts(s, slots, out);
      out.push(rewritten);
      return out;
    }
    switch (s.kind) {
      case "varDecl": {
        const init = s.init === null ? null : this.hoistRoot(s.init, out);
        out.push({ ...s, init });
        break;
      }
      case "assign": {
        const value = this.hoistRoot(s.value, out);
        out.push({ ...s, value });
        break;
      }
      case "exprStmt": {
        // `return p` where the function's result is void: the return itself
        // is the next statement (Lowerer.lowerReturnStmt).
        const leave = this.hoistLeave(s.expr, s.loc, (expr) => [{ ...s, expr }, { kind: "return", value: null, loc: s.loc }]);
        if (leave !== null) return leave;
        const expr = this.hoistRoot(s.expr, out);
        // A conditional operator ran as statements and left nothing to do.
        if (expr !== (VOID_DONE as unknown as IrExpr)) out.push({ ...s, expr });
        break;
      }
      case "return": {
        const leave = s.value === null ? null : this.hoistLeave(s.value, s.loc, (value) => [{ ...s, value }]);
        if (leave !== null) return leave;
        const value = s.value === null ? null : this.hoistRoot(s.value, out);
        out.push({ ...s, value: value === (VOID_DONE as unknown as IrExpr) ? null : value });
        break;
      }
      case "throw": {
        // `throw` cannot host a split (nothing resumes into it), so the
        // payload has to be a value the resumed state already holds.
        const value = this.hoistValue(s.value, out);
        out.push({ ...s, value });
        break;
      }
      case "if": {
        // The condition evaluates exactly once, before either arm, so it
        // hoists like any other unconditional operand — the ARMS are what
        // may not run, and they are statement lists the pass explodes
        // rather than expressions it hoists.
        const cond = hasSuspension(s.cond) ? this.hoistValue(s.cond, out) : s.cond;
        out.push({ ...s, cond, then: this.hoistList(s.then), else_: s.else_ === null ? null : this.hoistList(s.else_) });
        break;
      }
      case "switch": {
        // A FOURTH named position, alongside the header's if-condition: a
        // switch DISCRIMINANT is if-cond-shaped, not while/for-header-
        // shaped — it evaluates exactly once, unconditionally, before any
        // test runs. The lazy/conditional part of a switch is the CASE
        // TESTS (a test after the matching one never evaluates — nodes.ts's
        // own contract), which is why THEY stay refused (checkPositions
        // declines fn:async:await-in-switch-test / fn:generator:yield-in-
        // switch-test) while the discriminant hoists.
        const disc = hasSuspension(s.disc) ? this.hoistValue(s.disc, out) : s.disc;
        out.push({ ...s, disc, cases: s.cases.map((c) => ({ ...c, body: this.hoistList(c.body) })) });
        break;
      }
      case "block":
        out.push({ ...s, body: this.hoistList(s.body) });
        break;
      case "while":
      case "doWhile":
        // The condition is re-evaluated per iteration: a temp ahead of the
        // loop would evaluate it once. Left for checkPositions to refuse.
        out.push({ ...s, body: this.hoistList(s.body) });
        break;
      case "for":
        // Same for the header's three slots, plus the per-iteration `let`
        // binding an init hoist would move out of the loop's scope.
        out.push({ ...s, body: this.hoistList(s.body) });
        break;
      case "forOf": {
        // The frontend already desugars for-of over a GENERATOR into an
        // ordinary while loop (lower-generators.ts's lowerForOfGenerator,
        // unconditional — no "forOf" IR node survives for one), so a
        // "forOf" reaching this pass is always over an array, a string,
        // or some other iterable this backend does not yet walk.
        // ARRAY is the one case with a static, re-readable length: it
        // desugars here to an ordinary index-based "for" — the exact
        // shape emitter.ts's own (non-suspending) array-forOf case
        // already uses ("ascending index, length re-read each pass, JS-
        // exact for arrays") — which the EXISTING for-machinery then
        // hoists/lowers with no changes of its own. The iterable
        // expression itself stays a "clean" (non-suspending) position,
        // like every other header/cond slot in this pass — none of this
        // increment's target programs need it to suspend, so it is left
        // declined under the ordinary forOf name rather than built. (If
        // a program ever needs it: post-desugar the iterable already
        // sits in an ordinary varDecl root, exactly the position the
        // hoister already splits suspensions out of — this may lift
        // nearly for free, but is not built here — future latitude, not
        // scope.) Every OTHER iterable kind (string, dyn, a future Map/
        // Set forOf) stays declined under the existing name unchanged.
        if (s.iterable.type.kind === "array" && !hasSuspension(s.iterable)) {
          const [arrDecl, forNode] = this.desugarArrayForOf(s);
          out.push(arrDecl);
          out.push({ ...forNode, body: this.hoistList(forNode.body) });
        } else {
          out.push(s);
        }
        break;
      }
      case "tryCatch":
        // Stage B: a finally's own body linearizes exactly like the try
        // and catch bodies already did — `hasSuspension(s)`'s own guard
        // at the top of this method already proved SOMETHING in one of
        // the three bodies suspends, and hoistList is a no-op on a body
        // that does not. (Before stage B this arm left a finally-bearing
        // try untouched so checkPositions could name it
        // `await-in-finally`; that decline is gone now — lowerTry itself
        // is what actually builds the finally's linearized states.)
        out.push({
          ...s,
          tryBody: this.hoistProtected(s.tryBody),
          catchBody: s.catchBody === null ? null : s.finallyBody === null ? this.hoistList(s.catchBody) : this.hoistProtected(s.catchBody),
          finallyBody: s.finallyBody === null ? null : this.hoistList(s.finallyBody),
        });
        break;
      default:
        // Every remaining kind holds no expression that can suspend.
        out.push(s);
        break;
    }
    return out;
  },

  /** An array for-of as the ordinary index-based `for` the emitter's own
   * (non-suspending) array for-of already runs — ascending index, length
   * re-read each pass, JS-exact for arrays — plus the declaration of the
   * array temp that must run ahead of it. Two callers: hoistStmt's own
   * "forOf" case (a suspending body), and lowerStmt's crossing-return path
   * (a for-of whose `return` must run a finally first — returnCrossesFinally
   * — and which the linearization cannot explode as a for-of). The per-
   * iteration binding lands as the loop body's first `varDecl`, which is
   * what keeps a captured binding fresh per iteration. */
  desugarArrayForOf(s: Extract<IrStmt, { kind: "forOf" }>): [IrStmt, Extract<IrStmt, { kind: "for" }>] {
    if (s.iterable.type.kind !== "array") throw new Error("async lowering: desugarArrayForOf on a non-array");
    const arrId = `${HOIST_PREFIX}fof.arr.${++this.hoisted}`;
    const idxId = `${HOIST_PREFIX}fof.i.${++this.hoisted}`;
    this.locals.push({ id: arrId, name: arrId, type: s.iterable.type, mutable: false });
    this.locals.push({ id: idxId, name: idxId, type: F64, mutable: true });
    const arrRef: IrExpr = { kind: "varRef", localId: arrId, type: s.iterable.type, loc: s.loc };
    const idxRef: IrExpr = { kind: "varRef", localId: idxId, type: F64, loc: s.loc };
    const forNode: Extract<IrStmt, { kind: "for" }> = {
      kind: "for",
      init: { kind: "varDecl", localId: idxId, init: { kind: "numLit", value: 0, type: F64, loc: s.loc }, loc: s.loc },
      cond: {
        kind: "bin",
        op: "<",
        left: idxRef,
        right: { kind: "arrIntrinsic", method: "length", receiver: arrRef, args: [], type: F64, loc: s.loc },
        type: BOOL,
        loc: s.loc,
      },
      update: {
        kind: "assign",
        localId: idxId,
        value: { kind: "bin", op: "+", left: idxRef, right: { kind: "numLit", value: 1, type: F64, loc: s.loc }, type: F64, loc: s.loc },
        loc: s.loc,
      },
      body: [
        { kind: "varDecl", localId: s.localId, init: { kind: "arrayGet", arr: arrRef, index: idxRef, type: s.iterable.type.elem, loc: s.loc }, loc: s.loc },
        ...s.body,
      ],
      ...(s.labels && { labels: s.labels }),
      loc: s.loc,
    };
    return [{ kind: "varDecl", localId: arrId, init: s.iterable, loc: s.loc }, forNode];
  },

  /** A value slot that CAN host a suspension at its root: a root
   * suspension stays put, anything else hoists its operands. */
  hoistRoot(this: FunctionLowering, e: IrExpr, out: IrStmt[]): IrExpr {
    if (!hasSuspension(e)) return e;
    if (classifySuspension(e) !== null) return e;
    if (e.kind === "seqExpr") {
      // seqExpr is straight-line by construction (the validator's subset),
      // so its statements can be SPLICED into the host list at the point
      // the expression itself would have evaluated — nothing reorders.
      // `await <non-promise>` ends in a bare hop, which is a root only as
      // this whole expression: its operand's statements move, the hop stays.
      const hop = e.stmts.findIndex((st) => st.kind === "exprStmt" && isHopCall(st.expr));
      const before = hop < 0 ? e.stmts : e.stmts.slice(0, hop);
      for (const st of before) out.push(...this.hoistStmt(st));
      if (hop >= 0 || isHopCall(e.result)) return { ...e, stmts: e.stmts.slice(before.length) };
      return this.hoistRoot(e.result, out);
    }
    if (isConditional(e)) return this.hoistConditional(e, out);
    const slots = HOIST_SLOTS[e.kind];
    if (slots === undefined) this.decline(this.positionRefusal(e));
    return this.hoistParts(e, slots, out);
  },

  /** A value slot that canNOT host a suspension: hoist, then bind. */
  hoistValue(this: FunctionLowering, e: IrExpr, out: IrStmt[]): IrExpr {
    const root = this.hoistRoot(e, out);
    const v = root.kind === "varRef" && isStable(root) ? root : this.toTemp(root, out);
    if (v === (VOID_DONE as unknown as IrExpr)) this.decline("fn:async:hoist-void");
    return v;
  },

  /** Walk one node's operands in evaluation order, hoisting everything
   * that must run before its last suspension. Operands PAST that
   * suspension stay in place: they evaluate after the resumption, which is
   * where JS puts them. The node comes back copied, never mutated. */
  hoistParts<T extends IrExpr | IrStmt>(this: FunctionLowering, node: T, slots: HoistSlot[], out: IrStmt[]): T {
    const copy = { ...node } as unknown as Record<string, unknown>;
    const ops: { get: () => IrExpr; set: (v: IrExpr) => void }[] = [];
    for (const slot of slots) {
      if (typeof slot === "string") {
        // Optional slots (bytesNew's source, setNew's seed) read null.
        if (copy[slot] === null || copy[slot] === undefined) continue;
        ops.push({ get: () => copy[slot] as IrExpr, set: (val) => void (copy[slot] = val) });
        continue;
      }
      if ("list" in slot) {
        const items = [...(copy[slot.list] as IrExpr[])];
        copy[slot.list] = items;
        items.forEach((_, i) => ops.push({ get: () => items[i]!, set: (val) => void (items[i] = val) }));
        continue;
      }
      const entries = (copy[slot.each] as Record<string, unknown>[]).map((entry) => ({ ...entry }));
      copy[slot.each] = entries;
      for (const entry of entries) {
        ops.push({ get: () => entry[slot.field] as IrExpr, set: (val) => void (entry[slot.field] = val) });
      }
    }
    let last = -1;
    ops.forEach((op, i) => {
      if (hasSuspension(op.get())) last = i;
    });
    for (let i = 0; i <= last; i++) {
      const op = ops[i]!;
      const cur = op.get();
      const rewritten = hasSuspension(cur) ? this.hoistRoot(cur, out) : cur;
      if (i === 0 && last > 0 && node.kind === "jsOp") {
        const { callee, split } = this.splitDynCallee(node, rewritten, out);
        op.set(callee);
        Object.assign(copy, split);
      } else if (i < last && node.kind === "arrayLit" && node.spreads?.includes(i) === true) {
        op.set(this.spreadToTemp(rewritten, out));
      } else if (i < last) {
        // Something after this one suspends, so its value has to be taken
        // before the suspension — unless taking it twice is the same thing.
        op.set(this.holdOperand(rewritten, out));
      } else {
        // The last suspended operand. Still suspended after the rewrite
        // means it IS a root suspension, which only a statement can host.
        op.set(hasSuspension(rewritten) ? this.toTemp(rewritten, out) : rewritten);
      }
    }
    // A void operand that ran as a statement of its own (toTemp) left the
    // VOID_DONE marker in its slot; resolve it by this node's kind.
    if (copy["kind"] === "unionWrap" && copy["value"] === VOID_DONE) {
      copy["value"] = { kind: "unitLit", type: { kind: "undefinedT" }, loc: (copy["loc"] as SrcLoc) };
    }
    if (copy["kind"] === "recordLit") {
      copy["fields"] = (copy["fields"] as { value: unknown }[]).filter((f) => f.value !== VOID_DONE);
    }
    if (anyNode(copy, (rec) => rec === VOID_DONE)) this.decline("fn:async:hoist-void");
    return copy as unknown as T;
  },

  /** What stands for the operand `e` after a suspension behind it. A
   * `lateKey` conversion is the keyed operation's own last step, not part
   * of evaluating the operand (assembler/walk/expr-entry.ts emitRecvKey):
   * the temp takes the key as it is, and the marked node stays. */
  holdOperand(this: FunctionLowering, e: IrExpr, out: IrStmt[]): IrExpr {
    if (isStable(e)) return e;
    if (e.kind === "toString" && e.lateKey === true) return { ...e, operand: this.holdOperand(e.operand, out) };
    return this.toTemp(e, out);
  },

  /** An array literal's spread that a later element suspends after. JS reads
   * the source out at the spread's own place, so the temp holds a copy: the
   * array itself can change before the resumption (`[...xs, await p()]`
   * where p pushes to xs). */
  spreadToTemp(this: FunctionLowering, source: IrExpr, out: IrStmt[]): IrExpr {
    // A suspension must be the root of its own statement, not of a spread.
    const settled = hasSuspension(source) ? this.toTemp(source, out) : source;
    return this.toTemp({ kind: "arrayLit", elems: [settled], spreads: [0], type: settled.type, loc: settled.loc }, out);
  },

  /** The first operand of a `jsOp` one of whose later operands suspends,
   * taken before the suspension. A method call has one more thing to take
   * there, which is no operand of its node: the member. JS reads it after
   * the receiver and before the arguments, and the emitter does that inside
   * the call, which now runs after the resumption (GH #887). So the member
   * (and, for an element call, the receiver its read holds) gets a temp
   * too. The names `callCacheableName` leaves out are looked up after the
   * arguments in a call that does not suspend as well (SEMANTICS.md), so
   * those calls stay whole. */
  splitDynCallee(this: FunctionLowering, call: Extract<IrExpr, { kind: "jsOp" }>, first: IrExpr, out: IrStmt[]): { callee: IrExpr; split: SplitCallee } {
    if (call.op === "callFn" && call.recvThis === true) {
      // keyedReadRecv's shapes, of which a jsOp's callee is one of the two
      // that hold their receiver first in `args`.
      if ((first.kind !== "jsOp" && first.kind !== "call") || keyedReadRecv(first) === null) this.decline(this.positionRefusal(call));
      const boundRecv = this.toTemp(first.args[0]!, out);
      return { callee: this.toTemp({ ...first, args: [boundRecv, ...first.args.slice(1)] }, out), split: { boundRecv } };
    }
    const callee = isStable(first) ? first : this.toTemp(first, out);
    const name = dynMethodName(call);
    if (name === undefined || !callCacheableName(name)) return { callee, split: {} };
    const lookup = widenExpr({ kind: "%dyn.method", recv: callee, name, type: call.type, loc: call.loc });
    return { callee, split: { member: this.toTemp(lookup, out) } };
  },

  /** Bind `e` to a fresh `%hoist.<n>` local, in place, and answer the
   * reference that stands in for it. Ordinary locals: they ride the
   * frame's total save/restore like every other one. */
  toTemp(this: FunctionLowering, e: IrExpr, out: IrStmt[]): IrExpr {
    // It already ran as statements (hoistConditional).
    if (e === (VOID_DONE as unknown as IrExpr)) return e;
    // A void temp has no frame slot AND no reference to hand back, so a
    // void operand runs as a statement of its own, in its evaluation
    // position, and the VOID_DONE marker stands in for it until
    // hoistParts resolves it by its parent. The loader's wait is void by
    // nature, so it keeps its own name.
    if (e.type.kind === "void") {
      if (hasModuleAwait(e)) this.decline("fn:async:module-await-position");
      out.push({ kind: "exprStmt", expr: e, loc: e.loc });
      return VOID_DONE as unknown as IrExpr;
    }
    const id = `${HOIST_PREFIX}${++this.hoisted}`;
    this.locals.push({ id, name: id, type: e.type, mutable: false });
    out.push({ kind: "varDecl", localId: id, init: e, loc: e.loc });
    return { kind: "varRef", localId: id, type: e.type, loc: e.loc };
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    planBoxes: (typeof smbHoistPart)["planBoxes"];
    rewriteBoxDecls: (typeof smbHoistPart)["rewriteBoxDecls"];
    hoistList: (typeof smbHoistPart)["hoistList"];
    hoistStmt: (typeof smbHoistPart)["hoistStmt"];
    desugarArrayForOf: (typeof smbHoistPart)["desugarArrayForOf"];
    hoistRoot: (typeof smbHoistPart)["hoistRoot"];
    hoistValue: (typeof smbHoistPart)["hoistValue"];
    hoistParts: (typeof smbHoistPart)["hoistParts"];
    holdOperand: (typeof smbHoistPart)["holdOperand"];
    spreadToTemp: (typeof smbHoistPart)["spreadToTemp"];
    splitDynCallee: (typeof smbHoistPart)["splitDynCallee"];
    toTemp: (typeof smbHoistPart)["toTemp"];
  }
}
