/* Modules a program both declares and implements (GH #1107):
 *
 *   api.d.ts       declare module "@x/math" { export const vec3: { … } }
 *   math.ts        import type * as M from "@x/math";
 *                  export const vec3: typeof M.vec3 = { … };
 *   tsconfig.json  "paths": { "@x/math": ["./math.ts"] }
 *   main.ts        import { vec3 } from "@x/math";
 *
 * The checker takes the block for the import, not the file `paths` leads to:
 * types are the block's for every importer. The module that runs is the file
 * (SEMANTICS.md S130). This module says which file implements a module
 * (implementingFile), and links each value export of the block to the file's
 * export of the same name (ExportLinks), so that a use of the first reads the
 * second. Whether the two fit is judged in lowering/implemented-exports.ts.
 *
 * Only exports the program uses are linked and judged: a gap nobody asks for
 * changes nothing at run time. */
import { isBuiltin } from "node:module";
import * as ts from "./ts7/adapter.js";
import { devResolve, leadsNowhere } from "./dev-resolve.js";
import { resolveProjectImport } from "./resolve.js";
import { libHost } from "./lib-host.js";
import { isCjsJsFile, isJsSourceFile } from "./program/module-forms.js";

type Sym = ts.Symbol;

/** The `declare module "name"` declarations of `sf`. */
export const blocksOf = (sf: ts.SourceFile, name: string): ts.ModuleDeclaration[] =>
  sf.statements.filter((s): s is ts.ModuleDeclaration => ts.isModuleDeclaration(s) && ts.isStringLiteral(s.name) && s.name.text === name);

/** The specifier `s` imports or re-exports from, `type` ones included. */
const specifierOf = (s: ts.Statement): string | null => {
  if (!ts.isImportDeclaration(s) && !ts.isExportDeclaration(s)) return null;
  const spec = s.moduleSpecifier;
  return spec !== undefined && ts.isStringLiteral(spec) ? spec.text : null;
};

/** May the exports of `block` be linked by their names? Not where it takes
 * them from another module, is one value (`export =`), or has no body. */
function namesItsOwnExports(block: ts.ModuleDeclaration): boolean {
  const body = block.body;
  if (body === undefined || !ts.isModuleBlock(body)) return false;
  return !body.statements.some((s) =>
    (ts.isExportDeclaration(s) && s.moduleSpecifier !== undefined) ||
    (ts.isExportAssignment(s) && s.isExportEquals === true) ||
    ts.isImportEqualsDeclaration(s));
}

/** Is `s` gone when the program runs, `import type` or `export type`? */
const isTypesOnly = (s: ts.ImportDeclaration | ts.ExportDeclaration): boolean =>
  ts.isExportDeclaration(s) ? s.isTypeOnly : s.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword;

/** The TypeScript file of the program that implements module `name`, declared
 * by `blocks` of the program's own scripts: the one the tsconfig `paths` of
 * every importer lead to. A file that asks for types only, and for which the
 * name leads nowhere, is no such importer (dev-graph.ts). Null where there is
 * none, or where the program asks for the module by `import()`, `require` or
 * `import x = require`. */
export function implementingFile(program: ts.Program, name: string, blocks: readonly ts.ModuleDeclaration[]): ts.SourceFile | null {
  // Without a profile, a library's blocks are the host's modules.
  if (libHost()?.isHostModule(name, program) === true) return null;
  if (blocks.length === 0 || !blocks.every(namesItsOwnExports)) return null;
  let file: string | null = null;
  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    let asks = false;
    let typesOnly = true;
    let other = false;
    ts.walkPreorder(sf, (n) => {
      if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
        if (specifierOf(n) === name) {
          asks = true;
          typesOnly &&= isTypesOnly(n);
        }
        return "skip";
      }
      if (ts.isCallExpression(n) || ts.isExternalModuleReference(n)) {
        const arg = ts.isCallExpression(n) ? n.arguments[0] : n.expression;
        if (arg !== undefined && ts.isStringLiteralLike(arg) && arg.text === name && (!ts.isCallExpression(n) || loadsModule(n))) other = true;
      }
      return undefined;
    });
    if (other) return null;
    if (!asks) continue;
    const found = devResolve(sf.fileName, name);
    if (found === null && typesOnly && resolveProjectImport(sf.fileName, name) === null && leadsNowhere(sf.fileName, name)) continue;
    if (found === null || found.rule !== "paths" || (file !== null && file !== found.file)) return null;
    file = found.file;
  }
  const sf = file === null ? undefined : program.getSourceFile(file);
  if (sf === undefined || sf.isDeclarationFile || isJsSourceFile(sf) || isCjsJsFile(sf) || !/\.m?tsx?$/.test(sf.fileName)) return null;
  return ts.isExternalModule(sf) ? sf : null;
}

