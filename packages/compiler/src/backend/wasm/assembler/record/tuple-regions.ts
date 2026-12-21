/* Assembler part: one closed test for a whole statement.
 *
 * An access of an opening tuple's element tests whether the tuple is closed
 * (record/tuple-open.ts). Where a statement accesses the same tuples again
 * and again, `[a[0] + b[0], a[1] + b[1], a[2] + b[2]]` or a loop writing
 * one, the tests are repeated though nothing in between can change the
 * answer. Such a statement is emitted twice under ONE test: a copy for
 * tuples that are all closed, whose accesses read and write the inline
 * element with no test, and the ordinary copy for every other case (one
 * of them opened, or a slot holding undefined, which stops by name).
 *
 * That is sound because
 *   - a closed tuple becomes open only in `tupleOpen` and in a dynamic
 *     value's exit (`jsUnview`), and a statement qualifies only if it is
 *     built from the node kinds listed below: none of them is one of those
 *     two, calls a function of the program, or runs one implicitly;
 *   - a tuple counts only through an unboxed local the statement itself
 *     neither declares nor assigns, so the local names one object
 *     throughout.
 *
 * A program where no tuple opens never comes here.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { WExpr, WStmt } from "../../smb/wir.js";
import type { ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import type { TupleOpenLayout } from "./tuple-open.js";

/** The kinds a statement may be made of: arithmetic on what locals, tuples,
 * records, fields and arrays hold, and the control flow around it. */
const PLAIN = new Set([
  "exprStmt", "varDecl", "assign", "return", "if", "while", "doWhile", "for", "block", "break", "continue", "recordSet",
  "numLit", "boolLit", "varRef", "bin", "unary", "incDec", "assignExpr", "logical", "ternary",
  "recordGet", "recordLit", "fieldGet", "arrayGet", "tupleLength", "isUndef",
]);
/** Library calls that only compute a number from numbers. */
const PURE_LIB = /^math\./;
const LOOPS = new Set(["while", "doWhile", "for"]);
/** The lowering's own helper that throws Node's TypeError for a write to a
 * property of undefined, and does nothing else (frontend exprs/element-write.ts). */
const THROWS = /^%undef\.set\.\d+$/;
/** The largest statement emitted twice, in IR nodes. */
const MAX_NODES = 400;

interface Scan {
  nodes: number;
  /** Per local: how often its tuple's elements are accessed, a loop's
   * access counting as two. */
  uses: Map<string, { shapeId: string; n: number }>;
  assigned: Set<string>;
}

/** Counts a statement's accesses; false when it does not qualify. */
function scan(node: unknown, inLoop: boolean, s: Scan): boolean {
  if (node === null || typeof node !== "object") return true;
  if (Array.isArray(node)) return node.every((x) => scan(x, inLoop, s));
  const n = node as WExpr | WStmt;
  if (typeof (n as { kind?: unknown }).kind === "string") {
    if (++s.nodes > MAX_NODES) return false;
    if (!PLAIN.has(n.kind) && !(n.kind === "libCall" && PURE_LIB.test(n.fn)) && !(n.kind === "call" && THROWS.test(n.callee))) return false;
    if (n.kind === "varDecl" || n.kind === "assign" || n.kind === "assignExpr" || n.kind === "incDec") s.assigned.add(n.localId);
    if ((n.kind === "recordGet" || n.kind === "recordSet") && n.obj.kind === "varRef") {
      const use = s.uses.get(n.obj.localId);
      if (use === undefined) s.uses.set(n.obj.localId, { shapeId: n.shapeId, n: inLoop ? 2 : 1 });
      else use.n += inLoop ? 2 : 1;
    }
  }
  const loop = inLoop || LOOPS.has(n.kind);
  return Object.entries(n).every(([k, v]) => k === "type" || k === "loc" || scan(v, loop, s));
}

export const tupleRegionsPart = {
  /** Emits `s` under one test when that saves some; false when it does
   * not, with nothing emitted. */
  walkTupleRegion(s: WStmt): boolean {
    if (this.fn.closedTuples !== null) return false;
    const seen: Scan = { nodes: 0, uses: new Map(), assigned: new Set() };
    if (!scan(s, false, seen)) return false;
    const tuples: { id: string; o: TupleOpenLayout }[] = [];
    for (const [id, use] of seen.uses) {
      const local = this.fn.localById.get(id);
      if (use.n < 2 || seen.assigned.has(id) || local === undefined || local.boxed === true || local.tdz === true) continue;
      const info = this.recordInfo(use.shapeId, s.loc, false);
      if (info?.tuple === true && info.open !== null) tuples.push({ id, o: info.open });
    }
    if (tuples.length === 0) return false;
    const code = this.fn.code;
    const closed = new Map<string, number>();
    const held: { t: ValType; slot: number }[] = [];
    tuples.forEach(({ id, o }, i) => {
      const slot = this.localIndex(id);
      const push = (): void => code.localGet(slot);
      push();
      code.refIsNull();
      code.ifResult({ kind: "i32" });
      code.i32Const(0);
      code.else_();
      this.emitTupleClosed(code, o, push);
      code.end();
      if (i > 0) code.i32And();
    });
    this.openIf();
    for (const { id, o } of tuples) {
      const slot = this.localIndex(id);
      if (!o.either) {
        closed.set(id, slot);
        continue;
      }
      const t: ValType = { kind: "ref", nullable: true, typeIndex: o.ext };
      const ext = this.acquireScratch(t);
      held.push({ t, slot: ext });
      this.emitTupleExt(code, o, () => code.localGet(slot));
      code.localSet(ext);
      closed.set(id, ext);
    }
    this.fn.closedTuples = closed;
    this.walkStmt(s);
    code.else_();
    // Nothing is known closed here, and nothing inside is split again.
    this.fn.closedTuples = new Map();
    this.walkStmt(s);
    this.close();
    this.fn.closedTuples = null;
    for (const h of held) this.releaseScratch(h.t, h.slot);
    return true;
  },

  /** The slot of a local known to hold a closed tuple here, or null. */
  closedTupleSlot(obj: WExpr): number | null {
    return obj.kind === "varRef" ? this.fn.closedTuples?.get(obj.localId) ?? null : null;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkTupleRegion: (typeof tupleRegionsPart)["walkTupleRegion"];
    closedTupleSlot: (typeof tupleRegionsPart)["closedTupleSlot"];
  }
}
