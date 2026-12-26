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
 *     Node never sees (forEachRuntimeRequest). An import without `type` is a
 *     request even where only types are used: type stripping keeps it.
 * A library built without a profile has a host module for every block of its
 * .d.ts files, but takes from the host only what it imports: the last point
 * covers it. A specifier computed at run time names no code either (second
 * point), so Node rejects such a request too.
 *
 * A program that builds without this rule keeps that build: code over a type
 * with no static form can still build, and may do something else once the
 * type has one. So the program is lowered without it first, and again with it
 * only if it was refused and asked about such a type (`found`). With the
 * embedded engine (--dynamic) those types are the engine's, as before. */
import { builtinModules } from "node:module";
import * as ts from "../ts7/adapter.js";
import { libHost, lowerAgain } from "../lib-host.js";
import { probeNodeImportRefusal } from "../npm.js";
import { forEachRuntimeRequest } from "../program/module-forms.js";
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

export class OwnModules {
  /** Did a lowering ask about a type of an own module? */
  found = false;
  private answers = new Map<string, boolean>();
  private requested: Set<string> | null = null;

  /** `on`: are these modules' types the program's, or only noted? */
  constructor(private readonly program: ts.Program, readonly on: boolean) {}

  /** The same modules, with their types the program's. */
  turnedOn(): OwnModules {
    const on = new OwnModules(this.program, true);
    on.answers = this.answers;
    on.requested = this.requested;
    return on;
  }

  /** Are the types of the block for module `name` the program's, in this
   * lowering? `ownsFile`: is this declaration file the program's? */
  holds(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    let own = this.answers.get(name);
    if (own === undefined) {
      own = this.isOwn(name, ownsFile);
      this.answers.set(name, own);
    }
    if (own) this.found = true;
    return own && this.on;
  }

  private isOwn(name: string, ownsFile: (sf: ts.SourceFile) => boolean): boolean {
    if (name.includes("*") || isRelativeSpecifier(name) || /^(?:node|tsinter):/.test(name)) return false;
    if (NODE_MODULES.has(name) || canonicalBuiltinModule(name) !== null) return false;
    if (libHost()?.profile?.imports.has(name) === true) return false;
    const files = this.program.getSourceFiles().filter((sf) => sf.isDeclarationFile && declaresModule(sf, name));
    if (!files.every((sf) => ownsFile(sf) && !ts.isExternalModule(sf))) return false;
    return !this.requests().has(name) && !files.some((sf) => leadsToCode(sf.fileName, name));
  }

  /** The specifiers the program's code requests at run time. */
  private requests(): ReadonlySet<string> {
    if (this.requested === null) {
      const out = new Set<string>();
      for (const sf of this.program.getSourceFiles()) {
        if (!sf.isDeclarationFile) forEachRuntimeRequest(sf, (spec) => out.add(spec.text));
      }
      this.requested = out;
    }
    return this.requested;
  }
}

const declaresModule = (sf: ts.SourceFile, name: string): boolean =>
  sf.statements.some((s) => ts.isModuleDeclaration(s) && ts.isStringLiteral(s.name) && s.name.text === name);

/** The program lowered as if there were no such modules, or, where that is
 * refused, with their types the program's (the header). */
export function lowerWithOwnModules<R extends { module: unknown }>(program: ts.Program, lower: (ownModules: OwnModules) => R): R {
  const noted = new OwnModules(program, false);
  const without = lower(noted);
  if (without.module !== null || !noted.found) return without;
  return lowerAgain(() => {
    try {
      return lower(noted.turnedOn());
    } catch {
      // The refusal it already has is this program's answer.
      return null;
    }
  }) ?? without;
}
