/* Programs with a rest over a copied record (GH #312) at the end of a chain
 * in which every step reaches the one before it twice: work done again at
 * each reach doubles per step. Each prints as Node does, and the rest holds
 * what the copy lost. */

const REST = "const mk = (): { n: number } => { const o = { n: 1, e: 2 }; return o; };\nconst { n, ...r } = mk();\nconst c = n === 1;\n";
const steps = (count: number, step: (i: number) => string): string => Array.from({ length: count }, (_, i) => step(i + 1)).join("\n");

export const CHAINS = {
  /** Assignments of a value that is no rest, beside the rest in the end. */
  assignments: (count: number): string => `${REST}const a0: any = 5;
${steps(count, (i) => `const a${i}: any = c ? a${i - 1} : a${i - 1};`)}
const z: any = c ? r : a${count}; console.log(z, r);`,
  /** Assignments that carry the rest. */
  carrying: (count: number): string => `${REST}const a0: any = r;
${steps(count, (i) => `const a${i}: any = c ? a${i - 1} : a${i - 1};`)}
console.log(a${count}, a${count}.e);`,
  /** Functions that call the one before. */
  calls: (count: number): string => `${REST}const v0 = (): any => 5;
${steps(count, (i) => `const v${i} = (): any => c ? 5 : c ? v${i - 1}() : v${i - 1}();`)}
const z: any = c ? r : v${count}(); console.log(z, v${count}());`,
  /** Functions that hand the rest on. */
  carryingCalls: (count: number): string => `${REST}const v0 = (): any => r;
${steps(count, (i) => `const v${i} = (): any => c ? r : c ? v${i - 1}() : v${i - 1}();`)}
console.log(v${count}(), v${count}().e);`,
  /** Record types that hold the one before, in the original. */
  records: (count: number): string => `interface R0 { v: number }
${steps(count, (i) => `interface R${i} { a: R${i - 1}; b: R${i - 1} }`)}
const d0: R0 = { v: 7 };
${steps(count, (i) => `const d${i}: R${i} = { a: d${i - 1}, b: d${i - 1} };`)}
const mk = (): { n: number } => { const o = { n: 1, deep: d${count} }; return o; };
const { n, ...r } = mk(); const q: any = r; console.log(r, q.deep.a.b === q.deep.b.a);`,
  /** Reads down a type that holds itself. */
  recursive: (count: number): string => `interface T { n: number; l: T | null; r: T | null; v: number }
const leaf: T = { n: 3, l: null, r: null, v: 3 }; leaf.l = leaf; leaf.r = leaf;
const mk = (): { n: number } => leaf;
const { n, ...r } = mk(); const c = n === 1; const a0: any = r;
${steps(count, (i) => `const a${i}: any = c ? a${i - 1}.l : a${i - 1}.r;`)}
console.log(a${count}.v, a${count} === leaf, Object.keys(r));`,
} satisfies Record<string, (count: number) => string>;
