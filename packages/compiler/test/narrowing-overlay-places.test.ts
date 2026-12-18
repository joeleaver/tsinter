/* The places of the narrowing overlay's text (src/frontend/overlay/place.ts),
 * pinned on the text and on the trees:
 *
 *   table    what is written at each place, and that the overlay's tree is
 *            the original's, node for node, and each position maps back;
 *   corpus   the same trees over every corpus program, fixture and
 *            refused program, with its semicolons, without them, and with a JSDoc comment in front of
 *            every read: no read of any of them may change the parse;
 *
 * What happens at a place place.ts does not know:
 * wasm-narrowing-overlay-net.test.ts. */
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import * as ad from "../src/frontend/ts7/adapter.js";
import { isReferenceRead } from "../src/frontend/narrowing/stale-reads.js";
import { copyTarget, rewritableWhy, rewriteFile, toOriginalPos, toOverlayPos } from "../src/frontend/overlay/rewrite.js";
import { JS_TEXTS, parts, programOf, TEXT_DECLS, textReads, TS_TEXTS } from "./overlay-place-texts.js";

const dir = mkdtempSync(join(tmpdir(), "overlay-places-"));

/** Can `n` be a reference: a variable's or `this`'s members? */
function rooted(n: ad.Node): boolean {
  let e = n;
  while (ad.isParenthesizedExpression(e) || ad.isNonNullExpression(e) || ad.isPropertyAccessExpression(e) || ad.isElementAccessExpression(e)) e = e.expression;
  return e.kind === ad.SyntaxKind.ThisKeyword || (ad.isIdentifier(e) && !["module", "exports"].includes(e.text));
}

/** The reads of `sf` that could be widened, none inside another. */
function widenable(sf: ad.SourceFile, checker: ad.TypeChecker, name?: string): ad.Node[] {
  const out: ad.Node[] = [];
  ad.walkPreorder(sf, (n) => {
    // What a comment declares is not in the text (what it casts is).
    if (!ad.isExpression(n) && (n.flags & ad.NodeFlags.Reparsed) !== 0) return "skip";
    if (n === sf || !isReferenceRead(n) || !rooted(n) || rewritableWhy(n, checker) !== null) return undefined;
    if (name !== undefined && !(ad.isIdentifier(n) && n.text === name)) return undefined;
    out.push(n);
    return "skip";
  });
  return out;
}

/** The overlay text with each rewrite of `x` (whose copy is `C`) written
 * `<C>`, or `{C}` in an object literal, and each statement that widens it
 * `[x]`. */
const brief = (text: string): string => {
  let t = text.replaceAll("x = /** @type {any} */ (x);", "[x]").replaceAll("x = x as any;", "[x]");
  for (const [head, open, tail, close] of [["{v:((x = x as any), ", "{", ")}.v", "}"], ["((x = x as any), ", "<", ")", ">"], ["((x = /** @type {any} */ (x)), ", "<", ")", ">"]] as const) {
    for (let i = t.lastIndexOf(head); i >= 0; i = t.lastIndexOf(head)) {
      let end = i + head.length;
      for (let depth = 0; depth > 0 || t[end] !== ")"; end++) depth += t[end] === "(" ? 1 : t[end] === ")" ? -1 : 0;
      if (!t.startsWith(tail, end)) throw new Error(`no ${tail} at ${end} of ${t}`);
      t = `${t.slice(0, i)}${open}${t.slice(i + head.length, end)}${close}${t.slice(end + tail.length)}`;
    }
  }
  return t;
};

describe("the text at each place", () => {
  test.each([...TS_TEXTS.map((r) => ["p.ts", ...r] as const), ...JS_TEXTS.map((r) => ["p.js", ...r] as const)])("%s: %s", (file, _name, src, want) => {
    const path = join(mkdtempSync(join(dir, "t-")), file);
    writeFileSync(path, TEXT_DECLS + src);
    const p = programOf([path]);
    try {
      const sf = p.getSourceFile(path)!;
      const fo = rewriteFile(sf, textReads(p, sf));
      expect(brief(fo.text.slice(TEXT_DECLS.length))).toBe(want);
      expect(parts(p, [fo])).toEqual([]);
      for (let pos = 0; pos < sf.text.length; pos++) {
        const v = toOverlayPos(fo, pos);
        expect(fo.text[v]).toBe(sf.text[pos]);
        expect(toOriginalPos(fo, v)).toBe(pos);
      }
    } finally {
      p.dispose();
    }
  });
});

