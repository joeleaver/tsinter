// GH #214 (design §4): a dynamic array, which may hold holes, never crosses
// the host boundary as a list: an `unknown[]` parameter has no profile type.
export function run(xs: unknown[]): number {
  return xs.length;
}