const loadsModule = (n: ts.CallExpression): boolean =>
  n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require");

/** One value export of a block that the program uses. */
export interface UsedExport {
  readonly module: string;
  readonly name: string;
  readonly file: ts.SourceFile;
  /** The block's export, as exported, and the declaration it names. */
  readonly declared: Sym;
  readonly declaredValue: Sym;
  /** The file's export of that name, as exported, and the declaration it
   * names; null where the file exports no such value. */
  readonly made: Sym | null;
  readonly madeValue: Sym | null;
  /** Where the file exports under that name what no code of the program makes,
   * a value of a Node builtin or a package: is it the "same" export of a
   * builtin that the block names, or an "other"? Then `made` is null too, and
   * a use reads what the block names. */
  readonly outside: "same" | "other" | null;
  /** Is what importers read fixed when the export is made (`export default
   * x` copies `x`)? */
  readonly copied: boolean;
  /** The first use. */
  readonly use: ts.Node;
}

/** A use of a whole module object that holds an export of a block: Node's
 * object has every export of the file, the block's type only its own. */
export interface ObjectUse {
  readonly module: string;
  readonly at: ts.Node;
}

type Known = Omit<UsedExport, "use">;

/** The links of one program (one checker: the narrowing overlay's program
 * has symbols of its own). Built while no redirect is installed. */
export class ExportLinks {
  /** The block's symbols (as exported, and what they name) of used exports. */
  private readonly links = new Map<Sym, UsedExport>();
  /** Each block, and the module that runs for it. */
  private readonly modules = new Map<ts.Node, Sym>();
  private readonly known = new Map<Sym, Known>();
  private readonly byDeclared = new Map<Sym, UsedExport>();
  /** Every value export of a block, and the file's export of the name. */
  private readonly exportOf = new Map<Sym, Sym | undefined>();
  private readonly holders = new Map<Sym, string | null>();
  readonly objectUses: ObjectUse[] = [];

  constructor(private readonly program: ts.Program, implemented: ReadonlyMap<string, ts.SourceFile>) {
    const blocks = [...implemented].map(([module, file]) => ({ module, file, ...this.exportsOf(module, file) }));
    for (const b of blocks) this.learn(b.module, b.file, b.blocks, b.declared);
    if (this.known.size === 0) return;
    const files = program.getSourceFiles().filter((sf) => !sf.isDeclarationFile);
    const spellings = new Set<string>();
    for (const sf of files) {
      ts.walkPreorder(sf, (n) => {
        if ((ts.isNamespaceImport(n) || ts.isNamespaceExport(n) || ts.isImportSpecifier(n) || ts.isExportSpecifier(n)) && n.name !== undefined) spellings.add(n.name.text);
      });
    }
    for (const sf of files) this.scan(sf, spellings);
  }

  get used(): readonly UsedExport[] {
    return [...this.byDeclared.values()];
  }

  /** The value exports of `module`'s blocks; exportOf gets the file's. */
  private exportsOf(module: string, file: ts.SourceFile): { blocks: ts.ModuleDeclaration[]; declared: Sym[] } {
    const checker = this.program.getTypeChecker();
    const blocks = this.program.getSourceFiles().flatMap((sf) => (sf.isDeclarationFile ? blocksOf(sf, module) : []));
    const declaredModule = checker.getSymbolAtLocation(blocks[0]!.name);
    const madeModule = checker.getSymbolAtLocation(file);
    if (declaredModule === undefined || madeModule === undefined) return { blocks, declared: [] };
    for (const b of blocks) this.modules.set(b, madeModule);
    const exports = new Map(checker.raw.getExportsOfModule(madeModule).map((s) => [s.name, s]));
    const declared = checker.raw.getExportsOfModule(declaredModule).filter((s) => (this.named(s).flags & ts.SymbolFlags.Value) !== 0);
    for (const s of declared) this.exportOf.set(s, exports.get(s.name));
    return { blocks, declared };
  }

  private named(s: Sym): Sym {
    return s.flags & ts.SymbolFlags.Alias ? this.program.getTypeChecker().rawGetAliasedSymbol(s) : s;
  }

