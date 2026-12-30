/* Which `declare module "x" { … }` blocks of a program's own .d.ts files
 * describe a module the program itself implements (GH #1106): a library
 * writes its API as such a block and its values in TypeScript
 * (`export const vec3: typeof M.vec3 = …`).
 *
 * Module `x` is the program's own when no value of it can enter under that
 * name:
 *   - every declaration file with a block for it is the program's
 *     (program-dts.ts) and a script. In a file with imports or exports the
 *     block augments a module that exists elsewhere;
 *   - its name is one module's, not a pattern (`*.css`), and not a Node
 *     module, not a host module of the library's profile, and not a name that
 *     leads to code: a package, a project import, a tsconfig path. One kind
 *     of code is the program's all the same, see below;
 *   - nothing in the program requests it at run time: no import, re-export,
 *     `import()`, `require` or `import x = require` but the type-only ones
 *     Node never sees: `import type …` and `export type … from`. Any other is
 *     a request even where only types are used, also with `type` on each name:
 *     type stripping leaves `import {} from "x"` of `import { type T } from "x"`.
 * A library built without a profile has a host module for every block of its
 * .d.ts files, but takes from the host only what it imports: the last point
 * covers it. A specifier computed at run time names no code either (second
 * point), so Node rejects such a request too.
 *
 * A FILE OF THE PROGRAM (GH #1107). A tsconfig path may lead from the name to
 * one of the program's own TypeScript files, the one that makes the values
 * (`"paths": { "@x/math": ["./math.ts"] }`), not to one of an installed package
 * or of a workspace package that Node runs as built. The other points hold as
 * above.
 * The types are the block's, as they are for the checker, which never looks
 * into the file for that name. What the file exports may differ from the block
 * without harm: its values come in under the file's own name, with its types.
 * One point is stricter here. For the first kind a specifier computed at run
 * time names no code; here it can name this file. So nothing in the program
 * may load modules by a name that can't be read off the code: it doesn't
 * request `node:module` (createRequire), and it uses CommonJS's `require` and
 * `module` only as `require("a plain string")` and `module.exports`
 * (loadsUnread). Where the program declares the two itself (`declare const
 * require: any`), it doesn't use them at all. No value would come in that way
 * either, but these compile to a throw, which a `catch` can hide: the program
 * would go on without the file where Node loads it.
 * The other ways end the program by name, inside a `try` too: a computed
 * `import()` (SC2012; the types are safe only as long as it has no compiled
 * form) and `import.meta.resolve` (S139). `eval` and `Function` throw what
 * Node throws with code from strings turned off (S132).
 * It is a kind of its own ("file" below) with a switch of its own: programs
 * that build with the types of the first kind may change with these.
 *
 * LINKED (`links`). In a lowering that has the lift "module implemented by a
 * file" (implemented-modules.ts, GH #1107) a module with such a file is the
 * program's own whether its values are requested or not: an importer's use
 * reads the file's export. The file is the one every importer's tsconfig leads
 * to, there; "file" above goes by the folders of the blocks, and takes blocks
 * that can't be linked by their names (`export … from`, `export =`) and a .cts
 * file. So "file" is asked only for a module without a link. The point about
 * names that can't be read off the code holds for both: a link gives a value to
 * an import, not to a `require` the code hides. In any other lowering the
 * points above decide, as if there were no link.
 *
 * Whether a lowering takes those types as the program's is decided per
 * program (lowering/lowering-rounds.ts). With the embedded engine
 * (--dynamic) they are the engine's, as before. */
import { builtinModules } from "node:module";
import * as ts from "../ts7/adapter.js";
import { devResolve, realpathSafe } from "../dev-resolve.js";
import { blocksOf, implementingFile as linkedFile } from "../implemented-modules.js";
import { libHost } from "../lib-host.js";
import { probeNodeImportRefusal } from "../npm.js";
import { erasedTypeOnlyImport, erasedTypeOnlyReexport, forEachRuntimeRequest, isJsSourceFile, requireSpecOf7 } from "../program/module-forms.js";
import { declLeavesBinding } from "../program/strip-model.js";
import { isDeclarationName, valueSymbolAt } from "../narrowing/syntax.js";
import { isNodeModulesPath, resolveProjectImport } from "../resolve.js";
import { canonicalBuiltinModule, isRelativeSpecifier, workspacePackageOfPath } from "../shared.js";

const NODE_MODULES: ReadonlySet<string> = new Set(builtinModules);

/** Does `name`, requested from `fromFile`, lead to a package or a file? */
function leadsToCode(fromFile: string, name: string): boolean {
  if (resolveProjectImport(fromFile, name) !== null) return true;
  // Only "no such package" says no: a package that refuses the name, or
  // whose file is missing, is one all the same.
  const refusal = probeNodeImportRefusal(fromFile, name);
  return refusal === null || refusal.code !== "ERR_MODULE_NOT_FOUND" || refusal.url !== undefined;
}

