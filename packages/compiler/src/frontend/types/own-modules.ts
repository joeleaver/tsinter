/* Which `declare module "x" { … }` blocks of a program's own .d.ts files
 * describe a module the program itself implements (GH #1106): a library
 * writes its API as such a block and its values in TypeScript
 * (`export const vec3: typeof M.vec3 = …`).
 *
 * Module `x` is the program's own when no value of it can enter:
 *   - every declaration file with a block for it is the program's
 *     (program-dts.ts) and a script. In a file with imports or exports the
 *     block augments a module that exists elsewhere;
 *   - its name is one module's, not a pattern (`*.css`), and not a Node
 *     module, not a host module of the library's profile, and not a name that
 *     leads to code: a package, a project import, a tsconfig path;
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
 * Whether a lowering takes those types as the program's is decided per
 * program (lowering/lowering-rounds.ts). With the embedded engine
 * (--dynamic) they are the engine's, as before. */
import { builtinModules } from "node:module";
import * as ts from "../ts7/adapter.js";
import { libHost } from "../lib-host.js";
import { probeNodeImportRefusal } from "../npm.js";
import { erasedTypeOnlyImport, erasedTypeOnlyReexport, forEachRuntimeRequest } from "../program/module-forms.js";
import { resolveProjectImport } from "../resolve.js";
import { canonicalBuiltinModule, isRelativeSpecifier } from "../shared.js";

const NODE_MODULES: ReadonlySet<string> = new Set(builtinModules);

/** Does `name`, requested from `fromFile`, lead to a package or a file? */
function leadsToCode(fromFile: string, name: string): boolean {
  if (resolveProjectImport(fromFile, name) !== null) return true;
  // Only "no such package" says no: a package that refuses the name, or
  // whose file is missing, is one all the same.
  const refusal = probeNodeImportRefusal(fromFile, name);
  return refusal === null || refusal.code !== "ERR_MODULE_NOT_FOUND" || refusal.url !== undefined;
}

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
  /** While the first lowering may still stop at a refusal: is such a refusal
   * one of the build (lowering/own-module-types.ts)? */
  mayStop: (() => boolean) | null = null;

  /** `on`: are these modules' types the program's, or only noted? `known`: what
   * the program's files say, the same for every lowering. */
  constructor(
    private readonly program: ts.Program,
    readonly on: boolean,
    private readonly known: { readonly answers: Map<string, boolean>; requested: Set<string> | null } = { answers: new Map(), requested: null },
  ) {}

  /** The same modules, for another lowering. */
  again(on: boolean): OwnModules {
    return new OwnModules(this.program, on, this.known);
  }

  /** Are the types of the block for module `name` the program's, in this
   * lowering? `ownsFile`: is this declaration file the program's? */
  holds(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    const own = this.implemented(name, ownsFile);
    if (own) this.found = true;
    return own && this.on;
  }

  /** Is module `name` the program's own (the header)? */
  implemented(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    let own = this.known.answers.get(name);
    if (own === undefined) {
      own = this.isOwn(name, ownsFile);
      this.known.answers.set(name, own);
    }
    return own;
  }

  private isOwn(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    if (name.includes("*") || isRelativeSpecifier(name) || /^(?:node|tsinter):/.test(name)) return false;
    if (NODE_MODULES.has(name) || canonicalBuiltinModule(name) !== null) return false;
    if (libHost()?.profile?.imports.has(name) === true) return false;
    const files = this.program.getSourceFiles().filter((sf) => sf.isDeclarationFile && blocksOf(sf, name).length > 0);
    if (!files.every((sf) => ownsFile(sf) && !ts.isExternalModule(sf))) return false;
    return !this.requests().has(name) && !files.some((sf) => leadsToCode(sf.fileName, name));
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
