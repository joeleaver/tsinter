/* The compiler driver: where the runtime sources live (runtimeSrcDir),
 * which C compiler and cross target a build uses (SCRIPTC_CC /
 * SCRIPTC_TARGET → CcDriver, resolveCc), the macOS version floor and
 * the OS a produced binary runs on (targetPlatform). */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

export function runtimeSrcDir(): string {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve("@tsinter/runtime/package.json")), "src");
}

/* ── alternate C compiler (SCRIPTC_CC) and cross target (SCRIPTC_TARGET) ──────────
 * SCRIPTC_CC=zigcc swaps the compiler driver to `zig cc` (clang underneath, with
 * zig's bundled sysroots — the door to cross-compiling). Unset or
 * SCRIPTC_CC=clang is the default. Host Linux adds the two glibc requirements
 * that macOS does not need: -D_GNU_SOURCE while compiling, and -lm after all
 * link inputs. Other hosts keep the historical bare-clang command line.
 *
 * SCRIPTC_TARGET=<triple> (zigcc only — plain clang has no cross sysroots here)
 * adds `-target <triple>` to every compile. Linux-gnu triples also add
 * -D_GNU_SOURCE: glibc hides POSIX/GNU declarations (kill, realpath, stpcpy,
 * arc4random_buf, posix_spawn_file_actions_addchdir_np, ...) under plain
 * -std=c11, where macOS exposes everything by default. Pin the glibc minor
 * in the triple (e.g. aarch64-linux-gnu.2.36) so the binary runs on the
 * differential container's distro (see docs/linux-port.md).
 *
 * The wasm-native lane compiles its translated program and the native
 * runner (backend/wasm-native.ts) through this driver, so SCRIPTC_TARGET
 * cross-builds it; the vendored zlib objects build per target
 * (vendor-objects.ts ensureZlibObjects). */
export interface CcDriver {
  /** The compiler argv prefix: ["clang"] (default) or ["zig", "cc"]. */
  argv: string[];
  /** The SCRIPTC_TARGET triple, or null for a host-native build. */
  target: string | null;
  /** Extra compile args the produced platform demands. */
  targetArgs: string[];
  /** Platform libraries appended after every object/archive input. */
  linkArgs: string[];
}

/** Resolve native platform flags independently of the machine running tests,
 * so the host-Linux contract remains pinned on every development host. */
function nativePlatformArgs(platform: NodeJS.Platform): Pick<CcDriver, "targetArgs" | "linkArgs"> {
  return platform === "linux"
    ? { targetArgs: ["-D_GNU_SOURCE"], linkArgs: ["-lm"] }
    : { targetArgs: [], linkArgs: [] };
}

export function resolveCc(
  env: NodeJS.ProcessEnv = process.env,
  hostPlatform: NodeJS.Platform = process.platform,
): CcDriver {
  const cc = env["SCRIPTC_CC"] ?? "";
  const target = env["SCRIPTC_TARGET"] ?? "";
  const hostArgs = nativePlatformArgs(hostPlatform);
  if (cc === "" || cc === "clang") {
    if (target !== "") {
      throw new Error(
        `SCRIPTC_TARGET=${target} requires SCRIPTC_CC=zigcc — the default clang path has no cross-target sysroots.`,
      );
    }
    return { argv: ["clang"], target: null, ...hostArgs };
  }
  if (cc !== "zigcc") {
    throw new Error(`unknown SCRIPTC_CC '${cc}' (supported: clang, zigcc)`);
  }
  if (target === "") return { argv: ["zig", "cc"], target: null, ...hostArgs };
  const pinned = pinTargetTriple(target);
  const linux = pinned.includes("linux");
  return {
    argv: ["zig", "cc"],
    target: pinned,
    targetArgs: ["-target", pinned, ...(linux ? ["-D_GNU_SOURCE"] : [])],
    linkArgs: linux ? ["-lm"] : [],
  };
}

/** The oldest macOS a produced binary supports: Node v24's own floor
 * (BUILDING.md: macOS >= 13.5). zig's default deployment target is its
 * newest SDK's, where an API such as pipe2 (macOS 27) links weakly and is
 * missing at run time on every older macOS; pinned, a newer API is an
 * availability diagnostic (an error for the runner's own units:
 * wasm-native.ts's cflags). */
export const MACOS_MIN_VERSION = "13.5";

/** A macOS triple without a version gets MACOS_MIN_VERSION pinned
 * (`aarch64-macos` → `aarch64-macos.13.5`); every other triple, and a macOS
 * one that names its own version, is unchanged. */
export function pinTargetTriple(triple: string): string {
  const parts = triple.split("-");
  if (parts.length >= 2 && parts[1] === "macos") parts[1] = `macos.${MACOS_MIN_VERSION}`;
  return parts.join("-");
}

/** The OS the produced binary runs on: the triple's OS under SCRIPTC_TARGET,
 * the host's otherwise — so platform-conditional link flags follow the
 * TARGET, not the machine running the compiler. Exported for compile()/
 * analyze(): the FRONTEND consults it too (path.sep / os.EOL literals and
 * the path-module binding follow the target — a win32 triple compiles
 * Node-on-Windows semantics, path.win32 backing the bare module). */
export function targetPlatform(driver: CcDriver): string {
  if (driver.target === null) return process.platform;
  if (driver.target.includes("linux")) return "linux";
  if (driver.target.includes("windows")) return "win32";
  return driver.target.includes("macos") || driver.target.includes("darwin") ? "darwin" : "other";
}
