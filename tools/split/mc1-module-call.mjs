// MC1: refactor builtins/module-call.ts (lowerBuiltinModuleCall, one ~816-line function) into
// per-module lowerers. Each extracted arm's body is copied verbatim, de-indented only; the
// dispatcher keeps every guard in the original order and calls the lowerer under it.
// Arms that can fall through to later code return IrExpr | undefined (undefined = not handled).
// Run from the repo root: node tools/split/mc1-module-call.mjs
// Input must be module-call.ts as of the unit's base (blob BASE_BLOB); a second run is a no-op.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const BASE_BLOB = "a801fb9e32038237839127ebeb9db96f7c0b8db3";
const dir = "packages/compiler/src/frontend/lowering/builtins";
const blob = execFileSync("git", ["hash-object", `${dir}/module-call.ts`], { encoding: "utf8" }).trim();
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 818-line function (lowerBuiltinModuleCall); cut in a later refactor unit, not a pure move
  "frontend/lowering/builtins/module-call.ts",
`;
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${dir}/module-call-table.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("mc1: already applied");
    process.exit(0);
  }
  throw new Error(`mc1: module-call.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
const src = fs.readFileSync(`${dir}/module-call.ts`, "utf8").split("\n");
const L = (n) => src[n - 1];
const ded = (s) => (s === "" ? s : s.startsWith("    ") ? s.slice(4) : (() => { throw new Error("indent: " + s); })());
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(L(i)); return o; };
// arm: [id, fnName, file, commentStart|null, guardStart, guardEnd, close, kind(exit|fall|void), header]
const arms = [
  ["tp", "lowerTimersPromisesCall", "node", 93, 100, 100, 125, "fall"],
  ["dc", "lowerDiagnosticsChannelCall", "node", 126, 131, 131, 183, "fall"],
  ["rl", "lowerReadlineCreateInterface", "node", 184, 189, 189, 275, "exit"],
  ["rb", "lowerFsReadFileSyncBytes", "fs-read", 276, 281, 286, 289, "exit"],
  ["pb", "lowerFspReadFileBytes", "fs-read", null, 290, 290, 299, "exit", "// fs/promises readFile(path) with no encoding: the bytes read behind a promise."],
  ["fd", "lowerFsReadFdSync", "fs-read", 300, 304, 309, 327, "exit"],
  ["md", "lowerFsMkdirSync", "fs-dirs", 328, 335, 335, 377, "exit"],
  ["pw", "lowerFspWriteFile", "fs-write", 378, 383, 383, 429, "exit"],
  ["pm", "lowerFspMkdir", "fs-dirs", 430, 434, 434, 470, "exit"],
  ["pr", "lowerFspRm", "fs-dirs", 471, 481, 481, 493, "exit"],
  ["rs", "lowerFsRmSync", "fs-dirs", null, 494, 494, 522, "exit", "// rmSync(p, options) — the options matrix is described above lowerFspRm."],
  ["sl", "lowerFsSymlinkSync", "fs-modes", 534, 537, 537, 545, "exit"],
  ["ml", "lowerFsModeLaneCall", "fs-modes", 546, 552, 553, 606, "exit"],
  ["ac", "lowerFsAccessSync", "fs-modes", 607, 609, 609, 618, "exit"],
  ["wb", "lowerFsWriteFileSyncBytes", "fs-write", null, 619, 619, 633, "fall", "// writeFileSync(path, data) with bytes-typed data (one of the Buffer forms\n// described at lowerFsReadFileSyncBytes, module-call-fs-read.ts); other\n// data falls through to the later arms."],
  ["wo", "lowerFsWriteFileSyncOptions", "fs-write", 634, 640, 640, 714, "exit"],
  ["zl", "checkZlibDataArg", "table", 715, 717, 717, 726, "void"],
  ["vp", "lowerVariadicPackCall", "table", null, 727, 727, 757, "exit", "// The variadic-pack table entries (path.join/resolve): the arguments\n// pack into one string[]."],
  ["rd", "lowerFsReadFileSyncDyn", "fs-read", null, 758, 760, 790, "fall", "// readFileSync(path[, enc]) over an untyped (checker-any) path or a\n// runtime encoding value; other shapes fall through to the table\n// completion."],
];
const tail = { fnName: "lowerModuleTableCall", file: "table", start: 791, end: 848 };
const uses = (body) => {
  const t = body.join("\n");
  const p = [];
  if (/\bexpr\b/.test(t)) p.push("expr: ts.CallExpression");
  if (/\bbi\./.test(t)) p.push("bi: { module: string; member: string }");
  if (/(?<![.\w])fn\./.test(t)) p.push("fn: BuiltinModuleFn");
  if (/\bloc\b(?!:)/.test(t)) p.push("loc: SrcLoc");
  return p;
};
const sig = (fnName, params, ret) => {
  const one = `export function ${fnName}(L: Lowerer, ${params.join(", ")}): ${ret} {`;
  if (one.length <= 110) return one;
  return [`export function ${fnName}(`, "  L: Lowerer,", ...params.map((p) => `  ${p},`), `): ${ret} {`].join("\n");
};
const argOf = (p) => p.split(":")[0];
const files = {};
const add = (f, s) => ((files[f] ??= []).push(s));
const calls = {};
for (const [id, fnName, file, c, g, ge, close, kind, header] of arms) {
  const body = range(ge + 1, close - 1).map(ded);
  const params = uses(body);
  const comment = c !== null ? range(c, g - 1).map(ded) : header.split("\n");
  const ret = kind === "fall" ? "IrExpr | undefined" : kind === "void" ? "void" : "IrExpr";
  const lines = [...comment, sig(fnName, params, ret), ...body];
  if (kind === "fall") lines.push("  return undefined;");
  lines.push("}");
  add(file, lines.join("\n"));
  calls[id] = { fnName, file, args: ["L", ...params.map(argOf)].join(", "), kind, c, g, ge, close };
}
{
  const body = range(tail.start, tail.end).map((s) => (s === "" ? s : s.startsWith("    ") ? s.slice(2) : (() => { throw new Error("tail indent: " + s); })()));
  const params = uses(body);
  params.push("name: string");
  const lines = [
    "// The generic table completion: arity against the table entry, the",
    "// fileURLToPath receiver forms, the utf8 fence, then the libCall.",
    sig(tail.fnName, params, "IrExpr"), ...body, "}"];
  add(tail.file, lines.join("\n"));
  tail.args = ["L", ...params.map(argOf)].join(", ");
}
// imports
const IMPORTS = [
  ["ts", `import * as ts from "../../ts7/adapter.js";`, /\bts\./],
  ["Lowerer", `import type { Lowerer } from "../lowerer.js";`, /./],
  ["BuiltinModuleFn", `import type { BuiltinModuleFn } from "../surfaces/module-fns.js";`, /\bBuiltinModuleFn\b/],
];
const named = [
  ["../surfaces/options.js", ["FS_WRITE_FILE_DOCUMENTED_OPTIONS", "READLINE_DOCUMENTED_OPTIONS", "fenceOrDropOptionKey"]],
  ["../containers/node-validators.js", ["checkedFileMode", "fspCheckedFileMode"]],
  ["../../../ir/nodes.js", ["BOOL", "BYTES_U8", "DYN", "F64", "IrExpr", "IrStmt", "IrType", "STRING", "SrcLoc", "VOID", "arrayOf"]],
  ["./args.js", ["literalBoolOptions", "optionMember", "FS_PATH_TEXT", "FS_DATA_TEXT", "PATH_PARAMS", "FS_PARAMS", "FS_FD_MEMBERS", "isPathModule", "lowerArgLoose", "checkedStrParam", "deferArgChecks", "lowerExistsProbe"]],
  ["./diagnostics-channel.js", ["dcChannelNameArg", "dcSubscriberArg", "DC_TRACE_EVENTS"]],
];
const HEAD = {
  node: "/* Builtin-module calls of node:timers/promises, node:diagnostics_channel and\n * readline.createInterface (builtins/module-call.ts dispatches here). */",
  "fs-read": "/* fs reads: the Buffer, fd and runtime-encoding forms of readFileSync and\n * fs/promises readFile (builtins/module-call.ts dispatches here). */",
  "fs-dirs": "/* fs directory create/remove with options: mkdirSync, rmSync and their\n * fs/promises forms (builtins/module-call.ts dispatches here). */",
  "fs-write": "/* fs writes: writeFileSync's bytes and options forms and fs/promises\n * writeFile (builtins/module-call.ts dispatches here). */",
  "fs-modes": "/* fs calls carrying a type or mode argument: symlinkSync, openSync /\n * copyFileSync with a mode, accessSync (builtins/module-call.ts dispatches\n * here). */",
  table: "/* The table-driven tail of builtin-module calls: the zlib data check, the\n * variadic-pack entries and the generic completion (builtins/module-call.ts\n * dispatches here). */",
};
const out = {};
for (const [f, parts] of Object.entries(files)) {
  const text = parts.join("\n\n");
  const imp = IMPORTS.filter(([, , re]) => re.test(text)).map(([, s]) => s);
  for (const [from, names] of named) {
    const used = names.filter((n) => new RegExp(`\\b${n}\\b`).test(text));
    if (used.length) imp.push(used.length > 4 ? `import {\n${used.map((n) => `  ${n},`).join("\n")}\n} from "${from}";` : `import { ${used.join(", ")} } from "${from}";`);
  }
  out[`module-call-${f}.ts`] = `${HEAD[f]}\n${imp.join("\n")}\n\n${text}\n`;
}
// dispatcher
const disp = [];
const byG = {};
for (const c of Object.values(calls)) byG[c.c ?? c.g] = c;
const POINT = {
  tp: "// node:timers/promises setTimeout/setImmediate (module-call-node.ts).",
  dc: "// node:diagnostics_channel's module functions (module-call-node.ts).",
  rl: "// readline.createInterface (module-call-node.ts).",
  rb: "// readFileSync(path) with no encoding: bytes (module-call-fs-read.ts).",
  pb: "// fs/promises readFile(path): bytes (module-call-fs-read.ts).",
  fd: "// readFileSync(fd[, \"utf8\"]) (module-call-fs-read.ts).",
  md: "// mkdirSync(p, options) (module-call-fs-dirs.ts).",
  pw: "// fs.promises.writeFile(p, data, options) (module-call-fs-write.ts).",
  pm: "// fs.promises.mkdir(p, options) (module-call-fs-dirs.ts).",
  pr: "// fs/promises rm(path, options) (module-call-fs-dirs.ts).",
  rs: "// rmSync(p, options) (module-call-fs-dirs.ts).",
  sl: "// symlinkSync(target, path, type) (module-call-fs-modes.ts).",
  ml: "// openSync / copyFileSync with a mode (module-call-fs-modes.ts).",
  ac: "// accessSync(p, mode?) (module-call-fs-modes.ts).",
  wb: "// writeFileSync(path, bytes) (module-call-fs-write.ts).",
  wo: "// writeFileSync(p, data, options) (module-call-fs-write.ts).",
  zl: "// zlib's Buffer-only data check (module-call-table.ts).",
  vp: "// path.join/resolve's variadic pack (module-call-table.ts).",
  rd: "// readFileSync over an untyped path or encoding (module-call-fs-read.ts).",
};
const HEADER = `/* lowerBuiltinModuleCall: calls of a supported builtin module's functions (fs, path, os, url, ...).
 * The dispatcher keeps each special case's guard in order; the larger
 * lowerings live in siblings: module-call-node.ts (timers/promises,
 * diagnostics_channel, readline), module-call-fs-read.ts,
 * module-call-fs-write.ts, module-call-fs-dirs.ts, module-call-fs-modes.ts,
 * and module-call-table.ts (the zlib check, the variadic pack and the generic
 * table completion). */
import { lowerStatCall } from "../lower-bigint.js";
import { lowerFspOpenCall } from "../lower-filehandle.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BuiltinModuleFn } from "../surfaces/module-fns.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { IrExpr, STRING, SrcLoc } from "../../../ir/nodes.js";
import { lowerArgLoose, lowerExistsProbe } from "./args.js";
import { lowerFsWatchCall, lowerFsReaddirTypesCall } from "./fs-watch-dirent.js";
import {
  lowerOsUserInfoCall,
  lowerQuerystringParseCall,
  lowerQuerystringStringifyCall,
  lowerOsNetworkInterfacesCall,
} from "./os-querystring.js";
import { lowerTimersPromisesCall, lowerDiagnosticsChannelCall, lowerReadlineCreateInterface } from "./module-call-node.js";
import {
  lowerFsReadFileSyncBytes,
  lowerFspReadFileBytes,
  lowerFsReadFdSync,
  lowerFsReadFileSyncDyn,
} from "./module-call-fs-read.js";
import { lowerFspWriteFile, lowerFsWriteFileSyncBytes, lowerFsWriteFileSyncOptions } from "./module-call-fs-write.js";
import { lowerFsMkdirSync, lowerFspMkdir, lowerFspRm, lowerFsRmSync } from "./module-call-fs-dirs.js";
import { lowerFsSymlinkSync, lowerFsModeLaneCall, lowerFsAccessSync } from "./module-call-fs-modes.js";
import { checkZlibDataArg, lowerVariadicPackCall, lowerModuleTableCall } from "./module-call-table.js";`;
if (L(32) !== `} from "./os-querystring.js";` || L(33) !== "") throw new Error("header anchor");
disp.push(...HEADER.split("\n"));
let i = 33;
const idOf = Object.fromEntries(Object.entries(calls).map(([k, v]) => [v.c ?? v.g, k]));
while (i <= src.length) {
  if (i === tail.start) {
    disp.push(`    // The generic table completion (module-call-table.ts).`);
    disp.push(`    return ${tail.fnName}(${tail.args});`);
    i = tail.end + 1;
    continue;
  }
  const id = idOf[i];
  if (id) {
    const c = calls[id];
    disp.push("    " + POINT[id]);
    disp.push(...range(c.g, c.ge));
    if (c.kind === "exit") disp.push(`      return ${c.fnName}(${c.args});`);
    else if (c.kind === "void") disp.push(`      ${c.fnName}(${c.args});`);
    else { disp.push(`      const ${id} = ${c.fnName}(${c.args});`, `      if (${id} !== undefined) return ${id};`); }
    disp.push(L(c.close));
    i = c.close + 1;
    continue;
  }
  disp.push(L(i));
  i++;
}
out["module-call.ts"] = disp.join("\n");
for (const [f, t] of Object.entries(out)) fs.writeFileSync(`${dir}/${f}`, t);
{
  const e = fs.readFileSync(ESLINT, "utf8");
  if (e.split(PENDING).length !== 2) throw new Error("mc1: SIZE_PENDING entry not found exactly once");
  fs.writeFileSync(ESLINT, e.replace(PENDING, ""));
}
for (const f of Object.keys(out)) {
  const n = fs.readFileSync(`${dir}/${f}`, "utf8").split("\n").length - 1;
  if (n > 700) throw new Error(`mc1: ${f} has ${n} lines`);
}
console.log(`mc1: wrote ${Object.keys(out).join(", ")}`);
