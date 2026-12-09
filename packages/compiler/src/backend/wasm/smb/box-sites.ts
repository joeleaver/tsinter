/* Where a body box is declared (statemachine.ts's BOXES THE BODY OWNS):
 * the box sites of a body, the declarations a statement makes, and
 * the break / continue scopes that decide which jumps escape a
 * construct. */
import type { IrStmt } from "../../../ir/nodes.js";
import { anyNode } from "./predicates.js";

/* ── where a body box is declared ──────────────────────────────────────── */

/** Everything the box plan needs to know about one body-boxed local (see
 * the header's BOXES THE BODY OWNS section). */
export interface BoxSite {
  /** Declarations the STRUCTURED walk below found — a for-of binding
   * counts as one, since that is where its box is minted. */
  decls: number;
  /** Some declaration sits where it can run more than once. */
  inLoop: boolean;
  /** A `closure` listing this local was built before its declaration. */
  earlyCapture: boolean;
  /** The declaration is a for-of BINDING, not a `varDecl` (INC-27 U4): a
   * loop the pass keeps whole binds it itself, a fresh box per pass. */
  forOfBinding: boolean;
}

/** Walk `body` in SOURCE order, recording each id's declaration sites and
 * whether a closure over it was built ahead of them.
 *
 * Tree order is time order for the "ahead of" question: reaching a
 * closure before a declaration that lexically precedes it needs a
 * backward jump, and a loop holding the closure but not the declaration
 * necessarily opens before the declaration in tree order too. Loop bodies
 * are still walked — a closure inside one is "after" a declaration above
 * it — and only the DECLARATION positions inside them are what `inLoop`
 * reports. */
export function boxSites(body: IrStmt[], ids: Set<string>): Map<string, BoxSite> {
  const sites = new Map<string, BoxSite>();
  for (const id of ids) sites.set(id, { decls: 0, inLoop: false, earlyCapture: false, forOfBinding: false });
  const declared = new Set<string>();

  const scanExpr = (node: unknown): void => {
    anyNode(node, (rec) => {
      if (rec["kind"] !== "closure") return false;
      for (const id of (rec["captures"] as string[] | undefined) ?? []) {
        if (ids.has(id) && !declared.has(id)) sites.get(id)!.earlyCapture = true;
      }
      return false;
    });
  };
  const declare = (id: string, inLoop: boolean): void => {
    const site = sites.get(id);
    if (site === undefined) return;
    site.decls++;
    if (inLoop) site.inLoop = true;
    declared.add(id);
  };
  const list = (stmts: IrStmt[], inLoop: boolean): void => {
    for (const s of stmts) walk(s, inLoop);
  };
  const walk = (s: IrStmt, inLoop: boolean): void => {
    switch (s.kind) {
      case "varDecl":
        // The initializer evaluates BEFORE the binding is initialized, so
        // a closure in it is an early capture like any other.
        scanExpr(s.init);
        declare(s.localId, inLoop);
        return;
      case "if":
        scanExpr(s.cond);
        list(s.then, inLoop);
        if (s.else_ !== null) list(s.else_, inLoop);
        return;
      case "block":
        list(s.body, inLoop);
        return;
      case "while":
      case "doWhile":
        scanExpr(s.cond);
        list(s.body, true);
        return;
      case "for":
        if (s.init !== null) walk(s.init, true);
        scanExpr(s.cond);
        scanExpr(s.update);
        list(s.body, true);
        return;
      case "forOf":
        scanExpr(s.iterable);
        // The per-iteration binding IS a fresh box every pass.
        declare(s.localId, true);
        if (sites.has(s.localId)) sites.get(s.localId)!.forOfBinding = true;
        list(s.body, true);
        return;
      case "switch":
        scanExpr(s.disc);
        for (const c of s.cases) {
          scanExpr(c.test);
          list(c.body, inLoop);
        }
        return;
      case "tryCatch":
        list(s.tryBody, inLoop);
        if (s.catchBody !== null) list(s.catchBody, inLoop);
        if (s.finallyBody !== null) list(s.finallyBody, inLoop);
        return;
      default:
        scanExpr(s);
        return;
    }
  };
  list(body, false);
  return sites;
}

/** Every `varDecl` of `id` ANYWHERE in the tree, `seqExpr` bodies and
 * unwalked containers included. Disagreeing with boxSites's structured
 * count means a declaration sits somewhere the plan cannot reason about,
 * which is a refusal rather than a guess. */
export function declCount(node: unknown, id: string): number {
  let n = 0;
  anyNode(node, (rec) => {
    if (rec["kind"] === "varDecl" && rec["localId"] === id) n++;
    return false;
  });
  return n;
}

/** Break/continue targets INSIDE a statement, innermost last — the
 * emitter's resolveJump contract, mirrored so the pass agrees with it
 * about which jumps a construct swallows. */
export interface JumpScope {
  labels: string[];
  /** Loops are the only `continue` targets (switch and labeled blocks
   * are break-only). */
  loop: boolean;
  /** Unlabeled `break` binds to a loop OR a switch; labeled blocks are
   * skipped. */
  breakable: boolean;
}

export function resolvesWithin(kind: "break" | "continue", label: string | undefined, scopes: JumpScope[]): boolean {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const s = scopes[i]!;
    if (label !== undefined) {
      if (!s.labels.includes(label)) continue;
      if (kind === "break") return true;
      if (s.loop) return true;
      continue;
    }
    if (kind === "break" && s.breakable) return true;
    if (kind === "continue" && s.loop) return true;
  }
  return false;
}

export function scopeFor(s: IrStmt): JumpScope | null {
  switch (s.kind) {
    case "while":
    case "doWhile":
    case "for":
    case "forOf":
      return { labels: s.labels ?? [], loop: true, breakable: true };
    case "switch":
      return { labels: s.labels ?? [], loop: false, breakable: true };
    case "block":
      return { labels: s.labels ?? [], loop: false, breakable: false };
    default:
      return null;
  }
}

/** True when some break/continue inside `s` binds to a construct OUTSIDE
 * it. Such a statement cannot be kept verbatim inside a dispatch state:
 * the jump would retarget at the state machine's own loop and switch. */
export function escapes(s: IrStmt): boolean {
  const walkList = (body: IrStmt[], scopes: JumpScope[]): boolean =>
    body.some((st) => walk(st, scopes));
  const walk = (st: IrStmt, outer: JumpScope[]): boolean => {
    if (st.kind === "break" || st.kind === "continue") {
      return !resolvesWithin(st.kind, st.label, outer);
    }
    const own = scopeFor(st);
    const scopes = own === null ? outer : [...outer, own];
    switch (st.kind) {
      case "if":
        return walkList(st.then, scopes) || (st.else_ !== null && walkList(st.else_, scopes));
      case "while":
      case "doWhile":
      case "block":
      case "forOf":
        return walkList(st.body, scopes);
      case "for":
        return walkList(st.body, scopes);
      case "switch":
        return st.cases.some((c) => walkList(c.body, scopes));
      case "tryCatch":
        return (
          walkList(st.tryBody, scopes) ||
          (st.catchBody !== null && walkList(st.catchBody, scopes)) ||
          (st.finallyBody !== null && walkList(st.finallyBody, scopes))
        );
      default:
        return false;
    }
  };
  return walk(s, []);
}
