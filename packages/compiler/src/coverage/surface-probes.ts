/* Measured surface statuses for the manifest (surface-manifest.ts).
 *
 * Two parts of the manifest can't be read from a table, because the table
 * says what the LEGACY lowering did with a surface, not what the default
 * build does: the island-backed stdlib rows (ISLAND_SURFACE) and the
 * dynamic-family fence codes (FENCE_CODES rows with status
 * "dynamic-only"). On the WasmGC lanes (the only lanes since N4 (native))
 * the lowerer runs with one dynamic world (`sharedDynamic`), so much of
 * what the legacy lowering sent to the embedded engine now lowers with no
 * flag at all (GH #545).
 *
 * So the generator MEASURES those statuses: it writes small probe programs
 * and runs them through analyze(), the flagless build's own lowering.
 *   - An island row's status is that of its call at full arity: static
 *     when it lowers; otherwise it must be refused with one surface code,
 *     and it is dynamic-only when --dynamic compiles the call, unsupported
 *     when --dynamic refuses it too. A static row's note is the arity
 *     range that lowers.
 *   - A dynamic-family fence code is projected only with evidence: a
 *     witness program that the flagless build refuses with exactly that
 *     code. It is dynamic-only when the witness analyzes clean under
 *     --dynamic, and unsupported when --dynamic refuses it too. A code with
 *     no reachable site instead carries a stated reason, and the manifest's
 *     coverage notes name it. Generation fails when a code has neither, or
 *     when a witness stops witnessing its code — the manifest can't
 *     silently drift. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { analyze } from "../driver/analyze.js";
import { FENCE_CODES, UNSUPPORTED } from "../diagnostics/registry/unsupported.js";
import type { IrType } from "../ir/nodes.js";
import type { IslandFnEntry } from "../frontend/lowering/surfaces/island.js";

/** One probe: main.ts's text, plus files beside it (relative path → text). */
export interface ProbeProgram {
  source: string;
  files?: Record<string, string>;
}

export type ProbeVerdict =
  | { lowered: true }
  | { lowered: false; preflight: boolean; codes: string[] };

/** The manifest status a registry code stands for, or null for a code
 * that isn't a surface code (preflight gates, internal errors, ...). */
export function statusOfCode(code: string): "dynamic-only" | "unsupported" | null {
  const fence = Object.hasOwn(FENCE_CODES, code) ? FENCE_CODES[code] : undefined;
  if (fence !== undefined) return fence.status;
  return Object.hasOwn(UNSUPPORTED, code) ? "unsupported" : null;
}

/** Runs probe programs through analyze(), each in its own directory under
 * one temporary root. dispose() removes the root. */
export class SurfaceProber {
  private readonly root = mkdtempSync(join(tmpdir(), "scr-manifest-probe-"));
  private next = 0;

