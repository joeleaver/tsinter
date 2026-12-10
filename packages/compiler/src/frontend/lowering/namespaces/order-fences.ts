/* The namespace source-order fences: a use in init-executing position
 * above an `import x = N.y` alias or the alias above its target, a
 * qualified member read above its declaration, and a bare reference
 * across the blocks of a merged namespace (Node's transform does not
 * bind exported members across blocks). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";

/** True when `node` executes during module INIT (top-level statement
 * position — namespace bodies included — not inside any function-like
 * body). Class static blocks and field initializers count as init-time:
 * static blocks literally are, and over-fencing an early instance-field
 * read is conservative, never wrong output. */
function initExecutingPosition(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionLike(p)) return false;
    if (ts.isSourceFile(p)) break;
  }
  return true;
}

function earliestSameFileDeclStart(L: Lowerer, sym: ts.Symbol, sf: ts.SourceFile): number {
  let earliest = Infinity;
  for (const d of L.checker.declarationsOf(sym)) {
    if (d.getSourceFile() === sf) earliest = Math.min(earliest, d.getStart());
  }
  return earliest;
}

/** The source-order guard for one import=-alias segment (or a bare alias
 * use): the alias statement captures its target's CURRENT value, so an
 * init-position use above the alias — or an alias above its target — would
 * observe what Node leaves uninitialized. Fences instead of diverging. */
export function fenceEarlyAliasUse(L: Lowerer, ident: ts.Identifier, refNode: ts.Node): void {
  const sym = L.checker.getSymbolAtLocation(ident);
  if (!sym || !(sym.flags & ts.SymbolFlags.Alias)) return;
  const aliasDecl = L.checker.declarationsOf(sym).find(ts.isImportEqualsDeclaration);
  if (!aliasDecl || ts.isExternalModuleReference(aliasDecl.moduleReference)) return;
  if (!initExecutingPosition(refNode)) return;
  const sf = refNode.getSourceFile();
  if (aliasDecl.getSourceFile() !== sf) return; // cross-file: module init order applies
  const aliasStart = aliasDecl.getStart();
  if (refNode.getStart() < aliasStart) {
    L.unsupported(
      "SC1090",
      refNode,
      `reading '${ident.text}' above its \`import ${ident.text} = ...\` alias (Node binds the alias at its statement — this read would observe an uninitialized binding; move it below the alias)`,
    );
  }
  // The alias itself must run AFTER its target exists: a namespace target
  // needs a contributing block above the alias, a value target its
  // declaration.
  const target = L.checker.getAliasedSymbol(sym);
  const targetStart = earliestSameFileDeclStart(L, target, sf);
  if (targetStart !== Infinity && aliasStart < targetStart) {
    L.unsupported(
      "SC1090",
      refNode,
      `the \`import ${ident.text} = ...\` alias above its target's declaration (Node binds the alias at its statement, when the target is still uninitialized; move the alias below the target)`,
    );
  }
}

/** The source-order guard for a qualified namespace-member reference in
 * init-executing position: the member's declaration (and every import=
 * alias segment in the qualifier chain) must precede the reference —
 * Node's namespace bodies run in source order, and `N.x` above the
 * declaring statement observes an uninitialized binding (undefined member
 * reads, TypeErrors on calls) that static resolution cannot reproduce.
 * Function-body references are exempt: they take the module-globals stance
 * the compiler already takes for top-level consts read through early
 * calls. */
export function fenceEarlyNsMemberRef(
  L: Lowerer,
  access: ts.PropertyAccessExpression,
  memberSym: ts.Symbol,
): void {
  if (!initExecutingPosition(access)) return;
  const sf = access.getSourceFile();
  const refStart = access.getStart();
  const memberStart = earliestSameFileDeclStart(L, memberSym, sf);
  if (memberStart !== Infinity && refStart < memberStart) {
    L.unsupported(
      "SC1090",
      access,
      `reading namespace member '${access.name.text}' above its declaration (Node evaluates namespace bodies in source order — this read would observe an uninitialized binding; move it below the declaring block)`,
    );
  }
  // Alias segments in the qualifier chain (`C.a.Origin` where `a` is
  // `import a = A`): each captures its target at ITS statement.
  for (let e: ts.Expression = access.expression; ; ) {
    if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name)) {
      fenceEarlyAliasUse(L, e.name, access);
      e = e.expression;
      continue;
    }
    if (ts.isIdentifier(e)) fenceEarlyAliasUse(L, e, access);
    break;
  }
}

/** The cross-block bare-reference fence. tsc's checker puts every
 * exported member of EVERY block of a merged namespace in scope inside
 * every other block, and tsc's own emit rewrites such bare references to
 * the qualified form — but Node's transform (the oracle) does NOT:
 * a bare `f()` in one block referring to `export function f` in a SIBLING
 * block throws ReferenceError at runtime under
 * `--experimental-transform-types`. Static resolution would silently
 * print what Node crashes on, so those references fence with the fix in
 * the message. References to members of the SAME block or an ENCLOSING
 * namespace's block are lexically bound in the emitted nesting and lower
 * fine; alias bindings (import=/ESM imports) are exempt here — the alias
 * machinery carries its own guards. Called from resolveValueSymbol with
 * the PRE-alias symbol; property NAMES (qualified reads — runtime
 * property lookups, always fine) never reach it. */
export function fenceCrossBlockNsRef(L: Lowerer, ident: ts.Identifier, symbol: ts.Symbol): void {
  if (L.nsBlocks.size === 0 || L.collecting) return;
  if (symbol.flags & ts.SymbolFlags.Alias) return;
  const p = ident.parent;
  if (p !== undefined && ts.isPropertyAccessExpression(p) && p.name === ident) return;
  // The registered blocks enclosing the REFERENCE, innermost first.
  const refBlocks: ts.Node[] = [];
  for (let q: ts.Node | undefined = ident.parent; q !== undefined && !ts.isSourceFile(q); q = q.parent) {
    if (L.nsBlocks.has(q)) refBlocks.push(q);
  }
  for (const d of L.checker.declarationsOf(symbol)) {
    for (let q: ts.Node | undefined = d.parent; q !== undefined && !ts.isSourceFile(q); q = q.parent) {
      if (!L.nsBlocks.has(q)) continue;
      // Declared in a registered block: fine when that block encloses the
      // reference too (same block, or an enclosing namespace's block).
      if (refBlocks.includes(q)) return;
      const nsName = (() => {
        const m = q.parent;
        return m !== undefined && ts.isModuleDeclaration(m) && ts.isIdentifier(m.name) ? m.name.text : "N";
      })();
      L.unsupported(
        "SC1090",
        ident,
        `the bare reference to '${ident.text}' from a different block of the merged namespace (Node's TypeScript transform does not bind exported members across namespace blocks — it throws ReferenceError where tsc's emit would qualify; write ${nsName}.${ident.text})`,
      );
    }
  }
}
