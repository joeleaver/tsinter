/* One wasm function under construction for HostEvBuilder
 * (hostevb/plumbing.ts's fn): its Code and its extra locals. */
import { Code } from "../code.js";
import type { ValType } from "../module.js";

export class Fn {
  readonly c = new Code();
  private readonly extra: ValType[] = [];
  constructor(private readonly nparams: number) {}
  local(t: ValType): number {
    this.extra.push(t);
    return this.nparams + this.extra.length - 1;
  }
  get locals(): ValType[] {
    return this.extra;
  }
}