  private write(probe: ProbeProgram): string {
    const dir = join(this.root, String(this.next++));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "main.ts");
    writeFileSync(file, probe.source);
    for (const [rel, text] of Object.entries(probe.files ?? {})) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    return file;
  }

  /** The flagless (or, with `dynamic`, the --dynamic) verdict on a probe. */
  verdict(probe: ProbeProgram, dynamic = false): ProbeVerdict {
    const { coverage } = analyze(this.write(probe), { dynamic });
    if (!coverage.preflightFailed && coverage.diagnostics.length === 0 && coverage.stats.statementsFailed === 0) {
      return { lowered: true };
    }
    const codes = [...new Set(coverage.diagnostics.map((d) => d.code))].sort();
    return { lowered: false, preflight: coverage.preflightFailed, codes };
  }

  dispose(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

function describeVerdict(v: ProbeVerdict): string {
  return v.lowered ? "lowered it" : `${v.preflight ? "failed preflight" : "refused it"} with [${v.codes.join(", ")}]`;
}

/** A literal of an island row's declared argument type. */
function argLiteral(t: IrType, row: string): string {
  switch (t.kind) {
    case "f64":
      return "2";
    case "string":
      return '"a"';
    case "bool":
      return "true";
    default:
      throw new Error(`surface probe: island row ${row} takes a '${t.kind}' argument, which has no probe literal`);
  }
}

export type IslandRowStatus =
  | { status: "static"; minArgs: number; maxArgs: number }
  | { status: "dynamic-only"; code: string }
  | { status: "unsupported"; code: string; dynamicCodes: string[] };

/** The measured status of one ISLAND_SURFACE method row: static when its
 * full-arity call lowers; otherwise refused with one surface code, and
 * dynamic-only when --dynamic compiles the call, unsupported when
 * --dynamic refuses it too (with `dynamicCodes`). */
export function probeIslandMethod(
  prober: SurfaceProber,
  receiver: "number" | "string",
  name: string,
  entry: IslandFnEntry,
): IslandRowStatus {
  const row = `${receiver}.${name}`;
  if (entry.variadic === true) throw new Error(`surface probe: island row ${row} is variadic, which has no probe`);
  const recv = receiver === "number" ? "(1.5)" : '"abc"';
  const call = (n: number): ProbeProgram => ({
    source: `console.log(${recv}.${name}(${entry.args.slice(0, n).map((t) => argLiteral(t, row)).join(", ")}));\n`,
  });
  const full = prober.verdict(call(entry.args.length));
  if (!full.lowered) {
    const code = full.codes.length === 1 ? full.codes[0]! : undefined;
    if (full.preflight || code === undefined || statusOfCode(code) === null) {
      throw new Error(`surface probe: the island row ${row} probe ${describeVerdict(full)}, not with one surface code`);
    }
    // The registry status of `code` is what the code is FOR, not what this
    // row does: measure --dynamic too. The row is dynamic-only only when
    // --dynamic compiles it.
    const dynamic = prober.verdict(call(entry.args.length), true);
    if (dynamic.lowered) return { status: "dynamic-only", code };
    if (dynamic.preflight) {
      throw new Error(`surface probe: the island row ${row} probe failed preflight under --dynamic with [${dynamic.codes.join(", ")}]`);
    }
    return { status: "unsupported", code, dynamicCodes: dynamic.codes };
  }
  // The lowest arity that also lowers (the declared optional parameters
  // may or may not have a lowered form without their argument).
  let minArgs = entry.args.length;
  for (let n = 0; n < entry.args.length; n++) {
    if (prober.verdict(call(n)).lowered) {
      minArgs = n;
      break;
    }
  }
  return { status: "static", minArgs, maxArgs: entry.args.length };
}

export type DynamicFenceEvidence = { witness: ProbeProgram } | { unreached: string };

/** Evidence for each code of the dynamic family (FENCE_CODES rows with
 * status "dynamic-only"): a witness program the flagless build refuses
 * with exactly that code, or the reason no program reaches the code.
 * Every such row needs a row here (generation fails without one). */
export const DYNAMIC_FENCE_EVIDENCE: Readonly<Record<string, DynamicFenceEvidence | undefined>> = {
  SC2010: { witness: { source: 'const r = __island_eval("6 * 7");\nconsole.log(r);\n' } },
  // A typed value whose type declares its own toString, converted by
  // String(): the WasmGC lanes have no static form for it, and --dynamic
  // gives it none either (it refuses there with SC2001).
  SC2011: {
    witness: {
      source:
        'class P {\n  x = 1;\n  toString(): string {\n    return "P" + this.x;\n  }\n}\nconst p = new P();\nconsole.log(String(p));\n',
    },
  },
  SC2012: { witness: { source: 'const p = import("node:path");\nconsole.log(typeof p);\n' } },
  SC2013: {
    witness: {
      source: 'import * as mk from "mathkit";\nconsole.log(mk.add(1, 2));\n',
      files: {
        "node_modules/mathkit/package.json": '{"name":"mathkit","version":"1.0.0","main":"index.js","types":"index.d.ts"}\n',
        "node_modules/mathkit/index.js": "exports.add = (a, b) => a + b;\n",
        "node_modules/mathkit/index.d.ts": "export declare function add(a: number, b: number): number;\n",
      },
    },
  },
};

/** A dynamic-family code's measured status on the default build. */
export type DynamicFenceStatus =
  | { status: "dynamic-only" }
  | { status: "unsupported"; dynamicCodes: string[] }
  | { unreached: string };

/** Measures a dynamic-family code from its evidence: its witness's status,
 * or the stated reason it is unreached. Throws when the code has no
 * evidence or the witness no longer witnesses it. */
export function probeDynamicFence(prober: SurfaceProber, code: string): DynamicFenceStatus {
  const evidence = Object.hasOwn(DYNAMIC_FENCE_EVIDENCE, code) ? DYNAMIC_FENCE_EVIDENCE[code] : undefined;
  if (evidence === undefined) {
    throw new Error(`surface probe: dynamic-only fence code ${code} has no witness or unreached reason in DYNAMIC_FENCE_EVIDENCE`);
  }
  if ("unreached" in evidence) return evidence;
  return measureDynamicWitness(prober, code, evidence.witness);
}

/** The status `witness` shows for `code`: the flagless build must refuse
 * it with exactly `code` (else this throws). It is dynamic-only when the
 * --dynamic build lowers it, and unsupported when --dynamic refuses it
 * too (with `dynamicCodes`). */
export function measureDynamicWitness(prober: SurfaceProber, code: string, witness: ProbeProgram): DynamicFenceStatus {
  const flagless = prober.verdict(witness);
  if (flagless.lowered || flagless.preflight || flagless.codes.length !== 1 || flagless.codes[0] !== code) {
    throw new Error(`surface probe: the ${code} witness no longer witnesses it — the default build ${describeVerdict(flagless)}`);
  }
  const dynamic = prober.verdict(witness, true);
  if (dynamic.lowered) return { status: "dynamic-only" };
  if (dynamic.preflight) {
    throw new Error(`surface probe: the ${code} witness failed preflight under --dynamic with [${dynamic.codes.join(", ")}]`);
  }
  return { status: "unsupported", dynamicCodes: dynamic.codes };
}
