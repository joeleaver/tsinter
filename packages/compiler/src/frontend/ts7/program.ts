/* Program lifecycle over typescript@7.0.2's unstable sync API — the
 * ts.createProgram-shaped entry the survey's probe7b proved out.
 *
 * 7.0.2 has no createProgram(roots, options): the model is
 * new API({cwd, fs}) -> updateSnapshot({openProjects: [tsconfig]}) ->
 * snapshot.getProject(...), strictly tsconfig-driven. scriptc's no-tsconfig /
 * extra-roots story (entry + ambient dts + fallback/overrides dts, forced
 * options) maps onto that through a SYNTHESIZED IN-MEMORY tsconfig: the
 * virtual-FS hooks serve one nonexistent tsconfig path whose "files" lists
 * exactly our roots (absolute paths) and whose compilerOptions serialize our
 * options; every other path falls through to the real filesystem, so real
 * entries, ambient .d.ts files, and node_modules resolve exactly as on disk.
 *
 * One Ts7Host owns one spawned tsgo server (54 ms warm spawn per the survey;
 * 387 cold). createProgram() takes an optional shared host — the default
 * spawns a private one that dispose() closes. */

import { dirname, join, resolve } from "node:path";
import { API } from "typescript/unstable/sync";
import { currentWorld } from "../world/source-world.js";
import type {
  CompilerOptions,
  Diagnostic,
  Project,
  Snapshot,
} from "typescript/unstable/sync";
import type { SourceFile } from "typescript/unstable/ast";
import { CheckerFacade } from "./checker.js";
import { rememberConstituents } from "./constituents.js";
import { enumKeyOf, ModuleKind, ModuleResolutionKind, ScriptTarget } from "./enums.js";
import { tsgoPath } from "../shared.js";

/** typescript@7.0.2 decodes every source-file string (literal text,
 * identifiers) with a Wtf8Decoder built on a default TextDecoder, which
 * strips a LEADING U+FEFF from each decode call — so the literal "\uFEFF"
 * written as the raw character lowered to "" on every lane (board #219).
 * This is the same WTF-8 decode (lone surrogates arrive as ED A0..BF xx
 * and become their code unit) with ignoreBOM set; the Program's own
 * decoder field is swapped for it before any file is fetched. */
class BomKeepingWtf8Decoder {
  private readonly utf8 = new TextDecoder("utf-8", { ignoreBOM: true });

  decode(bytes: Uint8Array): string {
    if (bytes.indexOf(0xed) < 0) return this.utf8.decode(bytes);
    let out = "";
    let start = 0;
    for (let i = 0; i + 2 < bytes.length; i++) {
      const b1 = bytes[i + 1]!;
      const b2 = bytes[i + 2]!;
      if (bytes[i] !== 0xed || b1 < 0xa0 || b1 > 0xbf || b2 < 0x80 || b2 > 0xbf) continue;
      out += this.utf8.decode(bytes.subarray(start, i));
      out += String.fromCharCode(0xd000 | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
      i += 2;
      start = i + 1;
    }
    return out + this.utf8.decode(bytes.subarray(start));
  }
}
const BOM_KEEPING_DECODER = new BomKeepingWtf8Decoder();

/** The compiler options our createProgram accepts: TS7's CompilerOptions
 * shape (numeric enums for target/module/moduleResolution — the enums module
 * re-exports them symbolically) with the 5.9.3 "lib.es2025.d.ts" lib
 * spelling also accepted. */
export type Ts7CompilerOptions = CompilerOptions;

/* tsconfig JSON wants enum NAMES; the options object carries TS7's numeric
 * enum values. The names come from the enum objects' own reverse mappings —
 * nothing here knows a number. */
function serializeOptions(options: Ts7CompilerOptions): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) continue;
    switch (key) {
      // tsgo's tsconfig parser is case-sensitive about enum-option spellings
      // (5.9.3's was not): the enum KEY names lowercase to the accepted forms
      // ("ESNext" -> "esnext", "Bundler" -> "bundler", "NodeNext" ->
      // "nodenext").
      case "target":
        // ScriptTarget.ESNext and .Latest share a value; the reverse map
        // answers "Latest", which the option parser does not accept.
        out[key] =
          value === ScriptTarget.ESNext
            ? "esnext"
            : (enumKeyOf(ScriptTarget as never, value as number)?.toLowerCase() ?? value);
        break;
      case "module":
        out[key] = enumKeyOf(ModuleKind as never, value as number)?.toLowerCase() ?? value;
        break;
      case "moduleResolution":
        out[key] = enumKeyOf(ModuleResolutionKind as never, value as number)?.toLowerCase() ?? value;
        break;
      case "lib":
        // 5.9.3 spells lib entries "lib.es2025.d.ts"; tsconfig wants "es2025".
        out[key] = (value as string[]).map((lib) =>
          lib.startsWith("lib.") && lib.endsWith(".d.ts") ? lib.slice(4, -5) : lib,
        );
        break;
      default: {
        if (typeof value === "number" && key !== "maxNodeModuleJsDepth") {
          throw new Error(`ts7 createProgram: unhandled enum-valued compiler option '${key}'`);
        }
        out[key] = value;
      }
    }
  }
  return out;
}

