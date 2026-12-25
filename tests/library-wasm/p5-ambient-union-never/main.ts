export function clock(): string {
  try {
    const r = pw_never(Date.now());
    return typeof r;
  } catch (e) {
    return `${(e as Error).name}: ${(e as Error).message}`;
  }
}