  /** Pairs the exports of a block with the values the file gives them. */
  private learn(module: string, file: ts.SourceFile, blocks: readonly ts.ModuleDeclaration[], exports: readonly Sym[]): void {
    const checker = this.program.getTypeChecker();
    const named = new Set<Sym>();
    for (const declared of exports) {
      const declaredValue = this.named(declared);
      const found = this.valueChain(declared);
      const chain = typeof found === "string" ? null : found;
      const e: Known = {
        module, name: declared.name, file, declared, declaredValue,
        made: chain?.[0] ?? null,
        madeValue: chain?.at(-1) ?? null,
        outside: typeof found === "string" ? found : null,
        copied: chain !== null && chain.some((s) => checker.rawDeclarationsOf(s).some((d) => ts.isExportAssignment(d))),
      };
      this.known.set(declared, e);
      if (declaredValue === declared) continue;
      // What a declaration with two exported names stands for in the file is
      // known only from the name. One of another module is that module's.
      const here = checker.rawDeclarationsOf(declaredValue).every((d) => blocks.some((b) => within(d, b)));
      if (named.has(declaredValue)) this.known.delete(declaredValue);
      else if (here && !this.known.has(declaredValue)) this.known.set(declaredValue, e);
      named.add(declaredValue);
    }
  }

  /** The alias chain of the file's export for `declared`, through other
   * implemented modules, down to a value the program's code makes; null where
   * Node has no such export: type-only on the way, only declared, or leading
   * back to itself. "same" and "other" (UsedExport.outside): it leads to a
   * value declared in a declaration file. */
  private valueChain(declared: Sym): Sym[] | "same" | "other" | null {
    const checker = this.program.getTypeChecker();
    const chain: Sym[] = [];
    for (let at: Sym | null = declared; at !== null; at = checker.rawGetImmediateAliasedSymbol(at)) {
      const met = new Set<Sym>();
      while (this.exportOf.has(at)) {
        const made: Sym | undefined = this.exportOf.get(at);
        if (made === undefined || met.has(at)) return null;
        met.add(at);
        at = made;
      }
      if (chain.includes(at)) return null;
      chain.push(at);
    }
    const typeOnly = (d: ts.Node): boolean =>
      ts.isImportSpecifier(d) ? d.isTypeOnly || typeOnly(d.parent.parent)
      : ts.isExportSpecifier(d) ? d.isTypeOnly || typeOnly(d.parent.parent)
      : ts.isExportDeclaration(d) ? d.isTypeOnly
      : ts.isNamespaceImport(d) ? typeOnly(d.parent)
      : ts.isImportClause(d) && d.phaseModifier === ts.SyntaxKind.TypeKeyword;
    if (chain.some((s) => checker.rawDeclarationsOf(s).some(typeOnly))) return null;
    const end = chain.at(-1)!;
    if (!(end.flags & ts.SymbolFlags.Value)) return null;
    const decls = checker.rawDeclarationsOf(end);
    if (decls.length > 0 && decls.every((d) => d.getSourceFile().isDeclarationFile)) {
      const asked = this.builtinExport(chain);
      return asked !== null && asked === this.builtinExport(checker.rawAliasChain(declared)) ? "same" : "other";
    }
    return decls.some((d) => !d.getSourceFile().isDeclarationFile && !declaredOnly(d)) ? chain : null;
  }

  /** The builtin's export that the program's code asks for by name on the way
   * down `chain`, as "path sep"; null where it asks for none. The symbol does
   * not tell: "path/win32" and "path/posix" share theirs. */
  private builtinExport(chain: readonly Sym[]): string | null {
    for (const s of chain) {
      for (const d of this.program.getTypeChecker().rawDeclarationsOf(s)) {
        const from = ts.isImportSpecifier(d) ? d.parent.parent.parent : ts.isExportSpecifier(d) || ts.isImportClause(d) ? d.parent : null;
        const statement = from !== null && ts.isNamedExports(from) ? from.parent : from;
        const spec = statement !== null && (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) ? specifierOf(statement) : null;
        if (spec === null || !isBuiltin(spec)) continue;
        const name = ts.isImportSpecifier(d) || ts.isExportSpecifier(d) ? (d.propertyName ?? d.name).text : "default";
        return `${spec.replace(/^node:/, "")} ${name}`;
      }
    }
    return null;
  }

  /** Is `s` an export of a block, or an alias of one? Then it is used. */
  private note(s: Sym | undefined, use: ts.Node): void {
    if (s === undefined) return;
    for (const at of this.program.getTypeChecker().rawAliasChain(s)) {
      const e = this.known.get(at);
      if (e === undefined) continue;
      let used = this.byDeclared.get(e.declared);
      if (used === undefined) this.byDeclared.set(e.declared, (used = { ...e, use }));
      this.links.set(at, used);
      this.links.set(e.declared, used);
      return;
    }
  }

