/* Which files are the standard library's (Lowerer.isStdlibFile), remembered
 * per file.
 *
 * The question is asked for every declaration a type mapping meets, and each
 * answer decodes the file's name from the server's bytes several times.
 *
 * What is remembered, and what it depends on:
 * - the file's name, path and kind: fixed for a SourceFile object;
 * - the program (is it a default library file THERE) and the shipped ambient
 *   files' paths: fixed for a Lowerer. One SourceFile object can serve two
 *   programs of a host, so each Lowerer keeps its own answers.
 * What is not: whether a declaration file outside node_modules lies in a
 * linked "@types/node". The workspace package registry (shared.ts) decides
 * that, and it can gain a package while a lowering runs. For such a file only
 * the name is remembered, and the registry is asked every time. */

import type * as ts from "../ts7/adapter.js";
import { ambientDtsPath, fallbackDtsPath, fetchInitDtsPath, overridesDtsPath } from "../program.js";
import { isNodeTypesPath } from "../shared.js";

/** isStdlibFile for one program. `shipped`: true for the ambient files the
 * compiler ships, by name. */
export function stdlibFilesOf(shipped: (name: string) => boolean, isDefaultLibrary: (sf: ts.SourceFile) => boolean): (sf: ts.SourceFile) => boolean {
  /** The answer, or the name of a file the registry decides about. */
  const known = new WeakMap<ts.SourceFile, boolean | string>();
  const look = (sf: ts.SourceFile): boolean | string => {
    const name = sf.fileName;
    if (shipped(name) || isDefaultLibrary(sf)) return true;
    if (!sf.isDeclarationFile) return false;
    // Under node_modules the path itself names the package (npmPackageNameOf).
    return name.includes("/node_modules/") ? isNodeTypesPath(name) : name;
  };
  return (sf) => {
    let k = known.get(sf);
    if (k === undefined) known.set(sf, (k = look(sf)));
    return typeof k === "string" ? isNodeTypesPath(k) : k;
  };
}

/** isStdlibFile for `program`, with the files the compiler ships. */
export function programStdlibFiles(program: ts.Program): (sf: ts.SourceFile) => boolean {
  const shipped = new Set([ambientDtsPath(), overridesDtsPath(), fallbackDtsPath(), fetchInitDtsPath()]);
  return stdlibFilesOf((name) => shipped.has(name), (sf) => program.isSourceFileDefaultLibrary(sf));
}