let nextConfigId = 0;

/** One spawned tsgo server plus the virtual-FS overlay serving synthesized
 * tsconfigs. Share a host across programs to pay the spawn once; the overlay
 * is a live map, so each createProgram call adds its config before taking
 * the snapshot. */
export class Ts7Host {
  private readonly virtualFiles = new Map<string, string>();
  /** Files an overlay changed, to report changed with the next snapshot
   * this host takes (overlayProgram). */
  private readonly pendingRestore: string[] = [];
  /** A disposed overlay's snapshot, kept until a newer snapshot exists:
   * tsgo reports a file changed by diffing against the newest snapshot,
   * and against a disposed one it reports no change and serves the old
   * text (probed on 7.0.2: the overlay's second round read the first
   * round's text). */
  private heldSnapshot: Snapshot | null = null;
  private readonly api: API;
  private closed = false;

  constructor(options?: {
    cwd?: string;
    collectTiming?: boolean;
    /** Optional real-path shadow (the --npm-static resolution lever):
     * `readFile` may answer REPLACEMENT content for a real file (a
     * types-stripped package.json) and `hideFile` may shadow a real file
     * out of existence (an opted-in package's shipped .d.ts). Virtual
     * files always win; unshadowed paths fall through to the real FS. */
    fsShadow?: {
      readFile: (path: string) => string | undefined;
      hideFile: (path: string) => boolean;
      /** Answers for paths the real FS does not hold (npm-static's
       * declared-surface mirror); undefined falls through. */
      fileExists?: (path: string) => boolean | undefined;
      directoryExists?: (path: string) => boolean | undefined;
      getAccessibleEntries?: (path: string) => { files: string[]; directories: string[] } | undefined;
      realpath?: (path: string) => string | undefined;
    } | null;
  }) {
    const virtualFiles = this.virtualFiles;
    const shadow = options?.fsShadow ?? null;
    this.api = new API({
      cwd: options?.cwd ?? process.cwd(),
      ...(options?.collectTiming !== undefined ? { collectTiming: options.collectTiming } : {}),
      fs: {
        // string => virtual (or shadowed) hit; null => shadowed out of
        // existence; undefined => real-FS fallthrough.
        readFile: (fileName) => {
          const virtual = virtualFiles.get(tsgoPath(fileName));
          if (virtual !== undefined) return virtual;
          if (shadow === null) return undefined;
          if (shadow.hideFile(fileName)) return null;
          return shadow.readFile(fileName);
        },
        fileExists: (fileName) => {
          if (virtualFiles.has(tsgoPath(fileName))) return true;
          if (shadow !== null && shadow.hideFile(fileName)) return false;
          return shadow?.fileExists?.(fileName) ?? undefined;
        },
        directoryExists: (dir) => shadow?.directoryExists?.(dir) ?? undefined,
        realpath: (path) => (virtualFiles.has(tsgoPath(path)) ? path : (shadow?.realpath?.(path) ?? undefined)),
        getAccessibleEntries: (dir) => shadow?.getAccessibleEntries?.(dir) ?? undefined,
      },
    });
  }

  /** Registers an in-memory file served to tsgo by the virtual-FS hooks. */
  addVirtualFile(path: string, content: string): void {
    this.virtualFiles.set(tsgoPath(path), content);
  }

  /** A second snapshot of `base`'s project in which each file of `texts`
   * (absolute paths of files the project already holds) reads as the given
   * text — the narrowing overlay (frontend/overlay). `base` keeps its own
   * snapshot, unchanged: snapshots are immutable, and the client shares
   * only the source files whose content is the same in both. The texts are
   * served until the overlay is disposed; a file an earlier overlay changed
   * and this one does not is reported changed too, so it reads as its real
   * text again. */
  overlayProgram(base: Ts7Program, texts: ReadonlyMap<string, string>): Ts7Program {
    if (this.closed) throw new Error("Ts7Host is closed");
    const paths = [...texts.keys()].map((p) => resolve(p));
    for (const [p, text] of texts) this.addVirtualFile(resolve(p), text);
    const changed = [...new Set([...this.pendingRestore, ...paths])].sort();
    let snapshot: Snapshot;
    try {
      snapshot = this.api.updateSnapshot({ openProjects: [base.configPath], fileChanges: { changed } });
    } catch (e) {
      // No snapshot took the texts: stop serving them, and report them
      // changed with the next one, as if they had been served.
      for (const p of paths) this.virtualFiles.delete(tsgoPath(p));
      this.pendingRestore.splice(0, this.pendingRestore.length, ...changed);
      throw e;
    }
    this.pendingRestore.splice(0, this.pendingRestore.length, ...paths);
    this.releaseHeld();
    const project = snapshot.getProject(base.configPath);
    if (!project) {
      this.releaseOverlay(paths, snapshot);
      throw new Error(`ts7 overlayProgram: project failed to open for ${base.configPath}`);
    }
    return new Ts7Program(project, snapshot, this, true, base.configPath, () => this.releaseOverlay(paths, snapshot));
  }