  /** The module of a block an export of which the module object `s` holds. */
  private heldModule(s: Sym | undefined): string | null {
    if (s === undefined) return null;
    const checker = this.program.getTypeChecker();
    const end = checker.rawAliasChain(s).at(-1)!;
    if (!(end.flags & ts.SymbolFlags.ValueModule)) return null;
    let held = this.holders.get(end);
    if (held === undefined) {
      held = null;
      for (const e of checker.raw.getExportsOfModule(end)) {
        held ??= checker.rawAliasChain(e).map((x) => this.known.get(x)?.module).find((m) => m !== undefined) ?? null;
      }
      this.holders.set(end, held);
    }
    return held;
  }

  /** Every place of `sf` that can name an export of a block as a value: an
   * import, a re-export, a member of a namespace; and every use of such a
   * namespace as an object. */
  private scan(sf: ts.SourceFile, spellings: ReadonlySet<string>): void {
    const checker = this.program.getTypeChecker();
    ts.walkPreorder(sf, (n) => {
      if (ts.isImportDeclaration(n)) {
        const clause = n.importClause;
        if (clause === undefined || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return "skip";
        if (clause.name !== undefined) this.note(checker.getSymbolAtLocation(clause.name), clause.name);
        const names = clause.namedBindings;
        if (names !== undefined && ts.isNamedImports(names)) {
          for (const el of names.elements) if (!el.isTypeOnly) this.note(checker.getSymbolAtLocation(el.name), el);
        }
        return "skip";
      }
      if (ts.isExportDeclaration(n)) {
        if (n.isTypeOnly || n.exportClause === undefined || !ts.isNamedExports(n.exportClause)) return "skip";
        for (const el of n.exportClause.elements) {
          if (el.isTypeOnly) continue;
          this.note(checker.getSymbolAtLocation(el.name), el);
          this.note(checker.getSymbolAtLocation(el.propertyName ?? el.name), el);
        }
        return "skip";
      }
      if (ts.isImportEqualsDeclaration(n) && !n.isTypeOnly) this.note(checker.getSymbolAtLocation(n.name), n);
      if (ts.isPropertyAccessExpression(n)) this.note(checker.getSymbolAtLocation(n.name), n.name);
      if (ts.isIdentifier(n) && spellings.has(n.text)) this.noteObject(n);
      return undefined;
    });
  }

  private noteObject(id: ts.Identifier): void {
    const p = id.parent;
    const member = (ts.isPropertyAccessExpression(p) && p.name === id) || (ts.isQualifiedName(p) && p.right === id);
    const whole: ts.Node = member ? p : id;
    const up = whole.parent;
    // `M.f`, and names in types.
    if (ts.isPropertyAccessExpression(up) && up.expression === whole) return;
    if (ts.isQualifiedName(up) || ts.isTypeQueryNode(up) || ts.isTypeReferenceNode(up)) return;
    const checker = this.program.getTypeChecker();
    const module = this.heldModule(ts.isShorthandPropertyAssignment(p) && p.name === id
      ? checker.getShorthandAssignmentValueSymbol(p)
      : checker.getSymbolAtLocation(id));
    if (module !== null) this.objectUses.push({ module, at: whole });
  }

  /** The export of the file that `s`, an export of a block or what it names,
   * stands for; null for any other symbol. */
  exportFor(s: Sym): Sym | null {
    return this.links.get(s)?.made ?? null;
  }

  /** Is `s` a used export of a block (or what it names), which
   * implemented-exports.ts compares with the file's? */
  compares(s: Sym): boolean {
    return this.links.has(s);
  }

  /** The module that runs for the module symbol `s` of a block, or null.
   * Found by the block: where a module has a default export, the checker
   * gives each `import * as` a copy of its symbol. */
  moduleFor(s: Sym): Sym | null {
    if (!(s.flags & ts.SymbolFlags.ValueModule) || this.modules.size === 0) return null;
    for (const d of this.program.getTypeChecker().rawDeclarationsOf(s)) {
      const module = this.modules.get(d);
      if (module !== undefined) return module;
    }
    return null;
  }
}

const within = (n: ts.Node, outer: ts.Node): boolean => {
  for (let at: ts.Node | undefined = n; at !== undefined; at = at.parent) if (at === outer) return true;
  return false;
};

/** `declare const v`, `declare function f()`: no code makes the value. */
function declaredOnly(d: ts.Node): boolean {
  const holder = ts.isVariableDeclaration(d) ? d.parent.parent : d;
  return ts.canHaveModifiers(holder) && (ts.getModifiers(holder) ?? []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);
}
