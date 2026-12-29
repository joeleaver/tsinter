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
 * A module the program declares and implements in a file of its own, named by
 * tsconfig `paths`, is its own as well, requested or not: that file makes the
 * values (implemented-modules.ts, GH #1107). It is so only in a lowering that
 * has the lift "module implemented by a file" (`files`); in any other the
 * points above decide, as if there were no such file.
 *
 * Whether a lowering takes those types as the program's is decided per
 * program (lowering/lowering-rounds.ts). With the embedded engine
 * (--dynamic) they are the engine's, as before. */
import { builtinModules } from "node:module";
import * as ts from "../ts7/adapter.js";
import { blocksOf, implementingFile } from "../implemented-modules.js";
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
   * the program's files say, the same for every lowering. `files`: the modules
   * implemented in files, by name, where this lowering links them. */
  constructor(
    private readonly program: ts.Program,
    readonly on: boolean,
    private readonly known: { readonly answers: Map<string, boolean>; requested: Set<string> | null } = { answers: new Map(), requested: null },
    readonly files: ReadonlyMap<string, ts.SourceFile> = new Map(),
  ) {}

  /** The same modules, for another lowering. */
  again(on: boolean, files?: ReadonlyMap<string, ts.SourceFile>): OwnModules {
    return new OwnModules(this.program, on, this.known, files);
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
    if (this.files.has(name)) return true;
    let own = this.known.answers.get(name);
    if (own === undefined) {
      own = this.isOwn(name, ownsFile);
      this.known.answers.set(name, own);
    }
    return own;
  }

  /** The modules the program implements in files of its own, by name. */
  implementingFiles(ownsFile: (sf: ts.SourceFile) => boolean): ReadonlyMap<string, ts.SourceFile> {
    const names = new Set<string>();
    for (const sf of this.program.getSourceFiles()) {
      if (!sf.isDeclarationFile || !ownsFile(sf)) continue;
      for (const s of sf.statements) if (ts.isModuleDeclaration(s) && ts.isStringLiteral(s.name)) names.add(s.name.text);
    }
    const files = new Map<string, ts.SourceFile>();
    for (const name of names) {
      const declaring = this.declaringFiles(name, ownsFile);
      const file = declaring === null ? null : implementingFile(this.program, name, declaring.flatMap((sf) => blocksOf(sf, name)));
      if (file !== null) files.set(name, file);
    }
    return files;
  }

  private isOwn(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    const files = this.declaringFiles(name, ownsFile);
    return files !== null && !this.requests().has(name) && !files.some((sf) => leadsToCode(sf.fileName, name));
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
