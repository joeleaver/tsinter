import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import config from "../../vitest.config.js";
import setup, { localTestRefusal, markPath } from "./local-guard.mjs";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "tsinter-local-guard-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function mark(text: string): string {
  const path = markPath(home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

test("an unmarked machine runs tests", () => {
  expect(localTestRefusal(markPath(home))).toBeNull();
});

test("a marked machine refuses, with the file's advice", () => {
  const path = mark("Use the other host.\n");
  expect(localTestRefusal(path)).toBe(
    `tsinter tests do not run on this machine (${path} exists).\nUse the other host.`,
  );
});

test("an empty mark still refuses", () => {
  const path = mark("");
  expect(localTestRefusal(path)).toBe(`tsinter tests do not run on this machine (${path} exists).`);
});

test("the setup stops the run on a marked machine only", () => {
  expect(() => setup(undefined, markPath(home))).not.toThrow();
  const path = mark("Use the other host.");
  expect(() => setup(undefined, path)).toThrow("tsinter tests do not run on this machine");
});

test("the guard is the first global setup", () => {
  const setups = (config as { test?: { globalSetup?: string[] } }).test?.globalSetup;
  expect(setups?.[0]).toBe("./tests/harness/local-guard.mjs");
});
