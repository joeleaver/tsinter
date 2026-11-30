import { realpathSync } from "node:fs";
import { dirname } from "node:path";

/** realpath of a path that may not exist: the nearest existing ancestor's
 * realpath + the rest (the loader's realpathSafe). */
export function realpathSafe(p: string): string {
  let head = p;
  let tail = "";
  for (;;) {
    try {
      return realpathSync(head) + tail;
    } catch {
      const up = dirname(head);
      if (up === head) return p;
      tail = head.slice(up.length) + tail;
      head = up;
    }
  }
}
