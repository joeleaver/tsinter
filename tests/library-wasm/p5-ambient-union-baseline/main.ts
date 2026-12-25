class K {
  a = <T,>(x: T): T => x;
  b = 1;
}
function said(f: () => string): string {
  try {
    return f();
  } catch (e) {
    return `${(e as Error).name}: ${(e as Error).message}`;
  }
}
export function generic(): string {
  const o: { a: any } = { a: <T,>(x: T): T => x };
  return `${typeof o.a} ${o.a(3)} ${o.a("s")} ${said(() => typeof pw_never(new K()))}`;
}
