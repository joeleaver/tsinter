/* Which compiler a run used. A sweep over the built compiler refuses anything but a finished, successful build of the
 * sources checked out (the compiler's build records how it ended: scripts/compiler-build.mjs), and a log says the
 * sources it was made from, so `record` cannot write tables from another compiler's results. */
import { ROOT, builtCompiler, digestOf } from "../../scripts/compiler-build.mjs";

/** What a program's build and run depend on: the compiler and the runtime it reads while compiling. */
const SOURCES = ["packages/compiler/src", "packages/runtime/src"];

/** A digest of every source file's path and text, the same on any machine for the same checkout. */
export const sourceDigest = (): string => digestOf(ROOT, SOURCES).slice(0, 16);

/** Why the compiler built in `root` cannot be the one measured, or null. */
export const staleBuild = (root: string = ROOT): string | null => builtCompiler(root);
