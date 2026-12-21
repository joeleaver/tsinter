// The bridge: rest-parameter loggers made by a factory, installed as globals.
import * as host from "pw";

const G = globalThis as unknown as Record<string, unknown>;
const str = (v: unknown): string => {
  if (typeof v === "string") return v;
  const j = JSON.stringify(v);
  return j !== undefined ? j : String(v);
};
const emitAt = (lvl: string) => (...args: unknown[]): void => host.log(lvl + " " + args.map(str).join(" "));
G.logger = { log: emitAt("I"), warn: emitAt("W") };
G.pw_log = emitAt("I");
const mkSum = (base: number) => (...xs: number[]): number => xs.reduce((s, x) => s + x, base);
G.pw_sum = mkSum(100);
