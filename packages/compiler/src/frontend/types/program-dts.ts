/* Program-owned declaration files: a `.d.ts` that is the program's own
 * vocabulary, not a description of JavaScript someone else wrote.
 *
 * The type mapper's rule for declaration files (map-type-structural.ts, the
 * declaration-file fence; record-type.ts, record provenance and the
 * accessor/computed member walks) is that a type declared ONLY in a
 * declaration file is a package's or a JS module's: its values are made by
 * JavaScript and live in the embedded engine, so a static build has no form
 * for them (SC2011). That is right for `node_modules` and for a local
 * `.d.ts` beside the JS it types (an Emscripten factory's `.d.mts`), and
 * wrong for a project that writes its API as a `.d.ts` and makes every
 * value in TypeScript. Playweft's `pw-engine.d.ts` is that case: the game
 * stdlib builds `PwField` literals and `GameObject` instances, and games
 * read them through `declare const pw: PwStdlib`.
 *
 * A declaration belongs to the program when its file is:
 *   - a declaration file, not the standard library's (lib.*.d.ts, tsinter's
 *     shipped ambients, the adopted @types/node);
 *   - not a package's: not under `node_modules`, not inside a registered
 *     workspace-linked package, not a compiled package's declared-surface
 *     mirror (that one is already the program's, SEMANTICS.md S133);
 *   - not beside JavaScript it could describe: no `<stem>.js`, `.mjs`,
 *     `.cjs` or `.jsx` next to `<stem>.d.ts` (`.d.mts` → `.mjs`, `.d.cts` →
 *     `.cjs`, and `<stem>.d.<ext>.ts` → `<stem>.<ext>`);
 * and the declaration is not inside a string-named ambient module
 * (`declare module "x" { … }`) that describes a module whose values are made
 * elsewhere (a library-mode host module, a package shim). A module no value
 * of which can enter the program under that name is the program's own
 * vocabulary too, in a program that is refused otherwise (own-modules.ts,
 * lowering/lowering-rounds.ts, GH #1106, #1107).
 *
 * Mapping such a type statically changes no behavior a program can see:
 * TypeScript erases the declaration either way, and the values are the
 * program's own. A value that does arrive from dynamic code (the global
 * object, a JavaScript module) still crosses through the tier's checked
 * conversions, so a file this rule misjudges costs a named stop at that
 * crossing, never a wrong answer. */
import * as ts from "../ts7/adapter.js";
import { isDtsMirrorPath } from "../npm-static.js";
import { workspacePackageOfPath } from "../shared.js";
import { currentWorld } from "../world/source-world.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";

/** The JavaScript files a declaration file at `fileName` could describe. */
export function siblingJsCandidates(fileName: string): string[] {
  // `x.d.css.ts` (TypeScript's arbitrary-extension declarations) types `x.css`.
  const arbitrary = /^(.*)\.d\.([^./]+)\.ts$/.exec(fileName);
  if (arbitrary !== null) return [`${arbitrary[1]!}.${arbitrary[2]!}`];
  const m = /^(.*)\.d\.(ts|mts|cts)$/.exec(fileName);
  if (m === null) return [];
  const base = m[1]!;
  if (m[2] === "mts") return [`${base}.mjs`];
  if (m[2] === "cts") return [`${base}.cjs`];
  return [`${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.jsx`];
}

/* Per source file object: one compile's program, so a later compile (a
 * test run, a watch rebuild) asks its own source world again. */
const ownedFileCache = new WeakMap<ts.SourceFile, boolean>();

/** `sf` is a declaration file the program owns (header). */
export function isProgramOwnedDtsFile(sf: ts.SourceFile, isStdlibFile: (sf: ts.SourceFile) => boolean): boolean {
  if (!sf.isDeclarationFile || isStdlibFile(sf)) return false;
  const cached = ownedFileCache.get(sf);
  if (cached !== undefined) return cached;
  const name = sf.fileName.split("\\").join("/");
  const owned =
    !name.includes("/node_modules/") &&
    workspacePackageOfPath(name) === null &&
    !isDtsMirrorPath(name) &&
    !siblingJsCandidates(name).some((p) => currentWorld().isFile(p));
  ownedFileCache.set(sf, owned);
  return owned;
}

/** The name of the `declare module "x" { … }` the declaration sits in. */
export function stringNamedAmbientModuleOf(d: ts.Node): string | null {
  for (let n: ts.Node | undefined = d.parent; n !== undefined; n = n.parent) {
    if (ts.isModuleDeclaration(n) && ts.isStringLiteral(n.name)) return n.name.text;
  }
  return null;
}

/** What of the mapper's context says who owns a declaration. */
export type OwnershipCtx = Pick<TypeMapperCtx, "isStdlibFile" | "dynamic" | "engine" | "ownModules">;

/** `d` sits in a block of a declaration file of the program for a module it
 * implements itself, whether or not this lowering takes its types. */
export function inOwnModuleBlock(d: ts.Node, ctx: OwnershipCtx): boolean {
  const ownsFile = (sf: ts.SourceFile): boolean => isProgramOwnedDtsFile(sf, ctx.isStdlibFile);
  const name = stringNamedAmbientModuleOf(d);
  return name !== null && ownsFile(d.getSourceFile()) && ctx.ownModules?.implemented(name, ownsFile) === true;
}

/** `d` is declared in a declaration file AND belongs to the program (header). */
export function isProgramOwnedDtsDecl(d: ts.Node, ctx: OwnershipCtx): boolean {
  const ownsFile = (sf: ts.SourceFile): boolean => isProgramOwnedDtsFile(sf, ctx.isStdlibFile);
  if (!ownsFile(d.getSourceFile())) return false;
  const name = stringNamedAmbientModuleOf(d);
  if (name === null) return true;
  // With the embedded engine, the engine makes such a module's values. A
  // refusal of a build without it asks what the engine would take too
  // (lowererb/diagnostics.ts badType): the types stay the program's there.
  if ((ctx.engine ?? ctx.dynamic) && ctx.ownModules?.on !== true && ctx.ownModules?.files !== true) return false;
  return ctx.ownModules?.holds(name, ownsFile) ?? false;
}

/** `d` is declared in a declaration file the program does NOT own: the
 * declaration-file fences' test, with program-owned files carved out. */
export function foreignDtsDecl(d: ts.Node, ctx: OwnershipCtx): boolean {
  return d.getSourceFile().isDeclarationFile && !isDtsMirrorPath(d.getSourceFile().fileName) && !isProgramOwnedDtsDecl(d, ctx);
}
