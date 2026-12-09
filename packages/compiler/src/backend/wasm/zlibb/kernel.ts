/* K, a zlib function under construction: the expression DSL, labelled
 * control flow, the module globals and the work area's loads and
 * stores. */
import { A, Fn, type X } from "../asm.js";
import type { Code } from "../code.js";
import { I32, type ValType } from "../module.js";

/* ── a function under construction: the DSL plus labelled control flow
 *    and work-area access ─────────────────────────────────────────────── */

export type Label = object;

export class K {
  readonly c: Code;
  private readonly frames: Label[] = [];
  constructor(
    readonly f: Fn,
    readonly $: A,
    private readonly zb: number,
    private readonly gl: (name: string) => number,
  ) {
    this.c = f.c;
  }

  i(n: number): X {
    return this.$.i(n);
  }
  l(n: number): X {
    return this.$.l(n);
  }
  local(t: ValType = I32): number {
    return this.f.local(t);
  }
  put(local: number, v: X): void {
    this.$.put(local, v);
  }
  G(name: string): X {
    return this.$.g(this.gl(name));
  }
  S(name: string, v: X): void {
    this.$.gput(this.gl(name), v);
  }
  /** name += n */
  inc(name: string, v: X): void {
    this.S(name, this.$.add(this.G(name), v));
  }
  dec(name: string, v: X): void {
    this.S(name, this.$.sub(this.G(name), v));
  }

  /* work-area access: zb + (idx << shift) with a constant region offset */
  private addr(idx: X | null, shift: number): void {
    this.c.globalGet(this.zb);
    if (idx !== null) {
      idx();
      if (shift !== 0) {
        this.c.i32Const(shift);
        this.c.i32Shl();
      }
      this.c.i32Add();
    }
  }
  /** The absolute address of region offset `off` plus a byte index. */
  abs(off: number, idx: X | null = null): X {
    return () => {
      this.addr(idx, 0);
      if (off !== 0) {
        this.c.i32Const(off);
        this.c.i32Add();
      }
    };
  }
  m8(off: number, idx: X | null = null): X {
    return () => {
      this.addr(idx, 0);
      this.c.load8UAt(off);
    };
  }
  m16(off: number, idx: X | null = null, shift = 1): X {
    return () => {
      this.addr(idx, shift);
      this.c.load16UAt(off);
    };
  }
  m32(off: number, idx: X | null = null, shift = 2): X {
    return () => {
      this.addr(idx, shift);
      this.c.load32At(off);
    };
  }
  s8(off: number, idx: X | null, v: X): void {
    this.addr(idx, 0);
    v();
    this.c.store8At(off);
  }
  s16(off: number, idx: X | null, v: X, shift = 1): void {
    this.addr(idx, shift);
    v();
    this.c.store16At(off);
  }
  s32(off: number, idx: X | null, v: X, shift = 2): void {
    this.addr(idx, shift);
    v();
    this.c.store32At(off);
  }
  /** ct_data: Freq/Code at +0, Dad/Len at +2, four bytes per entry. The
   * tree is a region offset held in a value (a parameter or constant). */
  fc(tree: X, n: X): X {
    return this.m16(0, this.$.add(this.$.shl(n, this.i(2)), tree), 0);
  }
  dl(tree: X, n: X): X {
    return this.m16(2, this.$.add(this.$.shl(n, this.i(2)), tree), 0);
  }
  setFc(tree: X, n: X, v: X): void {
    this.s16(0, this.$.add(this.$.shl(n, this.i(2)), tree), v, 0);
  }
  setDl(tree: X, n: X, v: X): void {
    this.s16(2, this.$.add(this.$.shl(n, this.i(2)), tree), v, 0);
  }

  /* control flow with labels */
  private depth(l: Label): number {
    const i = this.frames.lastIndexOf(l);
    if (i < 0) throw new Error("zlib.ts: branch to a label that is not open");
    return this.frames.length - 1 - i;
  }
  if(cond: X, then: () => void, els?: () => void): void {
    cond();
    this.c.ifVoid();
    this.frames.push({});
    then();
    if (els !== undefined) {
      this.c.else_();
      els();
    }
    this.frames.pop();
    this.c.end();
  }
  block(body: (out: Label) => void): void {
    const l: Label = {};
    this.c.block();
    this.frames.push(l);
    body(l);
    this.frames.pop();
    this.c.end();
  }
  loop(body: (top: Label) => void): void {
    const l: Label = {};
    this.c.loop();
    this.frames.push(l);
    body(l);
    this.frames.pop();
    this.c.end();
  }
  br(l: Label): void {
    this.c.br(this.depth(l));
  }
  brIf(l: Label, cond: X): void {
    cond();
    this.c.brIf(this.depth(l));
  }
  /** while (cond) body — `brk` leaves, `cont` re-tests. */
  while(cond: X, body: (brk: Label, cont: Label) => void): void {
    this.block((brk) =>
      this.loop((top) => {
        this.brIf(brk, this.$.not(cond));
        this.block((cont) => body(brk, cont));
        this.br(top);
      }),
    );
  }
  /** do body while (cond) — `cont` goes to the test. */
  doWhile(body: (brk: Label, cont: Label) => void, cond: X): void {
    this.block((brk) =>
      this.loop((top) => {
        this.block((cont) => body(brk, cont));
        this.brIf(top, cond);
      }),
    );
  }
  /** for (;;) body */
  forever(body: (brk: Label, cont: Label) => void): void {
    this.block((brk) =>
      this.loop((top) => {
        body(brk, top);
        this.br(top);
      }),
    );
  }
  /** for (i = from; i < to; i++) body — signed compare; `cont` steps. */
  for(i: number, from: X, to: X, body: (brk: Label, cont: Label) => void): void {
    this.put(i, from);
    this.block((brk) =>
      this.loop((top) => {
        this.brIf(brk, this.$.not(this.$.lt(this.l(i), to)));
        this.block((cont) => body(brk, cont));
        this.put(i, this.$.add(this.l(i), this.i(1)));
        this.br(top);
      }),
    );
  }
  /** switch (sel) { case 0: ... case n-1: ... } with C fallthrough: each
   * body runs into the next; `sel` outside 0..n-2 runs the last. */
  switch(sel: X, cases: (() => void)[]): void {
    const n = cases.length;
    const labels: Label[] = cases.map(() => ({}));
    for (let k = n - 1; k >= 0; k--) {
      this.c.block();
      this.frames.push(labels[k]!);
    }
    sel();
    this.c.brTable(
      labels.slice(0, n - 1).map((l) => this.depth(l)),
      this.depth(labels[n - 1]!),
    );
    for (let k = 0; k < n; k++) {
      this.frames.pop();
      this.c.end();
      cases[k]!();
    }
  }
  ret(v?: X): void {
    this.$.ret(v);
  }
}
