/* GH #1051: is each place in the compiler that writes a check held by the
 * programs? It is if the check, taken out of a finished function, leaves a gap
 * there that is not a known one: then the loss of the check fails
 * pending-calls.test.ts. A place is counted once for each kind of node that
 * writes its check there; the shared place (runtime-calls.ts), which writes the
 * checks of all kinds alike, is one place. */
import { nodeName, type Writer, type WrittenFunction } from "./nodes.js";
import { CELL, type Body } from "./ops.js";

const SHARED = "assembler/errors/runtime-calls.ts";

interface Place { by: Writer; kind: string; held: boolean }

export interface Checks {
  known: ReadonlySet<string>;
  places: Map<string, Place>;
}

export const newChecks = (known: ReadonlySet<string>): Checks => ({ known, places: new Map() });

/** Looks at the places that wrote the checks of `f` and are not held yet.
 * `gapsOf` follows the function with another body. */
export function proveChecks({ known, places }: Checks, f: WrittenFunction, body: Body, gapsOf: (without: Body) => Iterable<string>): void {
  const front = body.size - 1 - f.size;
  const open = new Map<Place, { from: number; to: number }[]>();
  for (const { from, to, node, by } of f.checks) {
    const kind = nodeName(f.nodes[node]!);
    const id = by.file === SHARED ? SHARED : `${by.file}:${by.line}:${by.column} ${kind}`;
    let place = places.get(id);
    if (place === undefined) places.set(id, (place = { by, kind: by.file === SHARED ? "every kind" : kind, held: false }));
    if (place.held) continue;
    const ranges = open.get(place);
    const range = { from: from + front, to: to + front };
    if (ranges === undefined) open.set(place, [range]); else ranges.push(range);
  }
  for (const [place, ranges] of open) {
    const inside = (pos: number): boolean => ranges.some((r) => r.from <= pos && pos < r.to);
    for (const r of ranges) {
      const first = body.ops.find((op) => op.pos >= r.from);
      if (first?.k !== "if" || first.test?.var !== CELL || first.pos >= r.to) throw new Error(`${f.name}: no check stands where ${place.by.file} wrote one for ${place.kind}`);
    }
    const without = { ...body, ops: body.ops.filter((op) => !inside(op.pos)) };
    for (const gap of gapsOf(without)) if (!known.has(gap)) { place.held = true; break; }
  }
}

/** The places that are not held: "<file>: <kind of node>", with a number in
 * the file's order where a file has several for the kind. */
export function notHeld({ places }: Checks): string[] {
  const alike = new Map<string, Place[]>();
  for (const p of places.values()) {
    const name = `${p.by.file}: ${p.kind}`;
    const l = alike.get(name);
    if (l === undefined) alike.set(name, [p]); else l.push(p);
  }
  return [...alike].flatMap(([name, l]) => l
    .sort((a, b) => a.by.line - b.by.line || a.by.column - b.by.column)
    .flatMap((p, i) => (p.held ? [] : [l.length === 1 ? name : `${name}, place ${i + 1} of ${l.length}`]))).sort();
}
