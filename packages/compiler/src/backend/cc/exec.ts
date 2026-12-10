/* The C driver's process helpers: execFileAsync (every compiler,
 * archiver and probe run) and fileExists (the lazy-build caches' probe). */
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";

export const execFileAsync = promisify(execFile);

export async function fileExists(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
}
