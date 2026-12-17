/* Small programs and their narrowing overlays, for the overlay's suites. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import * as ad from "../src/frontend/ts7/adapter.js";
import { analyzeNarrowing } from "../src/frontend/narrowing/index.js";
import { buildOverlay } from "../src/frontend/overlay/index.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { options7 } from "./ts7/harness.js";

const programs: ad.Ts7Program[] = [];
afterAll(() => {
  for (const p of programs) p.dispose();
});

/** A program of `files` (name → text) in a fresh directory. */
export function load(files: Record<string, string>): { p: ad.Ts7Program; path: (name: string) => string } {
  const dir = mkdtempSync(join(tmpdir(), "overlay-"));
  const paths: string[] = [];
  for (const [name, text] of Object.entries(files)) {
    const f = join(dir, name);
    writeFileSync(f, text);
    paths.push(f);
  }
  const p = ad.createProgram([...paths, ambientDtsPath(), fallbackDtsPath()], options7());
  programs.push(p);
  return { p, path: (name) => join(dir, name) };
}

/** Every node under `n`, JSDoc included, in tree order. */
export function allNodes(n: ad.Node): ad.Node[] {
  const out: ad.Node[] = [];
  const stack = [n];
  while (stack.length > 0) {
    const m = stack.pop()!;
    out.push(m);
    const kids: ad.Node[] = [...((m as { jsDoc?: readonly ad.Node[] }).jsDoc ?? [])];
    m.forEachChild((c) => {
      kids.push(c);
    });
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out;
}

export const CLASSES = `class B { n = 1; }
class D1 extends B { a = 11; }
class D2 extends B { b = 22; }
let x: B = new D1();
const put = (): void => { x = new D2(); };
`;

export const RECORDS = `type R1 = { k: "a"; n: number; a: number };
type R2 = { k: "b"; n: number; b: number };
let x: R1 | R2 = { k: "a", n: 1, a: 3 };
const put = (): void => { x = { k: "b", n: 2, b: 4 }; };
`;

/** The overlay of `src`, with the type each named declaration (`const y`,
 * a parameter `v`, a function `g`'s return) has in the original and in the
 * overlay. With `assertions: false`, every asserted read is dropped, as by a
 * lowering that can check none. */
export function overlayOf(
  src: string,
  { assertions = true }: { assertions?: boolean } = {},
): {
  stats: ReturnType<typeof buildOverlay>["stats"];
  types: Record<string, [string, string]>;
  widened: string[];
  asserted: string[];
} {
  const { p, path } = load({ "main.ts": src });
  const facts = analyzeNarrowing(p.getTypeChecker(), p.getSourceFiles());
  let built = buildOverlay(p, facts);
  const drop: ad.Node[] = [];
  while (!assertions && built.overlay !== null && built.overlay.asserted.size > 0) {
    drop.push(...built.overlay.asserted);
    built.overlay.dispose();
    built = buildOverlay(p, facts, { back: [], assert: [], drop });
  }
  const { overlay, stats } = built;
  const sf = p.getSourceFile(path("main.ts"))!;
  const types: Record<string, [string, string]> = {};
  const widened: string[] = [];
  const asserted: string[] = [];
  const place = (n: ad.Node): string => `${n.getText()}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  try {
    const c0 = p.getTypeChecker();
    const c1 = (overlay?.program ?? p).getTypeChecker();
    for (const n of allNodes(sf)) {
      if (overlay?.isWidened(n) === true) widened.push(place(n));
      if (overlay?.asserted.has(n) === true) asserted.push(place(n));
      const named = ad.isVariableDeclaration(n) || ad.isParameter(n) || ad.isBindingElement(n) ? n.name : null;
      if (named !== null && ad.isIdentifier(named) && /^[a-z]$/.test(named.text) && named.text !== "x") {
        types[named.text] = [c0.typeToString(c0.getTypeAtLocation(named)), c1.typeToString(c1.getTypeAtLocation(named))];
      }
      if (ad.isArrowFunction(n) && ad.isVariableDeclaration(n.parent!) && ad.isIdentifier(n.parent.name) && n.parent.name.text === "g") {
        const ret = (c: ad.TypeChecker): string => {
          const s = c.getSignatureFromDeclaration(n);
          return s === undefined ? "?" : c.typeToString(c.getReturnTypeOfSignature(s));
        };
        types["g()"] = [ret(c0), ret(c1)];
      }
    }
  } finally {
    overlay?.dispose();
  }
  return { stats, types, widened, asserted };
}
