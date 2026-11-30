/**
 * The names the text of a runtime fence uses for files (`<message> [SC####
 * at <file>:<line>]`, GH #86).
 *
 * A fence's text is compiled into the module as a string constant, so the
 * names in it are part of the output bytes. An absolute path would make the
 * same project build to different bytes in different checkouts or temp
 * directories (GH #223), which breaks reproducible builds and Playweft's
 * one-deterministic-module requirement (docs/design/wasm-library-mode.md).
 *
 * The naming, after resolving symlinks as Node does for a module's path:
 *
 * - a file of another package than the entry's (its nearest package.json
 *   with a `name` is a different one, inside or outside node_modules) is
 *   `<package name>/<path in the package>`, wherever the package is
 *   installed, linked or cached: `left-pad/index.js`;
 * - every other file is relative to the entry file's directory, with `/`
 *   separators: `main.ts`, `util/bump.ts`, `../lib/a.ts`.
 *
 * The text names a file for a person to find. It is not a key: two installed
 * versions of one package share their names. A file on another Windows drive
 * that belongs to no package has no relative path and keeps its absolute one.
 *
 * The text of a diagnostic a fence captures is stored in the module too, so a
 * message that names a file or prints a type goes through the same naming
 * (`Lowerer.sitePath`, `TypeChecker.typeText`). Positions of compile
 * diagnostics that stop the build are printed by the compiler and keep the
 * path as the program names it.
 */
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { realpathSafe } from "../real-path.js";

/** What a type's text may be long before it is cut, as the checker cuts it. */
const TYPE_TEXT_LIMIT = 160;

/** The checker's library files ship in a package per platform
 * (`@typescript/typescript-linux-x64`); they are one package to a reader,
 * and the module must not say which machine built it. */
const CHECKER_PACKAGE = /^@typescript\/typescript-[a-z0-9]+-[a-z0-9]+$/;

const slashes = (path: string): string => (sep === "/" ? path : path.split(sep).join("/"));

/** Names files for one compile. It remembers what it read, so it lives no
 * longer than that compile. */
export class SiteNamer {
  private readonly entryReal: string;
  private readonly names = new Map<string, string>();
  private readonly packages = new Map<string, { dir: string; name: string } | null>();

  constructor(entryFile: string) {
    this.entryReal = realpathSafe(entryFile);
  }

  file(file: string): string {
    // a library file inside the checker's own executable (`bundled:///...`)
    if (!isAbsolute(file)) return file;
    let name = this.names.get(file);
    if (name === undefined) {
      const real = realpathSafe(file);
      const pkg = this.packageOf(dirname(real));
      const own = this.packageOf(dirname(this.entryReal));
      name = slashes(
        pkg !== null && pkg.dir !== own?.dir
          ? `${pkg.name}/${relative(pkg.dir, real)}`
          : relative(dirname(this.entryReal), real),
      );
      this.names.set(file, name);
    }
    return name;
  }

  /** The text the checker prints for a type or symbol, with the modules it
   * names by absolute path (`import("/abs/lib/y")`, `"/abs/lib/y"`) named
   * as above. `full` supplies the untruncated text: the checker cuts a long
   * text at a length that counts the paths. */
  typeText(text: string, full: () => string): string {
    if (!text.includes('import("')) {
      // a module's own symbol is its quoted path, and nothing else
      const whole = /^"([^"]*)"$/.exec(text);
      return whole !== null && isAbsolute(whole[1]!) ? `"${this.file(whole[1]!)}"` : text;
    }
    const out = full().replace(/import\("([^"]*)"/g, (all, p: string) => (isAbsolute(p) ? `import("${this.file(p)}"` : all));
    return out.length > TYPE_TEXT_LIMIT ? `${out.slice(0, TYPE_TEXT_LIMIT - 3)}...` : out;
  }

  /** The nearest directory above with a package.json that has a name. The
   * walk stops below `node_modules`: what is above it is another package. */
  private packageOf(dir: string): { dir: string; name: string } | null {
    const hit = this.packages.get(dir);
    if (hit !== undefined) return hit;
    let name: unknown;
    try {
      name = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: unknown } | null)?.name;
    } catch {
      // none here, or not JSON (the preflight reports that one)
    }
    const up = dirname(dir);
    const found = typeof name === "string" && name !== ""
      ? { dir, name: CHECKER_PACKAGE.test(name) ? "typescript" : name }
      : up === dir || up.endsWith(`${sep}node_modules`) ? null : this.packageOf(up);
    this.packages.set(dir, found);
    return found;
  }
}

export function fenceSitePath(file: string, entryFile: string): string {
  return new SiteNamer(entryFile).file(file);
}
