/* GH #1051: compiles a program and follows the calls its own functions make
 * into the runtime: which can leave an exception pending, and is it tested for
 * before anything else of the program runs? */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../../src/index.js";
import { HARMLESS } from "./known.js";
import { readModule, type Reading } from "./module.js";
import { nodeName, recordNodes, type Written, type WrittenFunction } from "./nodes.js";
import { NONE, walk } from "./walk.js";

/** What was seen of one kind of node (a runtime call by its name). `yes` and
 * `maybe` hold an example each: how it gets to a raise. `maybe`: only through
 * a call by reference, whose target the analysis can't name. */
export interface Seen {
  isLibCall: boolean;
  raises: { yes?: string; maybe?: string };
  unchecked: { yes?: string; maybe?: string };
}
export type Findings = Map<string, Seen>;
/** The entries of HARMLESS that something fitted. */
export const usedHarmless = new Set<string>();

export interface Program { name: string; file: string; dynamic: boolean }

export async function followProgram(p: Program): Promise<Findings> {
  const outDir = mkdtempSync(join(tmpdir(), "tsinter-follow-"));
  try {
    const written = await recordNodes(async () => {
      const res = await compile(p.file, { outPath: join(outDir, "p.wasm"), outDir, backend: "wasm", dynamic: p.dynamic });
      if (!res.ok) throw new Error(`${p.name} doesn't build: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
    });
    if (written.length === 0) throw new Error(`${p.name}: no module was written while it was compiled`);
    const all: Findings = new Map();
    for (const w of written) addTo(all, followModule(w));
    return all;
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

export function followModule({ bytes, kindG, functions }: Written): Findings {
  const found: Findings = new Map();
  const seenOf = (n: Parameters<typeof nodeName>[0]): Seen => {
    const name = nodeName(n);
    let s = found.get(name);
    if (s === undefined) found.set(name, (s = { isLibCall: n.kind === "libCall", raises: {}, unchecked: {} }));
    return s;
  };
  for (const f of functions) for (const n of f.nodes) seenOf(n);
  // A module without the cell has nothing that raises.
  if (kindG === null) return found;
  const m = readModule(bytes, kindG, functions.map((f) => f.func), HARMLESS);
  const owner = (f: WrittenFunction, node: number): string => (node < 0 ? "" : nodeName(f.nodes[node]!));
  for (const f of functions) {
    const body = m.bodies[f.func]!;
    // The body has a front of its own (written last) and one `end` more.
    const front = body.size - 1 - f.size;
    if (front < 0) throw new Error(`${f.name}: the module holds fewer bytes than the walk wrote`);
    const marks = f.marks.map((k) => ({ ...k, pos: k.pos + front }));
    for (const reading of ["direct", "any"] as Reading[]) {
      const key = reading === "direct" ? "yes" : "maybe";
      const way = (op: number): string => `${f.name}: ${m.way(reading, body.ops[op]!)}`;
      walk(body.ops, NONE, (op, node) => m.effect(reading, op, owner(f, node)), {
        marks,
        raises: (op, node) => { const s = seenOf(f.nodes[node]!); if (s.raises.yes === undefined) s.raises[key] ??= way(op); },
        unchecked: (op, node, why) => { const s = seenOf(f.nodes[node]!); if (s.unchecked.yes === undefined) s.unchecked[key] ??= `${way(op)}; then ${why}`; },
      });
    }
  }
  for (const h of m.used) usedHarmless.add(h.from + " > " + h.to);
  return found;
}

/** Adds the findings `more`, of the program `name`, to `all`: the first
 * example is kept. */
export function addTo(all: Findings, more: Findings, name?: string): void {
  for (const [key, s] of more) {
    let a = all.get(key);
    if (a === undefined) all.set(key, (a = { isLibCall: s.isLibCall, raises: {}, unchecked: {} }));
    for (const what of ["raises", "unchecked"] as const) for (const k of ["yes", "maybe"] as const) {
      if (s[what][k] !== undefined) a[what][k] ??= (name === undefined ? "" : `${name}: `) + s[what][k];
    }
  }
}
