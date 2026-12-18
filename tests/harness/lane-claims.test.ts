/* lane-claims.ts: the claims files' reader. The census checks themselves
 * (wasm-differential.test.ts, wasmnative-differential.test.ts) compare the
 * sets read here with what each lane claims. */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { claimedBy, parseClaims, readClaims } from "./lane-claims.js";

function withDir(files: Record<string, string>, body: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "lane-claims-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("each file names its program's lanes; notes and blank lines are skipped", () => {
  withDir(
    {
      "001-a.ts.claims": "# why it is claimed\nwasm\n\nwasm-native\n",
      "002-b/main.ts.claims": "wasm\n",
      "003-c.js.claims": "  wasm-native  \n",
    },
    (dir) => {
      const claims = readClaims(dir);
      expect([...claims].sort()).toEqual([
        ["001-a.ts", ["wasm", "wasm-native"]],
        ["002-b/main.ts", ["wasm"]],
        ["003-c.js", ["wasm-native"]],
      ]);
      expect(claimedBy("wasm", claims)).toEqual(["001-a.ts", "002-b/main.ts"]);
      expect(claimedBy("wasm-native", claims)).toEqual(["001-a.ts", "003-c.js"]);
    },
  );
});

test("a file that is not <program>.claims is refused, naming it", () => {
  withDir({ "001-a.ts": "wasm\n" }, (dir) => expect(() => readClaims(dir)).toThrow(/001-a\.ts: not a claims file/));
  withDir({ ".claims": "wasm\n" }, (dir) => expect(() => readClaims(dir)).toThrow(/\.claims: not a claims file/));
  withDir({ "d/.claims": "wasm\n" }, (dir) => expect(() => readClaims(dir)).toThrow(/d\/\.claims: not a claims file/));
  withDir({ "x.ts.claims": "wasm\n" }, (dir) => {
    symlinkSync(join(dir, "x.ts.claims"), join(dir, "y.ts.claims"));
    expect(() => readClaims(dir)).toThrow(/y\.ts\.claims: not a claims file/);
  });
});

test("an unknown, repeated or missing lane is refused, naming the file", () => {
  expect(() => parseClaims("f", "wasm\nwasm-nativ\n")).toThrow(/f: unknown lane "wasm-nativ"/);
  expect(() => parseClaims("f", "wasm\nwasm\n")).toThrow(/f: lane wasm is named twice/);
  expect(() => parseClaims("f", "# only a note\n\n")).toThrow(/f: names no lane/);
  expect(() => parseClaims("f", "")).toThrow(/f: names no lane/);
});

test("the repository's claims files read (every program, both lanes)", () => {
  const claims = readClaims();
  // A reader that silently found nothing would make the census checks
  // compare against an empty set; they would fail, but say why here first.
  expect(claimedBy("wasm", claims).length).toBeGreaterThan(1000);
  expect(claimedBy("wasm-native", claims).length).toBeGreaterThan(1000);
});
