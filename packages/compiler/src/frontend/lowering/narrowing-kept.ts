/* The value a narrowing was made of, remembered (GH #660).
 *
 * Where nothing readable at run time tells the narrowed member from the
 * others, a use of the narrowed reference asks another question: is this
 * still the value the tests looked at? If it is, nothing replaced it, and
 * the type TypeScript gave it holds. Each activation of a function keeps,
 * for such a reference, the value and whether it can be relied on:
 *
 *  - a read TypeScript gives the declared type knows nothing yet: the value
 *    it reads is the one the tests that follow are of;
 *  - a narrower read keeps it if it reads the same value, and gives it up
 *    if it reads another, since the earlier tests were not of that one;
 *  - an assignment makes the stored value the known one.
 *
 * So while it is relied on, every test on the path taken was of this value,
 * and TypeScript's type at the use, the union over the paths, is true of it.
 * Only reads the program makes anyway are used; none is added.
 *
 * The first pass notes which references have such a use, and the program is
 * lowered again remembering them (lower-entry.ts): any other is lowered as
 * ever. A reference some read or write of which the lowering does not bring
 * here is given up, and its undecidable uses stop. */
import * as ts from "../ts7/adapter.js";
import { BOOL, typeEquals, type IrExpr, type IrLocal, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import { skipParens } from "../narrowing/reads.js";
import type { FnCtx } from "./fn-ctx.js";
import type { Lowerer } from "./lowerer.js";
import { functionOf, KeptScan } from "./narrowing-kept-scan.js";
import type { WideUses } from "./narrowing-use.js";

/** One activation's remembered value. */
interface Slot {
  readonly value: IrLocal;
  readonly relied: IrLocal;
  readonly seen: Set<ts.Node>;
}

/** A reference in the function that reads it. */
interface Kept {
  readonly key: string;
  readonly fn: ts.Node;
}

export class KeptValues {
  private readonly scans = new Map<ts.SourceFile, KeptScan>();
  /** The references remembered, by function. */
  private readonly wanted = new Map<ts.Node, Set<string>>();
  private readonly givenUp = new Map<ts.Node, Set<string>>();
  /** This pass's, by function context: a generic function has several. */
  private slots = new Map<FnCtx, Map<string, { kept: Kept; slot: Slot | null }>>();
  private changed = false;
  /** Asked for by this pass, so for the next: this one has already lowered
   * reads of them. */
  private asked: Kept[] = [];

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly facts: () => NarrowingFacts,
    private readonly uses: WideUses,
  ) {}

  /** Does the program have to be lowered again? Asked once a pass. */
  settle(): boolean {
    for (const byKey of this.slots.values()) {
      for (const { kept, slot } of byKey.values()) {
        const a = this.scan(kept.fn).accesses.get(kept.fn)?.get(kept.key);
        if (slot === null || a === undefined || [...a.reads, ...a.stores].some((n) => !slot.seen.has(n))) this.giveUp(kept);
      }
    }
    this.slots = new Map();
    for (const k of this.asked) {
      let keys = this.wanted.get(k.fn);
      if (keys === undefined) this.wanted.set(k.fn, (keys = new Set()));
      keys.add(k.key);
      this.changed = true;
    }
    this.asked = [];
    const again = this.changed;
    this.changed = false;
    return again;
  }

  /** The fields of the value the use `node` read can't decide its member.
   * "same": no write can have replaced it. An expression: is it the
   * remembered value? The read itself (`read`) has just compared them.
   * Null: nothing tells. */
  test(L: Lowerer, node: ts.Node, loc: SrcLoc): IrExpr | "same" | null {
    const read = skipParens(node);
    const ref = this.facts().refOf(read);
    if (ref === null) return null;
    const scan = this.scan(read);
    if (scan.isUnreliable(ref.key)) return null;
    if (scan.neverReplaced(ref, read)) return "same";
    const kept: Kept = { key: ref.key, fn: functionOf(read) };
    if (this.givenUp.get(kept.fn)?.has(kept.key) === true) return null;
    if (!this.isWanted(kept)) {
      this.asked.push(kept);
      return null;
    }
    const slot = this.slots.get(L.ctx)?.get(kept.key)?.slot ?? null;
    return slot === null || !slot.seen.has(read) ? null : local(slot.relied, loc);
  }

  /** A read of the reference `node`: `value` with the bookkeeping the read
   * calls for, or `value` when the reference is not remembered. */
  read(L: Lowerer, node: ts.Node, value: IrExpr): IrExpr {
    const kept = this.keptAt(node);
    if (kept === null) return value;
    const slot = this.slotOf(L, kept, value.type);
    if (slot === null) return value;
    const read = skipParens(node);
    slot.seen.add(read);
    const loc = value.loc;
    const held = L.declareHiddenLocal("%read", value.type);
    const now: IrExpr = { kind: "varRef", localId: held.id, type: value.type, loc };
    const stmts: IrStmt[] = [{ kind: "varDecl", localId: held.id, init: value, loc }];
    if (this.facts().readsDeclared(read)) stmts.push(...remember(slot, now));
    else stmts.push({ kind: "assign", localId: slot.relied.id, value: isRemembered(slot, now), loc });
    return { kind: "seqExpr", stmts, result: now, type: value.type, loc };
  }

  /** The assignment or declaration `node` stores `value`. */
  stored(L: Lowerer, node: ts.Node, value: IrExpr): IrExpr {
    const kept = this.keptAt(node);
    if (kept === null) return value;
    const slot = this.slotOf(L, kept, value.type);
    if (slot === null) return value;
    slot.seen.add(skipParens(node));
    const loc = value.loc;
    const held = L.declareHiddenLocal("%stored", value.type);
    const now: IrExpr = { kind: "varRef", localId: held.id, type: value.type, loc };
    return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: held.id, init: value, loc }, ...remember(slot, now)], result: now, type: value.type, loc };
  }

  private keptAt(node: ts.Node): Kept | null {
    if (this.wanted.size === 0) return null;
    const at = skipParens(node);
    const fn = functionOf(at);
    if (!this.wanted.has(fn)) return null;
    const ref = this.facts().refOf(ts.isVariableDeclaration(at) ? at.name : at);
    const kept = ref === null ? null : { key: ref.key, fn };
    return kept !== null && this.isWanted(kept) && this.givenUp.get(fn)?.has(kept.key) !== true ? kept : null;
  }

  private isWanted(k: Kept): boolean {
    return this.wanted.get(k.fn)?.has(k.key) === true;
  }

  private giveUp(k: Kept): void {
    let keys = this.givenUp.get(k.fn);
    if (keys === undefined) this.givenUp.set(k.fn, (keys = new Set()));
    if (!keys.has(k.key)) this.changed = true;
    keys.add(k.key);
  }

  /** The slot, or null (and given up) when the reference is not held as one
   * type that can be compared. */
  private slotOf(L: Lowerer, kept: Kept, type: IrType): Slot | null {
    let byKey = this.slots.get(L.ctx);
    if (byKey === undefined) this.slots.set(L.ctx, (byKey = new Map()));
    let known = byKey.get(kept.key);
    if (known === undefined) {
      const slot = comparable(type)
        ? { value: L.declareHiddenMutableLocal("%kept", type), relied: L.declareHiddenMutableLocal("%relied", BOOL), seen: new Set<ts.Node>() }
        : null;
      byKey.set(kept.key, (known = { kept, slot }));
    }
    if (known.slot !== null && !typeEquals(known.slot.value.type, type)) known.slot = null;
    return known.slot;
  }

  private scan(node: ts.Node): KeptScan {
    const file = node.getSourceFile();
    let s = this.scans.get(file);
    if (s === undefined) this.scans.set(file, (s = new KeptScan(this.checker, this.facts(), this.uses, file)));
    return s;
  }
}

const comparable = (t: IrType): boolean => t.kind === "union" || t.kind === "record" || t.kind === "object" || t.kind === "array";

const local = (l: IrLocal, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId: l.id, type: l.type, loc });

function remember(slot: Slot, now: IrExpr): IrStmt[] {
  const loc = now.loc;
  return [
    { kind: "assign", localId: slot.value.id, value: now, loc },
    { kind: "assign", localId: slot.relied.id, value: { kind: "boolLit", value: true, type: BOOL, loc }, loc },
  ];
}

/** Relied on, and the same value (`===`; a text or number by value, which
 * has the same member then). */
function isRemembered(slot: Slot, now: IrExpr): IrExpr {
  const loc = now.loc;
  const left = local(slot.value, loc);
  const same: IrExpr =
    now.type.kind === "union"
      ? { kind: "unionEq", unionId: now.type.unionId, negated: false, sameValue: true, left, right: now, type: BOOL, loc }
      : { kind: "bin", op: "===", left, right: now, type: BOOL, loc };
  return { kind: "logical", op: "&&", left: local(slot.relied, loc), right: same, type: BOOL, loc };
}
