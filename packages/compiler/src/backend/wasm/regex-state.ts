/* Board #301: the regex methods over a STATEFUL regex value — lastIndex
 * modelled (SEMANTICS.md S003's regex amendment, retired by this unit).
 *
 * One helper per spec algorithm, each a module function built on first
 * use (the methods live in parts under regex-stateb/), so a call site is
 * "evaluate the operands, call the helper":
 *
 *   bexec     RegExpBuiltinExec — reads lastIndex (ToLength) when the
 *             regex is global or sticky, writes the match end or 0
 *   exec      RegExp.prototype.exec: bexec + the honest string[] row
 *   match     Symbol.match: exec when not global; every whole match when
 *             global (lastIndex reset to 0 first, empty matches advance)
 *   replace   Symbol.replace with a string template (GetSubstitution)
 *   collect   Symbol.replace's collection phase for a FUNCTION replacer:
 *             every result as a row, positions alongside — the frontend
 *             calls the replacer afterwards, so user code never runs
 *             while the matcher is mid-match (its hoisted globals — the
 *             backtrack stack, the capture arrays — are never re-entered)
 *   matchAll  String.prototype.matchAll's drain over the spec's CLONE: it
 *             starts at ToLength(re.lastIndex) and never writes re
 *   split     Symbol.split (limit, capture splicing) — the spec's sticky
 *             splitter emulated by searching from q with the regex's own
 *             bytecode (sticky regexes probe per position)
 *
 * The retired C and LLVM lanes ran the same algorithms in their own C
 * runtime; the regex differential fuzz now holds this lane to Node
 * (packages/compiler/test/regex-state-fuzz.test.ts).
 * Positions are UTF-16 indices; a capture that did not participate reads
 * Node's `undefined` in a row and a split piece under undefSlots (the
 * WasmGC lanes — "" only in hand-built IR without it, S064's c/llvm
 * reading) and -1 in a position list. */
import { A, Fn } from "./asm.js";
import type { ModuleBuilder, ValType } from "./module.js";
import type { RegexInterpreterBuilder } from "./regex-interpreter.js";
import type { RegexBuilder } from "./regex-value.js";
import type { VecBuilder, VecInfo } from "./arrays.js";
import { installPart } from "../../partial-class/install-part.js";
import { reStateCorePart } from "./regex-stateb/core.js";
import { reStateViewsPart } from "./regex-stateb/views.js";
import { reStateMatchPart } from "./regex-stateb/match.js";
import { reStateReplacePart } from "./regex-stateb/replace.js";
import { reStateSplitPart } from "./regex-stateb/split.js";
import { reStateGroupsPart } from "./regex-stateb/groups.js";

export interface RegexStateDeps {
  mb: ModuleBuilder;
  strT: number;
  re: RegexBuilder;
  interp: RegexInterpreterBuilder;
  vecs: VecBuilder;
  rowVec: VecInfo; // string[]
  rowsVec: VecInfo; // string[][]
  numVec: VecInfo; // number[]
  slice: () => number; // %w.str.slice (str, f64, f64) -> str
  join: () => number; // %w.vec.join over rowVec (vec, sep) -> str
  getSubstitution: () => number; // (S, start, end, cap, ncap, names, tpl) -> str
  indexOf: () => number; // %w.str.indexOf (str, needle, f64 from) -> f64
  /** Strings unit S3, a module with slice views (slices.ts): the
   * piece builder (%w.str.span: base, off, cnt -> str value) — rows,
   * global-match and split pieces are then values (a view at 13 units or
   * more) — and the window reader behind the view entry points (execV,
   * bexecV, matchV, searchV), whose subject is a str VALUE matched in
   * place through interp.execW. */
  /** Unit U (SEMANTICS.md S119, S064): the module holds `undefined` in its
   * string slots (undefSlots) — a capture that did not participate is then
   * Node's `undefined` (a null ref) in every row and split piece; without
   * it (hand-built IR) the old "" stands. */
  undefCaps?: boolean;
  views?: {
    span: () => number;
    window: ($: A, x: number, b: number, off: number, len: number) => void;
  };
}

export class RegexStateBuilder {
  readonly cache = new Map<string, number>();
  constructor(readonly d: RegexStateDeps) {}

  ref(t: number): ValType {
    return { kind: "ref", nullable: true, typeIndex: t };
  }
  get reT(): ValType {
    return this.ref(this.d.re.regexType);
  }
  get strRefT(): ValType {
    return this.ref(this.d.strT);
  }
  get capT(): ValType {
    return this.ref(this.d.interp.capType);
  }
  get rowT(): ValType {
    return this.d.vecs.vecRef(this.d.rowVec);
  }
  get rowsT(): ValType {
    return this.d.vecs.vecRef(this.d.rowsVec);
  }
  get numT(): ValType {
    return this.d.vecs.vecRef(this.d.numVec);
  }

  fn(name: string, params: ValType[], results: ValType[], body: ($: A) => void): number {
    const hit = this.cache.get(name);
    if (hit !== undefined) return hit;
    const idx = this.d.mb.declareFunc(this.d.mb.funcType(params, results), `%w.re.${name}`);
    this.cache.set(name, idx);
    const f = new Fn(params.length);
    const $ = new A(f);
    body($);
    this.d.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  /** The type of a piece (a `$.sel` arm's). */
  get pieceT(): ValType {
    return this.d.views === undefined ? this.strRefT : { kind: "ref", nullable: true, typeIndex: -0x13 };
  }

  get views(): NonNullable<RegexStateDeps["views"]> {
    const v = this.d.views;
    if (v === undefined) throw new Error("wasm emitter bug: a regex view entry point in a module without views");
    return v;
  }
}

/* RegexStateBuilder's methods that live in part files (regex-stateb/, partial-class/install-part.ts). */
installPart(RegexStateBuilder, reStateCorePart);
installPart(RegexStateBuilder, reStateViewsPart);
installPart(RegexStateBuilder, reStateMatchPart);
installPart(RegexStateBuilder, reStateReplacePart);
installPart(RegexStateBuilder, reStateSplitPart);
installPart(RegexStateBuilder, reStateGroupsPart);
