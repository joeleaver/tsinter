/* GH #1051: compiles a program and follows the calls its own functions make
 * into the runtime: which can leave an exception pending, and is it tested for
 * before anything else of the program runs? */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../../src/index.js";
import { proveChecks, type Checks } from "./checks.js";
import { HARMLESS } from "./known.js";
import { readModule, type Harmless, type Reading } from "./module.js";
import { nodeName, recordNodes, type LeaveOut, type Written, type WrittenFunction } from "./nodes.js";
import type { Body, Op } from "./ops.js";
import { KEEPS, NONE, walk, type NodeMark } from "./walk.js";

/** What was seen of one kind of node (a runtime call by its name). */
export interface Seen {
  isLibCall: boolean;
  /** An example each of how it gets to a raise. `maybe`: only through a call
   * by reference, whose target the analysis can't name. */
  raises: { yes?: string; maybe?: string };
  /** Where nothing tests for the exception: "<where it comes from>; then
   * <what comes instead of the test>", with an example each. */
  gaps: Map<string, string>;
}
export type Findings = Map<string, Seen>;
/** The entries of HARMLESS that something fitted, with the sources of an
 * exception that they were used for. */
export const usedHarmless = new Map<Harmless, Set<string>>();

export interface Program { name: string; file: string; dynamic: boolean }

/** Many functions run the accessors of a view (dyn.viewCall*), so a node may
 * well make a checked call and an unchecked one that both end there: the
 * function that the node itself calls tells them apart. */
const sourceOf = (called: string | null, from: string): string =>
  called !== null && from.startsWith("dyn.viewCall") ? `${called}: ${from}` : from;

export async function followProgram(p: Program, leaveOut?: LeaveOut, checks?: Checks): Promise<Findings> {
  const outDir = mkdtempSync(join(tmpdir(), "tsinter-follow-"));
  try {
    const written = await recordNodes(async () => {
      const res = await compile(p.file, { outPath: join(outDir, "p.wasm"), outDir, backend: "wasm", dynamic: p.dynamic });
      if (!res.ok) throw new Error(`${p.name} doesn't build: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
    }, leaveOut);
    if (written.length === 0) throw new Error(`${p.name}: no module was written while it was compiled`);
    const all: Findings = new Map();
    for (const w of written) addTo(all, followModule(w, checks));
    return all;
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

export function followModule({ bytes, kindG, functions }: Written, checks?: Checks): Findings {
  const found: Findings = new Map();
  const seenOf = (n: Parameters<typeof nodeName>[0]): Seen => {
    const name = nodeName(n);
    let s = found.get(name);
    if (s === undefined) found.set(name, (s = { isLibCall: n.kind === "libCall", raises: {}, gaps: new Map() }));
    return s;
  };
  for (const f of functions) for (const n of f.nodes) seenOf(n);
  // A module without the cell has nothing that raises.
  if (kindG === null) return found;
  const written = new Map(functions.map((f) => [f.func, f]));
  // The body has a front of its own (written last) and one `end` more.
  const marksIn = (f: WrittenFunction, body: Body): NodeMark[] => {
    const front = body.size - 1 - f.size;
    if (front < 0) throw new Error(`${f.name}: the module holds fewer bytes than the walk wrote`);
    return f.marks.map((k) => ({ ...k, pos: k.pos + front }));
  };
  const owner = (f: WrittenFunction, node: number): string => (node < 0 ? "" : nodeName(f.nodes[node]!));
  const m = readModule(bytes, kindG, [...written.keys()], HARMLESS, (body, func) => {
    const f = written.get(func)!;
    const marks = marksIn(f, body);
    const raising = new Set<string>();
    const nodes = new Map<Op, number>();
    walk(body.ops, NONE, (op, node) => { nodes.set(op, node); return KEEPS; }, {
      marks, raises: (_op, node) => { raising.add(nodeName(f.nodes[node]!)); }, unchecked: () => {},
    });
    return { raising, at: (op) => owner(f, nodes.get(op) ?? -1) || "own code" };
  });
  /** Tells of each exception in `f` that nothing tests for. */
  const follow = (f: WrittenFunction, body: Body, marks: NodeMark[], raises: (reading: Reading, op: Op, node: number) => void, gap: (reading: Reading, op: Op, node: number, what: string) => void): void => {
    for (const reading of ["direct", "any"] as Reading[]) {
      const out = new Set<number>();
      const lost: [op: number, node: number, why: string][] = [];
      walk(body.ops, NONE, (op) => m.effect(reading, op), {
        marks,
        raises: (op, node) => { out.add(op); raises(reading, body.ops[op]!, node); },
        unchecked: (op, node, why) => lost.push([op, node, why]),
      });
      // One that the node catches after all (a promise's rejection) loses nothing.
      for (const [op, node, why] of lost) if (out.has(op))
        for (const from of m.sources(reading, body.ops[op]!)) gap(reading, body.ops[op]!, node, `${sourceOf(m.called(body.ops[op]!), from)}; then ${why}`);
    }
  };
  for (const f of functions) {
    const body = m.bodies[f.func]!;
    const marks = marksIn(f, body);
    const way = (reading: Reading, op: Op): string => `${f.name}: ${m.way(reading, op)}`;
    follow(f, body, marks, (reading, op, node) => {
      const s = seenOf(f.nodes[node]!);
      if (s.raises.yes === undefined) s.raises[reading === "direct" ? "yes" : "maybe"] ??= way(reading, op);
    }, (reading, op, node, gap) => {
      const { gaps } = seenOf(f.nodes[node]!);
      if (!gaps.has(gap)) gaps.set(gap, way(reading, op));
    });
    if (checks !== undefined) proveChecks(checks, f, body, (without) => {
      const gaps = new Set<string>();
      follow(f, without, marks, () => {}, (_reading, _op, node, gap) => gaps.add(`${nodeName(f.nodes[node]!)}: ${gap}`));
      return gaps;
    });
  }
  for (const [h, sources] of m.used) usedHarmless.set(h, new Set([...usedHarmless.get(h) ?? [], ...sources]));
  return found;
}

/** Adds the findings `more`, of the program `name`, to `all`: the first
 * example is kept. */
export function addTo(all: Findings, more: Findings, name?: string): void {
  for (const [key, s] of more) {
    let a = all.get(key);
    if (a === undefined) all.set(key, (a = { isLibCall: s.isLibCall, raises: {}, gaps: new Map() }));
    const where = name === undefined ? "" : `${name}: `;
    for (const k of ["yes", "maybe"] as const) if (s.raises[k] !== undefined) a.raises[k] ??= where + s.raises[k];
    for (const [gap, way] of s.gaps) if (!a.gaps.has(gap)) a.gaps.set(gap, where + way);
  }
}
