// The stdlib: calls the bridge's rest functions with varying arguments.
export function chatter(n: number): void {
  pw_log();
  pw_log("n", n);
  const args: unknown[] = [];
  for (let i = 0; i < n; i++) args.push(i % 2 === 0 ? i : `s${i}`);
  pw_log(...args);
  logger.warn("w", ...args);
  logger.log("one", true, null, undefined, [1, 2], { k: n });
  logger.warn();
}
export function total(n: number): number {
  const xs: number[] = [];
  for (let i = 1; i <= n; i++) xs.push(i);
  return pw_sum(...xs) + pw_sum() + pw_sum(n, n);
}
