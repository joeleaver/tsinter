/* Random programs (docs/design/narrowing-after-calls.md §7.6): several variables that can be narrowed, nested control
 * flow, writers through calls, aliases and callbacks, and exceptions. A program is a function of its seed alone. */
import type { Program } from "./cross.js";

/** Mulberry32: the same numbers on every machine. */
function generator(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

interface RandomKind {
  type: string;
  /** values the writers store */
  values: string[];
  /** a narrowing test on the reference `{x}` */
  test: string;
  /** expressions valid on the narrowed reference */
  narrowed: string[];
  /** the function that shows any value of the type */
  show: string;
}

const DECLS =
  "class B { n = 1; m(): string { return 'B' + this.n; } }\n" +
  "class D extends B { a = 11; override m(): string { return 'D' + this.n; } }\n" +
  "class E extends B { b = 22; override m(): string { return 'E' + this.n; } }\n" +
  "type R1 = { k: 'a'; n: number; a: number };\ntype R2 = { k: 'b'; n: number; b: number };\n";

const KINDS: readonly RandomKind[] = [
  { type: "B", values: ["new D()", "new E()", "new B()"], test: "{x} instanceof D", narrowed: ["{x}.n", "{x}.a", "{x}.m()", "{x} instanceof D"], show: "v.m()" },
  { type: "B | null", values: ["new D()", "null", "new B()"], test: "{x} !== null", narrowed: ["{x}.n", "{x}.m()", "{x} === null"], show: "v === null ? 'null' : v.m()" },
  { type: "number | null", values: ["5", "null", "7"], test: "{x} !== null", narrowed: ["{x} + 1", "{x} === null", "{x}.toFixed(1)"], show: "String(v)" },
  { type: "string | number", values: ["'pq'", "5"], test: "typeof {x} === 'string'", narrowed: ["{x}.length", "typeof {x}", "{x} + '!'"], show: "typeof v + String(v)" },
  { type: "R1 | R2", values: ["{ k: 'a', n: 1, a: 11 }", "{ k: 'b', n: 2, b: 22 }"], test: "{x}.k === 'a'", narrowed: ["{x}.n", "{x}.a", "{x}.k", "JSON.stringify({x})"], show: "v.k + v.n" },
  { type: "boolean", values: ["true", "false"], test: "{x}", narrowed: ["{x} === true", "!{x}"], show: "String(v)" },
];

interface Ref {
  text: string;
  kind: RandomKind;
  /** the writers that store each of the kind's values */
  writers: string[];
}

export function randomProgram(seed: number): Program {
  const next = generator(seed);
  const pick = <T>(list: readonly T[]): T => list[next(list.length)]!;
  const refs: Ref[] = [];
  let decls = DECLS;
  let body = "";
  let fields = "";
  let writers = "";
  let labels = 0;
  const count = 2 + next(3);
  for (let i = 0; i < count; i++) {
    const kind = pick(KINDS);
    const form = pick(["module", "local", "field"] as const);
    const text = form === "field" ? `this.f${i}` : `v${i}`;
    const start = `((): T${i} => (${kind.values[0]}))()`;
    decls += `type T${i} = ${kind.type};\nconst S${i} = (v: T${i}): string => ${kind.show};\n`;
    const ref: Ref = { text, kind, writers: [] };
    const stores = kind.values.map((value) => `${form === "field" ? `w.f${i}` : text} = ${value};`);
    const writerDecl = stores.map((s, j) => `const p${i}_${j} = (): void => { ${s} };`).join(" ") + "\n";
    ref.writers = stores.map((_, j) => `p${i}_${j}()`);
    if (form === "module") decls += `let v${i}: T${i} = ${start};\n${writerDecl}`;
    else if (form === "local") body += `let v${i}: T${i} = ${start};\n${writerDecl}`;
    else {
      fields += `f${i}: T${i} = ${start}; `;
      writers += writerDecl;
    }
    refs.push(ref);
  }

  const write = (): string => {
    const call = pick(pick(refs).writers);
    switch (next(6)) {
      case 0:
        return `[0].forEach(() => ${call});`;
      case 1:
        return `try { ${call}; throw new Error('e'); } catch { tick++; }`;
      case 2:
        return `for (let q = 0; q < 2; q++) { ${call}; }`;
      case 3:
        return `if (tick++ % 2 === 0) { ${call}; }`;
      default:
        return `${call};`;
    }
  };
  const block = (depth: number, narrowed: readonly Ref[]): string => {
    let out = "";
    const statements = 1 + next(3);
    for (let s = 0; s < statements; s++) {
      const ref = pick(refs);
      const test = ref.kind.test.replaceAll("{x}", ref.text);
      const inner = (extra: readonly Ref[]): string => block(depth - 1, extra);
      switch (depth > 0 ? next(9) : 4 + next(4)) {
        case 0:
          out += narrowed.includes(ref) ? `${write()}\n` : `if (${test}) {\n${inner([...narrowed, ref])}} else { log('else'); ${write()} }\n`;
          break;
        case 1:
          out += `for (let i${++labels} = 0; i${labels} < 2; i${labels}++) {\n${inner(narrowed)}}\n`;
          break;
        case 2:
          out += `try {\n${inner(narrowed)}} finally { ${write()} }\n`;
          break;
        case 3: {
          const label = `l${++labels}`;
          out += `${label}: {\n${inner(narrowed)}if (tick++ > 2) break ${label};\n${inner(narrowed)}}\n`;
          break;
        }
        case 4:
        case 5:
          out += `${write()}\n`;
          break;
        case 6:
        case 7: {
          if (narrowed.length === 0) out += `log(S${refs.indexOf(ref)}(${ref.text}));\n`;
          else {
            const known = pick(narrowed);
            out += `log(${pick(known.kind.narrowed).replaceAll("{x}", known.text)});\n`;
          }
          break;
        }
        default:
          out += `{ const c${++labels} = ${ref.text}; ${write()} log(S${refs.indexOf(ref)}(c${labels})); }\n`;
      }
    }
    return out;
  };
  // Every program narrows its first variable, so none is without a subject.
  const first = refs[0]!;
  const main =
    `if (${first.kind.test.replaceAll("{x}", first.text)}) {\n${block(3, [first])}}\n` + block(3, []);
  const source =
    `${decls}let tick = 0;\nconst log = (v: unknown): void => console.log(String(v));\n` +
    `class W { ${fields}\ngo(): void {\n${body}try {\n${main}} catch (e) { log('threw ' + (e as Error).message); }\n` +
    // What each variable holds at the end, so every program prints and the writes' last values are compared too.
    `${refs.map((r, i) => `log(S${i}(${r.text}));`).join(" ")}\n} }\n` +
    `const w: W = new W();\n${writers}w.go();\nw.go();\n`;
  return { name: `random|${String(seed).padStart(4, "0")}`, source };
}

export const RANDOM_PROGRAMS = 1000;

export function randomPrograms(): Program[] {
  return Array.from({ length: RANDOM_PROGRAMS }, (_, seed) => randomProgram(seed));
}
