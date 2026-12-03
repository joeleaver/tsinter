// GH #214 (design §4): a dynamic array, which may hold holes, never crosses
// the host boundary as a list: an `any[]` result with a hole has no profile
// type.
export function run(): any[] {
  const a: any[] = [1];
  a[3] = 4;
  return a;
}
