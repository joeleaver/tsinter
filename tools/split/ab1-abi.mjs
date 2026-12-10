#!/usr/bin/env node
/* Unit AB1 of the oversize-file split: backend/wasm/abi.ts was 1,604
 * lines, ~1,516 of them ONE doc comment (the host contract: every import,
 * its signature, its enforcement tiers, the §-numbered sections) above
 * ~87 lines of constants. No code move cuts that under the ceiling, so the
 * spec moves to docs/design/host-abi.md and abi.ts keeps a short header
 * pointing there, plus its constants.
 *
 * What it does:
 *   - docs/design/host-abi.md: a title and short preamble, then the
 *     comment's text in one ```text fence (the body has lines starting
 *     with `#`, `*`, `<` and deep indentation that markdown would
 *     re-render; the fence keeps every character as written). The only
 *     change to the text is the comment framing: the opening `/* `, the
 *     closing ` *\/` line, and each line's leading ` * ` (or a bare ` *`
 *     on a blank line).
 *   - abi.ts: the comment is replaced by HEADER (its first paragraph
 *     verbatim, then the pointer); every byte after the comment is kept.
 *   - eslint.config.mjs: "backend/wasm/abi.ts" leaves SIZE_PENDING.
 * It verifies its own result before writing anything: re-starring the md
 * body reproduces the original comment byte for byte, and abi.ts's code
 * after the comment is unchanged.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/ab1-abi.mjs
 * On a tree where it has already run it writes nothing, and checks that
 * abi.ts, the md and SIZE_PENDING are in their final form. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const TAG = "ab1";
const ABI = "packages/compiler/src/backend/wasm/abi.ts";
const MD = "docs/design/host-abi.md";
const ESLINT = "eslint.config.mjs";
const PENDING_LINE = '  "backend/wasm/abi.ts",\n';

const HEADER = `/* The .wasm artifact's embedding contract — the ONE list a host has to
 * satisfy, shared by the emitter (which mints the names into the binary)
 * and every host that instantiates one (the differential harness today,
 * \`tsinter run\` and embedders tomorrow). A name change here is an ABI
 * break for every host, so nothing else may spell these strings.
 *
 * This file holds the names and constants: the code side of the contract.
 * The contract itself — every import, its signature, its enforcement
 * tiers, its §-numbered sections — is docs/design/host-abi.md. A reference
 * anywhere in the codebase to "abi.ts §x", or to "abi.ts's X paragraph",
 * means that section or paragraph of docs/design/host-abi.md.
 */
`;

const PREAMBLE = `# The .wasm host ABI

The embedding contract of the WasmGC backend's \`.wasm\` artifact: every import a host must provide, its signature and its enforcement tiers.
\`packages/compiler/src/backend/wasm/abi.ts\` holds the import names and constants and is the code side of this contract; "this file" in the text below means abi.ts, where this text was its header comment.
References across the codebase to "abi.ts §x" (or "abi.ts's X paragraph") mean the sections and paragraphs here.
The text is kept exactly as written, so it sits in one plain-text block.

`;
const FENCE_OPEN = "```text\n";
const FENCE_CLOSE = "```\n";

const fail = (msg) => { throw new Error(`${TAG}: ${msg}`); };

if (!existsSync(ABI)) fail(`${ABI} not found; run from the repo root`);
const abi = readFileSync(ABI, "utf8");
const eslint = readFileSync(ESLINT, "utf8");

/* The comment's lines -> the md body, and back. */
function destar(comment) {
  const lines = comment.split("\n");
  if (!lines[0].startsWith("/* ")) fail("comment does not open with '/* '");
  if (lines[lines.length - 1] !== " */") fail("comment does not close with ' */' on its own line");
  const body = [lines[0].slice(3)];
  for (const l of lines.slice(1, -1)) {
    if (l === " *") body.push("");
    else if (l.startsWith(" * ")) body.push(l.slice(3));
    else fail(`comment line without a ' * ' prefix: ${JSON.stringify(l)}`);
  }
  return body.join("\n") + "\n";
}
function restar(body) {
  if (!body.endsWith("\n")) fail("md body does not end with a newline");
  const lines = body.slice(0, -1).split("\n");
  return ["/* " + lines[0], ...lines.slice(1).map((l) => (l === "" ? " *" : " * " + l)), " */"].join("\n");
}
function mdBodyOf(md) {
  const head = PREAMBLE + FENCE_OPEN;
  if (!md.startsWith(head)) fail(`${MD} does not start with the expected preamble and fence`);
  if (!md.endsWith(FENCE_CLOSE)) fail(`${MD} does not end with the closing fence`);
  return md.slice(head.length, md.length - FENCE_CLOSE.length);
}

if (abi.startsWith(HEADER)) {
  // Already applied: verify the final form, write nothing.
  if (!existsSync(MD)) fail(`${ABI} has the new header but ${MD} is missing`);
  const body = mdBodyOf(readFileSync(MD, "utf8"));
  if (body.includes("```")) fail(`${MD}'s body contains a fence`);
  const firstPara = HEADER.split("\n *\n")[0];
  if (!restar(body).startsWith(firstPara)) fail(`${MD}'s body does not open with abi.ts's first paragraph`);
  if (eslint.includes(PENDING_LINE)) fail(`${ESLINT} still lists abi.ts in SIZE_PENDING`);
  console.log(`${TAG}: already applied; ${ABI}, ${MD} and ${ESLINT} are in their final form`);
  process.exit(0);
}

if (existsSync(MD)) fail(`${MD} exists but ${ABI} still has its long comment; start from a fresh checkout`);
if (!abi.startsWith("/* ")) fail(`${ABI} does not open with its doc comment`);
const end = abi.indexOf("\n */\n");
if (end < 0) fail(`${ABI}: closing ' */' line not found`);
const comment = abi.slice(0, end + "\n */".length);
const code = abi.slice(comment.length + 1); // everything after the comment's closing line
if (comment.slice(2, -2).includes("*/")) fail("the comment closes before its ' */' line; refusing");

const body = destar(comment);
if (body.includes("```")) fail("comment text contains a ``` fence; the md fence would break");
if (restar(body) !== comment) fail("re-starring the md body does not reproduce the comment");
const firstPara = HEADER.split("\n *\n")[0];
if (!comment.startsWith(firstPara + "\n *\n")) fail("abi.ts's first paragraph changed; HEADER no longer quotes it verbatim");

const newAbi = HEADER + code;
if (newAbi.slice(HEADER.length) !== abi.slice(comment.length + 1)) fail("code after the comment changed");
const md = PREAMBLE + FENCE_OPEN + body + FENCE_CLOSE;
if (mdBodyOf(md) !== body || restar(mdBodyOf(md)) !== comment) fail("md round-trip failed");

const pendingCount = eslint.split(PENDING_LINE).length - 1;
if (pendingCount !== 1) fail(`${ESLINT}: expected exactly one SIZE_PENDING line for abi.ts, found ${pendingCount}`);
const newEslint = eslint.replace(PENDING_LINE, "");

writeFileSync(MD, md);
writeFileSync(ABI, newAbi);
writeFileSync(ESLINT, newEslint);
console.log(`${TAG}: ${ABI} ${abi.split("\n").length - 1} -> ${newAbi.split("\n").length - 1} lines; ` +
  `${MD} ${md.split("\n").length - 1} lines; ${ESLINT} SIZE_PENDING drops abi.ts; round-trip verified`);
