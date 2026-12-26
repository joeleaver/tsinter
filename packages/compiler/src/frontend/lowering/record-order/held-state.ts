/* What a point of a function knows, for the proof that a record is there
 * (held.ts, GH #1066): the locals that hold one, and which locals a part of
 * the code assigns.
 *
 * Both are asked at every branch and every nested expression. A copy of the
 * whole set at each would cost the locals of a function times its nodes, so
 * a branch keeps only what it changed, and a part's assignments are gathered
 * once. What is left grows with the code times how deep it is nested. */

/** A node of the IR, read by kind. */
export type Node = { kind: string; loc?: { file: string; start: number } } & Record<string, unknown>;

/** The locals that hold a record; `!p` for a parameter known to hold none.
 *
 * A branch reads through to the state it left, so that state must not change
 * before the branch is done with (`take`, or no use of it after). */
export class State {
  private readonly changed = new Map<string, boolean>();
  constructor(private readonly from: State | null = null) {}

  has(id: string): boolean {
    let known = this.changed.get(id);
    for (let s = this.from; known === undefined && s !== null; s = s.from) known = s.changed.get(id);
    return known ?? false;
  }
  set(id: string, held: boolean): void {
    if (this.has(id) !== held) this.changed.set(id, held);
  }
  without(ids: Iterable<string>): void {
    for (const id of ids) this.set(id, false);
  }
  branch(): State {
    return new State(this);
  }
  /** What both branches of this state know. */
  both(a: State, b: State): State {
    const out = this.branch();
    for (const x of [a, b]) for (const id of State.changes(x, this)) out.set(id, a.has(id) && b.has(id));
    return out;
  }
  /** Goes on as `branch`, a branch of this state (or itself). */
  take(branch: State): void {
    for (const id of [...State.changes(branch, this)]) this.set(id, branch.has(id));
  }
  /** What may differ between `branch` and `base`, the state it left. */
  private static *changes(branch: State, base: State): Iterable<string> {
    for (let s = branch; s !== base; s = s.from) {
      if (s.from === null) throw new Error("lowerer bug: not a branch of this state");
      yield* s.changed.keys();
    }
  }
}

export const parts = (n: object): unknown[] => Object.entries(n).filter(([k]) => k !== "loc" && k !== "type").map(([, v]) => v);

/** Every node in `v`, itself included, in the order they are written. */
export function eachNode(v: unknown, f: (n: Node) => void): void {
  const left = [v];
  while (left.length > 0) {
    const x = left.pop();
    if (x === null || typeof x !== "object") continue;
    if (!Array.isArray(x) && typeof (x as Node).kind === "string") f(x as Node);
    const inner = Array.isArray(x) ? x : parts(x);
    for (let i = inner.length - 1; i >= 0; i--) left.push(inner[i]);
  }
}

/** Stands for a `break` among the names `Assigned.in` gives. */
const BREAK = "\0break";
const NONE: ReadonlySet<string> = new Set();

/** What each part of a function assigns, gathered once per part. */
export class Assigned {
  private readonly known = new WeakMap<object, ReadonlySet<string>>();

  /** The locals `v` assigns or declares. */
  in(v: unknown): ReadonlySet<string> {
    if (v === null || typeof v !== "object") return NONE;
    let out = this.known.get(v);
    if (out === undefined) this.known.set(v, (out = this.gather(v)));
    return out;
  }
  breaks(v: unknown): boolean {
    return this.in(v).has(BREAK);
  }
  private gather(v: object): ReadonlySet<string> {
    const n = v as Node;
    const own: string[] = [];
    if (!Array.isArray(v) && typeof n.kind === "string") {
      if (n.kind === "break") own.push(BREAK);
      if (n.kind !== "varRef") for (const k of ["localId", "catchLocalId"]) if (typeof n[k] === "string") own.push(n[k] as string);
    }
    const inner = (Array.isArray(v) ? v : parts(v)).map((x) => this.in(x)).filter((s) => s.size > 0);
    // (most parts assign nothing, or what their one part does)
    if (own.length === 0 && inner.length <= 1) return inner[0] ?? NONE;
    const out = new Set(own);
    for (const s of inner) for (const id of s) out.add(id);
    return out;
  }
}