const ROOT = resolve(import.meta.dirname, "../../..");

/** Every source file under `d`, sorted. */
function sources(d: string): string[] {
  return readdirSync(d, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /(?<!\.d)\.[cm]?[jt]sx?$/.test(e.name))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/** `sf`'s text without the semicolons a line break can stand for (before a
 * statement that starts with a name, or the list's end). */
function withoutSemicolons(sf: ad.SourceFile): string {
  const at = new Set<number>();
  ad.walkPreorder(sf, (n) => {
    const list = (n as { statements?: readonly ad.Statement[] }).statements;
    list?.forEach((s, i) => {
      const next = list[i + 1];
      if (sf.text[s.end - 1] !== ";" || ad.isEmptyStatement(s)) return;
      if (next === undefined || (/[\w$]/.test(sf.text[next.getStart(sf)]!) && sf.text.slice(s.end, next.getStart(sf)).includes("\n"))) at.add(s.end - 1);
    });
    return undefined;
  });
  return [...sf.text].length === sf.text.length ? Array.from(sf.text, (c, i) => (at.has(i) ? "" : c)).join("") : sf.text;
}

/** `sf`'s text with a JSDoc comment in front of every rewrite. */
function withComments(sf: ad.SourceFile, checker: ad.TypeChecker): string {
  const doc = /\.[cm]?jsx?$/.test(sf.fileName) ? "/** @type {any} */ " : "/** Doc. */ ";
  const at = new Set(widenable(sf, checker).filter((r) => !ad.isJsxExpression(r.parent)).map((r) => copyTarget(r).getStart(sf)));
  let out = "";
  let from = 0;
  for (const i of [...at].sort((a, b) => a - b)) {
    out += sf.text.slice(from, i) + doc;
    from = i;
  }
  return out + sf.text.slice(from);
}

describe("every read of the corpus keeps the tree", () => {
  const files = [...sources(join(ROOT, "tests/corpus")), ...sources(join(ROOT, "tests/fixtures")), ...sources(join(ROOT, "tests/diagnostics"))];
  test.each(["as written", "without semicolons", "after comments"] as const)("%s", (how) => {
    const bad: string[] = [];
    let edits = 0;
    let syntaxErrors = 0;
    for (let i = 0; i < files.length; i += 200) {
      const out = mkdtempSync(join(dir, "c-"));
      const paths = files.slice(i, i + 200).map((f, k) => {
        const path = join(out, `${k}-${f.split("/").pop()!}`);
        writeFileSync(path, readFileSync(f));
        return path;
      });
      let p = programOf(paths);
      try {
        if (how !== "as written") {
          const texts = paths.map((f) => {
            const sf = p.getSourceFile(f)!;
            return how === "after comments" ? withComments(sf, p.getTypeChecker()) : withoutSemicolons(sf);
          });
          p.dispose();
          paths.forEach((f, k) => writeFileSync(f, texts[k]!));
          p = programOf(paths);
        }
        // (Not a file with a syntax error: SC0001 refuses it before any overlay.)
        const parsed = paths.filter((f) => p.getSyntacticDiagnostics(p.getSourceFile(f)!).length === 0);
        syntaxErrors += paths.length - parsed.length;
        const overlays = parsed.map((f) => rewriteFile(p.getSourceFile(f)!, widenable(p.getSourceFile(f)!, p.getTypeChecker()))).filter((fo) => fo.edits.length > 0);
        edits += overlays.reduce((n, fo) => n + fo.edits.length, 0);
        bad.push(...parts(p, overlays));
      } finally {
        p.dispose();
      }
    }
    expect(bad).toEqual([]);
    expect(edits).toBeGreaterThan(60_000);
    expect(syntaxErrors).toBeLessThan(40);
  }, 120_000);
});