  /** Stops serving an overlay's texts (the next snapshot reads those files
   * from the disk again: reported changed then, pendingRestore), and holds
   * its snapshot until the next one is taken (heldSnapshot). */
  private releaseOverlay(paths: readonly string[], snapshot: Snapshot): void {
    for (const p of paths) this.virtualFiles.delete(tsgoPath(p));
    this.releaseHeld();
    this.heldSnapshot = snapshot;
  }

  private releaseHeld(): void {
    this.heldSnapshot?.dispose();
    this.heldSnapshot = null;
  }

  /** tsgo's own tsconfig parser (extends chains resolved server-side) — the
   * 7-world replacement for ts.readConfigFile + ts.parseJsonConfigFileContent.
   * Returns raw option values (strings for enum-ish knobs) and the resolved
   * file list. */
  parseConfigFile(configPath: string): { options: Record<string, unknown>; fileNames: string[] } {
    return this.api.parseConfigFile(resolve(configPath));
  }

  createProgram(
    rootNames: readonly string[],
    options: Ts7CompilerOptions,
    /** Internal: true when the program owns this host and dispose() closes it. */
    programOwnsHost = false,
    /** Where the synthesized tsconfig sits (its "types" resolve from there);
     * the first root's directory unless named. */
    configDir?: string,
  ): Ts7Program {
    if (this.closed) throw new Error("Ts7Host is closed");
    const roots = rootNames.map((r) => resolve(r));
    const first = roots[0];
    if (first === undefined) throw new Error("ts7 createProgram: no root files");
    const configPath = join(configDir ?? dirname(first), `__scriptc-ts7-${nextConfigId++}.tsconfig.json`);
    this.addVirtualFile(
      configPath,
      JSON.stringify({ compilerOptions: serializeOptions(options), files: roots, include: [] }),
    );
    const restore = [...this.pendingRestore];
    const snapshot = this.api.updateSnapshot({
      openProjects: [configPath],
      ...(restore.length > 0 ? { fileChanges: { changed: restore } } : {}),
    });
    // Reported changed now; kept for the next snapshot had this one thrown.
    this.pendingRestore.length = 0;
    this.releaseHeld();
    const project = snapshot.getProject(configPath);
    if (!project) {
      snapshot.dispose();
      throw new Error(`ts7 createProgram: project failed to open for ${first}`);
    }
    return new Ts7Program(project, snapshot, this, !programOwnsHost, configPath);
  }

  getTimingInfo(): unknown {
    return this.api.getTimingInfo();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.api.close();
  }
}

/** ts.Program-shaped facade over a TS7 Project: same-name query surface plus
 * getTypeChecker() returning the memoizing/batching CheckerFacade. dispose()
 * releases the snapshot (and the host, when this program spawned it). */
export class Ts7Program {
  private sourceFilesCache: readonly SourceFile[] | null = null;
  private checkerFacade: CheckerFacade | null = null;

  constructor(
    /** The underlying TS7 project (program + checker + emitter). */
    readonly project: Project,
    private readonly snapshot: Snapshot,
    private readonly host: Ts7Host,
    private readonly sharedHost: boolean,
    /** The synthesized tsconfig the project was opened from. */
    readonly configPath: string,
    /** An overlay's (Ts7Host.overlayProgram): stop serving its texts, and
     * hand the snapshot to the host to dispose. */
    private readonly onDispose: (() => void) | null = null,
    /** withChecker's: the snapshot is another program's to dispose. */
    private readonly borrowed = false,
  ) {
    (project.program as unknown as { decoder: BomKeepingWtf8Decoder }).decoder = BOM_KEEPING_DECODER;
    rememberConstituents(project.checker);
  }

  getCompilerOptions(): CompilerOptions {
    return this.project.program.getCompilerOptions();
  }

  getSourceFile(fileName: string): SourceFile | undefined {
    return this.project.program.getSourceFile(resolve(fileName));
  }

  getSourceFileNames(): readonly string[] {
    return this.project.program.getSourceFileNames();
  }

