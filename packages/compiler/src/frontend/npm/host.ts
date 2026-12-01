/* The npm runtime graph's view of the file system. */

import { readFileSync, realpathSync } from "node:fs";
import ts from "typescript5";

export interface Host {
  readFile: (path: string) => string | null;
  isFile: (path: string) => boolean;
  isDirectory: (path: string) => boolean;
  /** fs.realpathSync semantics; returns the input when resolution fails. */
  realpath: (path: string) => string;
}

export const realHost: Host = {
  readFile: (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
  },
  isFile: (path) => ts.sys.fileExists(path),
  isDirectory: (path) => ts.sys.directoryExists(path),
  realpath: (path) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  },
};
