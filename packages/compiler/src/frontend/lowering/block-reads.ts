/* Reads of a value that only a `declare module` block declares, in a program
 * that imports a name past its block (LinkCheck.namesPastBlocks, GH #1230):
 *
 *   api.d.ts   declare module "@x/m" { export const v: number; }
 *   m.ts       export const v = 1; export enum E { A = 2 }
 *   aug.ts     declare module "@x/m" { export enum E { A = 1 } }
 *   main.ts    import { E } from "@x/m"; console.log(E.A);
 *
 * The import links, as m.ts has the name. But the checker answers for the
 * block, and parts of the lowering take its word: an enum member is folded to
 * the block's number, a `typeof` to the block's type, a namespace is looked up
 * as a global. Such a program ended with a (false) SyntaxError before, so none
 * of that was ever seen. Here is the one place that decides about such reads,
 * whatever the value is and however it would be lowered:
 *   - a read the links lead to the file's value (implemented-modules.ts) is
 *     compared with the block in implemented-exports.ts;
 *   - any other in code that is lowered refuses the build.
 * So a lowering without the links refuses each, and one with them those of a
 * module they do not reach (a block for "./m.ts"). A name nobody reads, or only
 * a function nothing calls, is no read, and the program runs as in Node.
 *
 * Programs that build without such an import are not looked at: what they do
 * with a block's value is as old as they are (GH #1151). */
import * as ts from "../ts7/adapter.js";
import { implementedExportDiag } from "../../diagnostics/registry/unsupported.js";
import { exportLinksOf } from "../dts-bridge.js";
import type { ExportLinks } from "../implemented-modules.js";
import { locOf } from "../program.js";
import { isStrippedEsmSource } from "../program/strip-model.js";
import { resolveProjectImport } from "../resolve.js";
import type { Lowerer } from "./lowerer.js";
import { declSymbolOf } from "./modules/file-init.js";

/** Reports each such read (the header). Asked once the signatures of the
 * program's functions are known. */
export function refuseBlockReads(L: Lowerer): void {
  if (!L.namesPastBlocks || L.remainder) return;
  const reads = new BlockReads(L.program, exportLinksOf(L.program));
  for (const sf of L.program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    ts.walkPreorder(sf, (n) => {
      if (runsNothing(n) || isUncalled(L, n)) return "skip";
      const name = ts.isIdentifier(n) ? reads.readAt(n) : ts.isCallExpression(n) ? reads.loadedBy(n) : null;
      if (name !== null) {
        L.pushDiag(implementedExportDiag(
          `the value of '${name}' is declared in a \`declare module\` block and made by the module's own file, and the two are not compared here: reading it is not supported yet`,
          locOf(n)));
      }
      return undefined;
    });
  }
}

/** Types, what only declares, and the imports and exports themselves: whoever
 * reads what they pass on is found where it does. */
function runsNothing(n: ts.Node): boolean {
  if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return true;
  if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return true;
  return ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);
}

/** Is `n` a function of a module that no lowered code reaches? */
function isUncalled(L: Lowerer, n: ts.Node): boolean {
  if (!ts.isFunctionDeclaration(n) || !ts.isSourceFile(n.parent)) return false;
  const symbol = declSymbolOf(L, n);
  const sig = symbol ? L.fnSigsBySymbol.get(symbol) : undefined;
  return sig !== undefined && !L.wantBody(sig.name);
}

class BlockReads {
  /** By the end of an alias chain: is it a block's value, or a module object
   * that holds one? */
  private readonly known = new Map<ts.Symbol, boolean>();
  private readonly checker: ts.TypeChecker;

  constructor(private readonly program: ts.Program, private readonly links: ExportLinks | null) {
    this.checker = program.getTypeChecker();
  }

  /** The name of the block's value that `id` reads, or of the module object
   * with one that it uses as a whole; null for any other name. */
  readAt(id: ts.Identifier): string | null {
    const p = id.parent;
    const s = ts.isShorthandPropertyAssignment(p) && p.name === id
      ? this.checker.getShorthandAssignmentValueSymbol(p)
      : this.checker.getSymbolAtLocation(id);
    if (s === undefined || !this.isBlocks(s)) return null;
    const whole: ts.Node = ts.isPropertyAccessExpression(p) && p.name === id ? p : id;
    // `M.f`: f says it.
    const member = ts.isPropertyAccessExpression(whole.parent) && whole.parent.expression === whole;
    return member && this.isModule(s) ? null : id.text;
  }

  /** The module that `import("…")` or `require("…")` loads, if its object
   * holds a block's value. */
  loadedBy(call: ts.CallExpression): string | null {
    const spec = call.arguments[0];
    const loads = call.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(call.expression) && call.expression.text === "require");
    if (!loads || spec === undefined || !ts.isStringLiteralLike(spec)) return null;
    const s = this.checker.getSymbolAtLocation(spec);
    return s !== undefined && this.isBlocks(s) ? spec.text : null;
  }

  private isModule(s: ts.Symbol): boolean {
    return this.checker.rawDeclarationsOf(this.checker.rawAliasChain(s).at(-1)!).some((d) => ts.isSourceFile(d) || (ts.isModuleDeclaration(d) && ts.isStringLiteral(d.name)));
  }

  private isBlocks(s: ts.Symbol): boolean {
    const chain = this.checker.rawAliasChain(s);
    if (chain.some((x) => this.links?.compares(x) === true)) return false;
    const end = chain.at(-1)!;
    let is = this.known.get(end);
    if (is === undefined) {
      this.known.set(end, false); // an `export * as` can lead back here
      is = this.isModule(end) ? this.checker.raw.getExportsOfModule(end).some((e) => this.isBlocks(e)) : this.isBlockValue(end);
      this.known.set(end, is);
    }
    return is;
  }

  private isBlockValue(s: ts.Symbol): boolean {
    if (!(s.flags & ts.SymbolFlags.Value)) return false;
    const decls = this.checker.rawDeclarationsOf(s);
    return decls.length > 0 && decls.every((d) => {
      const block = blockOf(d);
      return block !== null && this.hasFile(block);
    });
  }

  /** Does the program have the module of `block` as a file? A block in code
   * adds to a module there is; one in a declaration file may describe a
   * package, a builtin or a host's module. */
  private hasFile(block: ts.ModuleDeclaration): boolean {
    const from = block.getSourceFile();
    if (!from.isDeclarationFile) return true;
    const file = resolveProjectImport(from.fileName, (block.name as ts.StringLiteral).text);
    const sf = file === null ? undefined : this.program.getSourceFile(file);
    return sf !== undefined && isStrippedEsmSource(sf);
  }
}

/** The `declare module "…"` block that `d`, a value or a member of an enum,
 * is declared in; null for a declaration of anything else (a property of an
 * interface, a parameter). */
function blockOf(d: ts.Node): ts.ModuleDeclaration | null {
  for (let at = d.parent; at !== undefined; at = at.parent) {
    if (ts.isModuleDeclaration(at) && ts.isStringLiteral(at.name)) return at;
    if (!ts.isModuleDeclaration(at) && !ts.isModuleBlock(at) && !ts.isEnumDeclaration(at) && !ts.isVariableStatement(at) && !ts.isVariableDeclarationList(at)) return null;
  }
  return null;
}
