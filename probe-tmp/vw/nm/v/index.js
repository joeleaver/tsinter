export const entityKind = Symbol.for("kind");
export class BaseB {
  static [entityKind] = "BaseB";
  constructor(name) { this.name = name; this.nn = false; }
  notNull() { this.nn = true; return this; }
}
export class TsB extends BaseB { static [entityKind] = "TsB"; constructor(n) { super(n); this.kind = "date"; } }
export class TsStrB extends BaseB { static [entityKind] = "TsStrB"; constructor(n) { super(n); this.kind = "string"; } }
export function ts(a, mode) {
  if (mode === "string") return new TsStrB(a);
  return new TsB(a);
}
export function ts2(a) { return new TsB(a); }
export function describe(b) { return b.name + ":" + b.kind + ":" + b.nn; }
