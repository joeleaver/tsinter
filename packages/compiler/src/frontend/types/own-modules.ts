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
 * (A computed `import(name)` could load the file under this one. It has no
 * compiled form; the types are safe only as long as it has none.)
 * It is a kind of its own ("file" below) with a switch of its own: programs
 * that build with the types of the first kind may change with these.
 *
 * Whether a lowering takes those types as the program's is decided per
 * program (lowering/lowering-rounds.ts). With the embedded engine
 * (--dynamic) they are the engine's, as before. */
import { builtinModules } from "node:module";
import * as ts from "../ts7/adapter.js";
import { devResolve } from "../dev-resolve.js";
import { libHost } from "../lib-host.js";
import { probeNodeImportRefusal } from "../npm.js";
import { erasedTypeOnlyImport, erasedTypeOnlyReexport, forEachRuntimeRequest } from "../program/module-forms.js";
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
  if (isNodeModulesPath(dev.file) || workspacePackageOfPath(dev.file) !== null) return null;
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

export class OwnModules {
  /** Did this lowering ask about a type of an own module? */
  found = false;
  /** The same for a module that a file of the program implements. */
  foundFile = false;
  /** While the first lowering may still stop at a refusal: is such a refusal
   * one of the build (lowering/own-module-types.ts)? */
  mayStop: (() => boolean) | null = null;

  /** `on`: are the types of own modules the program's, or only noted? `files`:
   * the same for modules that a file of the program implements. `known`: what
   * the program's files say, the same for every lowering. */
  constructor(
    private readonly program: ts.Program,
    readonly on: boolean,
    readonly files = false,
    private readonly known: { readonly answers: Map<string, Whose>; requested: Set<string> | null } = { answers: new Map(), requested: null },
  ) {}

  /** The same modules, for another lowering. */
  again(on: boolean, files: boolean): OwnModules {
    return new OwnModules(this.program, on, files, this.known);
  }

  /** Has any lowering met a module that a file of the program implements, one
   * that threw included? */
  get metFile(): boolean {
    return [...this.known.answers.values()].includes("file");
  }

  /** Are the types of the block for module `name` the program's, in this
   * lowering? `ownsFile`: is this declaration file the program's? */
  holds(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    const whose = this.whose(name, ownsFile);
    if (whose === "own") this.found = true;
    if (whose === "file") this.foundFile = true;
    return (whose === "own" && this.on) || (whose === "file" && this.files);
  }

  /** Is module `name` the program's own, with no code of that name? */
  implemented(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    return this.whose(name, ownsFile) === "own";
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
    if (name.includes("*") || isRelativeSpecifier(name) || /^(?:node|tsinter):/.test(name)) return "foreign";
    if (NODE_MODULES.has(name) || canonicalBuiltinModule(name) !== null) return "foreign";
    if (libHost()?.profile?.imports.has(name) === true) return "foreign";
    const blocks = this.program.getSourceFiles().filter((sf) => sf.isDeclarationFile && blocksOf(sf, name).length > 0);
    if (!blocks.every((sf) => ownsFile(sf) && !ts.isExternalModule(sf))) return "foreign";
    if (this.requests().has(name)) return "foreign";
    if (!blocks.some((sf) => leadsToCode(sf.fileName, name))) return "own";
    // Each block's file may have a tsconfig of its own.
    const made = new Set(blocks.map((sf) => implementingFile(this.program, sf.fileName, name)));
    return made.size === 1 && !made.has(null) ? "file" : "foreign";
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

/** The `declare module "name"` declarations of `sf`. */
const blocksOf = (sf: ts.SourceFile, name: string): ts.ModuleDeclaration[] =>
  sf.statements.filter((s): s is ts.ModuleDeclaration => ts.isModuleDeclaration(s) && ts.isStringLiteral(s.name) && s.name.text === name);
