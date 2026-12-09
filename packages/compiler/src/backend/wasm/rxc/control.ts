/* The regex compiler's control flow: RA, the A whose structured
 * constructs track block depth so a `br` names its target by label
 * (Lbl), never by a hand-counted depth. Every function
 * RegexCompilerBuilder (regex-compiler.ts) builds is written through it. */
import { A, I32, type X } from "../asm.js";
import type { ValType } from "../module.js";

/** A branch target: the block depth at which it was opened. */
export class Lbl {
  constructor(readonly depth: number) {}
}

/** A with depth-tracked control flow and labelled loops. */
export class RA extends A {
  private dep = 0;
  override if(cond: X, then: () => void, els?: () => void): void {
    cond();
    this.c.ifVoid();
    this.dep++;
    then();
    if (els !== undefined) {
      this.c.else_();
      els();
    }
    this.c.end();
    this.dep--;
  }
  override sel(t: ValType, cond: X, a: X, b: X): X {
    return () => {
      cond();
      this.c.ifResult(t);
      this.dep++;
      a();
      this.c.else_();
      b();
      this.c.end();
      this.dep--;
    };
  }
  override andThen(a: X, b: X): X {
    return this.sel(I32, a, b, this.i(0));
  }
  override orElse(a: X, b: X): X {
    return this.sel(I32, a, this.i(1), b);
  }
  /** for (;;) body — `cont` re-enters, `brk` leaves; falling off the end
   * of `body` re-enters too. */
  loop(body: (brk: Lbl, cont: Lbl) => void): void {
    this.c.block();
    this.dep++;
    const brk = new Lbl(this.dep);
    this.c.loop();
    this.dep++;
    const cont = new Lbl(this.dep);
    body(brk, cont);
    this.br(cont);
    this.c.end();
    this.dep--;
    this.c.end();
    this.dep--;
  }
  override while(cond: X, body: () => void): void {
    this.loop((brk) => {
      this.if(this.not(cond), () => this.br(brk));
      body();
    });
  }
  /** while (cond) with break/continue labels. */
  whileL(cond: X, body: (brk: Lbl, cont: Lbl) => void): void {
    this.loop((brk, cont) => {
      this.if(this.not(cond), () => this.br(brk));
      body(brk, cont);
    });
  }
  br(l: Lbl): void {
    this.c.br(this.dep - l.depth);
  }
  bump(local: number, n = 1): void {
    this.put(local, this.add(this.l(local), this.i(n)));
  }
  /** v in [lo, hi] (signed; -1 is never inside a non-negative range). */
  inR(v: X, lo: number, hi: number): X {
    return this.both(this.ge(v, this.i(lo)), this.le(v, this.i(hi)));
  }
  anyEq(v: X, ks: readonly number[]): X {
    let acc = this.eq(v, this.i(ks[0]!));
    for (const k of ks.slice(1)) acc = this.or(acc, this.eq(v, this.i(k)));
    return acc;
  }
}
