/* `g() as never`: a void call's value under a cast to `never`, in a place
 * whose type has undefined in it but no room for another value
 * (SEMANTICS.md S083).
 *
 * The cast converts nothing: undefined goes in as undefined, and any other
 * value stops the program by name (void-kept.ts `keptDropNever`) where it
 * goes to a variable or a parameter the program reads, which would answer
 * undefined for it. One that is never read answers nothing. Whether it is
 * read is a fact of the lowered program, so `settleNevers` asks it once
 * everything is lowered. A field or an element cannot be asked, and holds
 * undefined as it does without the cast (`keptDrop`, #806). */
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, typeEquals } from "../../../ir/nodes.js";
import { isNeverDrop } from "./void-kept.js";
import { eachNode } from "./settle-points.js";

const nevers = new WeakSet<IrExpr>();

/** Marks `e`, the voidResult a cast to `never` answered. */
export function markNever(e: IrExpr): IrExpr {
  const same = { ...e };
  nevers.add(same);
  return same;
}

/** Whether `e` may have come through a cast to `never`. */
export function mayBeNever(e: IrExpr): boolean {
  if (nevers.has(e)) return true;
  if (e.kind === "ternary") return mayBeNever(e.then) || mayBeNever(e.else_);
  if (e.kind === "seqExpr") return mayBeNever(e.result);
  return false;
}

const LITERALS: ReadonlySet<string> = new Set(["numLit", "strLit", "boolLit"]);

/** The parameter `init` fills with a default (`(x = "d") => …`), if that is
 * all it does: evaluating a literal default shows nothing. */
function filled(init: IrExpr | null): string | null {
  if (init?.kind !== "ternary" || !LITERALS.has(init.then.kind)) return null;
  const { cond, else_ } = init;
  if (cond.kind !== "unionIsTag" || cond.value.kind !== "varRef") return null;
  const value = else_.kind === "unionNarrow" ? else_.value : else_;
  return value.kind === "varRef" && value.localId === cond.value.localId ? value.localId : null;
}

/** The names `fn` mentions other than to store into them: a variable that
 * is not among them is never read. A parameter with a default is read
 * where the variable it fills is. (Any string of the IR counts, so a
 * capture list does, and a literal of the same text does no harm.) */
function mentioned(fn: IrFunction): ReadonlySet<string> {
  const names = new Set<string>();
  const fills: { from: string; into: string }[] = [];
  const visit = (node: unknown): void => {
    if (typeof node === "string") names.add(node);
    if (typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) return node.forEach(visit);
    const rec = node as Record<string, unknown>;
    const from = rec["kind"] === "varDecl" ? filled(rec["init"] as IrExpr | null) : null;
    if (from !== null) {
      fills.push({ from, into: rec["localId"] as string });
      return;
    }
    const stores = rec["kind"] === "varDecl" || rec["kind"] === "assign";
    for (const key of Object.keys(rec)) {
      if (key === "type" || key === "loc" || (stores && key === "localId")) continue;
      visit(rec[key]);
    }
  };
  visit(fn.body);
  for (const { from, into } of fills) if (names.has(into)) names.add(from);
  return names;
}

type DropStmt = IrStmt & { kind: "exprStmt" };

/** The `keptDropNever` in front of `e`'s value, if there is one. */
function dropOf(e: IrExpr | null): DropStmt | null {
  const first = e?.kind === "seqExpr" ? e.stmts[0] : undefined;
  return first?.kind === "exprStmt" && first.expr.kind === "call" && isNeverDrop(first.expr.callee) ? first : null;
}

/** Leaves the stop of a `keptDropNever` only where its place is a variable
 * or a parameter that something in the lowered program `functions` reads. */
export function settleNevers(L: Lowerer, functions: readonly IrFunction[]): void {
  const drops = new Set<DropStmt>();
  const read = new Set<DropStmt>();
  const names = new Map<IrFunction, ReadonlySet<string>>();
  const mentions = (fn: IrFunction, id: string): boolean => {
    let of = names.get(fn);
    if (of === undefined) names.set(fn, (of = mentioned(fn)));
    return of.has(id);
  };
  const globals = new Set(L.globalsList.map((g) => g.id));
  const reads = (fn: IrFunction, i: number): boolean => fn.params[i] === undefined || mentions(fn, fn.params[i]!.localId);
  const note = (value: unknown, isRead: () => boolean): void => {
    const drop = dropOf(value as IrExpr | null);
    if (drop !== null && isRead()) read.add(drop);
  };
  /** The functions a call may run, and where its first argument goes. */
  const callees = (n: Record<string, unknown>): { may: (fn: IrFunction, i: number, t: IrType) => boolean; from: number } | null => {
    switch (n["kind"]) {
      case "call":
        return { may: (fn) => fn.name === n["callee"], from: 0 };
      case "new":
        return { may: (fn) => fn.name === `%${n["className"] as string}.constructor`, from: 1 };
      case "virtualCall":
        // (An override in any class: the method's name is all they share.)
        return { may: (fn) => fn.name.endsWith(`.${n["method"] as string}`), from: 0 };
      case "callValue":
        // (A function value may be any function that takes such a parameter.)
        return { may: (fn, i, t) => fn.params[i] !== undefined && typeEquals(fn.params[i]!.type, t), from: 0 };
      default:
        return null;
    }
  };
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      const drop = dropOf(n as unknown as IrExpr);
      if (drop !== null) drops.add(drop);
      if (n["kind"] === "varDecl" || n["kind"] === "assign") {
        const id = n["localId"] as string;
        note(n["kind"] === "varDecl" ? n["init"] : n["value"], () => (globals.has(id) ? functions.some((f) => mentions(f, id)) : mentions(fn, id)));
        return;
      }
      const to = callees(n);
      if (to === null) return;
      (n["args"] as IrExpr[]).forEach((arg, i) => {
        note(arg, () => {
          const run = functions.filter((f) => to.may(f, i + to.from, arg.type));
          return run.length === 0 || run.some((f) => reads(f, i + to.from));
        });
      });
    });
  }
  // (A program where the value may be one a promise adopts is refused by
  // lost-void.ts, whose casts these are too.)
  for (const drop of drops) if (!read.has(drop)) drop.expr = (drop.expr as IrExpr & { kind: "call" }).args[0]!;
}
