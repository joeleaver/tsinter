// Writes DC row files into probe-tmp/dc/<id>/ (reads the test file's constants by eval of slices).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const src = readFileSync("packages/compiler/test/npm-declared-class-dynamic.test.ts", "utf8");
const grab = (name) => { const i = src.indexOf(`const ${name} = `); const j = src.indexOf("\n`;\n", i); return src.slice(i, j + 3); };
const pj = (o) => JSON.stringify(o);
const code = `${grab("ORM_DTS")}\n${grab("ORM_JS")}\n` + src.slice(src.indexOf("const ORM = "), src.indexOf("const ROWS")).replace(/: Record<string, string>/g, "").replace(/\(nameType = "string"\)/, "(nameType = 'string')").replace(/\(nameType: string\)/g, "(nameType)");
const fn = new Function("pj", code.replace(/\(nameType: string\): string =>/g, "(nameType) =>") + "\nreturn { ORM, SCHEMA };");
const { ORM, SCHEMA } = fn(pj);
const main = process.argv[2] ?? "console.log(getReferences(agents).join('; '));";
const dir = "probe-tmp/dc/row";
for (const [n, s] of Object.entries({ ...ORM(process.argv[3] ?? "string"), "main.ts": SCHEMA + "\n" + main })) { mkdirSync((dir + "/" + n).replace(/\/[^/]+$/, ""), { recursive: true }); writeFileSync(dir + "/" + n, s); }