  /** Materializes every file of the program (5.9.3's getSourceFiles shape).
   * 7.0.2 serves files one by one; the result is cached, so the full-program
   * sweeps (preflight's user-file scan) pay the transfer once. */
  getSourceFiles(): readonly SourceFile[] {
    if (this.sourceFilesCache === null) {
      const program = this.project.program;
      this.sourceFilesCache = program
        .getSourceFileNames()
        .map((name) => program.getSourceFile(name))
        .filter((sf): sf is SourceFile => sf !== undefined);
    }
    return this.sourceFilesCache;
  }

  getTypeChecker(): CheckerFacade {
    this.checkerFacade ??= new CheckerFacade(this.project.checker, { project: this.project });
    return this.checkerFacade;
  }

  getSyntacticDiagnostics(sourceFile?: SourceFile): readonly Diagnostic[] {
    return this.project.program.getSyntacticDiagnostics(sourceFile?.fileName);
  }

  getSemanticDiagnostics(sourceFile?: SourceFile): readonly Diagnostic[] {
    return this.project.program.getSemanticDiagnostics(sourceFile?.fileName);
  }

  getGlobalDiagnostics(): readonly Diagnostic[] {
    return this.project.program.getGlobalDiagnostics();
  }

  getProgramDiagnostics(): readonly Diagnostic[] {
    return this.project.program.getProgramDiagnostics();
  }

  getConfigFileParsingDiagnostics(): readonly Diagnostic[] {
    return this.project.program.getConfigFileParsingDiagnostics();
  }

  isSourceFileDefaultLibrary(file: SourceFile): boolean {
    return this.project.program.isSourceFileDefaultLibrary(file);
  }

  isSourceFileFromExternalLibrary(file: SourceFile): boolean {
    return this.project.program.isSourceFileFromExternalLibrary(file);
  }

  /** This program, answering type questions with `checker` (the
   * narrowing overlay's, frontend/overlay/checker.ts): the same project,
   * files and snapshot, borrowed — disposing it does nothing; this program
   * owns them. */
  withChecker(checker: CheckerFacade): Ts7Program {
    const p = new Ts7Program(this.project, this.snapshot, this.host, true, this.configPath, null, true);
    p.sourceFilesCache = this.getSourceFiles();
    p.checkerFacade = checker;
    return p;
  }

  /** This program with each file of `texts` reading as the given text
   * (Ts7Host.overlayProgram). Dispose it before this program. */
  overlay(texts: ReadonlyMap<string, string>): Ts7Program {
    return this.host.overlayProgram(this, texts);
  }

  dispose(): void {
    if (this.borrowed) return;
    // An overlay's snapshot goes to its host to hold (Ts7Host.heldSnapshot).
    if (this.onDispose !== null) this.onDispose();
    else this.snapshot.dispose();
    if (!this.sharedHost) this.host.close();
  }
}

/** The ts.createProgram-shaped entry: roots + options, tsconfig synthesized
 * behind the scenes. Without a shared host each call spawns (and owns) its
 * own tsgo server — pass one Ts7Host when building several programs (the
 * lowering world and preflight's project world). */
export function createProgram(
  rootNames: readonly string[],
  options: Ts7CompilerOptions,
  host?: Ts7Host,
): Ts7Program {
  if (host) return host.createProgram(rootNames, options);
  const first = rootNames[0];
  const owned = new Ts7Host({ cwd: first !== undefined ? dirname(resolve(first)) : process.cwd() });
  return owned.createProgram(rootNames, options, /* programOwnsHost */ true);
}

/** 5.9.3's getPreEmitDiagnostics, composed from 7.0.2's split surface (the
 * package dropped the aggregate). Order mirrors 5.9.3: config, options/
 * program, global, syntactic, semantic. */
export function getPreEmitDiagnostics(program: Ts7Program): readonly Diagnostic[] {
  return [
    ...program.getConfigFileParsingDiagnostics(),
    ...program.getProgramDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSyntacticDiagnostics(),
    ...program.getSemanticDiagnostics(),
  ];
}

/** ts.findConfigFile: nearest configName walking up from searchPath. */
export function findConfigFile(
  searchPath: string,
  fileExists: (fileName: string) => boolean = sys.fileExists,
  configName = "tsconfig.json",
): string | undefined {
  let dir = resolve(searchPath);
  for (;;) {
    const candidate = join(dir, configName);
    if (fileExists(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** The ts.sys subset the frontend uses (7.0.2 ships no ts.sys), answered
 * by the compile's source world (world/source-world.ts). */
export const sys = {
  fileExists(path: string): boolean {
    return currentWorld().isFile(path);
  },
  readFile(path: string): string | undefined {
    const world = currentWorld();
    try {
      return world.readText(path);
    } catch {
      return undefined;
    }
  },
  directoryExists(path: string): boolean {
    return currentWorld().isDirectory(path);
  },
  getCurrentDirectory(): string {
    return process.cwd();
  },
  useCaseSensitiveFileNames: true,
  newLine: "\n",
};