/** The program's own TypeScript file that a tsconfig path says implements
 * `name`, for `fromFile`, or null (the header). */
function implementingFile(program: ts.Program, fromFile: string, name: string): string | null {
  const dev = devResolve(fromFile, name);
  if (dev === null || dev.rule !== "paths") return null;
  // (A symlink may lead there; Node goes by the real path.)
  const real = realpathSafe(dev.file);
  if (isNodeModulesPath(real) || workspacePackageOfPath(real) !== null) return null;
  // (A .tsx file is in no program: the checker takes none.)
  return program.getSourceFile(dev.file)?.isDeclarationFile === false && /\.[mc]?ts$/.test(dev.file) ? dev.file : null;
}

/** Whose a module is (the header): the program's, with no code of that name
 * ("own") or with a file of its own at that name ("file"), or neither. */
type Whose = "own" | "file" | "foreign";

/** The module of an import or re-export with `type` on each of its names,
 * which Node still requests (the header); forEachRuntimeRequest leaves it
 * out, as the module graph does. */
function emptiedRequest(s: ts.Statement): string | null {
  const emptied = ts.isImportDeclaration(s)
    ? erasedTypeOnlyImport(s) && s.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword
    : ts.isExportDeclaration(s) && !s.isTypeOnly && erasedTypeOnlyReexport(s);
  if (!emptied) return null;
  const spec = (s as ts.ImportDeclaration | ts.ExportDeclaration).moduleSpecifier;
  return spec !== undefined && ts.isStringLiteral(spec) ? spec.text : null;
}

/** Is `d` a binding of the program's own? Not a `var` at the top of a file,
 * which in CommonJS is the same variable as Node's; and the checker gives a
 * CommonJS file's `module` the file as its declaration. */
function ownBinding(d: ts.Node): boolean {
  if (ts.isSourceFile(d) || !declLeavesBinding(d)) return false;
  if (!(ts.isVariableDeclaration(d) || ts.isBindingElement(d)) || (ts.getCombinedNodeFlags(d) & ts.NodeFlags.BlockScoped) !== 0) return true;
  let at: ts.Node | undefined = d.parent;
  while (at !== undefined && !ts.isFunctionLike(at)) at = at.parent;
  return at !== undefined;
}

/** Is `id` a use of CommonJS's own `require` or `module` that may load a
 * module by a name the code doesn't show (the header)? */
function loadsUnread(checker: ts.TypeChecker, id: ts.Identifier): boolean {
  const p = id.parent;
  // `import r = require.main` reads the left end of the dotted name. (An
  // `export { require }` makes the file an ES module, where Node has neither.)
  if (ts.isQualifiedName(p) ? p.left !== id : isDeclarationName(id)) return false;
  const symbol = valueSymbolAt(checker, id);
  const declared = symbol === undefined ? [] : checker.declarationsOf(symbol);
  if (declared.some(ownBinding)) return false;
  const plain = id.text === "require" ? requireSpecOf7(p) !== null : ts.isPropertyAccessExpression(p) && p.name.text === "exports";
  const byProgram = declared.some((d) => !isNodeModulesPath(d.getSourceFile().fileName));
  return !plain || (byProgram && !isJsSourceFile(id.getSourceFile()));
}

/** Has the code of `sf` such a use? */
function hasUnreadLoad(checker: ts.TypeChecker, sf: ts.SourceFile): boolean {
  let found = false;
  ts.walkPreorder(sf, (n) => {
    // (Types: Node never sees them.)
    if (ts.isTypeQueryNode(n) || ts.isTypeReferenceNode(n)) return "skip";
    if (ts.isIdentifier(n) && (n.text === "require" || n.text === "module")) found = loadsUnread(checker, n);
    return found ? "stop" : undefined;
  });
  return found;
}

export class OwnModules {
  /** Did this lowering ask about a type of an own module? */
  found = false;
  /** The same for a module that a file of the program implements. */
  foundFile = false;
  /** While the first lowering may still stop at a refusal: is such a refusal
   * one of the build (lowering/own-module-types.ts)? */
  mayStop: (() => boolean) | null = null;

  /** `on`: are the types of own modules the program's, or only noted? `files`:
   * the same for modules that a file of the program implements. `links`: those
   * whose exports this lowering links to their files, by name; their types go
   * with `on`. `known`: what the program's files say, the same for every
   * lowering. */
  constructor(
    private readonly program: ts.Program,
    readonly on: boolean,
    readonly files = false,
    readonly links: ReadonlyMap<string, ts.SourceFile> = new Map(),
    private readonly known: { readonly answers: Map<string, Whose>; requested: Set<string> | null; unread: boolean | null } = { answers: new Map(), requested: null, unread: null },
  ) {}

