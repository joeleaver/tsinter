/* The source world: the frontend's one view of the files a compile reads
 * (docs/design/location-independent-bytes.md §4.1, GH #223).
 *
 * Every frontend read of a source, a package.json, a tsconfig or a
 * directory goes through the world of the compile it serves, and so does
 * every cache keyed by a file's name (world-cache.ts). A world lives for one
 * compile: two compiles in one process — one after the other, or
 * interleaved by an async caller — never share an answer.
 *
 * U1 (this unit): a world's names ARE real paths, so every method is the
 * node:fs call it replaced, with the same results and the same errors. U2
 * gives files canonical names; then only this module knows where a name
 * sits on disk.
 *
 * The world a piece of frontend code serves is found through
 * `currentWorld()`. A world is entered with `world.run(fn)` (the driver's
 * runFrontend does it for the loads, and its Frontend re-enters it for the
 * lowering), so deep helpers need no world parameter. Calling
 * `currentWorld()` outside any world is an internal error, never a silent
 * fallback to the process's file system. */

import { AsyncLocalStorage } from "node:async_hooks";
import { type Dirent, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";

const entered = new AsyncLocalStorage<SourceWorld>();

export class SourceWorld {
  /** The world's caches, by their declaring module's handle (world-cache.ts). */
  readonly caches = new Map<object, unknown>();

  /** Runs `fn` inside this world: `currentWorld()` answers this world for
   * everything `fn` calls, including across its awaits. */
  run<T>(fn: () => T): T {
    return entered.run(this, fn);
  }

  /** The file's text (UTF-8). Throws as fs.readFileSync does when the file
   * cannot be read. */
  readText(name: string): string {
    return readFileSync(name, "utf8");
  }

  /** Is there anything at `name` (fs.existsSync)? */
  exists(name: string): boolean {
    return existsSync(name);
  }

  /** Is `name` a file (symlinks followed)? False when nothing is there. */
  isFile(name: string): boolean {
    try {
      return statSync(name).isFile();
    } catch {
      return false;
    }
  }

  /** Is `name` a directory (symlinks followed)? False when nothing is there. */
  isDirectory(name: string): boolean {
    try {
      return statSync(name).isDirectory();
    } catch {
      return false;
    }
  }

  /** The entry names in a directory, in the order the file system gives
   * them. Throws as fs.readdirSync does. */
  readDir(name: string): string[] {
    return readdirSync(name);
  }

  /** A directory's entries with their kinds (fs.readdirSync withFileTypes).
   * Throws as fs.readdirSync does. */
  readDirEntries(name: string): Dirent[] {
    return readdirSync(name, { withFileTypes: true });
  }

  /** The names of a directory's subdirectories, a symlink to a directory
   * included, sorted; empty when the directory cannot be read. This is
   * what typescript's `ts.sys.getDirectories` answered. */
  subdirectories(name: string): string[] {
    let entries: Dirent[];
    try {
      entries = readdirSync(name || ".", { withFileTypes: true });
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (entry.name === "." || entry.name === "..") continue;
      if (entry.isDirectory()) {
        out.push(entry.name);
      } else if (entry.isSymbolicLink() && this.isDirectory(`${name}/${entry.name}`)) {
        out.push(entry.name);
      }
    }
    return out;
  }

  /** The name with every symlink resolved (fs.realpathSync). Throws as
   * fs.realpathSync does. */
  realpath(name: string): string {
    return realpathSync(name);
  }

  /** `realpath`, or the name itself when it cannot be resolved. */
  realpathOr(name: string): string {
    try {
      return realpathSync(name);
    } catch {
      return name;
    }
  }
}

/** The world the running frontend code serves. Throws when none was
 * entered: every compile entry point enters one (driver/frontend.ts), and a
 * caller outside a compile (a test, a tool) enters its own with
 * `withSourceWorld`. */
export function currentWorld(): SourceWorld {
  const world = entered.getStore();
  if (world === undefined) {
    throw new Error("internal: frontend file access outside a source world (enter one with withSourceWorld or SourceWorld.run)");
  }
  return world;
}

/** Runs `fn` in a fresh world: the scope of one compile, or of one
 * frontend question asked outside a compile. */
export function withSourceWorld<T>(fn: (world: SourceWorld) => T): T {
  const world = new SourceWorld();
  return world.run(() => fn(world));
}
