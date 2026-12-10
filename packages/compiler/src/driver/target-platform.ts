/* The platform a build targets. */

import { resolveCc, targetPlatform } from "../backend/cc/toolchain.js";

/** The platform the BUILD is for — the SCRIPTC_TARGET triple's OS under a
 * cross compile, the host's otherwise. The frontend needs it too (the
 * whole program compiles for ONE platform, so path.sep / os.EOL literals
 * and the path-module binding are compile-time constants); a malformed
 * SCRIPTC_CC/SCRIPTC_TARGET combination reports at compileC exactly as
 * before, so analysis falls back to the host here rather than throwing. */
export function buildTargetPlatform(env: NodeJS.ProcessEnv = process.env): string {
  try {
    return targetPlatform(resolveCc(env));
  } catch {
    return process.platform;
  }
}
