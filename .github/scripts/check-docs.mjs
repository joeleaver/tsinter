// The docs check, run on every PR: relative links in our Markdown lead to a file that exists, and the
// files every agent loads stay small. No dependencies, no build; takes under a second.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const ALWAYS_LOADED_LIMIT = 8192;
const problems = [];

// SEMANTICS.md writes types and patterns as prose, which read as links.
const SKIPPED = ["CHANGELOG.md", "SEMANTICS.md"];

const files = execFileSync("git", ["ls-files", "-z", "*.md"], { encoding: "utf8" })
  .split("\0")
  .filter((f) => f !== "" && !f.startsWith("tests/") && !f.includes("/vendor/") && !SKIPPED.includes(f));

for (const file of files) {
  // Code is not prose: a link inside a fence or backticks is an example.
  const text = readFileSync(file, "utf8")
    .replace(/^ *(```|~~~)[\s\S]*?^ *\1/gm, "")
    .replace(/`[^`\n]*`/g, "");
  for (const [, target] of text.matchAll(/\]\(<?([^()\s>]+)>?(?:\s+"[^"]*")?\)/g)) {
    if (/^([a-z][a-z0-9+.-]*:|#|\/)/i.test(target)) continue;
    const path = decodeURIComponent(target.replace(/[#?].*$/, ""));
    if (!existsSync(join(dirname(file), path))) problems.push(`${file}: no such file: ${target}`);
  }
}

const size = statSync("CLAUDE.md").size + statSync("AGENTS.md").size;
if (size > ALWAYS_LOADED_LIMIT) {
  problems.push(`CLAUDE.md and AGENTS.md are ${size} bytes together; the limit is ${ALWAYS_LOADED_LIMIT}`);
}

for (const p of problems) console.error(p);
console.log(`${files.length} Markdown files checked, ${problems.length} problem(s)`);
process.exit(problems.length === 0 ? 0 : 1);