  /** The same modules, for another lowering. `apart`: what that meets is not
   * said here (`metFile`). */
  again(on: boolean, files: boolean, links?: ReadonlyMap<string, ts.SourceFile>, apart = false): OwnModules {
    return new OwnModules(this.program, on, files, links, apart ? { ...this.known, answers: new Map(this.known.answers) } : this.known);
  }

  /** Has any lowering but those apart met a module that a file of the program
   * implements, one that threw included? */
  get metFile(): boolean {
    return [...this.known.answers.values()].includes("file");
  }

  /** Are the types of the block for module `name` the program's, in this
   * lowering? `ownsFile`: is this declaration file the program's? */
  holds(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    if (this.links.has(name)) {
      this.found = true;
      return this.on;
    }
    const whose = this.whose(name, ownsFile);
    if (whose === "own") this.found = true;
    if (whose === "file") this.foundFile = true;
    return (whose === "own" && this.on) || (whose === "file" && this.files);
  }

  /** Is module `name` the program's own, with no code of that name or with a
   * link to its file? */
  implemented(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    return this.links.has(name) || this.whose(name, ownsFile) === "own";
  }

  /** The modules whose exports can be linked to a file of the program, by name
   * (the header). */
  linkable(ownsFile: (sf: ts.SourceFile) => boolean): ReadonlyMap<string, ts.SourceFile> {
    const names = new Set<string>();
    for (const sf of this.program.getSourceFiles()) {
      if (!sf.isDeclarationFile || !ownsFile(sf)) continue;
      for (const s of sf.statements) if (ts.isModuleDeclaration(s) && ts.isStringLiteral(s.name)) names.add(s.name.text);
    }
    const links = new Map<string, ts.SourceFile>();
    for (const name of names) {
      const declaring = this.declaringFiles(name, ownsFile);
      const file = declaring === null ? null : linkedFile(this.program, name, declaring.flatMap((sf) => blocksOf(sf, name)));
      if (file !== null) links.set(name, file);
    }
    return links.size > 0 && this.unread() ? new Map() : links;
  }

  private whose(name: string, ownsFile: (sf: ts.SourceFile) => boolean): Whose {
    let whose = this.known.answers.get(name);
    if (whose === undefined) {
      whose = this.classify(name, ownsFile);
      this.known.answers.set(name, whose);
    }
    return whose;
  }

  /** Whose module `name` is, by the header's points. */
  private classify(name: string, ownsFile: (sf: ts.SourceFile) => boolean): Whose {
    const blocks = this.declaringFiles(name, ownsFile);
    if (blocks === null) return "foreign";
    if (this.requests().has(name)) return "foreign";
    if (!blocks.some((sf) => leadsToCode(sf.fileName, name))) return "own";
    // Each block's file may have a tsconfig of its own.
    const made = new Set(blocks.map((sf) => implementingFile(this.program, sf.fileName, name)));
    return made.size === 1 && !made.has(null) && !this.unread() ? "file" : "foreign";
  }

  /** The declaration files with a block for `name`, or null where the name or
   * one of them says that the module is not the program's (the header). */
  private declaringFiles(name: string, ownsFile: (sf: ts.SourceFile) => boolean): ts.SourceFile[] | null {
    if (name.includes("*") || isRelativeSpecifier(name) || /^(?:node|tsinter):/.test(name)) return null;
    if (NODE_MODULES.has(name) || canonicalBuiltinModule(name) !== null) return null;
    if (libHost()?.profile?.imports.has(name) === true) return null;
    const files = this.program.getSourceFiles().filter((sf) => sf.isDeclarationFile && blocksOf(sf, name).length > 0);
    return files.every((sf) => ownsFile(sf) && !ts.isExternalModule(sf)) ? files : null;
  }

  /** Can the program's code load a module by a name it doesn't show (the
   * header)? */
  private unread(): boolean {
    if (this.known.unread === null) {
      const checker = this.program.getTypeChecker();
      const requests = this.requests();
      this.known.unread = requests.has("module") || requests.has("node:module") ||
        this.program.getSourceFiles().some((sf) => !sf.isDeclarationFile && hasUnreadLoad(checker, sf));
    }
    return this.known.unread;
  }

  /** The specifiers the program's code requests at run time. */
  private requests(): ReadonlySet<string> {
    if (this.known.requested === null) {
      const out = new Set<string>();
      for (const sf of this.program.getSourceFiles()) {
        if (sf.isDeclarationFile) continue;
        forEachRuntimeRequest(sf, (spec) => out.add(spec.text));
        for (const s of sf.statements) {
          const spec = emptiedRequest(s);
          if (spec !== null) out.add(spec);
        }
      }
      this.known.requested = out;
    }
    return this.known.requested;
  }
}
